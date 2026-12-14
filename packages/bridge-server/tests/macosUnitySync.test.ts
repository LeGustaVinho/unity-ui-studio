import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createStarterProject,
  UNITY_SYNC_PROTOCOL_VERSION,
  type UnitySyncJobSnapshot,
} from '@unity-ui-studio/schema';
import { createBridgeServer } from '../src/server.js';
import { UnityCatalogManager } from '../src/unityCatalogManager.js';
import {
  discoverUnityEditorsOnDisk,
  discoverUnityHubProjectsOnDisk,
  extractFailureSummaryFromLog,
  getCandidateUnityCliPaths,
  inferUnityVersionFromPath,
  normalizeUnityArchitecture,
  normalizeUnityProjectPath,
  resolveUnityEditorExecutable,
  type UnityCliClient,
} from '../src/unityCli.js';
import {
  ensureUnityPackageInstalled,
  getStableUnityPackageCacheDir,
  stageBundledUnityPackage,
  toUpmFileReference,
  UNITY_STUDIO_PACKAGE_NAME,
} from '../src/unityPackageInstaller.js';
import {
  isForeignOsPath,
  isPathWithinRoot,
  normalizeRelativeAssetPath,
  resolveLocalPlatformPath,
  sanitizeUserInputPath,
} from '../src/unityPathUtils.js';
import {
  getSavedWorkspaceUnityLink,
  saveWorkspaceUnityLink,
} from '../src/workspaceConfig.js';

const BUNDLED_UNITY_PACKAGE_DIR = path.resolve(
  process.cwd(),
  'packages',
  'unity-package'
);

