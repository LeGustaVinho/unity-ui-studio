import type http from 'node:http';
import type { BrowserWindow } from 'electron';
import type { UpdateStatusSnapshot } from './updater/types.js';

export interface ShellUpdaterApi {
  getSnapshot: () => UpdateStatusSnapshot;
  subscribe: (listener: (snapshot: UpdateStatusSnapshot) => void) => () => void;
  checkForUpdates: (options?: {
    autoDownload?: boolean;
    manual?: boolean;
  }) => Promise<UpdateStatusSnapshot>;
  downloadLatestDiff: () => Promise<UpdateStatusSnapshot>;
  installAndRestart: () => Promise<void>;
  openReleasePage: (explicitUrl?: string) => Promise<void>;
}

export interface ShellRuntimeContext {
  isPackaged: boolean;
  effectiveVersion: string;
  shellVersion: string;
  bundledVersion: string;
  webDistDir: string;
  bundledUnityPackageDir: string;
  bundledAgentPluginDir?: string;
  cliLauncherPath?: string;
  iconPngPath: string;
  cliDocPath: string;
  studioRoot: string;
  bridgePort: number;
  createMainWindow: (url: string, onFirstLoad?: () => void) => BrowserWindow;
  getMainWindow: () => BrowserWindow | null;
  markBootHealthy: () => void;
  registerServerHandle: (server: http.Server | null) => void;
  updater: ShellUpdaterApi;
}

export interface DesktopRuntimeHandle {
  shutdown: () => Promise<void>;
  handleActivate: () => void;
}

export interface DesktopRuntimeModule {
  startDesktopRuntime: (
    ctx: ShellRuntimeContext
  ) => Promise<DesktopRuntimeHandle>;
}
