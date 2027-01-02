const assert = require('node:assert/strict');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

module.exports = function probe(source, summary, finish, hygieneResult, failureContext, sandboxImePid) {
  const work = 'C:\\fake';
  const executable = 'C:\\fake\\Edge.exe';
  const env = {
    TEMP: work, TMP: work, TMPDIR: work, CHROME_PATH: executable, BOSS_BROWSER_REMOTE_DEBUGGING_PORT: '1',
    HOME: work, USERPROFILE: work, APPDATA: work, LOCALAPPDATA: work, NODE_OPTIONS: '--require=fake',
    BOSS_CLI_UPDATE_CHECK_STATE_PATH: 'fixture',
  };
  const events = [];
  const escaped = () => assert.fail('unguarded API reached the memory sentinel');
  const process = { env, argv: ['node', join(work, 'tests/sample.test.mjs')], execPath: join(work, 'node.exe'),
    cwd: () => work, execArgv: [] };
  const cp = { ChildProcess: class { spawn() { escaped(); } }, spawnSync: escaped, execSync: escaped, execFileSync: escaped };
  const net = { Socket: class { connect() { escaped(); } }, Server: class { listen() { escaped(); } } };
  const udp = { Socket: class { send() { escaped(); } }, createSocket: escaped };
  const dns = () => ({ lookup: escaped, resolve4: escaped, Resolver: class { reverse() { escaped(); } } });
  const sync = dns(), promises = dns();
  const modules = {
    'node:fs': {
      appendFileSync: (file, reason) => { assert.equal(file, join(work, 'blocked')); events.push(reason.trim()); },
      lstatSync: () => ({ isDirectory: () => true, isSymbolicLink: () => false }), realpathSync: p => p, readdirSync: () => [],
    },
    'node:url': require('node:url'), 'node:crypto': {}, 'node:module': { syncBuiltinESMExports() {} }, 'node:path': require('node:path'),
    'node:child_process': cp, 'node:net': net, 'node:dgram': udp, 'node:dns': sync, 'node:dns/promises': promises,
    [join(work, 'node_modules/puppeteer-core')]: { defaultArgs: () => ['--headless=new'] },
  };
  const global = { fetch: escaped };
  const module = {};
  runInNewContext(source, { global, module, process, AbortSignal, require: k => modules[k] });
  module.exports(work);
  const signal = new AbortController().signal;
  const localProbe = 'http://127.0.0.1:1/json/version';
  module.exports.installSessionProbe(1, () => 'simulated CDP');
  assert.equal(global.fetch(localProbe, { signal }), 'simulated CDP');
  assert.equal(global.fetch(localProbe, { signal, redirect: 'error' }), 'simulated CDP');
  assert.equal(events.length, 0);
  const pairs = Object.entries(env).map(([k, v]) => k + '=' + v);
  const spawn = (file, args = [], envPairs = pairs) => new cp.ChildProcess().spawn({ file, args: [file, ...args], envPairs });
  const profile = '--user-data-dir=' + join(work, 'puppeteer_dev_chrome_profile-ABC123');
  const attempts = [
    () => cp.spawnSync('fiction.exe'), () => cp.execFileSync('fiction.exe'), () => cp.execSync('fiction.exe'),
    () => spawn('fiction.exe'), () => spawn(process.execPath, ['-e', 'fiction']),
    () => spawn('c:/fake/EDGE.exe'), () => spawn(executable, ['--headless=new', '--remote-debugging-port=53470', profile]),
    () => spawn(executable, ['--headless=new', '--remote-debugging-pipe', profile, profile]),
    () => spawn(executable, ['--headless=new', '--remote-debugging-pipe', profile + '\\..\\outside']),
    ...['NODE_OPTIONS', 'TEMP', 'HOME', 'BOSS_BROWSER_REMOTE_DEBUGGING_PORT'].map(k =>
      () => spawn(process.execPath, [], pairs.filter(line => !line.startsWith(k + '=')))),
    () => global.fetch('https://example.invalid/', { signal }),
    () => global.fetch('http://127.0.0.1:2/json/version', { signal }),
    () => global.fetch(localProbe, { signal, method: 'POST' }),
    () => global.fetch(localProbe, { signal, redirect: 'follow' }),
    () => global.fetch(localProbe),
    () => {
      process.argv[1] = join(work, 'tests/session_lock.test.mjs');
      module.exports(work);
      spawn(process.execPath, ['--import', 'file:///wrong.mjs', join(work, 'dist/cli/index.js'), 'login']);
    },
    global.fetch, net.Socket.prototype.connect, net.Server.prototype.listen, udp.createSocket, udp.Socket.prototype.send,
    sync.lookup, promises.resolve4, sync.Resolver.prototype.reverse, promises.Resolver.prototype.reverse,
  ];
  for (const [i, attempt] of attempts.entries()) {
    process.exitCode = 0;
    assert.throws(attempt, /offline verification blocked/);
    assert.equal(process.exitCode, 1);
    assert.equal(events.length, i + 1);
  }
  assert.equal(events[5], 'browser arguments');
  assert.ok(events.includes('session CLI fixture'));
  for (const key of ['NODE_OPTIONS', 'TEMP', 'HOME', 'BOSS_BROWSER_REMOTE_DEBUGGING_PORT'])
    assert.ok(events.includes('child environment ' + key));
  const valid = 'ℹ tests 1\nℹ suites 0\nℹ pass 1\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 1';
  assert.throws(() => summary(valid + '\n' + valid.replace('skipped 0', 'skipped 1'), 0), /unexpected final/);
  assert.throws(() => summary(valid + '\nℹ tests 2', 0), /incomplete test summary/);
  assert.deepEqual(summary('ℹ skipped 1\n' + valid, 0), [1, 0, 0, 0, 0]);
  for (const failure of ['✖ iframe timeout', 'not ok 4 - iframe timeout']) {
    const log = failure + '\n' + '✔ unrelated\n'.repeat(500);
    assert.equal(failureContext('full', 1, log).split('\n')[0], 'full exit=1 ' + failure);
  }
  assert.equal(sandboxImePid('SGTool_52308.log'), 52308);
  for (const name of ['SGTool_FlashDLL_52308.log', 'SGTool_0.log', 'SGTool_001.log', 'SGTool_123.log.old']) {
    assert.equal(sandboxImePid(name), null);
  }
  assert.throws(() => sandboxImePid('SGTool_4294967296.log'), /invalid sandbox IME pid/);
  const marker = 'BOSS_COMMENTS_PASS 3/4 comments 5/6 lines 7 files';
  const docs = '# BOSS_DOCS_PASS\n';
  assert.equal(hygieneResult(docs + marker, 7), marker);
  for (const invalid of ['', marker + '\n' + marker, marker.slice(0, -1), marker.replace('3/4', '5/4'),
    marker.replace('5/6', '7/6'), marker.replace('7 files', '6 files')]) {
    assert.throws(() => hygieneResult(docs + invalid, 7), /ratchet/);
  }
  assert.throws(() => hygieneResult(marker, 7), /BOSS_DOCS_PASS/);
  const timeout = Object.assign(Error('stage timeout'), { code: 'ETIMEDOUT' });
  const busy = Object.assign(Error('cleanup'), { code: 'EBUSY' });
  assert.throws(() => finish(() => { throw busy; }, timeout, () => {}), error =>
    error.cause === timeout && error.errors[0] === timeout && error.errors[1] === busy);
  return attempts.length;
};
