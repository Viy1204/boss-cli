import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import fs, { writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import guard from '../.claude/skills/verify/guard.cjs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';

const [config] = await once(process, 'message');
process.chdir(config.cwd);
Object.assign(process.env, {
  HOME: config.home, USERPROFILE: config.home, BOSS_BROWSER_REMOTE_DEBUGGING_PORT: config.port,
  BOSS_BROWSER_USER_DATA_DIR: config.profile, BOSS_BROWSER_PROFILE_DIRECTORY: config.subdir,
  BOSS_CLI_UPDATE_CHECK_STATE_PATH: config.state, CHROME_PATH: 'fiction.exe', BOSS_SPAWN_BREAKAWAY: config.wmi ? 'true' : 'false',
  BOSS_BROWSER_HEADLESS: config.headless ? 'true' : 'false',
  BOSS_BROWSER_NO_FOREGROUND: 'true', npm_lifecycle_event: config.interactive ? 'dev' : '',
});
if (homedir() !== config.home) throw Error('not isolated');
const count = { probe: 0, launch: 0, connect: 0, detach: 0 };
process.on('exit', () => writeFileSync('counts.json', JSON.stringify(count)));
function unexpected(reason) {
  writeFileSync('blocked', reason);
  throw Error(reason);
}

const events = [];
if (config.timed) {
  const { mock } = await import('node:test');
  const start = Date.now();
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start });
  const schedule = globalThis.setTimeout;
  globalThis.setTimeout = (callback, ms, ...args) => {
    const timer = schedule(() => {
      events.push(ms);
      callback(...args);
    }, ms);
    if (ms === 300 || ms === 50 || (config.closeHangs && ms === 2000)) setImmediate(() => mock.timers.tick(ms));
    return timer;
  };
  process.on('exit', () => writeFileSync('timing.json', JSON.stringify({ events, elapsed: Date.now() - start })));
}

async function checkpoint(stage) {
  if (stage !== config.hold) return;
  config.hold = undefined;
  process.send({ stage, count });
  await once(process, 'message');
}

