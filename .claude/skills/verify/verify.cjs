const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { basename, dirname, join, sep, parse, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const read = (file) => fs.readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));
const archives = 'docs/research/boss-online-js';
const cli = 'dist/cli/index.js';
const funding = 'tests/search_pool_funding.test.mjs';

function input(root, file) {
  let path = root;
  for (const part of file.split(/[\\/]/)) {
    assert.ok(
      part && part !== '..' && !part.includes(':'),
      'invalid input: ' + file,
    );
    path = join(path, part);
    const stat = fs.lstatSync(path);
    assert.ok(
      !stat.isSymbolicLink() &&
        (stat.isDirectory() || (stat.isFile() && stat.nlink === 1)),
      'linked or non-regular input: ' + file,
    );
  }
  return path;
}

function stage(root, work, file, filter) {
  const src = input(root, file);
  if (fs.statSync(src).isDirectory()) {
    for (const name of fs.readdirSync(src))
      stage(root, work, join(file, name), filter);
  } else if (!filter || filter.test(file)) {
    const dest = join(work, file);
    fs.mkdirSync(dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  }
}

function checkConfig(config) {
  assert.deepEqual(
    Object.keys(config).sort(),
    ['compilerOptions', 'exclude', 'include'],
    'review tsconfig inputs',
  );
  assert.deepEqual(config.include, ['src/**/*']);
  assert.deepEqual(config.exclude, ['node_modules', 'dist']);
  const c = config.compilerOptions;
  assert.ok(
    c.strict && !c.allowJs && !c.noCheck && c.rootDir === './src',
    'review compiler input scope',
  );
  assert.ok(
    c.outDir === './dist' &&
      ![
        'out',
        'outFile',
        'declarationDir',
        'tsBuildInfoFile',
        'generateTrace',
        'generateCpuProfile',
      ].some((key) => key in c),
    'unsafe compiler output',
  );
}

function profile(home) {
  const APPDATA = join(home, 'AppData', 'Roaming');
  const LOCALAPPDATA = join(home, 'AppData', 'Local');
  for (const dir of [APPDATA, LOCALAPPDATA])
    fs.mkdirSync(dir, { recursive: true });
  return { HOME: home, USERPROFILE: home, APPDATA, LOCALAPPDATA };
}

function local(file) {
  const path = resolve(file);
  assert.doesNotMatch(path, /OneDrive|^\\\\/i);
  const { root } = parse(path);
  input(root, path.slice(root.length));
  const real = fs.realpathSync(path);
  assert.doesNotMatch(real, /OneDrive|^\\\\/i);
  return real;
}

function summary(stdout, expected) {
  const lines = stdout.trimEnd().split(/\r?\n/);
  const last = lines.findLastIndex((l) =>
    /^[#ℹ] (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) /.test(
      l,
    ),
  );
  assert.ok(
    last >= 7 && /^[#ℹ] duration_ms \d+(\.\d+)?$/.test(lines[last]),
    'incomplete test summary',
  );
  const counts = [
    'tests',
    'suites',
    'pass',
    'fail',
    'cancelled',
    'skipped',
    'todo',
  ].map((key, i) => {
    const match = lines[last - 7 + i].match(
      new RegExp('^[#ℹ] ' + key + ' (\\d+)$'),
    );
    assert.ok(match, 'missing final count: ' + key);
    return Number(match[1]);
  });
  const [tests, , pass, fail, cancelled, skipped, todo] = counts;
  assert.deepEqual(
    [fail, cancelled, skipped, todo],
    [expected, 0, 0, 0],
    'unexpected final test counts',
  );
  assert.ok(
    tests === pass + fail && (expected ? pass === 0 : pass > 0),
    'inconsistent total',
  );
  return counts.slice(2);
}

function sandboxImePid(name) {
  const match = /^SGTool_([1-9]\d*)\.log$/.exec(name);
  if (!match) return null;
  const pid = Number(match[1]);
  assert.ok(
    Number.isSafeInteger(pid) && pid <= 0xffffffff,
    'invalid sandbox IME pid',
  );
  return pid;
}

function failureContext(label, status, out) {
  const failures = out
    .split(/\r?\n/)
    .filter((line) => /^(?:✖ |not ok )/.test(line));
  return (
    label +
    ' exit=' +
    status +
    ' ' +
    failures.join(' | ') +
    '\n' +
    out.slice(-2500)
  );
}

function hygieneResult(stdout, expectedFiles) {
  assert.match(stdout, /^(?:# )?BOSS_DOCS_PASS\r?$/m);
  const markers = stdout
    .split(/\r?\n/)
    .filter((line) => line.startsWith('BOSS_COMMENTS_PASS'));
  assert.equal(markers.length, 1, 'missing or repeated comment ratchet result');
  const match = markers[0].match(
    /^BOSS_COMMENTS_PASS (\d+)\/(\d+) comments (\d+)\/(\d+) lines ([1-9]\d*) files$/,
  );
  assert.ok(
    match &&
      +match[1] <= +match[2] &&
      +match[3] <= +match[4] &&
      +match[5] === expectedFiles,
    'invalid comment ratchet result or source coverage',
  );
  return markers[0];
}

function finish(cleanup, primary, record) {
  try {
    cleanup();
  } catch (error) {
    record('cleanup failed ' + (error.code || error.name));
    if (!primary) throw error;
    throw new AggregateError(
      [primary, error],
      'verification and cleanup failed',
      { cause: primary },
    );
  }
}

function compareDist(repo, work, record) {
  const files = (root) =>
    fs.existsSync(join(root, 'dist'))
      ? fs.globSync('**/*.{js,mjs,cjs}', { cwd: input(root, 'dist') })
      : [];
  const source = files(work),
    tracked = files(repo);
  assert.ok(source.length);
  const code = (root, file) =>
    read(input(root, join('dist', file))).replaceAll('\r\n', '\n');
  const drift = [...new Set([...source, ...tracked])].filter(
    (file) =>
      !source.includes(file) ||
      !tracked.includes(file) ||
      code(work, file) !== code(repo, file),
  );
  record(
    drift.length
      ? 'WARN repository dist differs from fresh build: ' + drift.join(', ')
      : 'repository dist matches fresh build (' + source.length + ' JS files)',
  );
}

function guard() {
  const { TEMP, BOSS_BROWSER_REMOTE_DEBUGGING_PORT } = process.env;
  assert.equal(BOSS_BROWSER_REMOTE_DEBUGGING_PORT, '1');
  assert.equal(dirname(os.homedir()), TEMP);
  const home = process.argv[1]?.endsWith('.test.mjs')
    ? join(TEMP, 'test-' + process.pid)
    : os.homedir();
  Object.assign(process.env, profile(home));
  require('./guard.cjs')(home);
}

function main() {
  const [
    ,
    ,
    mode,
    modules = 'node_modules',
    browser = join(
      process.env['ProgramFiles(x86)'],
      'Microsoft/Edge/Application/msedge.exe',
    ),
  ] = process.argv;
  assert.ok(
    ['doctor', 'run'].includes(mode),
    'use doctor|run [node_modules] [browser.exe]',
  );
  const [major, minor] = process.versions.node.split('.').map(Number);
  assert.ok(
    process.platform === 'win32' &&
      (major === 24 || (major === 22 && minor >= 22)),
    'requires Windows Node 22.22+ or 24',
  );
  const repo = local('.');
  const deps = local(modules);
  const chrome = local(browser);
  const temp = local(os.tmpdir());
  const snapshots = fs
    .readdirSync(input(repo, archives))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .map((d) => join(archives, d))
    .filter((d) => fs.readdirSync(input(repo, d)).includes('manifest.json'));
  assert.ok(snapshots.length, 'missing archive');
  const bin = dirname(process.execPath);
  const npm = join(bin, 'node_modules/npm/bin/npm-cli.js');
  const { name, version, scripts } = json(input(repo, 'package.json'));
  const config = json(input(repo, 'tsconfig.json'));
  checkConfig(config);
  assert.equal(name, '@viyzhu/boss-cli-fork');
  assert.deepEqual(
    [scripts.build, scripts.test],
    [
      'tsc',
      'npm run build && node scripts/check-comments.mjs && node --test tests/*.test.mjs',
    ],
  );
  assert.ok(
    !Object.keys(scripts).some((key) => /^(pre|post)(test|build)$/.test(key)),
    'review npm hooks',
  );
  const lock = json(input(repo, 'package-lock.json')).packages;
  for (const key of ['typescript', 'puppeteer-core', 'dotenv', '@types/node']) {
    assert.equal(
      json(join(deps, key, 'package.json')).version,
      lock['node_modules/' + key].version,
      key,
    );
  }
  for (const file of [
    npm,
    join(deps, '.bin/tsc.cmd'),
    chrome,
    ...snapshots.map((d) => input(repo, join(d, 'manifest.json'))),
    input(repo, funding),
  ]) {
    assert.ok(fs.statSync(file).isFile(), file);
  }
  const doctor = [
    name,
    version,
    process.version,
    'npm',
    json(join(bin, 'node_modules/npm/package.json')).version,
    'tsc',
    lock['node_modules/typescript'].version,
    basename(chrome),
    'pipe',
  ].join(' ');
  if (mode === 'doctor') return console.log(doctor);

  const root = fs.mkdtempSync(join(temp, 'boss-verify-'));
  const work = join(root, 'scratch');
  const home = join(work, 'home');
  const link = join(work, 'node_modules');
  const state = join(home, 'version.json');
  const report = join(root, 'report.txt');
  const record = (line) => {
    console.log(line);
    fs.appendFileSync(report, line + '\n');
  };
  console.log(report);
  record(doctor);
  const { SystemRoot, PATHEXT } = process.env;
  const ComSpec = join(SystemRoot, 'System32/cmd.exe');
  const env = {
    SystemRoot,
    ComSpec,
    PATHEXT,
    PATH: [bin, join(SystemRoot, 'System32'), SystemRoot].join(';'),
    ...profile(home),
    BOSS_BROWSER_REMOTE_DEBUGGING_PORT: '1',
    TEMP: work,
    TMP: work,
    TMPDIR: work,
    CHROME_PATH: chrome,
    BOSS_CLI_UPDATE_CHECK_STATE_PATH: state,
    npm_config_offline: 'true',
    npm_config_update_notifier: 'false',
    npm_config_cache: join(home, 'npm-cache'),
    npm_config_userconfig: join(home, 'user.npmrc'),
    npm_config_globalconfig: join(home, 'global.npmrc'),
    NODE_OPTIONS: '--require="' + __filename.replaceAll(sep, '/') + '"',
    NO_COLOR: '1',
  };

  let checked = 0;
  function run(label, args, expected = 0, tests = false) {
    const result = spawnSync(process.execPath, args, {
      cwd: work,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 240_000,
    });
    const stdout = result.stdout.startsWith('TAP version 13')
      ? result.stdout.replace(/\\([\\#])/g, '$1')
      : result.stdout;
    const out = (stdout + result.stderr)
      .replaceAll('\\', '/')
      .replaceAll(root.replaceAll(sep, '/'), '<sandbox>')
      .replaceAll(deps.replaceAll(sep, '/'), '<deps>')
      .replaceAll(os.homedir().replaceAll(sep, '/'), '<user>');
    fs.writeFileSync(join(root, label + '.txt'), out);
    record(
      label +
        ' node ' +
        args.join(' ').replace(npm, 'npm-cli.js') +
        ' exit=' +
        result.status +
        (result.error ? ' ' + result.error.code : ''),
    );
    assert.ifError(result.error);
    if (fs.existsSync(join(work, 'blocked')))
      throw Error('Guard violation: ' + read(join(work, 'blocked')));
    if (result.status !== expected)
      assert.fail(failureContext(label, result.status, out));
    if (tests) {
      record(
        'pass/fail/cancelled/skipped/todo ' +
          summary(result.stdout, expected).join('/'),
      );
      const launches = fs.globSync('*.netlog.start', { cwd: work }).length;
      assert.ok(
        launches - checked >= ({ core: 2, full: 4 }[label] ?? 1),
        'missing browser launches',
      );
      checked = launches;
    }
    return tests ? stdout : out;
  }

  let primary;
  try {
    record(
      'isolated USERPROFILE/AppData/{Local,Roaming} ready, CDP port sentinel=1',
    );
    const blocked = require('./probe.cjs')(
      read(input(repo, '.claude/skills/verify/guard.cjs')),
      summary,
      finish,
      hygieneResult,
      failureContext,
      sandboxImePid,
    );
    record(
      'memory sentinels blocked ' +
        blocked +
        '/' +
        blocked +
        ' process/environment/browser/network violations',
    );
    record(
      'rejected shadowed skipped count and truncated summary, preserved ETIMEDOUT with EBUSY',
    );

    fs.copyFileSync(
      input(repo, '.claude/skills/verify/route.test.mjs'),
      join(work, 'route.test.mjs'),
    );
    for (const file of [
      'package.json',
      'tsconfig.json',
      'README.md',
      'AGENTS.md',
      'docs/boss-url-map.md',
      'docs/resume-command-verification.md',
      '.claude/skills/verify/SKILL.md',
    ])
      stage(repo, work, file);
    const source = /\.(?:[cm]?ts|tsx|json)$/i;
    stage(repo, work, 'src', source);
    const { sources } = require(input(repo, 'scripts/check-comments.mjs'));
    const owned = [...sources(repo)];
    for (const file of owned) {
      if (file === '.claude/skills/verify/route.test.mjs') continue;
      if (!file.startsWith('src/') || !source.test(file))
        stage(repo, work, file);
    }
    for (const dir of snapshots) {
      stage(repo, work, join(dir, 'manifest.json'));
      stage(repo, work, join(dir, 'raw'), /\.js$/i);
    }
    fs.symlinkSync(deps, link, 'junction');

    const sample = join(work, 'negative');
    fs.mkdirSync(join(sample, 'src'), { recursive: true });
    const junction = join(sample, 'src', 'external');
    fs.symlinkSync(home, junction, 'junction');
    try {
      assert.throws(
        () => stage(sample, work, 'src', source),
        /linked or non-regular/,
      );
      assert.throws(() => local(junction), /linked or non-regular/);
    } finally {
      fs.unlinkSync(junction);
    }
    const linked = join(sample, 'src', 'linked.ts');
    fs.linkSync(join(work, 'tsconfig.json'), linked);
    assert.throws(
      () => stage(sample, work, 'src', source),
      /linked or non-regular/,
    );
    fs.unlinkSync(linked);
    for (const key of ['outDir', 'declarationDir', 'tsBuildInfoFile']) {
      const bad = structuredClone(config);
      bad.compilerOptions[key] = '../escape';
      assert.throws(() => checkConfig(bad), /unsafe compiler output/);
    }
    record(
      'rejected linked directory, hard-linked file and escaping compiler outputs',
    );
    const regressions = ['src/regression.mts', 'src/regression.cts'];
    for (const file of regressions)
      fs.writeFileSync(join(sample, file), 'const invalid: string = 42;\n');
    stage(sample, work, 'src', source);
    try {
      const errors = run(
        'types-fault',
        [npm, 'run', 'build', '--', '--noEmitOnError', '--pretty', 'false'],
        1,
      );
      for (const file of regressions)
        assert.ok(errors.includes(file + '(1,7): error TS2322'), errors);
      assert.equal(errors.match(/error TS\d+/g)?.length, 2);
      record('TS2322 detected in both unreferenced .mts and .cts inputs');
    } finally {
      for (const file of regressions) {
        fs.unlinkSync(join(work, file));
        fs.unlinkSync(join(sample, file));
      }
    }
    fs.writeFileSync(
      state,
      JSON.stringify({
        checkedAt: new Date(),
        packageName: name,
        currentVersion: version,
        latestVersion: version,
      }),
    );
    run('build', [npm, 'run', 'build']);
    compareDist(repo, work, record);
    assert.match(run('help', [cli, '--help']), /boss greet .*--snapshot-ref/);
    assert.match(
      run('missing', [cli, 'greet', '--index', '2', '--dry-run'], 1),
      /需要原 --index 和 --snapshot-ref/,
    );
    assert.deepEqual(fs.readdirSync(join(home, '.recruit-browser')), []);
    record('CLI lock directory empty, no blocked network or CLI spawn');
    const probe = ['--test', 'route.test.mjs'];
    const copy = join(work, 'dist/toolset/index.js');
    const original = read(copy);
    const line = 'return runRecommendGreet(opts);';
    assert.equal(original.split(line).length, 2);
    try {
      record(
        'fault: scratch/dist/toolset/index.js implRecommendGreet passes broken.ref',
      );
      fs.writeFileSync(
        copy,
        original.replace(
          line,
          "return runRecommendGreet({ ...opts, snapshotRef: 'broken.ref' });",
        ),
      );
      const fault = run('fault', probe, 1, true);
      assert.match(fault, /执行打招呼失败：.*快照引用与序号不匹配/);
      assert.match(fault, /actions preview-2,close\r?\n/);
    } finally {
      fs.writeFileSync(copy, original);
    }
    assert.equal(read(copy), original);
    const restored = run('restored', probe, 0, true);
    assert.match(
      restored,
      /目标：#2 .*简历预览截图：.*dry-run：已取消弹层并验证消失/s,
    );
    assert.match(restored, /actions preview-2,close,contact-2,cancel/);
    const core = run(
      'core',
      [
        '--test',
        funding,
        'tests/preview_cli.test.mjs',
        'tests/c_resume_iframe_detection.test.mjs',
      ],
      0,
      true,
    );
    for (const name of [
      '缺引用和跨行',
      '重复取消按钮时零点击',
      '遮挡取消按钮时零点击',
      '完成关闭',
      '仍超时失败',
    ])
      assert.ok(core.includes(name), name);
    const full = run('full', [npm, 'test'], 0, true);
    record(hygieneResult(full, owned.length));
    record('BOSS_DOCS_PASS');
    const logs = fs.globSync('*.netlog', { cwd: work });
    assert.equal(logs.length, checked);
    assert.equal(fs.globSync('*.netlog.closed', { cwd: work }).length, checked);
    for (const file of logs) {
      const path = join(work, file);
      assert.ok(
        fs.existsSync(path + '.start') && fs.existsSync(path + '.closed'),
      );
      const {
        constants: { logEventTypes },
        events,
      } = json(path);
      assert.ok(
        events.length &&
          logEventTypes.SOCKET_BYTES_SENT &&
          logEventTypes.UDP_BYTES_SENT &&
          logEventTypes.TCP_CONNECT_ATTEMPT,
      );
      assert.equal(
        events.filter((e) =>
          [
            logEventTypes.SOCKET_BYTES_SENT,
            logEventTypes.UDP_BYTES_SENT,
            logEventTypes.TCP_CONNECT_ATTEMPT,
          ].includes(e.type),
        ).length,
        0,
      );
    }
    record(
      logs.length +
        ' pipe browsers closed, zero TCP attempts or socket/UDP send events',
    );
  } catch (error) {
    primary = error;
    record(
      'FAIL ' + error.message.split('\n')[0].replaceAll(root, '<sandbox>'),
    );
    throw error;
  } finally {
    finish(cleanup, primary, record);
  }

  function cleanup() {
    if (fs.existsSync(link)) fs.unlinkSync(link);
    for (const marker of fs.globSync('test-*/browser-*', { cwd: work })) {
      const log = read(join(work, marker));
      if (fs.existsSync(join(work, log + '.closed'))) continue;
      const pid = Number(basename(marker).match(/^browser-(\d+)$/)?.[1]);
      assert.ok(
        Number.isSafeInteger(pid) && pid > 0 && /^[\da-f-]+\.netlog$/.test(log),
      );
      const dir = read(join(work, log + '.start'));
      assert.match(dir, /^puppeteer_dev_chrome_profile-[\w-]{6}$/);
      const stop = spawnSync(
        join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
          $ErrorActionPreference = 'Stop'
          $p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"
          if ($p -and $p.ExecutablePath -eq $env:CHROME_PATH -and
              $p.CommandLine.Contains("--user-data-dir=$env:TEMP\\${dir}") -and
              $p.CommandLine.Contains("--log-net-log=$env:TEMP\\${log}")) {
            Stop-Process -Id $p.ProcessId -ErrorAction Stop
          }`,
        ],
        {
          cwd: work,
          env,
          windowsHide: true,
          encoding: 'utf8',
          timeout: 15_000,
        },
      );
      assert.ifError(stop.error);
      assert.equal(stop.status, 0, stop.stderr);
    }
    // 输入法可能随无头浏览器启动并持有沙箱日志。只关闭本次浏览器直接创建且日志时间吻合的实例。
    for (const file of fs.globSync(
      'test-*/AppData/LocalLow/SogouPY/LOG/APP/SGTool_*.log',
      { cwd: work },
    )) {
      const pid = sandboxImePid(basename(file));
      if (pid === null) continue;
      const folder = file.split(sep)[0];
      const cleanup = spawnSync(
        join(SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
          $ErrorActionPreference = 'Stop'
          $p = Get-CimInstance Win32_Process -Filter "Name='SGTool.exe' AND ProcessId=${pid}"
          if ($p -and (Test-Path -LiteralPath ('browser-' + $p.ParentProcessId))) {
            $log = Get-Item -LiteralPath 'AppData/LocalLow/SogouPY/LOG/APP/SGTool_${pid}.log'
            if ([Math]::Abs(($p.CreationDate - $log.CreationTime).TotalSeconds) -lt 3) {
              Stop-Process -Id $p.ProcessId -ErrorAction Stop
              Write-Output 'closed sandbox IME child'
            }
          }`,
        ],
        {
          cwd: join(work, folder),
          env,
          windowsHide: true,
          encoding: 'utf8',
          timeout: 15_000,
        },
      );
      assert.ifError(cleanup.error);
      assert.equal(cleanup.status, 0, cleanup.stderr);
      if (cleanup.stdout.trim()) record(cleanup.stdout.trim());
    }
    assert.equal(dirname(work), root);
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    assert.ok(!fs.existsSync(work));
    record('scratch removed');
  }
  assert.ok(fs.statSync(report).size > 0);
  record('PASS');
}

if (require.main === module) main();
else guard();
