import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const cli = fileURLToPath(new URL('../dist/cli/index.js', import.meta.url));
const preload = new URL('./session_cli_fixture.mjs', import.meta.url).href;
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const { name, version } = read(new URL('../package.json', import.meta.url));
const zero = { probe: 0, launch: 0, connect: 0, detach: 0 };
const defaults = [false, true].map(headless => puppeteer.defaultArgs({ browser: 'chrome', userDataDir: tmpdir(), headless }));

function fixture(t) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'boss-session-')));
  const state = join(home, 'version-check.json');
  const root = join(home, '.recruit-browser');
  const busy = join(root, 'boss.busy.json');
  const profile = join(home, 'fiction-private', 'data');
  writeFileSync(state, JSON.stringify({ checkedAt: new Date(), packageName: name, currentVersion: version, latestVersion: version }));
  const children = new Set();
  t.after(async () => {
    for (const child of children) child.kill();
    await Promise.all([...children].map(child => once(child, 'close')));
    rmSync(home, { recursive: true, force: true });
  });
  async function start(command, options = {}) {
    const cwd = mkdtempSync(join(home, 'cwd-'));
    const child = fork(cli, options.interactive ? [] : command.split(' '), { execArgv: ['--import', preload], silent: true, timeout: options.wmi === 'silent' ? 50000 : 30000 });
    children.add(child);
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk; });
    const done = once(child, 'close').then(([code, signal]) => {
      children.delete(child);
      assert.equal(existsSync(join(cwd, 'blocked')), false, output);
      const timing = options.timed ? read(join(cwd, 'timing.json')) : undefined;
      const events = join(cwd, 'actions.jsonl');
      const actions = existsSync(events) ? readFileSync(events, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
      const count = existsSync(join(cwd, 'counts.json')) ? read(join(cwd, 'counts.json')) : null;
      const file = join(cwd, 'defaults.json');
      if (count?.launch || existsSync(file)) {
        const generated = read(file);
        assert.deepEqual(generated.args, puppeteer.defaultArgs(generated.options));
      }
      return { code, signal, output, actions, timing, count };
    });
    const ready = once(child, 'message');
    child.send({ home, state, cwd, profile, defaults, port: '1', subdir: '', ...options });
    if (options.interactive) {
      const commands = [command, ...(options.next ?? [])];
      child.stdout.on('data', chunk => {
        if (chunk.toString().includes('boss> ')) child.stdin.write((commands.shift() ?? 'exit') + '\n');
      });
    }
    if (!options.hold) return done;
    const result = await Promise.race([ready.then(([m]) => m), done]);
    if (options.mayRefuse && 'code' in result) return result;
    assert.equal(result.stage, options.hold, result.output);
    return {
      pid: child.pid, cwd, count: result.count,
      finish() { child.send('resume'); return done; },
      crash() { child.kill(); return done; },
    };
  }
  return { home, root, busy, profile, start };
}

function blocked(result) {
  assert.deepEqual(result.count, zero, JSON.stringify(result));
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /锁/);
}

test('跨 cwd 的真实 CLI 在首次探测前互斥，持有到断开，正常释放可重入', async t => {
  const { start, busy, root } = fixture(t);
  const first = await start('reload', { hold: 'detach' });
  assert.deepEqual(first.count, { probe: 1, launch: 1, connect: 1, detach: 1 });
  const hint = read(busy);
  assert.equal(hint.pid, first.pid);
  assert.equal(hint.command, 'boss reload');
  assert.equal(typeof hint.startedAt, 'number');
  for (const command of ['login', 'shutdown', 'reload']) {
    blocked(await start(command));
    assert.deepEqual(read(busy), hint);
  }
  assert.equal((await first.finish()).code, 0);
  assert.deepEqual(readdirSync(root), []);
  const next = await start('login');
  assert.equal(next.code, 0, next.output);
  assert.equal(next.count.connect, 1);
});

test('登录首次探测前和 shutdown 关闭期间也须持锁', async t => {
  const { start } = fixture(t);
  for (const [command, hold] of [['login', 'probe'], ['shutdown', 'close']]) {
    const first = await start(command, { hold });
    blocked(await start('reload'));
    assert.equal((await first.finish()).code, 0);
  }
});

