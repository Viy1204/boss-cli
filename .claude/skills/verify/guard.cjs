const fs = require('node:fs');
const cp = require('node:child_process');
const net = require('node:net');
const dgram = require('node:dgram');
const { randomUUID } = require('node:crypto');
const { syncBuiltinESMExports } = require('node:module');
const { basename, dirname, join, normalize, resolve, relative } = require('node:path');

const canonical = path => normalize(path).toLowerCase();
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && canonical(a) === canonical(b);

module.exports = function guard(home) {
  const { TEMP: work, CHROME_PATH: chrome, ComSpec } = process.env;
  const entry = process.argv[1] || '';
  const test = /^(route|tests\/[^/]+)\.test\.mjs$/.test(relative(work, entry).replaceAll('\\', '/'));
  const runner = process.execArgv.includes('--test') && !process.env.NODE_TEST_CONTEXT;
  const npm = same(entry, join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'));
  const expected = { ...process.env };
  const help = join(work, 'tests/cli_help.test.mjs');
  const helpGuard = same(entry, help) && 'data:text/javascript,' + encodeURIComponent(
    fs.readFileSync(help, 'utf8').replaceAll('\r\n', '\n').match(/offlineGuard = .*encodeURIComponent\(`([\s\S]+?)`\);/)[1]);
  const deny = reason => {
    fs.appendFileSync(join(work, 'blocked'), reason + '\n');
    process.exitCode = 1;
    throw Error('offline verification blocked: ' + reason);
  };
  const block = reason => () => deny(reason);
  function temporary(dir, pattern) {
    if (!dir || !same(dirname(dir), work) || normalize(dir) !== dir || !pattern.test(basename(dir))) return false;
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    return stat?.isDirectory() && !stat.isSymbolicLink() && same(fs.realpathSync(dir), dir);
  }
  const network = block('network');
  global.fetch = net.Socket.prototype.connect = net.Server.prototype.listen = network;
  dgram.createSocket = dgram.Socket.prototype.bind = dgram.Socket.prototype.connect =
    dgram.Socket.prototype.send = dgram.Socket.prototype.sendto = network;
  for (const dns of [require('node:dns'), require('node:dns/promises')]) {
    for (const api of [dns, dns.Resolver.prototype]) {
      for (const key of Object.getOwnPropertyNames(api)) if (/^(lookup|resolve|reverse)/.test(key)) api[key] = network;
    }
  }

  function checkEnv(pairs, cliDir) {
    const env = new Map();
    for (const line of pairs) {
      const i = line.indexOf('=');
      const key = line.slice(0, i).toUpperCase();
      if (env.has(key)) deny('duplicate child environment');
      env.set(key, line.slice(i + 1));
    }
    const inherited = ['NODE_OPTIONS', 'TEMP', 'TMP', 'TMPDIR', 'CHROME_PATH', 'BOSS_BROWSER_REMOTE_DEBUGGING_PORT',
      'APPDATA', 'LOCALAPPDATA', 'HOME', 'USERPROFILE', 'BOSS_CLI_UPDATE_CHECK_STATE_PATH'];
    for (const key of inherited) {
      let value = expected[key];
      if (cliDir && ['HOME', 'USERPROFILE'].includes(key)) value = cliDir;
      if (cliDir && key === 'BOSS_CLI_UPDATE_CHECK_STATE_PATH') value = join(cliDir, 'version-check.json');
      if (!value || env.get(key) !== value) deny('child environment ' + key);
    }
  }

  const spawnSync = cp.spawnSync;
  cp.execFileSync = cp.execSync = block('sync command');
  cp.spawnSync = (file, args, options) => {
    const dir = options?.cwd;
    if (!helpGuard || !same(file, process.execPath) ||
        !Array.isArray(args) || args[0] !== '--import' || args[1] !== helpGuard ||
        !same(args[2], join(work, 'dist/cli/index.js')) || !dir || options.shell || options.windowsVerbatimArguments ||
        !temporary(dir, /^boss-cli-(help|search-flags)-\w{6}$/)) deny('sync process');
    checkEnv(Object.entries(options.env || {}).map(([k, v]) => k + '=' + v), dir);
    return spawnSync(file, args, options);
  };

  const spawn = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function (options) {
    const { file, args, envPairs } = options;
    if (globalThis.offlinePage || !same(options.cwd || process.cwd(), work)) deny('unexpected process context');
    if (!Array.isArray(args) || !Array.isArray(envPairs)) deny('missing child arguments or environment');
    checkEnv(envPairs);
    if (npm && same(file, ComSpec)) {
      if (!same(args[0], file) || args.length !== 5 || !options.windowsVerbatimArguments) deny('npm shell');
      const command = args.slice(1).join(' ');
      if (!['/d /s /c tsc', '/d /s /c tsc --noEmitOnError --pretty false',
        '/d /s /c npm run build && node scripts/check-comments.mjs && node --test tests/*.test.mjs'].includes(command)) deny('npm command');
    } else if (runner && same(file, process.execPath)) {
      const flags = args.slice(1, -1);
      if (!same(args[0], file) || options.windowsVerbatimArguments ||
          !flags.every(flag => /^--[\w-]+(?:=|$)/.test(flag) &&
            !/^--(eval|print|import|loader|experimental-loader|run|inspect|inspect-brk)(?:=|$)/.test(flag) &&
            (!flag.startsWith('--require') || flag === expected.NODE_OPTIONS.replaceAll('"', '').replace(' ', '='))))
        deny('test runner flags');
      const script = relative(work, resolve(args.at(-1))).replaceAll('\\', '/');
      if (!/^(route|tests\/[^/]+)\.test\.mjs$/.test(script)) deny('test entry');
    } else if (same(entry, join(work, 'tests/session_lock.test.mjs')) && same(file, process.execPath)) {
      const preload = require('node:url').pathToFileURL(join(work, 'tests/session_cli_fixture.mjs')).href;
      const allowed = [[], ['reload'], ['login'], ['shutdown'], ['help'], ['jd', 'fixture'], ['greet', '--index', '2', '--dry-run']];
      if (options.windowsVerbatimArguments || !same(args[0], file) || args[1] !== '--import' || args[2] !== preload ||
          !same(args[3], join(work, 'dist/cli/index.js')) ||
          !allowed.some(command => JSON.stringify(command) === JSON.stringify(args.slice(4)))) deny('session CLI fixture');
    } else if (same(entry, join(work, 'tests/breakaway_fallback.test.mjs')) &&
        file === 'boss-cli-nonexistent-powershell-stub.exe') {
      options.file = join(work, file);
      if (fs.existsSync(options.file)) deny('WMI stub unexpectedly exists');
    } else if (test && !runner && same(file, chrome)) {
      const defaults = require(join(work, 'node_modules/puppeteer-core')).defaultArgs({ headless: true });
      const dir = args.at(-1)?.match(/^--user-data-dir=(.+)$/)?.[1];
      if (options.windowsVerbatimArguments || !temporary(dir, /^puppeteer_dev_chrome_profile-[\w-]{6}$/) ||
          fs.readdirSync(dir).length || !same(args[0], chrome) ||
          JSON.stringify(args.slice(1, -1)) !== JSON.stringify([...defaults, '--remote-debugging-pipe'])) deny('browser arguments');
      const log = join(work, randomUUID() + '.netlog');
      args.push('--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://offline.invalid:9',
        '--proxy-bypass-list=<-loopback>', '--disable-component-update', '--disable-quic', '--log-net-log=' + log);
      fs.writeFileSync(log + '.start', basename(dir), { flag: 'wx' });
      this.once('spawn', () => fs.writeFileSync(join(home, 'browser-' + this.pid), basename(log)));
      const timer = setTimeout(() => {
        this.kill();
        deny('browser timeout');
      }, 120_000);
      this.once('exit', code => {
        clearTimeout(timer);
        if (code !== 0) deny('browser exit or timeout');
        fs.writeFileSync(log + '.closed', 'closed');
      });
    } else deny('unexpected executable');
    return spawn.call(this, options);
  };
  syncBuiltinESMExports();
  globalThis.bossVerifyGuard = true;
};
module.exports.installSessionProbe = function (port, respond) {
  if (!globalThis.bossVerifyGuard) throw Error('session probe requires the offline guard');
  const denyNetwork = global.fetch;
  global.fetch = (url, init) => {
    if (url !== 'http://127.0.0.1:' + port + '/json/version' ||
        !(init?.signal instanceof AbortSignal) || !Object.hasOwn(init, 'signal') ||
        Reflect.ownKeys(init).some(k => k !== 'signal' && !(k === 'redirect' && init.redirect === 'error'))) {
      return denyNetwork(url, init);
    }
    return respond();
  };
};
