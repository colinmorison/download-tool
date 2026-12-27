import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.platform === 'darwin'
  ? `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`
  : 'x86_64-pc-windows-msvc';
const executable = process.argv[2] || path.join(root, 'src-tauri', 'binaries', `aria2c-${target}${process.platform === 'win32' ? '.exe' : ''}`);
if (!existsSync(executable)) throw new Error(`找不到 ${executable}，请先运行 npm run engine:fetch`);

const work = await mkdtemp(path.join(os.tmpdir(), 'swiftdown-engine-smoke-'));
const engines = new Set();
const payload = randomBytes(16 * 1024 * 1024);
const payloadHash = sha256(payload);
const rangeRequests = [];
let activeRequests = 0;
let maxActiveRequests = 0;
let fileServer;
let trackerServer;

try {
  fileServer = await startFileServer(payload);
  trackerServer = await startTracker();
  const filePort = fileServer.address().port;
  const baseUrl = `http://127.0.0.1:${filePort}`;
  const sourceDir = path.join(work, 'source');
  await mkdir(sourceDir);
  await writeFile(path.join(sourceDir, 'payload.bin'), payload);

  let main = await startEngine('main');
  const slowGid = await main.rpc('aria2.addUri', [[`${baseUrl}/slow.bin`], {
    dir: main.downloadDir, out: 'slow-copy.bin', split: '1', 'max-connection-per-server': '1',
  }]);
  await waitFor(async () => {
    const status = await main.rpc('aria2.tellStatus', [slowGid]);
    return status.status === 'active' && Number(status.completedLength) > 0;
  }, '慢速任务开始下载');
  await main.rpc('aria2.pause', [slowGid]);
  await waitStatus(main, slowGid, 'paused');
  const pausedBytes = Number((await main.rpc('aria2.tellStatus', [slowGid])).completedLength);
  if (pausedBytes >= payload.length) throw new Error('暂停测试尚未产生可恢复的部分文件');
  await main.rpc('aria2.saveSession');
  await main.stop();
  main = await startEngine('main');
  const restored = await main.rpc('aria2.tellStatus', [slowGid]);
  if (!['paused', 'waiting', 'active'].includes(restored.status)) throw new Error(`重启后任务状态异常：${restored.status}`);
  if (restored.status === 'paused') await main.rpc('aria2.unpause', [slowGid]);
  await waitStatus(main, slowGid, 'complete');
  await assertFileHash(path.join(main.downloadDir, 'slow-copy.bin'));
  console.log('✓ HTTP 暂停、会话保存、进程重启和断点续传');

  rangeRequests.length = 0;
  const multiGid = await main.rpc('aria2.addUri', [[`${baseUrl}/fast.bin`], {
    dir: main.downloadDir, out: 'multi-connection.bin', split: '4', 'max-connection-per-server': '4', 'min-split-size': '1M',
  }]);
  await waitStatus(main, multiGid, 'complete');
  await assertFileHash(path.join(main.downloadDir, 'multi-connection.bin'));
  if (rangeRequests.filter((request) => request.path === '/fast.bin').length < 2) {
    throw new Error('服务器未观察到多个 Range 请求');
  }
  console.log('✓ HTTP 多连接 Range 下载及 SHA-256 校验');

  maxActiveRequests = 0;
  const taskA = await main.rpc('aria2.addUri', [[`${baseUrl}/task-a.bin`], {
    dir: main.downloadDir, out: 'task-a.bin', split: '1', 'max-connection-per-server': '1',
  }]);
  const taskB = await main.rpc('aria2.addUri', [[`${baseUrl}/task-b.bin`], {
    dir: main.downloadDir, out: 'task-b.bin', split: '1', 'max-connection-per-server': '1',
  }]);
  await Promise.all([waitStatus(main, taskA, 'complete'), waitStatus(main, taskB, 'complete')]);
  if (maxActiveRequests < 2) throw new Error('未观察到两个任务同时传输');
  await Promise.all(['task-a.bin', 'task-b.bin'].map((name) => assertFileHash(path.join(main.downloadDir, name))));
  console.log('✓ 多任务同时下载');

  const announce = `http://127.0.0.1:${trackerServer.address().port}/announce`;
  const torrent = makeTorrent(payload, announce);
  const torrentPath = path.join(work, 'payload.torrent');
  await writeFile(torrentPath, torrent.bytes);
  const torrentBase64 = torrent.bytes.toString('base64');

  const torrentSeeder = await startEngine('torrent-seeder', ['--seed-ratio=0.0', '--check-integrity=true', '--bt-seed-unverified=true']);
  const seedGid = await torrentSeeder.rpc('aria2.addTorrent', [torrentBase64, [], { dir: sourceDir, 'seed-ratio': '0.0' }]);
  await waitFor(async () => {
    const status = await torrentSeeder.rpc('aria2.tellStatus', [seedGid]);
    return status.status === 'active' && Number(status.completedLength) === payload.length;
  }, 'Torrent 本地做种');
  const leecher = await startEngine('torrent-leecher');
  const torrentGid = await leecher.rpc('aria2.addTorrent', [torrentBase64, [], { dir: leecher.downloadDir, 'seed-time': '0' }]);
  await waitStatus(leecher, torrentGid, 'complete', 45_000);
  await assertFileHash(path.join(leecher.downloadDir, 'payload.bin'));
  console.log('✓ 本地 Tracker + Torrent 文件下载及校验');
  await torrentSeeder.stop();
  await leecher.stop();

  let magnet = await startEngine('magnet-leecher');
  const magnetUri = `magnet:?xt=urn:btih:${torrent.infoHash}&dn=payload.bin&tr=${encodeURIComponent(announce)}`;
  const magnetGid = await magnet.rpc('aria2.addUri', [[magnetUri], { dir: magnet.downloadDir, 'seed-time': '0' }]);
  await magnet.rpc('aria2.saveSession');
  if ((await stat(path.join(work, 'magnet-leecher.session'))).size === 0) throw new Error('磁力会话文件为空');
  await magnet.stop();
  magnet = await startEngine('magnet-leecher');
  const restoredMagnet = await magnet.rpc('aria2.tellStatus', [magnetGid]);
  if (!restoredMagnet.gid) throw new Error('磁力任务未从会话恢复');

  const magnetSeeder = await startEngine('magnet-seeder', ['--seed-ratio=0.0', '--check-integrity=true', '--bt-seed-unverified=true']);
  const magnetSeedGid = await magnetSeeder.rpc('aria2.addTorrent', [torrentBase64, [], { dir: sourceDir, 'seed-ratio': '0.0' }]);
  await waitFor(async () => {
    const status = await magnetSeeder.rpc('aria2.tellStatus', [magnetSeedGid]);
    return status.status === 'active' && Number(status.completedLength) === payload.length;
  }, '磁力测试做种节点保持活动');
  await waitFor(async () => {
    const [active, waiting, stopped] = await Promise.all([
      magnet.rpc('aria2.tellActive'),
      magnet.rpc('aria2.tellWaiting', [0, 100]),
      magnet.rpc('aria2.tellStopped', [0, 100]),
    ]);
    return [...active, ...waiting, ...stopped].some((task) =>
      Number(task.completedLength) === payload.length
      && task.files?.some((file) => file.path.endsWith('payload.bin')),
    );
  }, '磁力元数据获取与文件下载', 60_000);
  await assertFileHash(path.join(magnet.downloadDir, 'payload.bin'));
  console.log('✓ 磁力会话重启、元数据交换、BT 下载及 SHA-256 校验');
  console.log('\n全部引擎 smoke test 通过。');
} finally {
  await Promise.allSettled([...engines].map((engine) => engine.stop()));
  if (fileServer) await closeServer(fileServer);
  if (trackerServer) await closeServer(trackerServer);
  await rm(work, { recursive: true, force: true });
}

