import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, join } from 'node:path';
import { copyFile, lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { verifyUpdateManifest, verifyUpdateArtifact } from '../dist/core/updates.js';

const exec = promisify(execFile);
async function regular(path, max) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > max) throw Error('Select a regular update file within the size limit.');
  return readFile(path);
}

// Called only by the main process. The renderer cannot choose paths, trust
// roots or commands. Retain the exact verified bytes across native confirmation.
export async function reviewUpdate(metadataPath, options, appImage) {
  const metadata = JSON.parse((await regular(metadataPath, 32768)).toString('utf8'));
  const { manifest, keyId } = verifyUpdateManifest(metadata, options);
  const name = 'SoroBox-' + manifest.releaseVersion;
  const windows = options.currentPlatform === 'win32';
  const suffix = windows ? '-win32-x64-Setup.exe' : appImage ? '-linux-x64.AppImage' : '-linux-x64.tar.gz';
  if (manifest.artifact.fileName !== name + suffix)
    throw Error('Choose the signed manifest for the matching installer (' + suffix + ').');
  const bytes = await regular(join(dirname(metadataPath), name + suffix), manifest.artifact.size);
  verifyUpdateArtifact(manifest, bytes);
  return {
    version: manifest.releaseVersion, keyId, file: name + suffix,
    async install(cache, launch) {
      verifyUpdateArtifact(manifest, bytes);
      if (appImage && !windows) {
        if (!basename(appImage).endsWith('.AppImage') || !(await lstat(appImage)).isFile())
          throw Error('Open a regular AppImage file to update in place.');
        const temp = await mkdtemp(join(dirname(appImage), '.sorobox-update-'));
        try {
          await writeFile(join(temp, 'new'), bytes, {mode: 0o755});
          await copyFile(appImage, join(temp, 'old'));
          await rename(join(temp, 'old'), appImage + '.previous');
          await rename(join(temp, 'new'), appImage);
        } finally {
          await rm(temp, {recursive: true, force: true});
        }
        return 'Restart SoroBox. To roll back, rename the adjacent .previous file to the original AppImage name.';
      }
      await mkdir(cache, {recursive: true, mode: 0o700});
      const temp = await mkdtemp(join(cache, 'install-'));
      const packagePath = join(temp, name + suffix);
      try {
        await writeFile(packagePath, bytes, {mode: 0o600});
        if (windows) {
          const error = await launch(packagePath);
          if (error) throw Error(error);
          return 'The verified installer has opened. Close SoroBox to continue. Keep your previous installer for rollback.';
        }
        await exec('tar', ['--no-same-owner', '-xzf', packagePath, '-C', temp], {timeout: 120000});
        await exec('/bin/sh', [join(temp, name + '-linux-x64', 'install.sh')], {timeout: 120000});
        return 'Restart from the installed launcher. Use the installed rollback.sh to return to the previous build.';
      } finally {
        // Windows must keep the executable available until Setup exits.
        if (!windows) await rm(temp, {recursive: true, force: true});
      }
    },
  };
}