test('端口或数据目录任一相同就拒绝，第二把锁失败会回滚第一把', async t => {
  const { home, start, root, profile, busy } = fixture(t);
  const first = await start('reload', { hold: 'reload', profile: '../fiction-private/./data', port: '01' });
  assert.ok(read(join(first.cwd, 'args.json')).includes('--user-data-dir=' + profile));
  assert.ok(read(join(first.cwd, 'args.json')).includes('--remote-debugging-port=1'));
  const old = read(busy);
  const other = join(home, 'other');
  blocked(await start('login', { port: '1', profile: other }));
  blocked(await start('login', { port: '2', profile, subdir: 'Profile 2' }));
  mkdirSync(profile, { recursive: true });
  const alias = join(home, 'alias');
  symlinkSync(join(home, 'fiction-private'), alias, 'junction');
  blocked(await start('login', { port: '2', profile: join(alias, 'data') }));
  if (process.platform === 'win32') blocked(await start('login', { port: '2', profile: profile.toUpperCase() }));
  assert.deepEqual(read(busy), old);
  const second = await start('reload', { hold: 'reload', port: '2', profile: other });
  assert.equal(read(busy).pid, second.pid);
  assert.equal((await second.finish()).code, 0);
  assert.deepEqual(read(busy), old);
  const third = await start('login', { hold: 'detach', port: '2', profile: other });
  assert.equal((await first.finish()).code, 0);
  assert.equal(read(busy).pid, third.pid);
  assert.equal((await third.finish()).code, 0);
  assert.deepEqual(readdirSync(root), []);
});

test('空配置与无效端口使用启动器的实际默认资源', async t => {
  const { start, home } = fixture(t);
  const first = await start('reload', { hold: 'reload', profile: ' ', port: 'invalid' });
  const profile = join(home, '.boss-cli', '.cache', 'browser-data');
  const args = read(join(first.cwd, 'args.json'));
  assert.ok(args.includes('--user-data-dir=' + profile));
  assert.ok(args.includes('--remote-debugging-port=53470'));
  blocked(await start('reload', { port: '65536' }));
  blocked(await start('login', { profile }));
  assert.equal((await first.finish()).code, 0);
});

test('根不可写时零浏览器操作，帮助、缓存 JD 和参数错误不依赖锁', async t => {
  const { start, home, root } = fixture(t);
  const denied = await start('login', { denyLock: true });
  blocked(denied);
  assert.match(denied.output, /EACCES/);
  writeFileSync(root, 'occupied');
  for (const command of ['reload', 'login', 'shutdown']) blocked(await start(command));
  const jd = join(home, '.boss-cli', 'jd');
  mkdirSync(jd, { recursive: true });
  writeFileSync(join(jd, 'fixture.md'), 'fixture-cache');
  for (const [command, expected, status] of [['help', /用法与说明/, 0], ['jd fixture', /fixture-cache/, 0],
    ['greet --index 2 --dry-run', /需要原 --index 和 --snapshot-ref/, 1]]) {
    const result = await start(command);
    assert.equal(result.code, status, result.output);
    assert.match(result.output, expected);
    assert.deepEqual(result.count, zero);
  }
  assert.equal(readFileSync(root, 'utf8'), 'occupied');
});

test('异常退出保留锁，未知 owner、旧版锁都须人工核对', async t => {
  const { start, home, root } = fixture(t);
  const first = await start('reload', { hold: 'reload' });
  assert.ok((await first.crash()).signal);
  const locks = readdirSync(root).filter(file => file.endsWith('.lock'));
  assert.equal(locks.length, 2);
  for (const lock of locks) {
    assert.match(lock, /^boss-(port|profile)-[a-f0-9]{64}\.lock$/);
    const files = readdirSync(join(root, lock));
    assert.equal(files.length, 1);
    assert.match(files[0], /^[\da-f-]{36}\.owner$/);
    assert.equal(read(join(root, lock, files[0])).pid, first.pid);
  }
  blocked(await start('login'));
  const corrupt = join(root, locks[0], readdirSync(join(root, locks[0]))[0]);
  writeFileSync(corrupt, 'unknown');
  blocked(await start('reload'));
  assert.equal(readFileSync(corrupt, 'utf8'), 'unknown');
  const legacy = join(home, '.boss-cli', '.cache', 'session.lock');
  writeFileSync(legacy, '{"pid":-1}');
  blocked(await start('shutdown', { port: '3', profile: 'other' }));
  assert.equal(readFileSync(legacy, 'utf8'), '{"pid":-1}');
});

