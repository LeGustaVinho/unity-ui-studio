export type UpdateDistributionType =
  | 'nsis'
  | 'portable'
  | 'mac-signed'
  | 'mac-unsigned'
  | 'dev';

export type UpdateStatusPhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  | 'ready-to-install'
  | 'shell-update-required'
  | 'error';

export type UpdateInstallKind = 'app-diff' | 'shell-installer' | 'manual-download';

export interface UpdateProgressInfo {
  percent: number;
  downloadedBytes: number;
  totalDiffBytes: number;
  fullPayloadBytes: number;
  reusedPercent: number;
  filesTotal: number;
  filesUpdated: number;
}

export interface UpdateRollbackNotice {
  failedVersion: string;
  restoredVersion: string;
  at: string;
  reason: string;
}

export interface UpdateStatusSnapshot {
  phase: UpdateStatusPhase;
  currentVersion: string;
  shellVersion: string;
  bundledVersion: string;
  distributionType: UpdateDistributionType;
  isPackaged: boolean;
  availableVersion: string | null;
  installKind: UpdateInstallKind | null;
  releaseNotes: string | null;
  releaseUrl: string | null;
  downloadUrl: string | null;
  progress: UpdateProgressInfo | null;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  rollbackNotice: UpdateRollbackNotice | null;
}
