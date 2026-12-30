const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createReadStream, createWriteStream, existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { build: packageConfig } = require('./package.json');

const version = '5.0.1';
const targets = {
  'win32-x64': ['win64', '.zip', 'b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5', '--win', '--x64'],
  'darwin-arm64': ['macos-aarch64', '.tar.gz', '33611e51977a8289e2e124b220f727895181ef2eb9060e0987a4dc2db9cf0d6b', '--mac', '--arm64'],
  'darwin-x64': ['macos-x86_64', '.tar.gz', '31a5467a9e907f162b093267cbbab1276b15c6e709c2ea8159566a8d165beb50', '--mac', '--x64'],
  'linux-x64': ['linux-x86_64', '.tar.gz', '9f969d30cc574816077edecda65719c1c70b0aee1df1ba5fa00779ac07b8fd6e', '--linux', '--x64'],
};
async function stageTools(staging, [distribution, extension, archiveHash]) {
  const archiveDirectory = 'scrcpy-' + distribution + '-v' + version;
  const archiveName = archiveDirectory + extension;
  const archiveUrl = 'https://github.com/Genymobile/scrcpy/releases/download/v' + version + '/' + archiveName;
  const supplied = process.env.CASTTRELLIS_SCRCPY_ARCHIVE;
  const archive = supplied ? path.resolve(supplied) : path.join(staging, archiveName);
  if (!supplied) {
    const response = await fetch(archiveUrl, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body) {
      throw new Error('Could not download scrcpy. HTTP status ' + response.status);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
  }

  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== archiveHash) {
    throw new Error('The scrcpy archive does not match the official SHA-256 for v' + version);
  }

  const isWindows = process.platform === 'win32';
  execFileSync(isWindows ? 'tar.exe' : 'tar', ['-xf', archive, '-C', staging], { stdio: 'inherit' });
  const tools = path.join(staging, archiveDirectory);
  const required = isWindows
    ? ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'scrcpy.exe', 'scrcpy-server', 'LICENSE.txt']
    : ['adb', 'scrcpy', 'scrcpy-server', 'LICENSE'];
  for (const name of required) await fs.access(path.join(tools, name));
  await fs.copyFile(path.join(__dirname, 'THIRD-PARTY-SCRCPY.md'), path.join(tools, 'THIRD-PARTY-SCRCPY.md'));
  return tools;
}

async function main() {
  const macArch = process.env.CASTTRELLIS_MAC_ARCH;
  if (macArch && (process.platform !== 'linux' || !['arm64', 'x64'].includes(macArch))) {
    throw new Error('Cross-packaging requires Linux and a macOS architecture of arm64 or x64.');
  }
  const target = targets[macArch ? 'darwin-' + macArch : process.platform + '-' + process.arch];
  if (!target) throw new Error('No bundled build is configured for this host and architecture.');
  const isWindows = process.platform === 'win32';
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'casttrellis-build-'));
  try {
    const tools = await stageTools(staging, target);
    const electronDist = path.join(__dirname, 'node_modules', 'electron', 'dist');
    const config = {
      ...packageConfig,
      ...(macArch ? { mac: { ...packageConfig.mac, identity: null } } : {}),
      directories: { ...packageConfig.directories, output: 'release/bundled' },
      extraResources: [
        ...(isWindows ? packageConfig.extraResources : []),
        { from: tools, to: 'scrcpy-tools' },
      ],
    };
    if (isWindows && existsSync(path.join(electronDist, 'electron.exe'))) {
      config.electronDist = electronDist;
    }
    const configPath = path.join(staging, 'electron-builder.json');
    await fs.writeFile(configPath, JSON.stringify(config, null, 2));
    const builder = require.resolve('electron-builder/out/cli/cli.js');
    execFileSync(process.execPath, [builder, target[3], target[4], '--config', configPath, ...process.argv.slice(2)], {
      cwd: __dirname,
      stdio: 'inherit',
    });
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