test('旧进程迟到释放不能删除重建的同名锁或新提示', async t => {
  const { start, root, busy, home } = fixture(t);
  const first = await start('reload', { hold: 'detach' });
  const dirs = readdirSync(root).filter(file => file.endsWith('.lock'));
  assert.equal(dirs.length, 2);
  for (const dir of dirs) renameSync(join(root, dir), join(home, dir));
  const next = await start('login', { hold: 'detach' });
  const owners = dirs.map(dir => readdirSync(join(root, dir)));
  const stale = await first.finish();
  assert.equal(stale.code, 1);
  assert.match(stale.output, /无法释放浏览器锁/);
  assert.equal(read(busy).pid, next.pid);
  assert.deepEqual(dirs.map(dir => readdirSync(join(root, dir))), owners);
  blocked(await start('shutdown'));
  assert.equal((await next.finish()).code, 0);
  assert.deepEqual(readdirSync(root), []);
});

test('交互命令持锁到断开，原三字段提示不阻塞，外部更新不被旧释放删除', async t => {
  const { start, busy, root } = fixture(t);
  mkdirSync(root);
  const legacy = { pid: 321, command: 'boss list', startedAt: 123 };
  writeFileSync(busy, JSON.stringify(legacy));
  const first = await start('reload', { hold: 'detach', interactive: true });
  assert.equal(read(busy).command, 'boss reload');
  blocked(await start('shutdown'));
  writeFileSync(busy, JSON.stringify(legacy));
  const result = await first.finish();
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(read(busy), legacy);
  assert.deepEqual(readdirSync(root), ['boss.busy.json']);
});

test('业务 EEXIST 与断开失败同时可见，无重复进入或遗留锁', async t => {
  const { start, root } = fixture(t);
  const result = await start('reload', { fail: true });
  assert.equal(result.code, 1);
  assert.match(result.output, /fixture reload error/);
  assert.match(result.output, /fixture detach error/);
  assert.deepEqual(result.count, { probe: 1, launch: 1, connect: 1, detach: 1 });
  assert.deepEqual(readdirSync(root), []);
});
for (const ownerFault of ['port', 'profile', 'hint']) {
  for (const partial of [false, true]) {
    test('F1 ' + ownerFault + ' owner ' + (partial ? '部分写入' : '创建') + '失败仅回滚本次锁', async t => {
      const { start, root, home } = fixture(t);
      const result = await start('reload', { ownerFault, partial });
      blocked(result);
      assert.match(result.output, /ENOSPC owner fixture/);
      assert.deepEqual(readdirSync(root), []);
      const next = await start('reload', ownerFault === 'hint' ? { port: '2', profile: join(home, 'other') } : {});
      assert.equal(next.code, 0, next.output);
      assert.equal(next.count.connect, 1);
    });
  }
}

test('F1 owner 创建时目录被替换，未知空目录保持冻结', async t => {
  const { start, root, home } = fixture(t);
  const result = await start('reload', { ownerFault: 'profile', replace: true });
  blocked(result);
  assert.match(result.output, /ENOSPC owner fixture/);
  const [lock] = readdirSync(root);
  assert.match(lock, /^boss-profile-/);
  assert.deepEqual(readdirSync(join(root, lock)), []);
  assert.deepEqual(readdirSync(join(home, 'moved')), []);
  blocked(await start('reload'));
  assert.deepEqual(readdirSync(root), [lock]);
});

if (process.platform === 'win32') {
  test('F3 Windows 每段尾点或空格在首次探测前处理，含尚未创建的数据目录', async t => {
    const { start, home, profile } = fixture(t);
    const first = await start('reload', { hold: 'reload' });
    for (const alias of [profile + '.', join(home, 'fiction-private.', 'data'),
      join(home, 'fiction-private ', 'data'), join(home, 'new. ', 'nested'), profile + ' ']) {
      const result = await start('reload', { port: '2', profile: alias });
      assert.deepEqual(result.count, zero, JSON.stringify({ alias, result }));
      assert.equal(result.code, 1);
      assert.match(result.output, /目录|锁/);
    }
    mkdirSync(profile, { recursive: true });
    const existing = await start('reload', { port: '2', profile: profile + '.' });
    assert.deepEqual(existing.count, zero);
    assert.equal(existing.code, 1);
    const normal = await start('reload', { port: '2', profile: join(home, 'normal. v2', 'new folder') });
    assert.equal(normal.code, 0, normal.output);
    assert.equal((await first.finish()).code, 0);
  });
}