if (config.denyLock) {
  const mkdir = fs.mkdirSync;
  fs.mkdirSync = (dir, options) => {
    if (dir === join(config.home, '.recruit-browser')) throw Object.assign(Error('EACCES fixture'), { code: 'EACCES' });
    return mkdir(dir, options);
  };
  syncBuiltinESMExports();
}
if (config.ownerFault) {
  const { openSync, writeFileSync: write } = fs;
  const target = file => typeof file === 'string' && file.endsWith('.owner') &&
    basename(dirname(file)).startsWith('boss-' + config.ownerFault);
  let handle;
  function fail(file) {
    if (config.replace) {
      const dir = dirname(file);
      fs.renameSync(dir, join(config.home, 'moved'));
      fs.mkdirSync(dir);
    }
    throw Object.assign(Error('ENOSPC owner fixture'), { code: 'ENOSPC' });
  }
  fs.openSync = (file, ...args) => {
    if (!target(file)) return openSync(file, ...args);
    if (!config.partial) fail(file);
    handle = openSync(file, ...args);
    return handle;
  };
  fs.writeFileSync = (file, data, options) => {
    if (target(file) || (handle !== undefined && file === handle)) {
      if (config.partial) write(file, '{', options);
      fail(file);
    }
    return write(file, data, options);
  };
  syncBuiltinESMExports();
}
if (!globalThis.bossVerifyGuard) {
  process.env.TEMP = config.cwd;
  guard(config.home);
}
const parsedPort = Number.parseInt(config.port, 10);
const port = parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 53470;
const residentFile = join(config.home, 'fake-browser-' + port + '.json');
const resident = () => fs.existsSync(residentFile) ? JSON.parse(fs.readFileSync(residentFile, 'utf8')) : null;
let connected;
let exited = config.exited;
let wmiCreated = false;
process.kill = (pid, signal) => {
  if (!wmiCreated || pid !== 321 || signal !== 0) unexpected('forbidden fixture process signal');
  events.push('check');
  if (config.queryDenied) throw Object.assign(Error('fixture PID query EPERM'), { code: 'EPERM' });
  if (exited) throw Object.assign(Error('fixture exited'), { code: 'ESRCH' });
  if (config.hold === 'wmi-exit') void checkpoint('wmi-exit').then(() => { exited = true; });
  return true;
};
if (config.launchFault === 'register') {
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (String(to).endsWith('.sha256')) throw Error('fixture registration failed');
    return rename(from, to);
  };
  syncBuiltinESMExports();
}
function record(action) {
  fs.appendFileSync('actions.jsonl', JSON.stringify({ action, profile: connected.profile }) + '\n');
}
guard.installSessionProbe(port, async () => {
  count.probe++;
  if (count.launch && config.wmi === 'silent') events.push('probe');
  if (config.switchProfile) process.env.BOSS_BROWSER_USER_DATA_DIR = config.switchProfile;
  await checkpoint('probe');
  if (count.probe === 2) await checkpoint('recheck');
  if (config.probeFault === 'http' || (count.launch && config.launchFault === 'http')) return { ok: false, status: 503 };
  if (config.probeFault === 'timeout') throw Error('fixture timeout');
  const current = resident();
  if (!current) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  return { ok: true, json: () => ({
    'User-Agent': current.headless ? 'HeadlessChrome' : 'Chrome', webSocketDebuggerUrl: current.ws,
  }) };
});
function launch(profile, headless) {
  const ws = 'ws://127.0.0.1:' + port + '/devtools/browser/' + randomUUID();
  writeFileSync(residentFile, JSON.stringify({ profile, ws, headless }), { flag: 'wx' });
  return ws;
}
globalThis.fakeSpawn = (exe, args) => {
  count.launch++;
  if (exe !== 'fiction.exe' || (config.wmi && config.wmi !== 'rejected')) unexpected('unexpected executable');
  writeFileSync('args.json', JSON.stringify(args));
  const stream = Object.assign(new PassThrough(), { unref() {} });
  const profile = args.find(arg => arg.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
  let killRequested = false;
  const proc = Object.assign(new EventEmitter(), {
    pid: 222, signalCode: null,
    stdout: stream, stderr: Object.assign(new PassThrough(), { unref() {} }), unref() {},
    kill() {
      events.push('kill');
      killRequested = true;
      if (config.kill === 'throw') throw Error('fixture kill EPERM');
      if (config.kill === 'false') return false;
      if (config.kill === 'pending') return true;
      void checkpoint('kill').then(() => {
        if (resident()) fs.unlinkSync(residentFile);
        proc.signalCode = 'SIGTERM';
        proc.emit('exit', null, 'SIGTERM');
      });
      return true;
    },
  });
  Object.defineProperty(proc, 'exitCode', { get() {
    if (killRequested) events.push('check');
    return null;
  } });
  if (config.launchFault === 'before') {
    proc.pid = undefined;
    queueMicrotask(() => proc.emit('error', Error('fixture not started')));
  } else if (config.launchFault === 'ready') queueMicrotask(() => proc.emit('error', Error('fixture readiness failed')));
  else {
    const ws = launch(profile, args.some(a => a.startsWith('--headless')));
    queueMicrotask(() => stream.end('DevTools listening on ' + ws + '\n'));
  }
  return proc;
};
globalThis.fakeExec = (exe, args, options, callback) => {
  if (!config.wmi || exe !== 'powershell.exe') unexpected('unexpected exec');
  const script = args.at(-1);
  if (script.includes('Invoke-CimMethod')) {
    if (config.wmi === 'rejected') return callback(Object.assign(Error('fixture WMI refused'), { code: 42 }));
    count.launch++;
    if (config.wmi === 'unknown') return callback(Error('fixture WMI creation timeout'));
    if (config.wmi === 'invalid') return callback(null, { stdout: '321junk' });
    const line = options.env.BOSS_SPAWN_CMDLINE;
    if (!line.includes('--user-data-dir=' + config.profile) || !line.includes('--remote-debugging-port=' + port)) {
      throw Error('wrong launch configuration');
    }
    if (config.wmi !== 'silent' && config.launchFault !== 'http') launch(config.profile, false);
    wmiCreated = true;
    return callback(null, { stdout: '321' });
  }
  if (!wmiCreated || !script.includes('Get-NetTCPConnection') || !script.includes('-LocalPort ' + port + ' ')) unexpected('unexpected lookup');
  if (config.wmi === 'denied') return callback(Error('fixture WMI query denied'));
  if (config.wmi === 'replaced') {
    fs.unlinkSync(residentFile);
    launch(config.profile, false);
  }
  callback(null, { stdout: config.wmi === 'other' ? '444' : '321' });
};
globalThis.fakePuppeteer = {
  defaultArgs(options) {
    const args = config.defaults[Number(options.headless)]
      .map(arg => arg.startsWith('--user-data-dir=') ? '--user-data-dir=' + options.userDataDir : arg)
      .concat(options.args);
    writeFileSync('defaults.json', JSON.stringify({ options, args }), { flag: 'wx' });
    return args;
  },
  launch: () => unexpected('unexpected Puppeteer launch'),
};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'puppeteer-core') {
    return { shortCircuit: true, url: 'data:text/javascript,export default globalThis.fakePuppeteer;export class TimeoutError extends Error {}' };
  }
  if (specifier === 'node:child_process' && context.parentURL?.endsWith('/browser/cdp_browser.js')) {
    return { shortCircuit: true, url: 'data:text/javascript,export const spawn=globalThis.fakeSpawn,execFile=globalThis.fakeExec' };
  }
  if (specifier === 'dotenv') return { shortCircuit: true, url: 'data:text/javascript,export function config(){}' };
  return next(specifier, context);
} });

const page = {
  isClosed: () => false, url: () => 'https://www.zhipin.com/web/chat/index', browser: () => browser,
  evaluateOnNewDocument() {}, on() {}, createCDPSession: () => ({ send() {}, on() {} }),
  evaluate: () => ({ exists: true, signature: 'fixture' }), waitForFunction() {}, goto() { record('goto'); }, bringToFront() {},
  async reload() {
    record('reload');
    await checkpoint('reload');
    if (config.fail) throw Object.assign(Error('fixture reload error'), { code: 'EEXIST' });
  },
};
const browser = {
  connected: true, pages: () => [page], on() {}, once() {}, removeAllListeners() {}, process: () => null,
  async close() {
    events.push('close');
    record('close');
    await checkpoint('close');
    this.connected = Boolean(config.stillConnected);
    if (config.stillConnected) throw Error('fixture close error');
    if (config.closeHangs) return new Promise(() => {});
    fs.unlinkSync(residentFile);
    if (config.exitOnClose) exited = true;
  },
  async disconnect() {
    count.detach++;
    record('detach');
    await checkpoint('detach');
    this.connected = Boolean(config.stillConnected);
    if (config.afterDetach) process.env.BOSS_BROWSER_USER_DATA_DIR = config.afterDetach;
    if (config.fail || config.stillConnected) throw Error('fixture detach error');
  },
};
globalThis.fakePuppeteer.connect = async ({ browserWSEndpoint }) => {
  count.connect++;
  if (config.launchFault === 'connect') throw Error('fixture connect failed');
  connected = resident();
  if (!connected || connected.ws !== browserWSEndpoint) throw Error('wrong endpoint');
  record('connect');
  browser.connected = true;
  return browser;
};
