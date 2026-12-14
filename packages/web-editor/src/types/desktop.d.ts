import type { SupportedLocale } from '@unity-ui-studio/schema';

export type DesktopUpdateDistributionType =
  | 'nsis'
  | 'portable'
  | 'mac-signed'
  | 'mac-unsigned'
  | 'dev';

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  | 'ready-to-install'
  | 'shell-update-required'
  | 'error';

export type DesktopUpdateInstallKind =
  | 'app-diff'
  | 'shell-installer'
  | 'manual-download';

export interface DesktopUpdateProgress {
  percent: number;
  downloadedBytes: number;
  totalDiffBytes: number;
  fullPayloadBytes: number;
  reusedPercent: number;
  filesTotal: number;
  filesUpdated: number;
}

export interface DesktopUpdateRollbackNotice {
  failedVersion: string;
  restoredVersion: string;
  at: string;
  reason: string;
}

export interface DesktopUpdateSnapshot {
  phase: DesktopUpdatePhase;
  currentVersion: string;
  shellVersion: string;
  bundledVersion: string;
  distributionType: DesktopUpdateDistributionType;
  isPackaged: boolean;
  availableVersion: string | null;
  installKind: DesktopUpdateInstallKind | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  progress: DesktopUpdateProgress | null;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  rollbackNotice: DesktopUpdateRollbackNotice | null;
}

export interface DesktopMenuSyncState {
  mode?: 'design' | 'flow' | 'play';
  showAnchors?: boolean;
  showGrid?: boolean;
  showComments?: boolean;
  advancedMode?: boolean;
  showLeftSidebar?: boolean;
  showRightInspector?: boolean;
  leftTab?: 'features' | 'hierarchy' | 'assets' | 'comments';
  activeDevicePresetId?: string;
  devicePresets?: Array<{ id: string; name: string; width: number; height: number }>;
  activeProjectDir?: string | null;
  recentProjects?: Array<{
    id: string;
    name: string;
    dirPath: string;
    lastOpenedAt: string;
  }>;
}

export interface UIStudioDesktopBridge {
  isDesktop: boolean;
  platform: string;
  pickFolder: (defaultPath?: string, title?: string) => Promise<string | null>;
  pickFile?: (options?: {
    defaultPath?: string;
    title?: string;
    filters?: Array<{ name: string; extensions: string[] }>;
    allowDirectories?: boolean;
  }) => Promise<string | null>;
  setLocale?: (locale: SupportedLocale) => Promise<void>;
  writeClipboard?: (text: string) => Promise<boolean>;
  revealPath?: (targetPath: string) => Promise<boolean>;
  syncMenuState?: (state: DesktopMenuSyncState) => Promise<void>;
  toggleAlwaysOnTop?: () => Promise<boolean>;
  getUpdateState?: () => Promise<DesktopUpdateSnapshot>;
  checkForUpdates?: () => Promise<DesktopUpdateSnapshot>;
  downloadUpdate?: () => Promise<DesktopUpdateSnapshot>;
  installAndRestart?: () => Promise<void>;
  openReleasePage?: (url?: string) => Promise<void>;
  dismissRollbackNotice?: () => Promise<DesktopUpdateSnapshot>;
  onUpdateStatus?: (
    callback: (status: DesktopUpdateSnapshot) => void
  ) => () => void;
}

export interface UIStudioViewportBridge {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomTo100: () => void;
  fitToViewport: () => void;
  zoomToSelection: () => void;
}

declare global {
  interface Window {
    uistudioDesktop?: UIStudioDesktopBridge;
    __uistudioI18n?: {
      setLocale: (locale: SupportedLocale) => void;
    };
    __uistudioViewport?: UIStudioViewportBridge;
    __uistudioModals?: {
      openAgentPlugins: () => void;
      openWhatsNew: () => void;
    };
    __uistudioCommands?: {
      run: (command: string, payload?: unknown) => void;
    };
  }
}

export {};
