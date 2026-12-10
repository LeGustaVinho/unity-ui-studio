import os from 'node:os';
import path from 'node:path';

/**
 * Deterministic cross-platform directory for Unity UI Studio incremental updates.
 * Shared between the Electron shell (`main.ts`) and the packaged CLI bootstrap (`uistudio.cjs`),
 * and always user-writable (no UAC on Windows, works under App Translocation on macOS).
 */
export function getDefaultUpdatesRootDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  const override = env.UISTUDIO_UPDATES_DIR?.trim();
  if (override && path.isAbsolute(override)) {
    return path.resolve(override);
  }
  if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');
    return path.win32.join(localAppData, 'unity-ui-studio', 'updates');
  }
  if (platform === 'darwin') {
    return path.posix.join(
      homeDir,
      'Library',
      'Application Support',
      'unity-ui-studio',
      'updates'
    );
  }
  const xdgData = env.XDG_DATA_HOME || path.posix.join(homeDir, '.local', 'share');
  return path.posix.join(xdgData, 'unity-ui-studio', 'updates');
}

export interface UpdatesLayoutPaths {
  rootDir: string;
  stateFile: string;
  releasesDir: string;
  stagingDir: string;
}

export function getUpdatesLayoutPaths(
  updatesRootDir: string = getDefaultUpdatesRootDir()
): UpdatesLayoutPaths {
  const rootDir = path.resolve(updatesRootDir);
  return {
    rootDir,
    stateFile: path.join(rootDir, 'state.json'),
    releasesDir: path.join(rootDir, 'releases'),
    stagingDir: path.join(rootDir, 'staging'),
  };
}

export function getReleaseDir(updatesRootDir: string, version: string): string {
  return path.join(getUpdatesLayoutPaths(updatesRootDir).releasesDir, version);
}