test('F3 login 探测时切换数据目录，不能启动未持锁的实例', async t => {
  const { start, home } = fixture(t);
  const result = await start('login', { switchProfile: join(home, 'changed') });
  assert.equal(result.count.probe, 1, JSON.stringify(result));
  assert.equal(result.count.launch, 0);
  assert.equal(result.count.connect, 0);
  assert.equal(result.code, 1);
  assert.match(result.output, /目录.*变/);
});

test('F3 断开失败且仍连接时保留占用和资源锁，阻止另一进程进入', async t => {
  const { start, root, busy } = fixture(t);
  const result = await start('reload', { stillConnected: true });
  assert.equal(result.code, 1);
  assert.match(result.output, /fixture detach error/);
  assert.equal(readdirSync(root).filter(f => f.endsWith('.lock')).length, 2);
  assert.equal(read(busy).command, 'boss reload');
  blocked(await start('shutdown'));
});
test('F3 shutdown 关闭失败且仍连接时不放开资源', async t => {
  const { start, root, busy } = fixture(t);
  assert.equal((await start('reload')).code, 0);
  const result = await start('shutdown', { stillConnected: true });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /fixture close error/);
  assert.equal(read(busy).command, 'boss shutdown');
  assert.equal(readdirSync(root).filter(f => f.endsWith('.lock')).length, 2);
  blocked(await start('login'));
});

test('F1 独立实例写提示锁失败不改变原提示，恢复后可再进入', async t => {
  const { start, home, busy, root } = fixture(t);
  const first = await start('reload', { hold: 'reload' });
  const hint = read(busy);
  const files = readdirSync(root);
  const other = { port: '2', profile: join(home, 'other') };
  const result = await start('login', { ...other, ownerFault: 'hint', partial: true });
  blocked(result);
  assert.deepEqual(read(busy), hint);
  assert.deepEqual(readdirSync(root), files);
  assert.equal((await start('login', other)).code, 0);
  assert.deepEqual(read(busy), hint);
  assert.equal((await first.finish()).code, 0);
  assert.deepEqual(readdirSync(root), []);
});

function external(home, profile, headless = false) {
  const ws = 'ws://127.0.0.1:1/devtools/browser/' + randomUUID();
  writeFileSync(join(home, 'fake-browser-1.json'), JSON.stringify({ profile, ws, headless }));
}

function refused(result) {
  assert.equal(result.code, 1, JSON.stringify(result));
  assert.equal(result.count.launch, 0);
  assert.equal(result.count.connect, 0);
  assert.deepEqual(result.actions, []);
  assert.match(result.output, /手动退出/);
}

for (const [command, hold] of [['reload', 'reload'], ['login', 'close'], ['shutdown', 'close']]) {
  test('R2 已管理常驻实例跨进程换目录拒绝 ' + command, async t => {
    const { start, home, profile, root } = fixture(t);
    const other = join(home, 'other');
    const launch = await start('reload', { headless: command === 'login' });
    assert.equal(launch.code, 0, launch.output);
    const actual = read(join(home, 'fake-browser-1.json'));
    assert.equal(actual.profile, profile);
    const result = await start(command, { profile: other, hold, mayRefuse: true });
    if (result.finish) {
      const sameProfile = await start('reload', { port: '2' });
      const independent = await start('reload', { port: '3', profile: other });
      assert.fail(JSON.stringify({ wrong: await result.finish(), sameProfile, independent }));
    }
    refused(result);
    assert.deepEqual(read(join(home, 'fake-browser-1.json')), actual);
    assert.deepEqual(readdirSync(root), []);
    const next = await start('reload', { port: '3', profile: other });
    assert.equal(next.code, 0, next.output);
  });
}

