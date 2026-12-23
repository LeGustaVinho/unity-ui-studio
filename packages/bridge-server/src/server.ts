import http from 'node:http';
import path from 'node:path';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import express from 'express';
import cors from 'cors';
import { WebSocketServer, WebSocket } from 'ws';
import {
  collectNodesDirectReferences,
  collectScreenDirectReferences,
  createBlankProject,
  createId,
  detectLocaleFromAcceptLanguage,
  devicePresetSchema,
  type FontAsset,
  isSupportedLocale,
  normalizeLocale,
  type DevicePreset,
  type PrefabAsset,
  type ScreenDocument,
  type SpriteAsset,
  type SpriteAtlasAsset,
  type SupportedLocale,
  UIStudioProject,
  unitySyncCatalogSchema,
  unitySyncDeltaBeginSchema,
  unitySyncDeltaChunkSchema,
  unitySyncDeltaCommitSchema,
  unitySyncDeltaSchema,
  type UnitySyncEditorResolution,
} from '@unity-ui-studio/schema';
import { tBridge } from './i18n.js';
import {
  type ConsistentProjectSnapshotFiles,
  type ExtraReferencedAssetsInput,
  type LocalBinaryAssetFileInfo,
  LocalProjectStore,
  type ProjectMetaPatch,
} from './projectStore.js';
import {
  BACKUP_ENVELOPE_FORMAT,
  BACKUP_FILE_SUFFIX,
  BACKUP_INDEX_FORMAT,
  DEFAULT_BACKUP_INTERVAL_MS,
  DEFAULT_MAX_SNAPSHOTS_PER_PROJECT,
  getDefaultBackupsRootDir,
  isBackupDirIsolatedFromPersistence,
  ProjectBackupManager,
  validateSnapshotFilesStrict,
  type BackedUpProjectSummary,
  type BackupLocalAssetRef,
  type BackupProjectIndex,
  type BackupProjectStatus,
  type BackupSnapshotResult,
  type BackupSnapshotStats,
  type BackupSnapshotSummary,
  type BackupsOverview,
  type BackupTrigger,
  type BackupVerificationResult,
  type ProjectBackupEnvelope,
  type ProjectBackupManagerOptions,
  type RestoreBackupResult,
} from './projectBackupManager.js';
import { ensureWorkspaceGitignore } from './workspaceGitignore.js';
import { UnityCatalogManager } from './unityCatalogManager.js';
import { UnitySyncOrchestrator } from './unitySyncOrchestrator.js';
import type { UnityCliClient } from './unityCli.js';
import {
  isNonBrowserImageExt,
  isPsdExt,
  PsdRasterCache,
} from './psdRasterizer.js';
import {
  buildUnityExportBundle,
  exportDirectToUnityProject,
} from './bundleExporter.js';
import {
  clearRecentProjects,
  getCustomUnityEditorPaths,
  getDefaultWorkspaceConfigPath,
  getExternalProjectDirs,
  getRecentProjects,
  getSavedDevicePresets,
  getSavedWorkspaceUnityLink,
  loadWorkspaceConfig,
  recordRecentProject,
  registerExternalProjectDir,
  removeExternalProjectDir,
  removeRecentProject,
  resolveInitialProjectsRoot,
  saveCustomUnityEditorPath,
  saveLastSeenAppVersion,
  saveUserDevicePresets,
  saveWorkspaceConfig,
  saveWorkspaceUnityLink,
} from './workspaceConfig.js';
import { compareSemver } from './unityPackageInstaller.js';
import {
  isPathWithinRoot,
  resolveLocalPlatformPath,
  sanitizeUserInputPath,
} from './unityPathUtils.js';
import {
  ALL_AGENT_TARGETS,
  getAgentPluginStatus,
  installAgentPlugins,
  uninstallAgentPlugins,
  type AgentInstallMode,
  type AgentInstallScope,
  type AgentTargetId,
} from './agentPluginInstaller.js';
import {
  AsyncRenderMutex,
  RenderSessionStore,
  renderImageBuffer,
  type ImageExportFormat,
  type ImageRenderTargetKind,
  type RenderCaptureSessionFactory,
} from './render/imageRenderer.js';
import { RenderEngineError } from './render/browserDiscovery.js';

export {
  clearRecentProjects,
  getDefaultWorkspaceConfigPath,
  getExternalProjectDirs,
  getRecentProjects,
  getSavedDevicePresets,
  getSavedWorkspaceUnityLink,
  loadWorkspaceConfig,
  recordRecentProject,
  registerExternalProjectDir,
  removeExternalProjectDir,
  removeRecentProject,
  resolveInitialProjectsRoot,
  saveLastSeenAppVersion,
  saveUserDevicePresets,
  saveWorkspaceConfig,
  saveWorkspaceLocale,
  saveWorkspaceUnityLink,
  type RecentProjectEntry,
} from './workspaceConfig.js';
export { BRIDGE_TRANSLATIONS, tBridge } from './i18n.js';
export {
  LocalProjectStore,
  type ConsistentProjectSnapshotFiles,
  type ExtraReferencedAssetsInput,
  type LoadProjectWithMigrationResult,
  type LocalBinaryAssetFileInfo,
  type LocalProjectStoreOptions,
  type PathInspectionResult,
  type ProjectLoadProgress,
  type ProjectMigrationFileMetric,
  type ProjectMigrationReport,
  type ProjectStorageFormat,
  type ProjectSummary,
  type ShardedProjectManifest,
  type ShardedV2ProjectManifest,
} from './projectStore.js';
export {
  BACKUP_ENVELOPE_FORMAT,
  BACKUP_FILE_SUFFIX,
  BACKUP_INDEX_FORMAT,
  DEFAULT_BACKUP_INTERVAL_MS,
  DEFAULT_MAX_SNAPSHOTS_PER_PROJECT,
  getDefaultBackupsRootDir,
  isBackupDirIsolatedFromPersistence,
  ProjectBackupManager,
  validateSnapshotFilesStrict,
  type BackedUpProjectSummary,
  type BackupLocalAssetRef,
  type BackupProjectIndex,
  type BackupProjectStatus,
  type BackupSnapshotResult,
  type BackupSnapshotStats,
  type BackupSnapshotSummary,
  type BackupsOverview,
  type BackupTrigger,
  type BackupVerificationResult,
  type ProjectBackupEnvelope,
  type ProjectBackupManagerOptions,
  type RestoreBackupResult,
} from './projectBackupManager.js';
export {
  buildManagedGitignoreBlock,
  ensureWorkspaceGitignore,
  WORKSPACE_GITIGNORE_BEGIN,
  WORKSPACE_GITIGNORE_END,
  WORKSPACE_GITIGNORE_ENTRIES,
} from './workspaceGitignore.js';
export { DEFAULT_MAX_SHARD_BYTES } from './projectStorageV2.js';
export { UnityCatalogManager } from './unityCatalogManager.js';
export {
  buildUnityExportBundle,
  exportDirectToUnityProject,
  type ExportBundleResult,
} from './bundleExporter.js';
export { readImageDimensions } from './metaParser.js';
export {
  getStableUnityPackageCacheDir,
  stageBundledUnityPackage,
} from './unityPackageInstaller.js';
export {
  isForeignOsPath,
  isPathWithinRoot,
  isWindowsStylePath,
  normalizeRelativeAssetPath,
  resolveLocalPlatformPath,
  sanitizeUserInputPath,
} from './unityPathUtils.js';
export {
  AGENT_PLUGIN_NAME,
  ALL_AGENT_TARGETS,
  getAgentPluginStatus,
  installAgentPlugins,
  resolveAgentPluginSourceDir,
  resolveCliBinaryInfo,
  syncInstalledAgentPluginsIfPresent,
  uninstallAgentPlugins,
  type AgentInstallActionResult,
  type AgentInstallBatchResult,
  type AgentInstallMode,
  type AgentInstallScope,
  type AgentInstallStatus,
  type AgentPluginEnvOptions,
  type AgentPluginStatusReport,
  type AgentTargetId,
} from './agentPluginInstaller.js';
export {
  discoverChromiumBrowser,
  RenderEngineError,
  requireChromiumBrowser,
  type DiscoveredBrowser,
} from './render/browserDiscovery.js';
export {
  CdpPageSession,
  HeadlessCdpBrowser,
  type CdpLaunchOptions,
} from './render/cdpClient.js';
export {
  AsyncRenderMutex,
  buildRenderRouteUrl,
  createChromiumCaptureFactory,
  renderImageBuffer,
  renderImageWithPage,
  RenderSessionStore,
  type EphemeralRenderSessionPayload,
  type ImageExportFormat,
  type ImageRenderTargetKind,
  type PageRenderStatePayload,
  type RenderCaptureClip,
  type RenderCaptureLease,
  type RenderCapturePage,
  type RenderCaptureSessionFactory,
  type RenderImageBufferResult,
  type RenderImageRequest,
} from './render/imageRenderer.js';

export interface AppReleaseRuntimeInfo {
  currentVersion: string;
  bundledVersion?: string;
  isStagedUpdate?: boolean;
  releaseNotes?: string | null;
  releaseUrl?: string | null;
}

export interface WhatsNewNotice {
  previousVersion: string | null;
  currentVersion: string;
  releaseNotes: string | null;
  releaseUrl: string | null;
}

export interface BridgeServerOptions {
  port: number;
  /**
   * Optional explicit features/projects root folder.
   * When omitted, Bridge Server reads UISTUDIO_PROJECTS_ROOT or the saved user workspace.json.
   * When null (or no config exists yet), the user MUST declare a folder before saving/loading features.
   */
  projectsRoot?: string | null;
  /** Optional override for the user workspace config file path (primarily for tests). */
  configFilePath?: string;
  defaultUnityProjectPath?: string;
  /** Optional path to compiled web-editor dist/ folder to serve UI directly from Bridge. */
  webDistDir?: string;
  /** Path to bundled packages/unity-package directory (dev repo or Electron extraResources). */
  bundledUnityPackageDir?: string;
  /** Path to bundled plugins/unity-ui-studio directory (dev repo or Electron extraResources). */
  bundledAgentPluginDir?: string;
  /** Optional explicit CLI launcher executable path (e.g. packaged Desktop uistudio.cmd / uistudio). */
  cliLauncherPath?: string;
  /** Optional home directory override for agent plugin detection/installation (primarily for tests). */
  agentHomeDir?: string;
  /** Optional runtime release metadata used for post-update "What's New" changelog notification. */
  appReleaseInfo?: AppReleaseRuntimeInfo;
  /** Optional custom Unity CLI client (primarily for automated tests). */
  unityCliClient?: UnityCliClient;
  /** Optional override for local Unity package staging cache dir (primarily for tests). */
  unityPackageCacheDir?: string;
  /** Optional custom headless capture page factory (e.g. Electron hidden BrowserWindow CDP). */
  customCapturePageFactory?: RenderCaptureSessionFactory;
  /** Optional explicit root directory for rotating project backups (always outside persistence). */
  backupsRootDir?: string;
  /** Periodic automatic backup interval in milliseconds (default: 5 minutes). */
  backupIntervalMs?: number;
  /** Maximum rotating snapshots kept per project (default: 12). */
  maxBackupsPerProject?: number;
  /** Disable automatic background backups (primarily for focused tests). */
  disableAutoBackups?: boolean;
}