function createFakeUnityProject(editorVersion = '6000.3.20f1'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-mac-unity-'));
  fs.mkdirSync(path.join(dir, 'Assets', 'UI'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'ProjectSettings'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Packages'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'),
    `m_EditorVersion: ${editorVersion}\nm_EditorVersionWithRevision: ${editorVersion} (abcdef123456)\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'Packages', 'manifest.json'),
    JSON.stringify({ dependencies: { 'com.unity.ugui': '2.0.0' } }, null, 2) + '\n',
    'utf8'
  );
  return dir;
}

describe('macOS Unity Sync compatibility & cross-OS safety', () => {
  it('detects foreign-OS paths on macOS and Windows without corrupting them with a leading slash', () => {
    const winPath = 'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';
    const corruptedWinPath = '/D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';
    const macPath = '/Users/alice/warcodes/unity/BarcodeChampions';

    // macOS rejects Windows drive, UNC, and previously corrupted /D:\... paths cleanly
    expect(isForeignOsPath(winPath, 'darwin')).toBe(true);
    expect(isForeignOsPath(corruptedWinPath, 'darwin')).toBe(true);
    expect(isForeignOsPath('\\\\fileserver\\share\\MyUnity', 'darwin')).toBe(true);
    expect(isForeignOsPath(macPath, 'darwin')).toBe(false);

    const macOnWin = resolveLocalPlatformPath(winPath, 'darwin', '/Users/alice');
    expect(macOnWin.ok).toBe(false);
    if (!macOnWin.ok) {
      expect(macOnWin.reason).toBe('foreign-os');
      expect(macOnWin.sourceOs).toBe('windows');
      expect(macOnWin.original).toBe(winPath);
      expect(macOnWin.original.startsWith('/D:')).toBe(false);
    }

    const macOnCorrupted = resolveLocalPlatformPath(
      corruptedWinPath,
      'darwin',
      '/Users/alice'
    );
    expect(macOnCorrupted.ok).toBe(false);
    if (!macOnCorrupted.ok) {
      expect(macOnCorrupted.reason).toBe('foreign-os');
      expect(macOnCorrupted.original).toBe(winPath);
    }

    // Windows rejects POSIX paths cleanly
    expect(isForeignOsPath(macPath, 'win32')).toBe(true);
    expect(isForeignOsPath(winPath, 'win32')).toBe(false);
    const winOnMac = resolveLocalPlatformPath(macPath, 'win32', 'C:\\Users\\Alice');
    expect(winOnMac.ok).toBe(false);
    if (!winOnMac.ok) {
      expect(winOnMac.reason).toBe('foreign-os');
      expect(winOnMac.sourceOs).toBe('posix');
    }
  });

  it('expands macOS ~ home paths, file:// Finder URLs, and Terminal backslash-escaped spaces', () => {
    expect(
      resolveLocalPlatformPath('~/Projects/BarcodeChampions', 'darwin', '/Users/alice')
    ).toEqual({
      ok: true,
      resolved: '/Users/alice/Projects/BarcodeChampions',
      sanitized: '/Users/alice/Projects/BarcodeChampions',
    });

    expect(
      resolveLocalPlatformPath(
        'file:///Users/alice/My%20Unity%20Project',
        'darwin',
        '/Users/alice'
      )
    ).toEqual({
      ok: true,
      resolved: '/Users/alice/My Unity Project',
      sanitized: '/Users/alice/My Unity Project',
    });

    expect(
      sanitizeUserInputPath(
        '/Users/alice/My\\ Unity\\ Game',
        'darwin',
        '/Users/alice',
        false
      )
    ).toBe('/Users/alice/My Unity Game');

    // Quoted paths pasted from terminal or docs
    expect(
      resolveLocalPlatformPath('"/Users/alice/Game"', 'darwin', '/Users/alice')
    ).toEqual({
      ok: true,
      resolved: '/Users/alice/Game',
      sanitized: '/Users/alice/Game',
    });
  });

  it('normalizes macOS project paths case-insensitively and never turns Windows paths into /D:\\...', () => {
    expect(
      normalizeUnityProjectPath('/Users/Alice/BarcodeChampions/', 'darwin', '/Users/alice')
    ).toBe(
      normalizeUnityProjectPath('/users/alice/barcodechampions', 'darwin', '/Users/alice')
    );

    const normalizedForeign = normalizeUnityProjectPath(
      'D:\\Entidades\\BarcodeChampions',
      'darwin',
      '/Users/alice'
    );
    expect(normalizedForeign.startsWith('/d:')).toBe(false);
    expect(normalizedForeign).toBe('d:\\entidades\\barcodechampions');
  });

  it('prioritizes ~/.unity/bin/unity on macOS (matching Unity official install.sh) and uses space-safe UPM cache path', () => {
    const macPaths = getCandidateUnityCliPaths('darwin', {}, '/Users/alice');
    expect(macPaths[0]).toBe('/Users/alice/.unity/bin/unity');
    expect(macPaths).toContain('/Users/alice/.local/bin/unity');
    expect(macPaths).toContain('/opt/homebrew/bin/unity');
    expect(macPaths).toContain('/usr/local/bin/unity');

    const cacheDir = getStableUnityPackageCacheDir('darwin', {}, '/Users/alice');
    expect(cacheDir).toBe('/Users/alice/.unity-ui-studio/unity-package');
    expect(toUpmFileReference(cacheDir)).toBe(
      'file:/Users/alice/.unity-ui-studio/unity-package'
    );
  });

  it('resolves macOS Unity.app bundles, Info.plist CFBundleShortVersionString, and Hub editors-v2.json arm64 architecture', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-mac-editor-'));
    try {
      const appDir = path.join(tmpRoot, 'StandaloneUnity', 'Unity.app');
      const macOsBin = path.join(appDir, 'Contents', 'MacOS', 'Unity');
      fs.mkdirSync(path.dirname(macOsBin), { recursive: true });
      fs.writeFileSync(macOsBin, '#!/bin/sh\n', 'utf8');
      fs.writeFileSync(
        path.join(appDir, 'Contents', 'Info.plist'),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleShortVersionString</key>
  <string>6000.3.20f1</string>
</dict></plist>`,
        'utf8'
      );

      // Resolves from Unity.app, parent folder, and inner binary
      expect(resolveUnityEditorExecutable(appDir, 'darwin')?.executablePath).toBe(
        path.resolve(macOsBin)
      );
      expect(
        resolveUnityEditorExecutable(path.dirname(appDir), 'darwin')?.executablePath
      ).toBe(path.resolve(macOsBin));
      expect(resolveUnityEditorExecutable(macOsBin, 'darwin')?.executablePath).toBe(
        path.resolve(macOsBin)
      );
      expect(inferUnityVersionFromPath(macOsBin, 'darwin')).toBe('6000.3.20f1');

      // Foreign Windows editor path rejected on darwin
      expect(
        resolveUnityEditorExecutable('C:\\Program Files\\Unity\\Editor\\Unity.exe', 'darwin')
      ).toBeNull();

      // macOS Unity Hub editors-v2.json with arm64 architecture
      const macHubDir = path.join(tmpRoot, 'Library', 'Application Support', 'UnityHub');
      fs.mkdirSync(macHubDir, { recursive: true });
      fs.writeFileSync(
        path.join(macHubDir, 'editors-v2.json'),
        JSON.stringify({
          schema_version: 'v2',
          data: [
            {
              version: '6000.3.20f1',
              location: [appDir],
              architecture: 'arm64',
            },
          ],
        }),
        'utf8'
      );

      const discovered = await discoverUnityEditorsOnDisk({
        platform: 'darwin',
        homeDir: tmpRoot,
      });
      expect(discovered).toContainEqual(
        expect.objectContaining({
          version: '6000.3.20f1',
          architecture: 'arm64',
          location: path.resolve(macOsBin),
        })
      );
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('replaces broken cross-OS or missing local file: package references even if packages-lock.json lists a compatible version', async () => {
    const projectDir = createFakeUnityProject();
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-mac-pkg-'));
    try {
      // Simulate a project synced on Windows & committed with Windows file: path + lockfile
      const manifestPath = path.join(projectDir, 'Packages', 'manifest.json');
      const lockPath = path.join(projectDir, 'Packages', 'packages-lock.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(
          {
            dependencies: {
              'com.unity.ugui': '2.0.0',
              [UNITY_STUDIO_PACKAGE_NAME]:
                'file:C:/Users/OtherDev/AppData/Local/unity-ui-studio/unity-package',
            },
          },
          null,
          2
        ) + '\n',
        'utf8'
      );
      fs.writeFileSync(
        lockPath,
        JSON.stringify({
          dependencies: {
            [UNITY_STUDIO_PACKAGE_NAME]: { version: UNITY_SYNC_PROTOCOL_VERSION },
          },
        }),
        'utf8'
      );

      const res = await ensureUnityPackageInstalled(
        projectDir,
        BUNDLED_UNITY_PACKAGE_DIR,
        cacheDir
      );
      expect(res.status).toBe('updated');
      expect(res.changed).toBe(true);
      expect(res.manifestReference).toBe(toUpmFileReference(cacheDir));

      const updatedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        dependencies: Record<string, string>;
      };
      expect(updatedManifest.dependencies[UNITY_STUDIO_PACKAGE_NAME]).toBe(
        toUpmFileReference(cacheDir)
      );
    } finally {
      fs.rmSync(projectDir, { recursive: true, force: true });
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('hydrates project assets using local fallback Unity project when project.unityLink.projectPath is from another OS and normalizes backslashes', () => {
    const localUnityDir = createFakeUnityProject();
    try {
      const imgRel = 'Assets/UI/Icon.png';
      fs.writeFileSync(path.join(localUnityDir, imgRel), 'png-data');

      const proj = createStarterProject('Shared Team Project');
      proj.unityLink = {
        // Opposite OS path relative to whichever OS runs this test
        projectPath:
          process.platform === 'win32'
            ? '/Users/mac-teammate/warcodes/unity/BarcodeChampions'
            : 'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions',
        scanFolders: ['Assets'],
      };
      proj.assets.sprites['unity_spr_1'] = {
        id: 'unity_spr_1',
        name: 'Icon',
        path: 'Assets\\UI\\Icon.png',
        unityAssetPath: 'Assets\\UI\\Icon.png',
        unityGuid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        width: 64,
        height: 64,
        pixelsPerUnit: 100,
        border: { left: 0, bottom: 0, right: 0, top: 0 },
        pivot: { x: 0.5, y: 0.5 },
        source: 'unity-sync',
      };

      const mgr = new UnityCatalogManager();
      const hydrated = mgr.hydrateFromProject(proj, localUnityDir);
      expect(hydrated).toBe(1);
      const indexed = mgr.getAssetByGuid('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      expect(indexed).toBeDefined();
      expect(indexed?.unityAssetPath).toBe('Assets/UI/Icon.png');
      expect(indexed?.absolutePath).toBe(path.resolve(localUnityDir, 'Assets/UI/Icon.png'));

      expect(normalizeRelativeAssetPath('Assets\\UI\\Icon.png')).toBe('Assets/UI/Icon.png');
      expect(isPathWithinRoot('/Users/alice/Game/Assets/a.png', '/Users/alice/Game', 'darwin')).toBe(
        true
      );
      expect(
        isPathWithinRoot('/Users/alice/Game2/Assets/a.png', '/Users/alice/Game', 'darwin')
      ).toBe(false);
    } finally {
      fs.rmSync(localUnityDir, { recursive: true, force: true });
    }
  });

  it('fails fast with a clear cross-OS error on POST /api/unity/sync, skips CLI install, and protects saved workspace Unity link', async () => {
    const validLocalUnity = createFakeUnityProject();
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-xos-'));
    const configFilePath = path.join(projectsRoot, 'workspace.json');

    // Seed a valid local workspace link
    await saveWorkspaceUnityLink(
      projectsRoot,
      validLocalUnity,
      ['Assets'],
      configFilePath
    );

    const installCliSpy = vi.fn(async () => '/mock/unity');
    const mockCli: UnityCliClient = {
      resolveCliPath: vi.fn(async () => null),
      getVersion: vi.fn(async () => '1.1.0'),
      installCli: installCliSpy,
      listInstalledEditors: vi.fn(async () => []),
      listRunningEditors: vi.fn(async () => []),
      listRegisteredProjects: vi.fn(async () => []),
      getAuthStatus: vi.fn(async () => ({ loggedIn: true })),
      getLicenseStatus: vi.fn(async () => ({ active: true, signedIn: true })),
      getPipelineStatus: vi.fn(async () => ({ ready: false })),
      installEditor: vi.fn(async () => ({ ok: true })),
      runRecompile: vi.fn(async () => ({ ok: true })),
      runPackageResolve: vi.fn(async () => ({ ok: true })),
      runPipelineSync: vi.fn(async () => ({ ok: true })),
      runHeadlessSync: vi.fn(async () => ({ ok: true, exitCode: 0, compileErrors: [] })),
      loginAuth: vi.fn(async () => ({ ok: true })),
      activateLicense: vi.fn(async () => ({ ok: true })),
    };

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      configFilePath,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const foreignPath =
        process.platform === 'win32'
          ? '/Users/alice/warcodes/unity/BarcodeChampions'
          : 'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';

      // 1. PUT /api/workspace/unity-link rejects foreign-OS path with 400
      const linkRes = await fetch(`${baseUrl}/api/workspace/unity-link`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: foreignPath }),
      });
      expect(linkRes.status).toBe(400);

      // 2. POST /api/unity/sync fails fast with foreign-OS error & does NOT install Unity CLI
      const syncRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: foreignPath }),
      });
      expect(syncRes.status).toBe(202);
      const { job } = (await syncRes.json()) as { job: UnitySyncJobSnapshot };

      let finalJob = job;
      const deadline = Date.now() + 3000;
      while (finalJob.status === 'running' && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
        const poll = await fetch(`${baseUrl}/api/unity/sync/jobs/${job.jobId}`);
        finalJob = ((await poll.json()) as { job: UnitySyncJobSnapshot }).job;
      }

      expect(finalJob.status).toBe('failed');
      expect(finalJob.error?.title).toContain('another OS');
      expect(finalJob.error?.message).toContain(foreignPath);
      expect(installCliSpy).not.toHaveBeenCalled();

      // 3. Previously saved valid local workspace link was NOT overwritten!
      const saved = getSavedWorkspaceUnityLink(projectsRoot, configFilePath);
      expect(saved?.projectPath).toBe(path.resolve(validLocalUnity));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(validLocalUnity, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
    }
  });

  it('discovers macOS Unity Hub projects from projects-v1.json sorted by lastModified and exposes Live Bridge editors even when CLI is not installed yet', async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-mac-hub-'));
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-nocli-'));
    const liveUnityProj = createFakeUnityProject('6000.3.20f1');
    try {
      const macHubDir = path.join(tmpHome, 'Library', 'Application Support', 'UnityHub');
      fs.mkdirSync(macHubDir, { recursive: true });
      fs.writeFileSync(
        path.join(macHubDir, 'projects-v1.json'),
        JSON.stringify({
          schema_version: 'v1',
          data: {
            '/Users/alice/OlderGame': {
              title: 'OlderGame',
              path: '/Users/alice/OlderGame',
              version: '6000.0.47f1',
              lastModified: 1000,
            },
            '/Users/alice/BarcodeChampions': {
              title: 'BarcodeChampions',
              path: '/Users/alice/BarcodeChampions',
              version: '6000.3.20f1',
              lastModified: 5000,
            },
            'D:\\WindowsOnly\\Ignored': {
              title: 'IgnoredWin',
              path: 'D:\\WindowsOnly\\Ignored',
              version: '6000.3.20f1',
              lastModified: 9999,
            },
          },
        }),
        'utf8'
      );

      const hubProjects = await discoverUnityHubProjectsOnDisk({
        platform: 'darwin',
        homeDir: tmpHome,
        requireExistingAssets: false,
      });
      expect(hubProjects.map((p) => p.name)).toEqual([
        'BarcodeChampions',
        'OlderGame',
      ]);
      expect(hubProjects[0].editorVersion).toBe('6000.3.20f1');

      // When CLI is not installed yet, /api/unity/environment still exposes Live Bridge open editors
      const mockCliNoInstall: UnityCliClient = {
        resolveCliPath: vi.fn(async () => null),
        getVersion: vi.fn(async () => null),
        installCli: vi.fn(async () => '/mock/unity'),
        listInstalledEditors: vi.fn(async () => []),
        listRunningEditors: vi.fn(async () => []),
        listRegisteredProjects: vi.fn(async () => []),
        getAuthStatus: vi.fn(async () => ({ loggedIn: false })),
        getLicenseStatus: vi.fn(async () => ({ active: false, signedIn: false })),
        getPipelineStatus: vi.fn(async () => ({ ready: false })),
        installEditor: vi.fn(async () => ({ ok: true })),
        runRecompile: vi.fn(async () => ({ ok: true })),
        runPackageResolve: vi.fn(async () => ({ ok: true })),
        runPipelineSync: vi.fn(async () => ({ ok: true })),
        runHeadlessSync: vi.fn(async () => ({ ok: true, exitCode: 0, compileErrors: [] })),
        loginAuth: vi.fn(async () => ({ ok: true })),
        activateLicense: vi.fn(async () => ({ ok: true })),
      };

      const { server } = createBridgeServer({
        port: 0,
        projectsRoot,
        bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
        unityCliClient: mockCliNoInstall,
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

      try {
        // Simulate interactive Unity Editor Live Bridge poll
        const pollRes = await fetch(`${baseUrl}/api/unity/editor/poll`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectPath: liveUnityProj,
            pid: 4242,
            editorVersion: '6000.3.20f1',
            packageVersion: UNITY_SYNC_PROTOCOL_VERSION,
          }),
        });
        expect(pollRes.status).toBe(200);

        const envRes = await fetch(`${baseUrl}/api/unity/environment`);
        const env = (await envRes.json()) as {
          cliInstalled: boolean;
          runningEditors: Array<{ projectPath: string; editorVersion: string | null }>;
        };
        expect(env.cliInstalled).toBe(false);
        expect(env.runningEditors).toContainEqual(
          expect.objectContaining({
            projectPath: liveUnityProj,
            editorVersion: '6000.3.20f1',
          })
        );
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
      fs.rmSync(liveUnityProj, { recursive: true, force: true });
    }
  });

  it('ignores macOS .DS_Store and AppleDouble ._* files when staging bundled Unity package', async () => {
    const fakeBundle = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ds-src-'));
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ds-dst-'));
    try {
      fs.writeFileSync(
        path.join(fakeBundle, 'package.json'),
        JSON.stringify({ name: UNITY_STUDIO_PACKAGE_NAME, version: UNITY_SYNC_PROTOCOL_VERSION }),
        'utf8'
      );
      fs.writeFileSync(path.join(fakeBundle, '.DS_Store'), 'mac-finder-junk', 'utf8');
      fs.writeFileSync(path.join(fakeBundle, '._package.json'), 'appledouble-junk', 'utf8');

      const staged1 = await stageBundledUnityPackage(fakeBundle, cacheDir);
      expect(staged1.updated).toBe(true);
      expect(fs.existsSync(path.join(cacheDir, 'package.json'))).toBe(true);
      expect(fs.existsSync(path.join(cacheDir, '.DS_Store'))).toBe(false);
      expect(fs.existsSync(path.join(cacheDir, '._package.json'))).toBe(false);

      // Adding another .DS_Store must NOT trigger a restage
      fs.writeFileSync(path.join(fakeBundle, '.DS_Store'), 'modified-junk', 'utf8');
      const staged2 = await stageBundledUnityPackage(fakeBundle, cacheDir);
      expect(staged2.updated).toBe(false);
    } finally {
      fs.rmSync(fakeBundle, { recursive: true, force: true });
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  it('prefers the native-OS cached catalog over a newer foreign-OS catalog and serves assets inside dot-prefixed folders', async () => {
    const syncRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-sync-pref-'));
    const dotParent = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-dotparent-'));
    const dotUnityProj = path.join(dotParent, '.worktree-unity');
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-dot-'));
    try {
      fs.mkdirSync(path.join(dotUnityProj, 'Assets', 'UI'), { recursive: true });
      const pngBytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82,
        0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 0, 73, 69,
        78, 68, 174, 66, 96, 130,
      ]);
      const sprGuid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      fs.writeFileSync(path.join(dotUnityProj, 'Assets', 'UI', 'DotIcon.png'), pngBytes);

      // Write an older native-OS catalog and a NEWER foreign-OS catalog under _unity-sync
      const nativeDir = path.join(syncRoot, 'aaaa1111');
      const foreignDir = path.join(syncRoot, 'ffff9999');
      fs.mkdirSync(nativeDir, { recursive: true });
      fs.mkdirSync(foreignDir, { recursive: true });

      const foreignPath =
        process.platform === 'win32'
          ? '/Users/mac-teammate/warcodes/unity/BarcodeChampions'
          : 'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';

      const nativeMetaPath = path.join(nativeDir, 'catalog-meta.json');
      const foreignMetaPath = path.join(foreignDir, 'catalog-meta.json');
      fs.writeFileSync(
        nativeMetaPath,
        JSON.stringify({
          format: 'sharded-v1',
          projectPath: dotUnityProj,
          syncedAt: '2026-01-01T00:00:00.000Z',
          source: 'unity-editor',
          sprites: [
            {
              id: `unity_spr_${sprGuid}`,
              name: 'DotIcon',
              path: 'Assets/UI/DotIcon.png',
              unityGuid: sprGuid,
              unityAssetPath: 'Assets/UI/DotIcon.png',
              width: 1,
              height: 1,
              pixelsPerUnit: 100,
              border: { left: 0, bottom: 0, right: 0, top: 0 },
              pivot: { x: 0.5, y: 0.5 },
              source: 'unity-sync',
            },
          ],
          fonts: [],
          spriteAtlases: [],
          warnings: [],
          prefabFiles: {},
        }),
        'utf8'
      );
      fs.writeFileSync(
        foreignMetaPath,
        JSON.stringify({
          format: 'sharded-v1',
          projectPath: foreignPath,
          syncedAt: '2026-12-01T00:00:00.000Z',
          source: 'unity-editor',
          sprites: [],
          fonts: [],
          spriteAtlases: [],
          warnings: [],
          prefabFiles: {},
        }),
        'utf8'
      );

      // Make foreign catalog explicitly newer on disk
      const older = new Date(Date.now() - 60_000);
      const newer = new Date(Date.now());
      fs.utimesSync(nativeMetaPath, older, older);
      fs.utimesSync(foreignMetaPath, newer, newer);

      const mgr = new UnityCatalogManager(undefined, syncRoot);
      const loaded = await mgr.loadMostRecentCachedCatalog();
      expect(loaded).toBe(true);
      expect(mgr.getActiveCatalog()?.projectPath).toBe(dotUnityProj);
      expect(mgr.getAssetByGuid(sprGuid)?.absolutePath).toBe(
        path.resolve(dotUnityProj, 'Assets/UI/DotIcon.png')
      );

      // Verify Bridge Server serves /api/unity/asset/:guid even when project sits inside a dot-prefixed folder (.worktree-unity)
      const { server, unityCatalog } = createBridgeServer({
        port: 0,
        projectsRoot,
        bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      try {
        const proj = createStarterProject('DotPath Project');
        proj.unityLink = { projectPath: dotUnityProj, scanFolders: ['Assets'] };
        proj.assets.sprites[`unity_spr_${sprGuid}`] = {
          id: `unity_spr_${sprGuid}`,
          name: 'DotIcon',
          path: 'Assets/UI/DotIcon.png',
          unityGuid: sprGuid,
          unityAssetPath: 'Assets/UI/DotIcon.png',
          width: 1,
          height: 1,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'unity-sync',
        };
        unityCatalog.hydrateFromProject(proj);

        const assetRes = await fetch(`${baseUrl}/api/unity/asset/${sprGuid}`);
        expect(assetRes.status).toBe(200);
        const bodyBuf = Buffer.from(await assetRes.arrayBuffer());
        expect(bodyBuf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      fs.rmSync(syncRoot, { recursive: true, force: true });
      fs.rmSync(dotParent, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
    }
  });

  it('normalizes Intel/Apple Silicon architectures, extracts headless log diagnostics, and validates project folder before installing Unity CLI', async () => {
    expect(normalizeUnityArchitecture('x64')).toBe('x86_64');
    expect(normalizeUnityArchitecture('x86_64')).toBe('x86_64');
    expect(normalizeUnityArchitecture('amd64')).toBe('x86_64');
    expect(normalizeUnityArchitecture('arm64')).toBe('arm64');
    expect(normalizeUnityArchitecture('aarch64')).toBe('arm64');

    const lockLog = [
      'Initialize engine version: 6000.3.20f1',
      'Multiple Unity instances cannot open the same project.',
      'Exiting without the bug reporter.',
    ].join('\n');
    expect(extractFailureSummaryFromLog(lockLog)).toContain(
      'Multiple Unity instances cannot open the same project.'
    );

    const cliSyncErrLog = [
      '[Unity UI Studio] Starting CLI incremental sync...',
      '[Unity UI Studio] CLI incremental sync failed: Could not connect to Bridge at http://127.0.0.1:4173',
    ].join('\n');
    expect(extractFailureSummaryFromLog(cliSyncErrLog)).toContain(
      'CLI incremental sync failed'
    );

    // Invalid project folder (no Assets/) must fail fast BEFORE triggering cli.installCli
    const emptyFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-no-assets-'));
    const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uistudio-ws-preval-'));
    const configFilePath = path.join(projectsRoot, 'workspace.json');

    // Also verify legacy unityLinksByRoot keys still resolve cleanly
    // (mixed-case on case-insensitive win32/darwin; trailing slash on case-sensitive Linux)
    const validLocalUnity = createFakeUnityProject();
    const legacyMixedKey =
      process.platform === 'win32' || process.platform === 'darwin'
        ? projectsRoot.toUpperCase()
        : `${projectsRoot}/`;
    fs.writeFileSync(
      configFilePath,
      JSON.stringify({
        projectsRoot,
        unityLinksByRoot: {
          [legacyMixedKey]: {
            projectPath: validLocalUnity,
            scanFolders: ['Assets'],
          },
        },
      }),
      'utf8'
    );
    const resolvedLegacy = getSavedWorkspaceUnityLink(projectsRoot, configFilePath);
    expect(resolvedLegacy?.projectPath).toBe(path.resolve(validLocalUnity));

    const installCliSpy = vi.fn(async () => '/mock/unity');
    const mockCli: UnityCliClient = {
      resolveCliPath: vi.fn(async () => null),
      getVersion: vi.fn(async () => '1.1.0'),
      installCli: installCliSpy,
      listInstalledEditors: vi.fn(async () => []),
      listRunningEditors: vi.fn(async () => []),
      listRegisteredProjects: vi.fn(async () => []),
      getAuthStatus: vi.fn(async () => ({ loggedIn: true })),
      getLicenseStatus: vi.fn(async () => ({ active: true, signedIn: true })),
      getPipelineStatus: vi.fn(async () => ({ ready: false })),
      installEditor: vi.fn(async () => ({ ok: true })),
      runRecompile: vi.fn(async () => ({ ok: true })),
      runPackageResolve: vi.fn(async () => ({ ok: true })),
      runPipelineSync: vi.fn(async () => ({ ok: true })),
      runHeadlessSync: vi.fn(async () => ({ ok: true, exitCode: 0, compileErrors: [] })),
      loginAuth: vi.fn(async () => ({ ok: true })),
      activateLicense: vi.fn(async () => ({ ok: true })),
    };

    const { server } = createBridgeServer({
      port: 0,
      projectsRoot,
      configFilePath,
      bundledUnityPackageDir: BUNDLED_UNITY_PACKAGE_DIR,
      unityCliClient: mockCli,
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

    try {
      const syncRes = await fetch(`${baseUrl}/api/unity/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath: emptyFolder }),
      });
      expect(syncRes.status).toBe(202);
      const { job } = (await syncRes.json()) as { job: UnitySyncJobSnapshot };

      let finalJob = job;
      const deadline = Date.now() + 3000;
      while (finalJob.status === 'running' && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 20));
        const poll = await fetch(`${baseUrl}/api/unity/sync/jobs/${job.jobId}`);
        finalJob = ((await poll.json()) as { job: UnitySyncJobSnapshot }).job;
      }

      expect(finalJob.status).toBe('failed');
      expect(finalJob.error?.title).toContain('Invalid Unity project folder');
      expect(installCliSpy).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(emptyFolder, { recursive: true, force: true });
      fs.rmSync(validLocalUnity, { recursive: true, force: true });
      fs.rmSync(projectsRoot, { recursive: true, force: true });
    }
  });
});