test('R2 同进程交互 detach 后换目录不会接管常驻实例', async t => {
  const { start, home, profile } = fixture(t);
  const first = await start('reload', { hold: 'detach', interactive: true, next: ['reload'], afterDetach: join(home, 'next') });
  blocked(await start('shutdown'));
  const result = await first.finish();
  assert.equal(result.count.connect, 1, JSON.stringify(result));
  assert.equal(result.count.launch, 1);
  assert.deepEqual(result.actions.map(e => e.action), ['connect', 'reload', 'detach']);
  assert.ok(result.actions.every(e => e.profile === profile));
  assert.match(result.output, /手动退出/);
});

test('R2 外部或旧版未登记实例不连接、不操作、不关闭', async t => {
  const { start, home, profile } = fixture(t);
  external(home, profile, true);
  const result = await start('reload', { profile: join(home, 'other'), hold: 'reload', mayRefuse: true });
  if (result.finish) {
    const sameProfile = await start('reload', { port: '2' });
    assert.fail(JSON.stringify({ wrong: await result.finish(), sameProfile }));
  }
  refused(result);
  for (const command of ['login', 'shutdown', 'reload']) refused(await start(command));
});

test('R2 同端口换实例，旧记录不授权连接或关闭', async t => {
  const { start, home, profile } = fixture(t);
  assert.equal((await start('login')).code, 0);
  external(home, profile, true);
  for (const command of ['shutdown', 'login', 'reload']) refused(await start(command));
});

test('R2 正常复用、独立实例、关闭和重新启动均持锁到清理结束', async t => {
  const { start, home, profile, root } = fixture(t);
  assert.equal((await start('reload')).code, 0);
  const first = await start('reload', { hold: 'reload', profile: '../fiction-private/./data' });
  assert.equal(first.count.launch, 0);
  blocked(await start('reload', { port: '2' }));
  const other = await start('reload', { port: '2', profile: join(home, 'independent'), hold: 'detach' });
  assert.equal((await first.finish()).code, 0);
  assert.equal((await other.finish()).code, 0);
  const login = await start('login', { hold: 'detach' });
  blocked(await start('shutdown', { profile: join(home, 'unused') }));
  const opened = await login.finish();
  assert.equal(opened.count.launch, 0);
  assert.deepEqual(opened.actions.map(e => e.action), ['connect', 'goto', 'detach']);
  const shutdown = await start('shutdown', { hold: 'close' });
  blocked(await start('login', { port: '3' }));
  const closed = await shutdown.finish();
  assert.equal(closed.code, 0, closed.output);
  assert.deepEqual(closed.actions, [{ action: 'connect', profile }, { action: 'close', profile }]);
  assert.deepEqual(readdirSync(root), []);
  const restarted = await start('reload', { profile: join(home, 'new') });
  assert.equal(restarted.code, 0, restarted.output);
  assert.equal(restarted.count.launch, 1);
});

test('R2 登记仅存摘要，关闭前端口换实例须拒绝，手动退出后可以启动', async t => {
  const { start, home, profile } = fixture(t);
  assert.equal((await start('reload')).code, 0);
  const cache = join(home, '.boss-cli', '.cache');
  const records = readdirSync(cache).filter(name => name.startsWith('boss-browser-'));
  assert.equal(records.length, 1);
  assert.match(records[0], /^boss-browser-[a-f0-9]{64}\.sha256$/);
  const file = join(cache, records[0]);
  const before = readFileSync(file, 'utf8');
  assert.match(before, /^[a-f0-9]{64}$/);
  const first = await start('shutdown', { hold: 'recheck' });
  blocked(await start('reload', { port: '2' }));
  external(home, profile);
  refused(await first.finish());
  assert.equal(readFileSync(file, 'utf8'), before);
  rmSync(join(home, 'fake-browser-1.json'));
  const next = await start('reload');
  assert.equal(next.code, 0, next.output);
  assert.equal(next.count.launch, 1);
  assert.notEqual(readFileSync(file, 'utf8'), before);
  assert.equal((await start('shutdown')).code, 0);
  assert.equal(existsSync(file), false);
});

test('R2 已验证的无头实例允许登录切换，异常探测不能视为空端口', async t => {
  const { start, home } = fixture(t);
  assert.equal((await start('reload', { headless: true })).code, 0);
  const login = await start('login', { hold: 'close' });
  blocked(await start('reload', { port: '2' }));
  const result = await login.finish();
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(result.actions.map(e => e.action), ['connect', 'close', 'connect', 'goto', 'detach']);
  assert.equal(read(join(home, 'fake-browser-1.json')).headless, false);
  for (const probeFault of ['http', 'timeout']) refused(await start('reload', { probeFault }));
});