/**
 * Resolves an explicitly configured local Unity project path via `UNITY_PROJECT_PATH`.
 * Deliberately avoids scanning sibling directories of the Unity UI Studio installation
 * folder so unrelated Unity projects on disk never override the user's configured project.
 */
export function detectLocalUnityProject(_studioRoot: string): string | undefined {
  if (
    process.env.UNITY_PROJECT_PATH &&
    fsSync.existsSync(path.join(process.env.UNITY_PROJECT_PATH, 'Assets'))
  ) {
    return path.resolve(process.env.UNITY_PROJECT_PATH);
  }
  return undefined;
}

export function createBridgeServer(options: BridgeServerOptions) {
  const app = express();
  const configFilePath = options.configFilePath ?? getDefaultWorkspaceConfigPath();
  const unityCatalog = new UnityCatalogManager();
  const renderSessions = new RenderSessionStore(60_000);
  const renderMutex = new AsyncRenderMutex();

  let activeProjectsRoot: string | null = null;
  let activeStore: LocalProjectStore | null = null;
  let activeRasterCache: PsdRasterCache | null = null;
  let activeLegacyCatalogCachePath: string | null = null;

  app.use(cors());
  app.use(express.json({ limit: '512mb' }));

  const server = http.createServer(app);
  server.requestTimeout = 0;
  server.headersTimeout = 120_000;
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcast = (event: string, payload: unknown) => {
    const msg = JSON.stringify({ event, payload, timestamp: Date.now() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  };

  const backupManager = new ProjectBackupManager({
    getStore: () => activeStore,
    getProjectsRoot: () => activeProjectsRoot,
    backupsRootDir: options.backupsRootDir,
    intervalMs: options.backupIntervalMs,
    maxSnapshotsPerProject: options.maxBackupsPerProject,
    enabled: !options.disableAutoBackups,
  });
  backupManager.start();
  server.on('close', () => {
    backupManager.stop();
  });

  const getBridgeBaseUrl = () => {
    const addr = server.address();
    if (addr && typeof addr === 'object' && addr.port) {
      return `http://127.0.0.1:${addr.port}`;
    }
    return `http://127.0.0.1:${options.port || 4173}`;
  };

  const defaultBundledUnityPackageDir =
    options.bundledUnityPackageDir ??
    path.resolve(process.cwd(), 'packages', 'unity-package');

  const syncOrchestrator = new UnitySyncOrchestrator({
    catalogManager: unityCatalog,
    bundledUnityPackageDir: defaultBundledUnityPackageDir,
    getBridgeBaseUrl,
    broadcast,
    cliClient: options.unityCliClient,
    packageCacheDir: options.unityPackageCacheDir,
    getCustomEditorPaths: () => getCustomUnityEditorPaths(configFilePath),
    onSaveCustomEditorPath: async (editorPath) => {
      await saveCustomUnityEditorPath(editorPath, configFilePath);
    },
  });

  const hydrateProjectAssets = (project: UIStudioProject): UIStudioProject => {
    const fallbackUnityPath =
      getEffectiveUnityDefaults().projectPath ?? options.defaultUnityProjectPath;
    const added = unityCatalog.hydrateFromProject(project, fallbackUnityPath);
    if (added > 0) {
      missingUnityGuidExpiry.clear();
    }
    for (const s of Object.values(project.assets?.sprites ?? {})) {
      if (s.source === 'unity-sync' && s.unityGuid) {
        s.url = `/api/unity/asset/${s.unityGuid}`;
      } else if (s.source === 'local' && s.path && !s.url) {
        s.url = `/api/projects/${encodeURIComponent(project.id)}/file/${s.path}`;
      }
    }
    for (const f of Object.values(project.assets?.fonts ?? {})) {
      if (f.source === 'unity-sync' && f.unityFontGuid) {
        f.url = `/api/unity/asset/${f.unityFontGuid}`;
      } else if (f.source === 'local' && f.path && !f.url) {
        f.url = `/api/projects/${encodeURIComponent(project.id)}/file/${f.path}`;
      }
    }
    return project;
  };

  let hydrateAllInFlight: Promise<void> | null = null;
  let hydrateGeneration = 0;
  const missingUnityGuidExpiry = new Map<string, number>();
  const MISSING_UNITY_GUID_TTL_MS = 15_000;

  const hydrateAllStoredProjects = async () => {
    const store = activeStore;
    if (!store) return;
    if (hydrateAllInFlight) return hydrateAllInFlight;
    const myGen = hydrateGeneration;
    let runPromise: Promise<void> | null = null;
    runPromise = (async () => {
      try {
        const fallbackUnityPath =
          getEffectiveUnityDefaults().projectPath ?? options.defaultUnityProjectPath;
        const summaries = await store.listProjects();
        for (const s of summaries) {
          if (myGen !== hydrateGeneration) return;
          const loaded = await store.loadProjectAssetsOnly(s.id);
          if (myGen !== hydrateGeneration) return;
          if (loaded) {
            unityCatalog.hydrateFromProject(loaded, fallbackUnityPath);
          }
        }
      } catch {
        // ignore startup hydration error
      } finally {
        if (hydrateAllInFlight === runPromise) {
          hydrateAllInFlight = null;
        }
      }
    })();
    hydrateAllInFlight = runPromise;
    return runPromise;
  };

  const getFallbackCacheRoot = () =>
    path.join(path.dirname(configFilePath), '_cache');

  const ensureStoreForExternalProjects = (): LocalProjectStore => {
    if (!activeStore) {
      const externalDirs = getExternalProjectDirs(configFilePath);
      activeStore = new LocalProjectStore(activeProjectsRoot, externalDirs);
      const cacheRoot = activeProjectsRoot ?? getFallbackCacheRoot();
      activeRasterCache = new PsdRasterCache(
        path.join(cacheRoot, '_unity-raster-cache')
      );
      activeLegacyCatalogCachePath = path.join(
        cacheRoot,
        '_unity-catalog-cache.json'
      );
      unityCatalog.setRasterCache(activeRasterCache);
      unityCatalog.setSyncStorageRoot(path.join(cacheRoot, '_unity-sync'));
    }
    return activeStore;
  };

  const applyProjectsRoot = async (nextRoot: string | null) => {
    hydrateGeneration++;
    hydrateAllInFlight = null;
    missingUnityGuidExpiry.clear();
    activeProjectsRoot = nextRoot;
    unityCatalog.resetActiveState();
    const externalDirs = getExternalProjectDirs(configFilePath);
    if (!nextRoot && Object.keys(externalDirs).length === 0) {
      activeStore = null;
      activeRasterCache = null;
      activeLegacyCatalogCachePath = null;
      unityCatalog.setRasterCache(undefined);
      unityCatalog.setSyncStorageRoot(undefined);
      return;
    }
    const cacheRoot = nextRoot ?? getFallbackCacheRoot();
    activeStore = new LocalProjectStore(nextRoot, externalDirs);
    activeRasterCache = new PsdRasterCache(
      path.join(cacheRoot, '_unity-raster-cache')
    );
    activeLegacyCatalogCachePath = path.join(
      cacheRoot,
      '_unity-catalog-cache.json'
    );
    unityCatalog.setRasterCache(activeRasterCache);
    unityCatalog.setSyncStorageRoot(path.join(cacheRoot, '_unity-sync'));
    if (nextRoot) {
      await ensureWorkspaceGitignore(nextRoot).catch(() => undefined);
    }
    await unityCatalog.loadMostRecentCachedCatalog(activeLegacyCatalogCachePath, {
      metadataOnly: true,
    });
    // Hydrate remaining stored project asset GUIDs in the background without blocking workspace switch
    void hydrateAllStoredProjects().catch(() => undefined);
  };

  let startupCatalogMetaPromise: Promise<void> = Promise.resolve();

  const initialRoot = resolveInitialProjectsRoot(options.projectsRoot, configFilePath);
  const initialExternalDirs =
    options.projectsRoot === null ? {} : getExternalProjectDirs(configFilePath);
  if (initialRoot || Object.keys(initialExternalDirs).length > 0) {
    activeProjectsRoot = initialRoot;
    const cacheRoot = initialRoot ?? getFallbackCacheRoot();
    activeStore = new LocalProjectStore(initialRoot, initialExternalDirs);
    activeRasterCache = new PsdRasterCache(
      path.join(cacheRoot, '_unity-raster-cache')
    );
    activeLegacyCatalogCachePath = path.join(
      cacheRoot,
      '_unity-catalog-cache.json'
    );
    unityCatalog.setRasterCache(activeRasterCache);
    unityCatalog.setSyncStorageRoot(path.join(cacheRoot, '_unity-sync'));
    // Fast metadata-only catalog warm + .gitignore check (~5-45ms) so /api/health & /api/workspace respond immediately
    startupCatalogMetaPromise = Promise.all([
      initialRoot
        ? ensureWorkspaceGitignore(initialRoot).catch(() => undefined)
        : Promise.resolve(),
      unityCatalog
        .loadMostRecentCachedCatalog(activeLegacyCatalogCachePath!, {
          metadataOnly: true,
        })
        .catch(() => false),
    ]).then(() => undefined);
    // Non-blocking background maintenance (multi-project GUID index hydration)
    void (async () => {
      await startupCatalogMetaPromise;
      await hydrateAllStoredProjects().catch(() => undefined);
    })();
  }

  const getEffectiveUnityDefaults = (): {
    projectPath: string | null;
    scanFolders: string[] | null;
  } => {
    const savedLink = getSavedWorkspaceUnityLink(activeProjectsRoot, configFilePath);
    if (savedLink?.projectPath) {
      const savedRes = resolveLocalPlatformPath(savedLink.projectPath);
      if (savedRes.ok) {
        return {
          projectPath: savedRes.resolved,
          scanFolders: savedLink.scanFolders ?? null,
        };
      }
    }
    const activeCat = unityCatalog.getActiveCatalog();
    const activeState = unityCatalog.getActiveSyncState();
    if (activeCat?.projectPath) {
      const catRes = resolveLocalPlatformPath(activeCat.projectPath);
      if (catRes.ok) {
        return {
          projectPath: catRes.resolved,
          scanFolders: activeState?.scanFolders?.length ? activeState.scanFolders : null,
        };
      }
    }
    const defaultRes = options.defaultUnityProjectPath
      ? resolveLocalPlatformPath(options.defaultUnityProjectPath)
      : null;
    return {
      projectPath: defaultRes?.ok ? defaultRes.resolved : null,
      scanFolders: null,
    };
  };

  const getRequestLocale = (req: express.Request): SupportedLocale => {
    const bodyLocale = (req.body as { locale?: unknown } | undefined)?.locale;
    if (typeof bodyLocale === 'string' && bodyLocale.trim()) {
      return normalizeLocale(bodyLocale);
    }
    const queryLocale = req.query?.locale;
    if (typeof queryLocale === 'string' && queryLocale.trim()) {
      return normalizeLocale(queryLocale);
    }
    const acceptLang = req.headers['accept-language'];
    if (typeof acceptLang === 'string' && acceptLang.trim()) {
      return detectLocaleFromAcceptLanguage(acceptLang);
    }
    const saved = loadWorkspaceConfig(configFilePath).locale;
    return isSupportedLocale(saved) ? saved : 'en';
  };

  const requireStore = (
    req: express.Request,
    res: express.Response
  ): LocalProjectStore | null => {
    if (!activeStore) {
      const locale = getRequestLocale(req);
      res.status(412).json({
        error: tBridge(locale, 'error.workspaceNotConfigured'),
        code: 'WORKSPACE_NOT_CONFIGURED',
      });
      return null;
    }
    return activeStore;
  };

  const getOriginClientId = (req: express.Request): string | null => {
    const header = req.headers['x-uistudio-client-id'];
    if (typeof header === 'string' && header.trim()) {
      return header.trim();
    }
    return null;
  };

  // Health & defaults
  app.get('/api/health', async (_req, res) => {
    await startupCatalogMetaPromise;
    const webDistServed = Boolean(
      options.webDistDir && fsSync.existsSync(options.webDistDir)
    );
    const unityDefaults = getEffectiveUnityDefaults();
    res.json({
      ok: true,
      service: 'unity-ui-studio-bridge',
      workspaceConfigured: Boolean(activeProjectsRoot || activeStore),
      projectsRoot: activeProjectsRoot,
      unityEditorConnected: unityCatalog.isUnityEditorConnected(),
      defaultUnityProjectPath: unityDefaults.projectPath,
      defaultUnityScanFolders: unityDefaults.scanFolders,
      recentProjects: getRecentProjects(configFilePath),
      savedDevicePresets: getSavedDevicePresets(configFilePath),
      webDistServed,
    });
  });

  // Workspace Root Folder Configuration (mandatory user-declared save path)
  app.get('/api/workspace', async (_req, res) => {
    await startupCatalogMetaPromise;
    const unityDefaults = getEffectiveUnityDefaults();
    res.json({
      configured: Boolean(activeProjectsRoot || activeStore),
      projectsRoot: activeProjectsRoot,
      defaultUnityProjectPath: unityDefaults.projectPath,
      defaultUnityScanFolders: unityDefaults.scanFolders,
      recentProjects: getRecentProjects(configFilePath),
      savedDevicePresets: getSavedDevicePresets(configFilePath),
    });
  });

  app.get('/api/workspace/recent', (_req, res) => {
    res.json({ recentProjects: getRecentProjects(configFilePath) });
  });

  app.delete('/api/workspace/recent', async (_req, res) => {
    await clearRecentProjects(configFilePath);
    res.json({ ok: true, recentProjects: [] });
  });

  app.get('/api/workspace/device-presets', (_req, res) => {
    res.json({ savedDevicePresets: getSavedDevicePresets(configFilePath) });
  });

  app.put('/api/workspace/device-presets', async (req, res) => {
    try {
      const raw = req.body?.presets;
      if (!Array.isArray(raw)) {
        res.status(400).json({ error: 'presets array is required' });
        return;
      }
      const valid: DevicePreset[] = [];
      for (const item of raw) {
        const parsed = devicePresetSchema.safeParse(item);
        if (!parsed.success) {
          res.status(400).json({
            error: 'Invalid device preset',
            issues: parsed.error.issues,
          });
          return;
        }
        valid.push(parsed.data);
      }
      const saved = await saveUserDevicePresets(valid, configFilePath);
      res.json({ ok: true, savedDevicePresets: saved });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.put('/api/workspace/unity-link', async (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const rawPath = req.body?.projectPath;
      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.projectPathRequired') });
        return;
      }
      const pathRes = resolveLocalPlatformPath(rawPath);
      if (!pathRes.ok) {
        if (pathRes.reason === 'foreign-os') {
          res.status(400).json({
            error: tBridge(locale, 'error.foreignOsUnityPath', {
              projectPath: pathRes.original,
              sourceOs: pathRes.sourceOs === 'windows' ? 'Windows' : 'macOS/Linux',
              currentOs:
                process.platform === 'win32'
                  ? 'Windows'
                  : process.platform === 'darwin'
                    ? 'macOS'
                    : 'Linux',
            }),
          });
          return;
        }
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.workspaceAbsoluteExample') });
        return;
      }
      const scanFolders = Array.isArray(req.body?.scanFolders)
        ? (req.body.scanFolders as unknown[])
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        : undefined;
      await saveWorkspaceUnityLink(
        activeProjectsRoot,
        pathRes.resolved,
        scanFolders,
        configFilePath
      );
      missingUnityGuidExpiry.clear();
      const unityDefaults = getEffectiveUnityDefaults();
      res.json({
        ok: true,
        projectPath: unityDefaults.projectPath,
        scanFolders: unityDefaults.scanFolders,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.put('/api/workspace', async (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const rawPath = req.body?.projectsRoot;
      const createIfMissing = req.body?.createIfMissing !== false;
      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.workspaceAbsoluteRequired') });
        return;
      }
      const pathRes = resolveLocalPlatformPath(rawPath);
      if (!pathRes.ok) {
        res.status(400).json({
          error:
            pathRes.reason === 'foreign-os'
              ? tBridge(locale, 'error.foreignOsUnityPath', {
                  projectPath: pathRes.original,
                  sourceOs:
                    pathRes.sourceOs === 'windows' ? 'Windows' : 'macOS/Linux',
                  currentOs:
                    process.platform === 'win32'
                      ? 'Windows'
                      : process.platform === 'darwin'
                        ? 'macOS'
                        : 'Linux',
                })
              : tBridge(locale, 'error.workspaceAbsoluteExample'),
        });
        return;
      }
      const resolved = pathRes.resolved;

      let exists = false;
      try {
        const stat = await fs.stat(resolved);
        if (!stat.isDirectory()) {
          res.status(400).json({
            error: tBridge(locale, 'error.workspacePathIsFile', {
              path: resolved,
            }),
          });
          return;
        }
        exists = true;
      } catch {
        exists = false;
      }

      if (!exists) {
        if (!createIfMissing) {
          res.status(400).json({
            error: tBridge(locale, 'error.workspaceFolderMissing', {
              path: resolved,
            }),
          });
          return;
        }
        await fs.mkdir(resolved, { recursive: true });
      }

      await saveWorkspaceConfig(resolved, configFilePath);
      await applyProjectsRoot(resolved);
      const projects = activeStore ? await activeStore.listProjects() : [];
      broadcast('workspace:changed', {
        configured: true,
        projectsRoot: resolved,
      });
      res.json({
        ok: true,
        configured: true,
        projectsRoot: resolved,
        projects,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // Projects CRUD
  app.get('/api/projects', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const list = await store.listProjects();
      res.json({ projects: list });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // Open a Unity UI Studio project from ANY folder or .uistudio.json file on disk
  app.post('/api/projects/open-path', async (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const rawPath = req.body?.path;
      const loadId =
        typeof req.body?.loadId === 'string' && req.body.loadId.trim()
          ? req.body.loadId.trim()
          : null;
      const createIfEmpty = Boolean(req.body?.createIfEmpty);
      const projectName =
        typeof req.body?.projectName === 'string' && req.body.projectName.trim()
          ? req.body.projectName.trim()
          : undefined;

      if (typeof rawPath !== 'string' || !rawPath.trim()) {
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.openPathRequired') });
        return;
      }

      const pathRes = resolveLocalPlatformPath(rawPath);
      if (!pathRes.ok) {
        res.status(400).json({
          error:
            pathRes.reason === 'foreign-os'
              ? tBridge(locale, 'error.foreignOsUnityPath', {
                  projectPath: pathRes.original,
                  sourceOs:
                    pathRes.sourceOs === 'windows' ? 'Windows' : 'macOS/Linux',
                  currentOs:
                    process.platform === 'win32'
                      ? 'Windows'
                      : process.platform === 'darwin'
                        ? 'macOS'
                        : 'Linux',
                })
              : tBridge(locale, 'error.workspaceAbsoluteExample'),
        });
        return;
      }
      const resolved = pathRes.resolved;

      try {
        await fs.stat(resolved);
      } catch {
        res.status(404).json({
          error: tBridge(locale, 'error.openPathNotFound', { path: resolved }),
        });
        return;
      }

      const store = ensureStoreForExternalProjects();
      const emitProgress = (progress: {
        stage: string;
        completed: number;
        total: number;
        percent: number;
        currentItem?: string;
        screenCount?: number;
        templateCount?: number;
      }) => {
        if (!loadId) return;
        broadcast('project:load-progress', {
          loadId,
          ...progress,
        });
      };

      const inspection = await store.inspectPath(resolved);

      if (inspection.kind === 'single-project') {
        const isOutsideRoot =
          !activeProjectsRoot ||
          !isPathWithinRoot(inspection.dirPath, path.resolve(activeProjectsRoot));
        if (isOutsideRoot) {
          store.registerExternalProject(inspection.summary.id, inspection.dirPath);
          await registerExternalProjectDir(
            inspection.summary.id,
            inspection.dirPath,
            configFilePath
          );
        }
        const loadRes = await store.loadProjectWithMigration(
          inspection.summary.id,
          {
            onProgress: emitProgress,
            autoMigrate: true,
          }
        );
        if (!loadRes) {
          res
            .status(404)
            .json({ error: tBridge(locale, 'error.projectNotFound') });
          return;
        }
        const loaded = loadRes.project;
        backupManager.markProjectTouched(loaded.id, 'open');
        if (loadRes.migration) {
          broadcast('project:migrated', {
            projectId: loaded.id,
            migration: loadRes.migration,
            originClientId: getOriginClientId(req),
          });
        }
        const recentProjects = await recordRecentProject(
          {
            id: loaded.id,
            name: loaded.name,
            dirPath: inspection.dirPath,
          },
          configFilePath
        );
        const projects = await store.listProjects();
        res.json({
          kind: 'opened',
          project: hydrateProjectAssets(loaded),
          projectDir: inspection.dirPath,
          projects,
          recentProjects,
          ...(loadRes.migration ? { migration: loadRes.migration } : {}),
        });
        return;
      }

      if (inspection.kind === 'manifest-file') {
        const targetDir = inspection.dirPath;
        const proj = inspection.project;
        store.registerExternalProject(proj.id, targetDir);
        await registerExternalProjectDir(proj.id, targetDir, configFilePath);
        const saved = await store.saveProjectAtDir(proj, targetDir);
        backupManager.markProjectTouched(saved.id, 'open');
        const recentProjects = await recordRecentProject(
          { id: saved.id, name: saved.name, dirPath: targetDir },
          configFilePath
        );
        const projects = await store.listProjects();
        res.json({
          kind: 'opened',
          project: hydrateProjectAssets(saved),
          projectDir: targetDir,
          projects,
          recentProjects,
        });
        return;
      }

      if (inspection.kind === 'multi-project') {
        res.json({
          kind: 'multi-project',
          dirPath: inspection.dirPath,
          projects: inspection.projects,
        });
        return;
      }

      // empty-folder
      if (!createIfEmpty) {
        res.json({
          kind: 'empty-folder',
          dirPath: inspection.dirPath,
        });
        return;
      }

      const folderFallbackName =
        projectName ||
        path.basename(inspection.dirPath) ||
        tBridge(locale, 'project.untitled');
      const fresh = createBlankProject(folderFallbackName);
      const saved = await store.saveProjectAtDir(fresh, inspection.dirPath);
      backupManager.markProjectTouched(saved.id, 'write');
      const isOutsideRoot =
        !activeProjectsRoot ||
        !isPathWithinRoot(inspection.dirPath, path.resolve(activeProjectsRoot));
      if (isOutsideRoot) {
        await registerExternalProjectDir(saved.id, inspection.dirPath, configFilePath);
      }
      const recentProjects = await recordRecentProject(
        { id: saved.id, name: saved.name, dirPath: inspection.dirPath },
        configFilePath
      );
      const projects = await store.listProjects();
      broadcast('project:created', {
        projectId: saved.id,
        name: saved.name,
        updatedAt: saved.updatedAt,
        originClientId: getOriginClientId(req),
      });
      res.status(201).json({
        kind: 'opened',
        project: hydrateProjectAssets(saved),
        projectDir: inspection.dirPath,
        projects,
        recentProjects,
      });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  app.post('/api/projects', async (req, res) => {
    const locale = getRequestLocale(req);
    const rawTargetDir =
      typeof req.body?.targetDir === 'string' && req.body.targetDir.trim()
        ? req.body.targetDir.trim()
        : null;

    const store = rawTargetDir
      ? ensureStoreForExternalProjects()
      : requireStore(req, res);
    if (!store) return;

    try {
      const name =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim()
          : tBridge(locale, 'project.untitled');
      const project = req.body?.project ?? createBlankProject(name);

      let saved: UIStudioProject;
      let projectDir: string;

      if (rawTargetDir) {
        const pathRes = resolveLocalPlatformPath(rawTargetDir);
        if (!pathRes.ok) {
          res.status(400).json({
            error: tBridge(locale, 'error.workspaceAbsoluteExample'),
          });
          return;
        }
        projectDir = pathRes.resolved;
        saved = await store.saveProjectAtDir(project, projectDir);
        const isOutsideRoot =
          !activeProjectsRoot ||
          !isPathWithinRoot(projectDir, path.resolve(activeProjectsRoot));
        if (isOutsideRoot) {
          await registerExternalProjectDir(saved.id, projectDir, configFilePath);
        }
      } else {
        saved = await store.saveProject(project);
        projectDir = store.getProjectDir(saved.id);
      }

      const recentProjects = await recordRecentProject(
        { id: saved.id, name: saved.name, dirPath: projectDir },
        configFilePath
      );
      backupManager.markProjectTouched(saved.id, 'write');

      broadcast('project:created', {
        projectId: saved.id,
        name: saved.name,
        updatedAt: saved.updatedAt,
        originClientId: getOriginClientId(req),
      });
      res.status(201).json({
        project: hydrateProjectAssets(saved),
        projectDir,
        recentProjects,
      });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  app.get('/api/projects/:id', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    const loadId =
      typeof req.query?.loadId === 'string' && req.query.loadId.trim()
        ? req.query.loadId.trim()
        : null;
    const autoMigrate =
      req.query?.autoMigrate !== '0' && req.query?.autoMigrate !== 'false';
    const loadRes = await store.loadProjectWithMigration(req.params.id, {
      autoMigrate,
      onProgress: (progress) => {
        if (!loadId) return;
        broadcast('project:load-progress', {
          loadId,
          projectId: req.params.id,
          ...progress,
        });
      },
    });
    if (!loadRes) {
      res
        .status(404)
        .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
      return;
    }
    const project = loadRes.project;
    backupManager.markProjectTouched(project.id, 'open');
    if (loadRes.migration) {
      broadcast('project:migrated', {
        projectId: project.id,
        migration: loadRes.migration,
        originClientId: getOriginClientId(req),
      });
    }
    const projectDir = store.getProjectDirIfKnown(project.id) ?? undefined;
    let recentProjects = getRecentProjects(configFilePath);
    if (projectDir) {
      recentProjects = await recordRecentProject(
        { id: project.id, name: project.name, dirPath: projectDir },
        configFilePath
      );
    }
    res.json({
      project: hydrateProjectAssets(project),
      projectDir,
      recentProjects,
      ...(loadRes.migration ? { migration: loadRes.migration } : {}),
    });
  });

  app.post('/api/projects/:id/migrate', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const dryRun = Boolean(req.body?.dryRun);
      const migration = await store.migrateProject(req.params.id, { dryRun });
      if (!migration) {
        res.json({ ok: true, alreadyMigrated: true, migration: null });
        return;
      }
      if (!dryRun) {
        backupManager.markProjectTouched(req.params.id, 'write');
        broadcast('project:migrated', {
          projectId: req.params.id,
          migration,
          originClientId: getOriginClientId(req),
        });
      }
      res.json({ ok: true, alreadyMigrated: false, migration });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.get('/api/projects/:id/screens/:screenId', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    const loaded = await store.loadScreen(req.params.id, req.params.screenId);
    if (!loaded) {
      res
        .status(404)
        .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
      return;
    }
    if (!loaded.screen) {
      res.status(404).json({ error: 'Screen not found' });
      return;
    }
    res.json({ screen: loaded.screen, updatedAt: loaded.updatedAt });
  });

  app.get('/api/projects/:id/templates/:templateId', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    const loaded = await store.loadTemplate(req.params.id, req.params.templateId);
    if (!loaded) {
      res
        .status(404)
        .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
      return;
    }
    if (!loaded.prefab) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    res.json({ prefab: loaded.prefab, updatedAt: loaded.updatedAt });
  });

  app.put('/api/projects/:id/meta', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const meta = (req.body?.meta ?? req.body ?? {}) as ProjectMetaPatch;
      const saved = await store.saveProjectMeta(req.params.id, meta);
      if (!saved) {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      if (meta.name !== undefined) {
        const projectDir = store.getProjectDirIfKnown(saved.id);
        if (projectDir) {
          await recordRecentProject(
            { id: saved.id, name: saved.name, dirPath: projectDir },
            configFilePath
          ).catch(() => undefined);
        }
      }
      if (meta.unityLink !== undefined) {
        missingUnityGuidExpiry.clear();
      }
      backupManager.markProjectTouched(saved.id, 'write');
      broadcast('project:saved', {
        projectId: saved.id,
        updatedAt: saved.updatedAt,
        originClientId: getOriginClientId(req),
      });
      res.json({ ok: true, id: saved.id, updatedAt: saved.updatedAt });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  const EDITOR_STATE_FILENAME = '_editor-state.json';
  let editorStateWriteSeq = 0;
  const sanitizeHiddenNodesPayload = (
    raw: unknown
  ): Record<string, Record<string, true>> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, Record<string, true>> = {};
    for (const [viewKey, nodeMap] of Object.entries(
      raw as Record<string, unknown>
    )) {
      if (!viewKey || !nodeMap || typeof nodeMap !== 'object' || Array.isArray(nodeMap)) {
        continue;
      }
      const clean: Record<string, true> = {};
      let count = 0;
      for (const [nodeId, flag] of Object.entries(
        nodeMap as Record<string, unknown>
      )) {
        if (nodeId && flag === true) {
          clean[nodeId] = true;
          count++;
        }
      }
      if (count > 0) out[viewKey] = clean;
    }
    return out;
  };

  app.get('/api/projects/:id/editor-state', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      let projectDir = store.getProjectDirIfKnown(req.params.id);
      if (!projectDir) {
        await store.listProjects();
        projectDir = store.getProjectDirIfKnown(req.params.id);
      }
      if (!projectDir) {
        res.json({ version: 1, exists: false, hiddenNodesByView: {} });
        return;
      }
      const statePath = path.join(path.resolve(projectDir), EDITOR_STATE_FILENAME);
      try {
        const raw = await fs.readFile(statePath, 'utf8');
        const parsed = JSON.parse(raw) as {
          version?: number;
          updatedAt?: string;
          hiddenNodesByView?: unknown;
        };
        res.json({
          version: 1,
          exists: true,
          updatedAt:
            typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : null,
          hiddenNodesByView: sanitizeHiddenNodesPayload(parsed?.hiddenNodesByView),
        });
      } catch {
        res.json({
          version: 1,
          exists: false,
          updatedAt: null,
          hiddenNodesByView: {},
        });
      }
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.put('/api/projects/:id/editor-state', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      let projectDir = store.getProjectDirIfKnown(req.params.id);
      if (!projectDir) {
        await store.listProjects();
        projectDir = store.getProjectDirIfKnown(req.params.id);
      }
      if (!projectDir || !fsSync.existsSync(projectDir)) {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      const hiddenNodesByView = sanitizeHiddenNodesPayload(
        req.body?.hiddenNodesByView
      );
      const resolvedDir = path.resolve(projectDir);
      await ensureWorkspaceGitignore(resolvedDir).catch(() => undefined);
      const statePath = path.join(resolvedDir, EDITOR_STATE_FILENAME);
      const tmpPath = `${statePath}.${process.pid}.${Date.now()}.${++editorStateWriteSeq}.tmp`;
      const payload = JSON.stringify(
        {
          version: 1,
          updatedAt: new Date().toISOString(),
          hiddenNodesByView,
        },
        null,
        2
      );
      try {
        await fs.writeFile(tmpPath, payload, 'utf8');
        await fs.rename(tmpPath, statePath);
      } catch (writeErr) {
        await fs.unlink(tmpPath).catch(() => undefined);
        throw writeErr;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  app.put('/api/projects/:id', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const project = req.body?.project ?? req.body;
      const saved = await store.saveProject({
        ...project,
        id: req.params.id,
      });
      // Always hydrate Unity asset GUID index even when ?ack=1 omits full response echo
      const hydrated = hydrateProjectAssets(saved);
      const projectDir = store.getProjectDirIfKnown(saved.id);
      if (projectDir) {
        await recordRecentProject(
          { id: saved.id, name: saved.name, dirPath: projectDir },
          configFilePath
        ).catch(() => undefined);
      }
      backupManager.markProjectTouched(saved.id, 'write');
      broadcast('project:saved', {
        projectId: saved.id,
        updatedAt: saved.updatedAt,
        originClientId: getOriginClientId(req),
      });
      if (req.query.ack === '1' || req.query.ack === 'true') {
        res.json({ ok: true, id: saved.id, updatedAt: saved.updatedAt });
        return;
      }
      res.json({ project: hydrated });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  interface IndexedCatalogLookup {
    spritesById: Map<string, SpriteAsset>;
    fontsById: Map<string, FontAsset>;
    atlasesById: Map<string, SpriteAtlasAsset>;
    atlasesBySpriteId: Map<string, SpriteAtlasAsset[]>;
  }
  const catalogLookupCache = new WeakMap<object, IndexedCatalogLookup>();

  const getCatalogLookup = (
    activeCat: NonNullable<ReturnType<typeof unityCatalog.getActiveCatalog>>
  ): IndexedCatalogLookup => {
    let cached = catalogLookupCache.get(activeCat);
    if (cached) return cached;
    const spritesById = new Map<string, SpriteAsset>();
    const fontsById = new Map<string, FontAsset>();
    const atlasesById = new Map<string, SpriteAtlasAsset>();
    const atlasesBySpriteId = new Map<string, SpriteAtlasAsset[]>();
    for (const sp of activeCat.sprites) {
      spritesById.set(sp.id, sp);
    }
    for (const fn of activeCat.fonts) {
      fontsById.set(fn.id, fn);
    }
    for (const at of activeCat.spriteAtlases ?? []) {
      atlasesById.set(at.id, at);
      for (const sid of at.spriteIds ?? []) {
        let arr = atlasesBySpriteId.get(sid);
        if (!arr) {
          arr = [];
          atlasesBySpriteId.set(sid, arr);
        }
        arr.push(at);
      }
    }
    cached = { spritesById, fontsById, atlasesById, atlasesBySpriteId };
    catalogLookupCache.set(activeCat, cached);
    return cached;
  };

  const collectExtraAssetsForRefs = (
    refsList: Array<{ spriteIds: Set<string>; fontIds: Set<string>; atlasIds: Set<string> }>,
    clientExtra?: ExtraReferencedAssetsInput
  ): ExtraReferencedAssetsInput | undefined => {
    const spriteIds = new Set<string>();
    const fontIds = new Set<string>();
    const atlasIds = new Set<string>();
    for (const refs of refsList) {
      for (const id of refs.spriteIds) spriteIds.add(id);
      for (const id of refs.fontIds) fontIds.add(id);
      for (const id of refs.atlasIds) atlasIds.add(id);
    }

    const spritesById = new Map<string, SpriteAsset>();
    const fontsById = new Map<string, FontAsset>();
    const atlasesById = new Map<string, SpriteAtlasAsset>();

    for (const sp of clientExtra?.sprites ?? []) {
      if (sp?.id) spritesById.set(sp.id, sp);
    }
    for (const fn of clientExtra?.fonts ?? []) {
      if (fn?.id) fontsById.set(fn.id, fn);
    }
    for (const at of clientExtra?.spriteAtlases ?? []) {
      if (at?.id) atlasesById.set(at.id, at);
    }

    const activeCat = unityCatalog.getActiveCatalog();
    if (activeCat) {
      const lookup = getCatalogLookup(activeCat);
      for (const sid of spriteIds) {
        if (!spritesById.has(sid)) {
          const sp = lookup.spritesById.get(sid);
          if (sp) spritesById.set(sid, sp);
        }
      }
      for (const fid of fontIds) {
        if (!fontsById.has(fid)) {
          const fn = lookup.fontsById.get(fid);
          if (fn) fontsById.set(fid, fn);
        }
      }
      const candidateAtlases = new Set<SpriteAtlasAsset>();
      for (const aid of atlasIds) {
        const at = lookup.atlasesById.get(aid);
        if (at) candidateAtlases.add(at);
      }
      for (const sid of spriteIds) {
        const list = lookup.atlasesBySpriteId.get(sid);
        if (list) {
          for (const at of list) candidateAtlases.add(at);
        }
      }
      for (const at of candidateAtlases) {
        if (!atlasesById.has(at.id)) {
          atlasesById.set(at.id, {
            ...at,
            spriteIds: at.spriteIds.filter((sid) => spriteIds.has(sid)),
          });
        }
      }
    }

    if (
      spritesById.size === 0 &&
      fontsById.size === 0 &&
      atlasesById.size === 0
    ) {
      return undefined;
    }
    return {
      ...(spritesById.size > 0
        ? { sprites: Array.from(spritesById.values()) }
        : {}),
      ...(fontsById.size > 0 ? { fonts: Array.from(fontsById.values()) } : {}),
      ...(atlasesById.size > 0
        ? { spriteAtlases: Array.from(atlasesById.values()) }
        : {}),
    };
  };

  // Incremental per-screen save (writes only the changed screen JSON file)
  app.put('/api/projects/:id/screens/:screenId', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const screen = (req.body?.screen ?? req.body) as ScreenDocument;
      const updatedAt =
        typeof req.body?.updatedAt === 'string' ? req.body.updatedAt : undefined;
      const clientExtra = req.body?.referencedAssets as
        | ExtraReferencedAssetsInput
        | undefined;
      const extraAssets = collectExtraAssetsForRefs(
        screen ? [collectScreenDirectReferences(screen)] : [],
        clientExtra
      );
      const result = await store.saveScreen(
        req.params.id,
        { ...screen, id: req.params.screenId },
        updatedAt,
        extraAssets
      );
      if (!result) {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      backupManager.markProjectTouched(req.params.id, 'write');
      broadcast('screen:saved', {
        projectId: req.params.id,
        screenId: req.params.screenId,
        updatedAt: result.updatedAt,
        originClientId: getOriginClientId(req),
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  // Incremental per-template save (writes only the changed template JSON file)
  app.put('/api/projects/:id/templates/:templateId', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const prefab = (req.body?.prefab ??
        req.body?.template ??
        req.body) as PrefabAsset;
      const updatedAt =
        typeof req.body?.updatedAt === 'string' ? req.body.updatedAt : undefined;
      const clientExtra = req.body?.referencedAssets as
        | ExtraReferencedAssetsInput
        | undefined;
      const extraAssets = collectExtraAssetsForRefs(
        [collectNodesDirectReferences(prefab?.nodes ?? {})],
        clientExtra
      );
      const result = await store.saveTemplate(
        req.params.id,
        { ...prefab, id: req.params.templateId },
        updatedAt,
        extraAssets
      );
      if (!result) {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      backupManager.markProjectTouched(req.params.id, 'write');
      broadcast('template:saved', {
        projectId: req.params.id,
        templateId: req.params.templateId,
        updatedAt: result.updatedAt,
        originClientId: getOriginClientId(req),
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  app.delete('/api/projects/:id', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    const unlinkOnly =
      req.query?.unlinkOnly === '1' || req.query?.unlinkOnly === 'true';
    if (!unlinkOnly) {
      await backupManager
        .createSnapshot(req.params.id, { trigger: 'pre-delete' })
        .catch(() => undefined);
    }
    await store.deleteProject(req.params.id, unlinkOnly);
    await removeExternalProjectDir(req.params.id, configFilePath);
    await removeRecentProject(req.params.id, configFilePath);
    broadcast('project:deleted', {
      projectId: req.params.id,
      originClientId: getOriginClientId(req),
    });
    res.json({ ok: true });
  });

  // Local Asset Upload (base64 JSON payload for simple zero-multipart ergonomics)
  app.post('/api/projects/:id/assets/sprite', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const { filename, base64 } = req.body ?? {};
      if (typeof filename !== 'string' || typeof base64 !== 'string') {
        res.status(400).json({
          error: tBridge(getRequestLocale(req), 'error.filenameBase64Required'),
        });
        return;
      }
      const cleanBase64 = base64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      const spriteId = createId('spr');
      const asset = await store.saveLocalSprite(
        req.params.id,
        filename,
        buf,
        spriteId
      );
      backupManager.markProjectTouched(req.params.id, 'write');
      res.status(201).json({ sprite: asset });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/projects/:id/assets/font', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const { filename, base64 } = req.body ?? {};
      if (typeof filename !== 'string' || typeof base64 !== 'string') {
        res.status(400).json({
          error: tBridge(getRequestLocale(req), 'error.filenameBase64Required'),
        });
        return;
      }
      const cleanBase64 = base64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      const fontId = createId('fnt');
      const asset = await store.saveLocalFont(
        req.params.id,
        filename,
        buf,
        fontId
      );
      backupManager.markProjectTouched(req.params.id, 'write');
      res.status(201).json({ font: asset });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // Serve project-local assets
  app.get('/api/projects/:id/file/*', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    const locale = getRequestLocale(req);
    const rawParam = (req.params as unknown as Record<string, string | string[]>)['0'];
    const relPath = Array.isArray(rawParam) ? rawParam.join('/') : rawParam ?? '';
    const resolved = store.resolveProjectAssetPath(req.params.id, relPath);
    if (!resolved) {
      res.status(403).json({ error: tBridge(locale, 'error.forbiddenPath') });
      return;
    }
    try {
      await fs.access(resolved);
      res.sendFile(resolved, { dotfiles: 'allow' });
    } catch {
      res.status(404).json({ error: tBridge(locale, 'error.assetNotFound') });
    }
  });

  // ---------------------------------------------------------------------------
  // Rotating Project Backups & Recovery (outside primary persistence root)
  // ---------------------------------------------------------------------------
  app.get('/api/backups', async (_req, res) => {
    try {
      const overview = await backupManager.listBackedUpProjects();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.get('/api/projects/:id/backups', async (req, res) => {
    try {
      const status = await backupManager.listSnapshots(req.params.id);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/projects/:id/backups', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const force = req.body?.force !== false;
      const result = await backupManager.createSnapshot(req.params.id, {
        trigger: 'manual',
        force,
      });
      if (result.status === 'skipped-missing') {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      if (result.status === 'skipped-corrupt' || result.status === 'error') {
        res.status(400).json({
          error: result.status === 'skipped-corrupt' ? result.reason : result.error,
          result,
        });
        return;
      }
      const status = await backupManager.listSnapshots(req.params.id);
      res.status(result.status === 'created' ? 201 : 200).json({
        ok: true,
        result,
        status,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/projects/:id/backups/:snapshotId/restore', async (req, res) => {
    const locale = getRequestLocale(req);
    const store = ensureStoreForExternalProjects();
    try {
      let targetDir: string | undefined;
      if (typeof req.body?.targetDir === 'string' && req.body.targetDir.trim()) {
        const pathRes = resolveLocalPlatformPath(req.body.targetDir);
        if (!pathRes.ok) {
          res
            .status(400)
            .json({ error: tBridge(locale, 'error.workspaceAbsoluteExample') });
          return;
        }
        targetDir = pathRes.resolved;
      }

      const restore = await backupManager.restoreSnapshot(
        req.params.id,
        req.params.snapshotId,
        {
          targetDir,
          createPreRestoreBackup: req.body?.createPreRestoreBackup !== false,
        }
      );

      const isOutsideRoot =
        !activeProjectsRoot ||
        !isPathWithinRoot(restore.restoredDir, path.resolve(activeProjectsRoot));
      if (isOutsideRoot) {
        store.registerExternalProject(restore.projectId, restore.restoredDir);
        await registerExternalProjectDir(
          restore.projectId,
          restore.restoredDir,
          configFilePath
        );
      }

      // Rescan workspace before loading so restored custom-named folders are indexed
      const projects = await store.listProjects();
      const loaded = await store.loadProject(restore.projectId);
      const hydrated = loaded ? hydrateProjectAssets(loaded) : null;
      const recentProjects = await recordRecentProject(
        {
          id: restore.projectId,
          name: hydrated?.name ?? restore.projectName,
          dirPath: restore.restoredDir,
        },
        configFilePath
      );
      const backupStatus = await backupManager.listSnapshots(restore.projectId);

      broadcast('project:restored', {
        projectId: restore.projectId,
        snapshotId: restore.snapshotId,
        projectDir: restore.restoredDir,
        updatedAt: hydrated?.updatedAt ?? new Date().toISOString(),
        originClientId: getOriginClientId(req),
      });

      res.json({
        ok: true,
        restore,
        project: hydrated,
        projectDir: restore.restoredDir,
        projects,
        recentProjects,
        backupStatus,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isNotFound = msg.toLowerCase().includes('not found');
      res.status(isNotFound ? 404 : 400).json({
        error: isNotFound
          ? tBridge(locale, 'error.backupSnapshotNotFound')
          : tBridge(locale, 'error.backupRestoreFailed', { error: msg }),
      });
    }
  });

  app.delete('/api/projects/:id/backups/:snapshotId', async (req, res) => {
    try {
      const deleted = await backupManager.deleteSnapshot(
        req.params.id,
        req.params.snapshotId
      );
      if (!deleted) {
        res.status(404).json({
          error: tBridge(getRequestLocale(req), 'error.backupSnapshotNotFound'),
        });
        return;
      }
      const status = await backupManager.listSnapshots(req.params.id);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // ---------------------------------------------------------------------------
  // Unified Incremental Unity Sync (Unity CLI headless + Live Editor)
  // ---------------------------------------------------------------------------

  app.get('/api/unity/environment', async (_req, res) => {
    try {
      const env = await syncOrchestrator.getEnvironmentStatus();
      res.json(env);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.get('/api/unity/sync/active', (_req, res) => {
    res.json({ job: syncOrchestrator.getActiveJobSnapshot() });
  });

  app.post('/api/unity/sync', (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const unityDefaults = getEffectiveUnityDefaults();
      const projectPath =
        typeof req.body?.projectPath === 'string' && req.body.projectPath.trim()
          ? req.body.projectPath.trim()
          : unityDefaults.projectPath;
      if (!projectPath) {
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.projectPathRequired') });
        return;
      }
      const scanFolders: string[] = Array.isArray(req.body?.scanFolders)
        ? req.body.scanFolders
        : unityDefaults.scanFolders ?? ['Assets'];
      const forceFull = Boolean(req.body?.forceFull);
      const editorVersionOverride =
        typeof req.body?.editorVersionOverride === 'string' &&
        req.body.editorVersionOverride.trim()
          ? req.body.editorVersionOverride.trim()
          : undefined;
      const editorPathOverride =
        typeof req.body?.editorPathOverride === 'string' &&
        req.body.editorPathOverride.trim()
          ? req.body.editorPathOverride.trim()
          : undefined;

      const pathRes = resolveLocalPlatformPath(projectPath);
      if (
        pathRes.ok &&
        fsSync.existsSync(path.join(pathRes.resolved, 'Assets'))
      ) {
        void saveWorkspaceUnityLink(
          activeProjectsRoot,
          pathRes.resolved,
          scanFolders,
          configFilePath
        ).catch(() => undefined);
      }

      const job = syncOrchestrator.startSync({
        projectPath: pathRes.ok
          ? pathRes.resolved
          : sanitizeUserInputPath(projectPath),
        scanFolders,
        forceFull,
        editorVersionOverride,
        editorPathOverride,
        locale,
      });
      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({ error: String(err) });
    }
  });

  app.get('/api/unity/sync/state', async (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const projectPath =
        typeof req.query.projectPath === 'string' && req.query.projectPath.trim()
          ? req.query.projectPath.trim()
          : getEffectiveUnityDefaults().projectPath;
      if (!projectPath) {
        res
          .status(400)
          .json({ error: tBridge(locale, 'error.projectPathQueryRequired') });
        return;
      }
      const reqPayload = await unityCatalog.buildIncrementalSyncRequest({
        projectPath,
        scanFolders: ['Assets'],
        forceFull: false,
        jobId: '',
        bridgeUrl: getBridgeBaseUrl(),
      });
      res.json(reqPayload);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.get('/api/unity/sync/jobs/:jobId', (req, res) => {
    const job = syncOrchestrator.getJobSnapshot(req.params.jobId);
    if (!job) {
      res
        .status(404)
        .json({ error: tBridge(getRequestLocale(req), 'error.syncJobNotFound') });
      return;
    }
    res.json({ job });
  });

  app.post('/api/unity/sync/jobs/:jobId/cancel', (req, res) => {
    const ok = syncOrchestrator.cancelJob(req.params.jobId);
    res.json({ ok });
  });

  app.post('/api/unity/sync/jobs/:jobId/resolve-editor', (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const action = req.body?.action;
      let choice: UnitySyncEditorResolution;
      if (action === 'install') {
        choice = { action: 'install' };
      } else if (
        action === 'use-installed' &&
        typeof req.body?.editorVersion === 'string' &&
        req.body.editorVersion.trim()
      ) {
        choice = {
          action: 'use-installed',
          editorVersion: req.body.editorVersion.trim(),
          ...(typeof req.body?.editorPath === 'string' &&
          req.body.editorPath.trim()
            ? { editorPath: req.body.editorPath.trim() }
            : {}),
        };
      } else if (
        action === 'use-manual-path' &&
        typeof req.body?.editorPath === 'string' &&
        req.body.editorPath.trim()
      ) {
        choice = {
          action: 'use-manual-path',
          editorPath: req.body.editorPath.trim(),
        };
      } else {
        res.status(400).json({
          error: tBridge(locale, 'error.resolveEditorInvalidBody'),
        });
        return;
      }
      const job = syncOrchestrator.resolveEditorChoice(
        req.params.jobId,
        choice,
        locale
      );
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/unity/sync/jobs/:jobId/resume', (req, res) => {
    const locale = getRequestLocale(req);
    try {
      const job = syncOrchestrator.resumePausedJob(req.params.jobId, locale);
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/unity/sync/jobs/:jobId/progress', (req, res) => {
    const { cancelled } = syncOrchestrator.reportUnityProgress(req.params.jobId, {
      progress:
        typeof req.body?.progress === 'number' ? req.body.progress : undefined,
      stageLabel:
        typeof req.body?.stageLabel === 'string' ? req.body.stageLabel : undefined,
      error: typeof req.body?.error === 'string' ? req.body.error : undefined,
    });
    res.json({ ok: true, cancelled });
  });

  app.post('/api/unity/sync/delta', async (req, res) => {
    const parsed = unitySyncDeltaSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.invalidDeltaPayload'),
        issues: parsed.error.issues,
      });
      return;
    }
    try {
      const catalog = await syncOrchestrator.receiveDelta(parsed.data);
      missingUnityGuidExpiry.clear();
      res.json({
        ok: true,
        source: catalog.source,
        spriteCount: catalog.sprites.length,
        fontCount: catalog.fonts.length,
        spriteAtlasCount: catalog.spriteAtlases?.length ?? 0,
        prefabCount: catalog.prefabs.length,
        stats: parsed.data.stats,
      });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/unity/sync/delta/begin', (req, res) => {
    const parsed = unitySyncDeltaBeginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.invalidDeltaPayload'),
        issues: parsed.error.issues,
      });
      return;
    }
    try {
      const { sessionId } = syncOrchestrator.beginDeltaSession(parsed.data);
      res.json({ ok: true, sessionId });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/unity/sync/delta/chunk', (req, res) => {
    const parsed = unitySyncDeltaChunkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.invalidDeltaPayload'),
        issues: parsed.error.issues,
      });
      return;
    }
    try {
      const result = syncOrchestrator.appendDeltaChunk(parsed.data);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/unity/sync/delta/commit', async (req, res) => {
    const parsed = unitySyncDeltaCommitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.invalidDeltaPayload'),
        issues: parsed.error.issues,
      });
      return;
    }
    try {
      const { catalog, stats } = await syncOrchestrator.commitDeltaSession(parsed.data);
      missingUnityGuidExpiry.clear();
      res.json({
        ok: true,
        source: catalog.source,
        spriteCount: catalog.sprites.length,
        fontCount: catalog.fonts.length,
        spriteAtlasCount: catalog.spriteAtlases?.length ?? 0,
        prefabCount: catalog.prefabs.length,
        stats,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/unity/editor/poll', (req, res) => {
    const projectPath = req.body?.projectPath;
    if (typeof projectPath !== 'string' || !projectPath.trim()) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.projectPathRequired'),
      });
      return;
    }
    const result = syncOrchestrator.handleLiveEditorPoll({
      projectPath: projectPath.trim(),
      pid: Number(req.body?.pid ?? 0),
      editorVersion:
        typeof req.body?.editorVersion === 'string' ? req.body.editorVersion : '',
      packageVersion:
        typeof req.body?.packageVersion === 'string'
          ? req.body.packageVersion
          : '1.0.0',
    });
    res.json(result);
  });

  app.post('/api/unity/auth/login', async (_req, res) => {
    try {
      const result = await syncOrchestrator.triggerAuthLogin();
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: String(err) });
    }
  });

  app.post('/api/unity/license/activate', async (req, res) => {
    try {
      const mode = req.body?.mode === 'personal' ? 'personal' : 'entitlement';
      const result = await syncOrchestrator.triggerLicenseActivate(mode);
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: String(err) });
    }
  });

  app.post('/api/unity/heartbeat', (_req, res) => {
    unityCatalog.recordEditorHeartbeat();
    broadcast('unity:editor-status', { connected: true });
    res.json({ ok: true });
  });

  // Backward-compatible full catalog upload (e.g., older Unity package versions)
  app.post('/api/unity/catalog', (req, res) => {
    const parsed = unitySyncCatalogSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: tBridge(getRequestLocale(req), 'error.invalidCatalogPayload'),
        issues: parsed.error.issues,
      });
      return;
    }
    const updated = unityCatalog.setFullCatalog(parsed.data);
    missingUnityGuidExpiry.clear();
    broadcast('unity:catalog-updated', {
      source: updated.source,
      spriteCount: updated.sprites.length,
      fontCount: updated.fonts.length,
      spriteAtlasCount: updated.spriteAtlases?.length ?? 0,
      prefabCount: updated.prefabs.length,
    });
    res.json({
      ok: true,
      source: updated.source,
      spriteCount: updated.sprites.length,
      fontCount: updated.fonts.length,
      spriteAtlasCount: updated.spriteAtlases?.length ?? 0,
      prefabCount: updated.prefabs.length,
    });
  });

  app.get('/api/unity/catalog/summary', async (_req, res) => {
    await startupCatalogMetaPromise;
    const catalog = await unityCatalog.getCatalogSummaryAsync();
    res.json({
      catalog,
      unityEditorConnected: unityCatalog.isUnityEditorConnected(),
    });
  });

  app.get('/api/unity/catalog/prefab/:id', async (req, res) => {
    await startupCatalogMetaPromise;
    const mode = req.query.mode === 'preview' ? 'preview' : 'full';
    const prefab = await unityCatalog.getPrefabByIdAsync(req.params.id, mode);
    if (!prefab) {
      res.status(404).json({
        error: tBridge(getRequestLocale(req), 'error.unityPrefabNotFound'),
      });
      return;
    }
    res.json({ prefab });
  });

  app.get('/api/unity/catalog', async (_req, res) => {
    await startupCatalogMetaPromise;
    const catalog = await unityCatalog.getActiveCatalogAsync();
    res.json({
      catalog,
      unityEditorConnected: unityCatalog.isUnityEditorConnected(),
    });
  });

  // Tier A: Unity Editor uploads pre-rasterized Mosaic/Flat PNG for non-browser textures (.psd, .psb, .tga, .tif)
  app.put(
    '/api/unity/asset-cache/:guid',
    express.raw({
      type: ['image/png', 'application/octet-stream'],
      limit: '64mb',
    }),
    async (req, res) => {
      const locale = getRequestLocale(req);
      try {
        const guid = req.params.guid;
        if (!guid || !Buffer.isBuffer(req.body) || req.body.length < 24) {
          res.status(400).json({
            error: tBridge(locale, 'error.validPngBodyRequired'),
          });
          return;
        }
        if (!activeRasterCache) {
          res.status(412).json({
            error: tBridge(locale, 'error.workspaceNotConfiguredShort'),
            code: 'WORKSPACE_NOT_CONFIGURED',
          });
          return;
        }
        const entry = unityCatalog.getAssetByGuid(guid);
        const meta = await activeRasterCache.saveUnityRasterizedPng(
          guid,
          req.body,
          entry?.absolutePath
        );
        missingUnityGuidExpiry.delete(guid);
        res.json({ ok: true, meta });
      } catch (err) {
        res.status(500).json({ error: String(err) });
      }
    }
  );

  app.get('/api/unity/asset/:guid', async (req, res) => {
    const locale = getRequestLocale(req);
    const guid = req.params.guid;
    let entry = unityCatalog.getAssetByGuid(guid);
    if (!entry) {
      const negativeExpiry = missingUnityGuidExpiry.get(guid);
      if (!negativeExpiry || Date.now() > negativeExpiry) {
        await hydrateAllStoredProjects();
        entry = unityCatalog.getAssetByGuid(guid);
        if (!entry) {
          // Bound negative cache size
          if (missingUnityGuidExpiry.size > 4000) {
            missingUnityGuidExpiry.clear();
          }
          missingUnityGuidExpiry.set(guid, Date.now() + MISSING_UNITY_GUID_TTL_MS);
        } else {
          missingUnityGuidExpiry.delete(guid);
        }
      }
    }
    if (!entry) {
      // Even without disk index, allow serving a Unity-uploaded rasterized cache PNG if present
      const cachedOnly = activeRasterCache
        ? await activeRasterCache.getCachedPngIfValid(guid)
        : null;
      if (cachedOnly) {
        missingUnityGuidExpiry.delete(guid);
        res.type('image/png');
        res.sendFile(cachedOnly.pngPath, { dotfiles: 'allow' });
        return;
      }
      res
        .status(404)
        .json({ error: tBridge(locale, 'error.unityGuidNotIndexed') });
      return;
    }

    const ext = path.extname(entry.absolutePath).toLowerCase();
    if (isNonBrowserImageExt(ext)) {
      const cached = activeRasterCache
        ? isPsdExt(ext)
          ? await activeRasterCache.getOrRasterizePsd(req.params.guid, entry.absolutePath)
          : await activeRasterCache.getCachedPngIfValid(req.params.guid, entry.absolutePath)
        : null;
      if (cached) {
        res.type('image/png');
        res.sendFile(cached.pngPath, { dotfiles: 'allow' });
        return;
      }
      res.status(415).json({
        error: tBridge(locale, 'error.assetRequiresRasterization', {
          name: path.basename(entry.absolutePath),
        }),
      });
      return;
    }

    try {
      await fs.access(entry.absolutePath);
      res.type(entry.mimeType);
      res.sendFile(entry.absolutePath, { dotfiles: 'allow' });
    } catch {
      res
        .status(404)
        .json({ error: tBridge(locale, 'error.unityAssetMissingOnDisk') });
    }
  });

  // Export Endpoints
  app.post('/api/projects/:id/export/zip', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const project =
        req.body?.project ?? (await store.loadProject(req.params.id));
      if (!project) {
        res
          .status(404)
          .json({ error: tBridge(getRequestLocale(req), 'error.projectNotFound') });
        return;
      }
      const { zipBuffer } = await buildUnityExportBundle(project, store);
      const safeName = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}.uistudio.zip"`
      );
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/projects/:id/export/unity', async (req, res) => {
    const store = requireStore(req, res);
    if (!store) return;
    try {
      const project =
        req.body?.project ?? (await store.loadProject(req.params.id));
      const unityProjectPath =
        req.body?.unityProjectPath || getEffectiveUnityDefaults().projectPath;
      if (!project || !unityProjectPath) {
        res.status(400).json({
          error: tBridge(
            getRequestLocale(req),
            'error.projectAndUnityPathRequired'
          ),
        });
        return;
      }
      const unityPathRes = resolveLocalPlatformPath(unityProjectPath);
      if (!unityPathRes.ok) {
        res.status(400).json({
          error:
            unityPathRes.reason === 'foreign-os'
              ? tBridge(getRequestLocale(req), 'error.foreignOsUnityPath', {
                  projectPath: unityPathRes.original,
                  sourceOs:
                    unityPathRes.sourceOs === 'windows'
                      ? 'Windows'
                      : 'macOS/Linux',
                  currentOs:
                    process.platform === 'win32'
                      ? 'Windows'
                      : process.platform === 'darwin'
                        ? 'macOS'
                        : 'Linux',
                })
              : tBridge(
                  getRequestLocale(req),
                  'error.workspaceAbsoluteExample'
                ),
        });
        return;
      }
      const result = await exportDirectToUnityProject(
        project,
        unityPathRes.resolved,
        store,
        req.body?.targetSubfolder
      );
      broadcast('unity:export-ready', result);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // Image Export / Render Endpoints
  app.get('/api/render-sessions/:sessionId', (req, res) => {
    const payload = renderSessions.get(req.params.sessionId);
    if (!payload) {
      res.status(404).json({ error: 'Render session expired or not found.' });
      return;
    }
    res.json(payload);
  });

  app.post('/api/render/image', async (req, res) => {
    const body = (req.body ?? {}) as {
      target?: ImageRenderTargetKind;
      projectId?: string;
      project?: UIStudioProject;
      screenId?: string;
      alternativeId?: string | null;
      templateId?: string;
      nodeIds?: string[];
      featureId?: string | null;
      screenIds?: string[];
      flowViewMode?: 'view' | 'edit';
      previewAltByScreen?: Record<string, string | null>;
      editorHiddenNodeIds?: string[];
      showGrid?: boolean;
      device?: string;
      width?: number;
      height?: number;
      format?: ImageExportFormat;
      quality?: number;
      scale?: number;
      transparent?: boolean;
      backdrop?: boolean;
      bg?: string;
      crop?: boolean;
      padding?: number;
      comments?: boolean;
      annotate?: boolean;
      renderBaseUrl?: string;
    };

    const target: ImageRenderTargetKind =
      body.target === 'nodes' ||
      body.target === 'template' ||
      body.target === 'flow'
        ? body.target
        : 'screen';
    const projectId = body.projectId || body.project?.id || '';
    if (!projectId) {
      res.status(400).json({ error: 'projectId (or project snapshot) is required.' });
      return;
    }

    const format: ImageExportFormat =
      body.format === 'jpeg' || body.format === 'webp' ? body.format : 'png';

    // Determine the base URL serving the web-editor /render route
    const resolveLocalRenderBaseUrl = (): string | null => {
      const validateLocalUrl = (raw: string | undefined): string | null => {
        if (!raw) return null;
        try {
          const u = new URL(raw);
          if (
            (u.protocol === 'http:' || u.protocol === 'https:') &&
            (u.hostname === '127.0.0.1' || u.hostname === 'localhost')
          ) {
            return `${u.protocol}//${u.host}`;
          }
        } catch {
          // ignore invalid URL
        }
        return null;
      };

      const explicit = validateLocalUrl(body.renderBaseUrl);
      if (explicit) return explicit;

      // In dev mode (Vite on 5173 proxying /api to Bridge on 4173), prefer the requester's local Origin
      const originHeader = validateLocalUrl(req.get('origin'));
      if (originHeader) return originHeader;

      if (options.webDistDir && fsSync.existsSync(path.join(options.webDistDir, 'index.html'))) {
        const addr = server.address();
        const port =
          addr && typeof addr === 'object' && addr.port > 0
            ? addr.port
            : options.port;
        return `http://127.0.0.1:${port}`;
      }
      return null;
    };

    const baseUrl = resolveLocalRenderBaseUrl();
    if (!baseUrl) {
      res.status(412).json({
        error:
          'Web editor bundle is not served by Bridge Server and no local dev origin was detected.',
      });
      return;
    }

    // Resolve initial viewport dimensions
    let initialWidth =
      typeof body.width === 'number' && body.width > 0 ? Math.round(body.width) : 0;
    let initialHeight =
      typeof body.height === 'number' && body.height > 0 ? Math.round(body.height) : 0;

    if (target === 'flow') {
      initialWidth = initialWidth || 1600;
      initialHeight = initialHeight || 1200;
    } else if (initialWidth <= 0 || initialHeight <= 0) {
      const dimMatch =
        typeof body.device === 'string'
          ? /^(\d+)\s*[xX×]\s*(\d+)$/.exec(body.device.trim())
          : null;
      if (dimMatch) {
        initialWidth = Math.max(1, Number(dimMatch[1]));
        initialHeight = Math.max(1, Number(dimMatch[2]));
      } else {
        const projectForDims =
          body.project ??
          (activeStore ? await activeStore.loadProject(projectId).catch(() => null) : null);
        if (projectForDims) {
          const preset =
            (body.device
              ? projectForDims.devicePresets.find(
                  (p) =>
                    p.id.toLowerCase() === body.device!.toLowerCase() ||
                    p.name.toLowerCase() === body.device!.toLowerCase()
                )
              : null) ??
            projectForDims.devicePresets.find(
              (p) => p.id === projectForDims.activeDevicePresetId
            ) ??
            projectForDims.devicePresets[0];
          initialWidth =
            preset?.width ?? projectForDims.canvasConfig.referenceResolution.x ?? 1080;
          initialHeight =
            preset?.height ?? projectForDims.canvasConfig.referenceResolution.y ?? 1920;
        } else {
          initialWidth = 1080;
          initialHeight = 1920;
        }
      }
    }

    const hasSessionExtras = Boolean(
      body.project ||
        (body.nodeIds && body.nodeIds.length > 0) ||
        (body.screenIds && body.screenIds.length > 0) ||
        (body.previewAltByScreen &&
          Object.keys(body.previewAltByScreen).length > 0) ||
        (body.editorHiddenNodeIds && body.editorHiddenNodeIds.length > 0)
    );
    const sessionId = hasSessionExtras
      ? renderSessions.create({
          project: body.project,
          nodeIds: body.nodeIds,
          screenIds: body.screenIds,
          previewAltByScreen: body.previewAltByScreen,
          editorHiddenNodeIds: body.editorHiddenNodeIds,
        })
      : undefined;

    try {
      const result = await renderMutex.run(() =>
        renderImageBuffer(
          {
            baseUrl,
            target,
            projectId,
            sessionId,
            screenId: body.screenId,
            alternativeId: body.alternativeId ?? null,
            templateId: body.templateId,
            nodeIds: body.nodeIds,
            featureId: body.featureId ?? null,
            screenIds: body.screenIds,
            flowViewMode: body.flowViewMode,
            showGrid: body.showGrid,
            device:
              body.device ??
              (target !== 'flow' ? `${initialWidth}x${initialHeight}` : undefined),
            initialWidth,
            initialHeight,
            format,
            quality:
              typeof body.quality === 'number' ? body.quality : undefined,
            scale: typeof body.scale === 'number' ? body.scale : 1,
            transparent: body.transparent !== false && format !== 'jpeg',
            backdrop: body.backdrop,
            bg: body.bg,
            crop: body.crop,
            padding: body.padding,
            comments: body.comments,
            annotate: body.annotate,
          },
          options.customCapturePageFactory
        )
      );

      const contentType =
        result.format === 'jpeg'
          ? 'image/jpeg'
          : result.format === 'webp'
            ? 'image/webp'
            : 'image/png';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-UIStudio-Width', String(result.width));
      res.setHeader('X-UIStudio-Height', String(result.height));
      res.setHeader('X-UIStudio-Scale', String(result.dpr));
      res.setHeader('X-UIStudio-Node-Count', String(result.nodeCount));
      res.setHeader(
        'Access-Control-Expose-Headers',
        'X-UIStudio-Width, X-UIStudio-Height, X-UIStudio-Scale, X-UIStudio-Node-Count'
      );
      res.send(result.buffer);
    } catch (err) {
      const status =
        err instanceof RenderEngineError && err.code === 'BROWSER_NOT_FOUND'
          ? 412
          : 500;
      res.status(status).json({
        error: err instanceof Error ? err.message : String(err),
        code: err instanceof RenderEngineError ? err.code : 'RENDER_ERROR',
        hint: err instanceof RenderEngineError ? err.hint : undefined,
      });
    } finally {
      if (sessionId) {
        renderSessions.delete(sessionId);
      }
    }
  });

  // Post-Update "What's New" Changelog Endpoints
  let cachedRemoteNotes: { version: string; notes: string | null } | null = null;
  async function resolveReleaseNotesForCurrent(): Promise<string | null> {
    const info = options.appReleaseInfo;
    if (!info) return null;
    if (info.releaseNotes && info.releaseNotes.trim()) {
      return info.releaseNotes.trim();
    }
    if (cachedRemoteNotes && cachedRemoteNotes.version === info.currentVersion) {
      return cachedRemoteNotes.notes;
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      try {
        const ghRes = await fetch(
          `https://api.github.com/repos/LeGustaVinho/unity-ui-studio/releases/tags/v${encodeURIComponent(info.currentVersion)}`,
          {
            headers: {
              Accept: 'application/vnd.github+json',
              'User-Agent': `Unity-UI-Studio/${info.currentVersion}`,
            },
            signal: controller.signal,
          }
        );
        if (ghRes.ok) {
          const payload = (await ghRes.json()) as { body?: string };
          const body =
            typeof payload?.body === 'string' && payload.body.trim().length > 0
              ? payload.body.trim()
              : null;
          cachedRemoteNotes = { version: info.currentVersion, notes: body };
          return body;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Offline or rate-limited: fall back gracefully without blocking UI
    }
    cachedRemoteNotes = { version: info.currentVersion, notes: null };
    return null;
  }

  app.get('/api/app/whats-new', async (req, res) => {
    try {
      const info = options.appReleaseInfo;
      if (!info?.currentVersion) {
        res.json({ notice: null });
        return;
      }

      const force = req.query?.force === '1' || req.query?.force === 'true';
      const cfg = loadWorkspaceConfig(configFilePath);
      const lastSeen = cfg.lastSeenAppVersion ?? null;
      const isStagedUpdate = Boolean(
        info.isStagedUpdate ??
          (info.bundledVersion &&
            compareSemver(info.currentVersion, info.bundledVersion) > 0)
      );

      let shouldShow = force;
      let previousVersion: string | null = lastSeen;

      if (!force) {
        if (lastSeen) {
          if (compareSemver(info.currentVersion, lastSeen) > 0) {
            shouldShow = true;
            previousVersion = lastSeen;
          }
        } else if (isStagedUpdate) {
          // Upgraded via incremental auto-updater from an older version (< lastSeenAppVersion tracking)
          shouldShow = true;
          previousVersion = info.bundledVersion ?? null;
        } else {
          // Fresh install: baseline lastSeenAppVersion silently so the next upgrade triggers What's New
          await saveLastSeenAppVersion(info.currentVersion, configFilePath);
        }
      }

      if (!shouldShow) {
        res.json({ notice: null });
        return;
      }

      const releaseNotes = await resolveReleaseNotesForCurrent();
      const notice: WhatsNewNotice = {
        previousVersion:
          previousVersion && previousVersion !== info.currentVersion
            ? previousVersion
            : null,
        currentVersion: info.currentVersion,
        releaseNotes,
        releaseUrl:
          info.releaseUrl ??
          `https://github.com/LeGustaVinho/unity-ui-studio/releases/tag/v${info.currentVersion}`,
      };
      res.json({ notice });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/app/whats-new/dismiss', async (_req, res) => {
    try {
      const version = options.appReleaseInfo?.currentVersion;
      if (version) {
        await saveLastSeenAppVersion(version, configFilePath);
      }
      res.json({ ok: true, lastSeenAppVersion: version ?? null });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  // AI Agent Plugin Auto-Detection & Installation Endpoints (Codex, Claude Code, Antigravity)
  app.get('/api/agent-plugins/status', (req, res) => {
    try {
      const modeParam = String(req.query?.mode ?? 'auto');
      const mode: AgentInstallMode =
        modeParam === 'plugin' || modeParam === 'skills' ? modeParam : 'auto';
      const scopeParam = String(req.query?.scope ?? 'user');
      const scope: AgentInstallScope =
        scopeParam === 'project' ? 'project' : 'user';
      const report = getAgentPluginStatus({
        homeDir: options.agentHomeDir,
        pluginSourceDir: options.bundledAgentPluginDir,
        cliLauncherPath: options.cliLauncherPath,
        mode,
        scope,
      });
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/agent-plugins/install', async (req, res) => {
    try {
      const rawTargets = req.body?.targets;
      let targets: AgentTargetId[] | 'auto' | 'all' = 'auto';
      if (rawTargets === 'all' || rawTargets === 'auto') {
        targets = rawTargets;
      } else if (Array.isArray(rawTargets)) {
        targets = rawTargets.filter((t): t is AgentTargetId =>
          ALL_AGENT_TARGETS.includes(t as AgentTargetId)
        );
      }
      const mode: AgentInstallMode =
        req.body?.mode === 'plugin' || req.body?.mode === 'skills'
          ? req.body.mode
          : 'auto';
      const scope: AgentInstallScope =
        req.body?.scope === 'project' ? 'project' : 'user';

      const result = await installAgentPlugins({
        homeDir: options.agentHomeDir,
        pluginSourceDir: options.bundledAgentPluginDir,
        cliLauncherPath: options.cliLauncherPath,
        targets,
        mode,
        scope,
        dryRun: Boolean(req.body?.dryRun),
      });
      const status = getAgentPluginStatus({
        homeDir: options.agentHomeDir,
        pluginSourceDir: options.bundledAgentPluginDir,
        cliLauncherPath: options.cliLauncherPath,
        mode,
        scope,
      });
      res.json({ ...result, status });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  app.post('/api/agent-plugins/uninstall', async (req, res) => {
    try {
      const rawTargets = req.body?.targets;
      let targets: AgentTargetId[] | 'all' = 'all';
      if (rawTargets === 'all') {
        targets = 'all';
      } else if (Array.isArray(rawTargets)) {
        targets = rawTargets.filter((t): t is AgentTargetId =>
          ALL_AGENT_TARGETS.includes(t as AgentTargetId)
        );
      }
      const mode: AgentInstallMode =
        req.body?.mode === 'plugin' || req.body?.mode === 'skills'
          ? req.body.mode
          : 'auto';
      const scope: AgentInstallScope =
        req.body?.scope === 'project' ? 'project' : 'user';

      const result = await uninstallAgentPlugins({
        homeDir: options.agentHomeDir,
        pluginSourceDir: options.bundledAgentPluginDir,
        cliLauncherPath: options.cliLauncherPath,
        targets,
        mode,
        scope,
        dryRun: Boolean(req.body?.dryRun),
      });
      const status = getAgentPluginStatus({
        homeDir: options.agentHomeDir,
        pluginSourceDir: options.bundledAgentPluginDir,
        cliLauncherPath: options.cliLauncherPath,
        mode,
        scope,
      });
      res.json({ ...result, status });
    } catch (err) {
      res.status(500).json({ error: String(err) });
    }
  });

  if (options.webDistDir && fsSync.existsSync(options.webDistDir)) {
    const resolvedDist = path.resolve(options.webDistDir);
    app.use(express.static(resolvedDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        next();
        return;
      }
      res.sendFile(path.join(resolvedDist, 'index.html'));
    });
  }

  return {
    app,
    server,
    get store() {
      return activeStore;
    },
    getProjectsRoot: () => activeProjectsRoot,
    unityCatalog,
    syncOrchestrator,
    backupManager,
  };
}