async function startFileServer(bytes) {
  const server = http.createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (request.method === 'HEAD') {
      response.writeHead(200, { 'Content-Length': bytes.length, 'Accept-Ranges': 'bytes' });
      response.end();
      return;
    }
    let start = 0;
    let end = bytes.length - 1;
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), end);
      if (start > end || start >= bytes.length) {
        response.writeHead(416, { 'Content-Range': `bytes */${bytes.length}` });
        response.end();
        return;
      }
    }
    const delayMs = pathname === '/fast.bin' ? 1 : 8;
    response.writeHead(range ? 206 : 200, {
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } : {}),
      'Content-Type': 'application/octet-stream',
    });
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);
    if (range) rangeRequests.push({ path: pathname, start, end });
    let offset = start;
    while (offset <= end && !response.destroyed) {
      const next = Math.min(offset + 128 * 1024, end + 1);
      if (!response.write(bytes.subarray(offset, next))) {
        await new Promise((resolve) => response.once('drain', resolve));
      }
      offset = next;
      await delay(delayMs);
    }
    activeRequests -= 1;
    response.end();
  });
  server.on('clientError', (error, socket) => socket.destroy());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function startTracker() {
  const swarms = new Map();
  const server = http.createServer((request, response) => {
    const rawQuery = request.url.split('?')[1] || '';
    const fields = new Map(rawQuery.split('&').map((part) => {
      const index = part.indexOf('=');
      return [part.slice(0, index), part.slice(index + 1)];
    }));
    const hash = fields.get('info_hash');
    const peerId = fields.get('peer_id');
    const port = Number(fields.get('port'));
    const event = fields.get('event');
    if (!hash || !peerId || !Number.isInteger(port)) {
      response.writeHead(400); response.end(); return;
    }
    const peers = swarms.get(hash) || new Map();
    swarms.set(hash, peers);
    if (event === 'stopped') peers.delete(peerId);
    else peers.set(peerId, { port });
    const compact = Buffer.concat([...peers.entries()].filter(([id]) => id !== peerId).map(([, peer]) => {
      const value = Buffer.alloc(6);
      value.writeUInt8(127, 0); value.writeUInt8(0, 1); value.writeUInt8(0, 2); value.writeUInt8(1, 3);
      value.writeUInt16BE(peer.port, 4);
      return value;
    }));
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.end(bencode({ interval: 1, complete: 1, incomplete: Math.max(0, peers.size - 1), peers: compact }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function startEngine(name, extraArgs = []) {
  const downloadDir = path.join(work, name);
  await mkdir(downloadDir, { recursive: true });
  const rpcPort = await freePort();
  const btPort = await freePort();
  const secret = `smoke-${name}`;
  const session = path.join(work, `${name}.session`);
  const args = [
    '--enable-rpc=true', '--rpc-listen-all=false', `--rpc-listen-port=${rpcPort}`, `--rpc-secret=${secret}`,
    '--continue=true', '--file-allocation=none', '--auto-file-renaming=false', '--allow-overwrite=false',
    '--max-concurrent-downloads=3', '--save-session-interval=1', '--force-save=true',
    `--save-session=${session}`, `--log=${path.join(work, `${name}.log`)}`, '--log-level=warn',
    '--summary-interval=0', '--show-console-readout=false', '--enable-dht=false', '--bt-enable-lpd=false',
    '--enable-peer-exchange=false', `--listen-port=${btPort}`, `--dht-listen-port=${btPort}`,
  ];
  if (!extraArgs.some((argument) => argument.startsWith('--seed-time=') || argument.startsWith('--seed-ratio='))) {
    args.push('--seed-time=0');
  }
  args.push(...extraArgs);
  if (existsSync(session)) args.push(`--input-file=${session}`);
  const child = spawn(executable, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  let processOutput = '';
  child.stdout.on('data', (data) => { processOutput += data; });
  child.stderr.on('data', (data) => { processOutput += data; });
  const engine = {
    child,
    downloadDir,
    async rpc(method, params = []) {
      const response = await fetch(`http://127.0.0.1:${rpcPort}/jsonrpc`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [`token:${secret}`, ...params] }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = await response.json();
      if (body.error) throw new Error(`${method}: ${body.error.code} ${body.error.message}`);
      return body.result;
    },
    async stop() {
      if (!engines.has(engine)) return;
      engines.delete(engine);
      if (child.exitCode !== null || child.signalCode !== null) return;
      try { await engine.rpc('aria2.saveSession'); await engine.rpc('aria2.shutdown'); } catch {}
      const exited = await Promise.race([onceExit(child), delay(3000).then(() => false)]);
      if (!exited && child.exitCode === null && child.signalCode === null) {
        child.kill();
        await Promise.race([onceExit(child), delay(1000)]);
      }
    },
  };
  engines.add(engine);
  await waitFor(async () => {
    if (child.exitCode !== null) throw new Error(`${name} 启动失败：${processOutput}`);
    try { await engine.rpc('aria2.getVersion'); return true; } catch { return false; }
  }, `${name} RPC 健康检查`, 15_000);
  return engine;
}

function makeTorrent(bytes, announce) {
  const pieceLength = 256 * 1024;
  const pieces = [];
  for (let offset = 0; offset < bytes.length; offset += pieceLength) {
    pieces.push(createHash('sha1').update(bytes.subarray(offset, offset + pieceLength)).digest());
  }
  const info = { length: bytes.length, name: 'payload.bin', 'piece length': pieceLength, pieces: Buffer.concat(pieces) };
  const encodedInfo = bencode(info);
  return { bytes: bencode({ announce, info }), infoHash: createHash('sha1').update(encodedInfo).digest('hex') };
}

function bencode(value) {
  if (Buffer.isBuffer(value)) return Buffer.concat([Buffer.from(`${value.length}:`), value]);
  if (typeof value === 'string') return bencode(Buffer.from(value));
  if (typeof value === 'number') return Buffer.from(`i${Math.trunc(value)}e`);
  if (Array.isArray(value)) return Buffer.concat([Buffer.from('l'), ...value.map(bencode), Buffer.from('e')]);
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
    return Buffer.concat([Buffer.from('d'), ...keys.map((key) => Buffer.concat([bencode(key), bencode(value[key])])), Buffer.from('e')]);
  }
  throw new Error(`无法 bencode ${typeof value}`);
}

async function waitStatus(engine, gid, expected, timeout = 30_000) {
  return waitFor(async () => {
    const status = await engine.rpc('aria2.tellStatus', [gid]);
    if (status.status === 'error') throw new Error(`任务失败 ${status.errorCode}: ${status.errorMessage}`);
    return status.status === expected;
  }, `任务 ${gid} 状态变为 ${expected}`, timeout);
}

async function waitFor(check, description, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error(`等待超时：${description}`);
}

async function assertFileHash(file) {
  const actual = sha256(await readFile(file));
  if (actual !== payloadHash) throw new Error(`${file} SHA-256 不匹配`);
}

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function onceExit(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
    child.once('exit', () => resolve(true));
  });
}
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
function closeServer(server) { return new Promise((resolve) => server.close(resolve)); }