if (process.platform === 'win32') {
  test('R2 WMI 核对监听进程与端点，失配不连接、不重复启动或登记', async t => {
    const { start, home } = fixture(t);
    for (const [i, wmi] of ['other', 'replaced', 'denied', 'match'].entries()) {
      const config = { wmi, exited: wmi !== 'match', port: String(i + 1), profile: join(home, wmi) };
      const result = await start('reload', config);
      assert.equal(result.count.launch, 1, result.output);
      if (wmi === 'match') {
        assert.equal(result.code, 0, result.output);
        assert.equal(result.count.connect, 1);
        const next = await start('login', config);
        assert.equal(next.code, 0, next.output);
        assert.equal(next.count.launch, 0);
      } else {
        assert.equal(result.code, 1, result.output);
        assert.match(result.output, /手动退出/);
        assert.equal(result.count.connect, 0);
        refused(await start('shutdown', config));
      }
    }
  });
}

function registrations(home) {
  return readdirSync(join(home, '.boss-cli', '.cache')).filter(name => name.startsWith('boss-browser-'));
}

const unresolved = [
  ['spawn 终止返回 false', { launchFault: 'ready', kill: 'false' }, /未能终止/],
  ['spawn 终止抛错', { launchFault: 'ready', kill: 'throw' }, /fixture kill EPERM/],
  ['spawn 已发信号未退出', { launchFault: 'ready', kill: 'pending' }, /fixture readiness failed/],
  ['spawn 登记失败且关闭超时', { launchFault: 'register', closeHangs: true, kill: 'pending' }, /等待关闭浏览器超时/],
  ['spawn 连接失败', { launchFault: 'connect', kill: 'false' }, /fixture connect failed/],
];
if (process.platform === 'win32') unresolved.push(
  ['WMI 创建结果不明', { wmi: 'unknown' }, /fixture WMI creation timeout/],
  ['WMI 返回无效 PID', { wmi: 'invalid' }, /有效 PID/],
  ['WMI 端口未就绪超时', { wmi: 'silent' }, /就绪超时/],
  ['WMI 启动期 HTTP 503', { wmi: 'match', launchFault: 'http' }, /HTTP 503/],
  ['WMI 监听查询失败', { wmi: 'denied' }, /fixture WMI query denied/],
  ['WMI 监听归属不同', { wmi: 'other' }, /手动退出/],
  ['WMI 查询存活状态失败', { wmi: 'silent', queryDenied: true }, /fixture PID query EPERM/],
  ['WMI 登记失败', { wmi: 'match', launchFault: 'register' }, /fixture registration failed/],
  ['WMI 连接失败', { wmi: 'match', launchFault: 'connect' }, /fixture connect failed/],
);

function assertLaunchTiming(result, options) {
  const { wmi, queryDenied, closeHangs, launchFault } = options;
  const events = [];
  let elapsed = 0;
  if (wmi === 'unknown' || wmi === 'invalid') {
    assert.deepEqual(result.timing, { events, elapsed });
    return;
  }
  if (queryDenied) {
    assert.deepEqual(result.timing, { events: ['probe', 'check', 'check'], elapsed });
    return;
  }
  if (wmi === 'silent') {
    assert.match(result.output, /就绪超时（30000ms/);
    assert.equal(result.count.probe, 101);
    for (let i = 0; i < 100; i++) events.push('probe', 'check', 300);
    elapsed += 30000;
  }
  if (launchFault === 'register') events.push('close');
  if (closeHangs) {
    events.push(2000);
    elapsed += 2000;
  }
  if (!wmi) events.push('kill');
  for (let i = 0; i < 60; i++) events.push('check', 50);
  events.push('check');
  assert.match(result.output, /等待浏览器进程退出超时/);
  assert.deepEqual(result.timing, { events, elapsed: elapsed + 3000 });
}

