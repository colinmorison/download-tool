import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '1.37.0';
const BASE_URL = `https://github.com/aria2/aria2/releases/download/release-${VERSION}`;
const SOURCE_NAME = `aria2-${VERSION}.tar.xz`;
const WINDOWS_NAME = `aria2-${VERSION}-win-64bit-build1.zip`;
const CHECKSUMS = {
  [SOURCE_NAME]: '60a420ad7085eb616cb6e2bdf0a7206d68ff3d37fb5a956dc44242eb2f79b66b',
  [WINDOWS_NAME]: '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288',
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argumentIndex = process.argv.indexOf('--target');
const target = argumentIndex >= 0 ? process.argv[argumentIndex + 1] : hostTarget();
const supported = ['aarch64-apple-darwin', 'x86_64-apple-darwin', 'x86_64-pc-windows-msvc'];
if (!supported.includes(target)) throw new Error(`不支持的目标架构：${target}`);
if (target.endsWith('apple-darwin') && process.platform !== 'darwin') {
  throw new Error('macOS 引擎需要在 macOS 上编译');
}
if (target.endsWith('windows-msvc') && process.platform !== 'win32') {
  throw new Error('Windows 引擎请在 Windows runner 上准备');
}

const outputName = `aria2c-${target}${target.includes('windows') ? '.exe' : ''}`;
const output = path.join(root, 'src-tauri', 'binaries', outputName);
const licenses = path.join(root, 'src-tauri', 'licenses');
const work = await mkdtemp(path.join(tmpdir(), `swiftdown-aria2-${target}-`));

try {
  await mkdir(path.dirname(output), { recursive: true });
  await mkdir(licenses, { recursive: true });
  const sourceArchive = await downloadVerified(SOURCE_NAME, path.join(work, 'source-download'));
  await copyFile(sourceArchive, path.join(licenses, SOURCE_NAME));

  if (target.includes('windows')) {
    const archive = await downloadVerified(WINDOWS_NAME, path.join(work, 'windows-download'));
    const extracted = path.join(work, 'windows-extracted');
    await mkdir(extracted);
    run('tar', ['-xf', archive, '-C', extracted]);
    const executable = await findFile(extracted, 'aria2c.exe');
    if (!executable) throw new Error('Windows 发布包中未找到 aria2c.exe');
    await copyFile(executable, output);
    const copying = await findFile(extracted, 'COPYING');
    if (!copying) throw new Error('Windows 发布包中未找到 COPYING');
    await copyFile(copying, path.join(licenses, 'aria2-COPYING.txt'));
  } else {
    const extracted = path.join(work, 'source-extracted');
    const build = path.join(work, 'build');
    await mkdir(extracted);
    await mkdir(build);
    run('tar', ['-xJf', sourceArchive, '-C', extracted]);
    const source = path.join(extracted, `aria2-${VERSION}`);
    run('bash', [path.join(root, 'scripts', 'build-aria2-macos.sh'), source, build, target, output], root);
    await copyFile(path.join(source, 'COPYING'), path.join(licenses, 'aria2-COPYING.txt'));
    await chmod(output, 0o755);
  }

  const manifest = {
    version: VERSION,
    target,
    source: `${BASE_URL}/${SOURCE_NAME}`,
    sourceSha256: CHECKSUMS[SOURCE_NAME],
    binarySha256: createHash('sha256').update(await readFile(output)).digest('hex'),
  };
  await writeFile(path.join(licenses, `aria2-${target}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`已准备 ${output}`);
} finally {
  await rm(work, { recursive: true, force: true });
}

function hostTarget() {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  if (process.platform === 'win32' && process.arch === 'x64') return 'x86_64-pc-windows-msvc';
  throw new Error(`无法识别当前构建平台：${process.platform}/${process.arch}`);
}

async function downloadVerified(name, parent) {
  await mkdir(parent);
  const destination = path.join(parent, name);
  console.log(`下载 ${BASE_URL}/${name}`);
  run('curl', [
    '--fail', '--location', '--silent', '--show-error',
    '--proto', '=https', '--retry', '3', '--connect-timeout', '30', '--max-time', '300',
    `${BASE_URL}/${name}`, '--output', destination,
  ]);
  const actual = createHash('sha256').update(await readFile(destination)).digest('hex');
  if (actual !== CHECKSUMS[name]) {
    throw new Error(`${name} SHA-256 不匹配，预期 ${CHECKSUMS[name]}，实际 ${actual}`);
  }
  return destination;
}

async function findFile(directory, name) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isFile() && entry.name === name) return fullPath;
    if (entry.isDirectory()) {
      const found = await findFile(fullPath, name);
      if (found) return found;
    }
  }
  return null;
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} 退出码 ${result.status}`);
}
