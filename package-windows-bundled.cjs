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
const archiveName = 'scrcpy-win64-v' + version + '.zip';
const archiveUrl = 'https://github.com/Genymobile/scrcpy/releases/download/v' + version + '/' + archiveName;
const archiveHash = 'b12a2c4ee8be317422451fc7dcf8ee20a71b5ea7ef9ad73ddd825a25316227a5';

async function stageTools(staging) {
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

  execFileSync('tar.exe', ['-xf', archive, '-C', staging], { stdio: 'inherit' });
  const tools = path.join(staging, archiveName.slice(0, -4));
  const required = ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'scrcpy.exe', 'scrcpy-server', 'LICENSE.txt'];
  for (const name of required) await fs.access(path.join(tools, name));
  await fs.copyFile(path.join(__dirname, 'THIRD-PARTY-SCRCPY.md'), path.join(tools, 'THIRD-PARTY-SCRCPY.md'));
  return tools;
}

async function main() {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'casttrellis-build-'));
  try {
    const tools = await stageTools(staging);
    const electronDist = path.join(__dirname, 'node_modules', 'electron', 'dist');
    const config = {
      ...packageConfig,
      directories: { ...packageConfig.directories, output: 'release/bundled' },
      extraResources: [...packageConfig.extraResources, { from: tools, to: 'scrcpy-tools' }],
    };
    if (existsSync(path.join(electronDist, 'electron.exe'))) {
      config.electronDist = electronDist;
    }
    const configPath = path.join(staging, 'electron-builder.json');
    await fs.writeFile(configPath, JSON.stringify(config, null, 2));
    const builder = require.resolve('electron-builder/out/cli/cli.js');
    execFileSync(process.execPath, [builder, '--win', '--x64', '--config', configPath, ...process.argv.slice(2)], {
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