for (const [scenario, options, error] of unresolved) {
  test('R3 未确认退出冻结 ' + scenario, async t => {
    const { start, root, home, busy } = fixture(t);
    const result = await start('reload', { ...options, timed: true });
    const files = readdirSync(root);
    const saved = registrations(home);
    const contender = await start('reload', { port: '2' });
    assert.deepEqual({ locks: files.filter(f => f.endsWith('.lock')).length, saved, contender: contender.count },
      { locks: 2, saved: [], contender: zero }, JSON.stringify({ result, files, saved, contender }));
    assert.equal(result.code, 1, result.output);
    assert.equal(result.count.launch, 1);
    assert.match(result.output, error);
    assert.match(result.output, /未确认.*退出/);
    assertLaunchTiming(result, options);
    assert.equal(read(busy).command, 'boss reload');
    blocked(contender);
    blocked(await start('shutdown', { profile: join(home, 'other') }));
  });
}

test('R3 发信号到实际退出之间仍持锁，退出后可恢复', async t => {
  const { start, root, busy } = fixture(t);
  const first = await start('reload', { launchFault: 'ready', hold: 'kill' });
  const contender = await start('reload');
  const result = await first.finish();
  blocked(contender);
  assert.equal(result.code, 1);
  assert.match(result.output, /fixture readiness failed/);
  assert.equal(existsSync(busy), false);
  assert.deepEqual(readdirSync(root), []);
  const next = await start('reload');
  assert.equal(next.code, 0, next.output);
  assert.equal(next.count.launch, 1);
});

test('R3 连接失败不能发布或撤销其他登记，交互重入和后续 CLI 均停手', async t => {
  const { start, root, home, busy } = fixture(t);
  assert.equal((await start('reload')).code, 0);
  const record = join(home, '.boss-cli', '.cache', registrations(home)[0]);
  const prior = readFileSync(record, 'utf8');
  rmSync(join(home, 'fake-browser-1.json'));
  const options = { interactive: true, next: ['login'], launchFault: 'connect', kill: 'false', timed: true };
  const result = await start('reload', options);
  assert.equal(readFileSync(record, 'utf8'), prior);
  assert.equal(result.count.launch, 1);
  assert.equal(result.count.probe, 1);
  assert.equal(result.count.connect, 1);
  assert.equal(result.code, 1);
  assert.match(result.output, /fixture connect failed/);
  assert.match(result.output, /上次启动/);
  assertLaunchTiming(result, options);
  const hint = read(busy);
  blocked(await start('reload'));
  const other = await start('reload', { port: '2', profile: join(home, 'other') });
  assert.equal(other.code, 0, other.output);
  assert.deepEqual(read(busy), hint);
  assert.equal(readdirSync(root).filter(f => f.endsWith('.lock')).length, 2);
});

if (process.platform === 'win32') {
  test('R3 WMI 等到本次进程退出才释放，随后正常重入', async t => {
    const { start, root } = fixture(t);
    const first = await start('reload', { wmi: 'match', launchFault: 'http', hold: 'wmi-exit' });
    blocked(await start('login', { port: '2' }));
    const result = await first.finish();
    assert.equal(result.code, 1);
    assert.match(result.output, /HTTP 503/);
    assert.deepEqual(readdirSync(root), []);
    assert.equal((await start('reload')).code, 0);
  });
}

test('R3 启动前失败和登记失败后已确认退出均可安全重入', async t => {
  const { start, home, root } = fixture(t);
  const cases = [{ launchFault: 'before' }, { launchFault: 'register' }, { launchFault: 'connect' }];
  if (process.platform === 'win32') cases.push({ wmi: 'match', launchFault: 'register', exitOnClose: true });
  for (const config of cases) {
    const result = await start('reload', config);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /fixture not started|fixture registration failed|fixture connect failed/);
    if (config.launchFault === 'register') assert.deepEqual(result.actions.map(e => e.action), ['connect', 'close']);
    assert.deepEqual(registrations(home), []);
    assert.deepEqual(readdirSync(root), []);
    const next = await start('reload');
    assert.equal(next.code, 0, next.output);
    assert.equal(next.count.launch, 1);
    assert.equal((await start('shutdown')).code, 0);
  }
});

if (process.platform === 'win32') {
  test('R3 WMI 明确拒绝创建时保留既有告警和一次普通启动', async t => {
    const { start } = fixture(t);
    const result = await start('reload', { wmi: 'rejected' });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /已退回普通启动方式/);
    assert.equal(result.count.launch, 1);
    assert.equal(result.count.connect, 1);
  });
}
