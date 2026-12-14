import { describe, expect, it } from 'vitest';
import {
  isForeignOsPath,
  pickBestLocalUnityPath,
} from '../src/utils/platformPaths';

describe('platformPaths (macOS / Windows cross-OS Unity Sync safety)', () => {
  it('identifies Windows and corrupted /D:\\ paths as foreign on macOS', () => {
    expect(
      isForeignOsPath(
        'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions',
        'darwin'
      )
    ).toBe(true);
    expect(
      isForeignOsPath(
        '/D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions',
        'darwin'
      )
    ).toBe(true);
    expect(
      isForeignOsPath('/Users/alice/warcodes/unity/BarcodeChampions', 'darwin')
    ).toBe(false);
  });

  it('prefers local macOS workspace link over Windows project.unityLink.projectPath', () => {
    const winProjectPath =
      'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';
    const macLocalDefault = '/Users/alice/warcodes/unity/BarcodeChampions';

    expect(
      pickBestLocalUnityPath(winProjectPath, macLocalDefault, 'darwin')
    ).toEqual({
      resolvedPath: macLocalDefault,
      ignoredForeignPath: winProjectPath,
    });

    // When Mac has no saved local default yet, leave input empty instead of pre-filling D:\...
    expect(pickBestLocalUnityPath(winProjectPath, null, 'darwin')).toEqual({
      resolvedPath: '',
      ignoredForeignPath: winProjectPath,
    });
  });

  it('cleans leading slash from previously corrupted /D:\\ path in notice', () => {
    const res = pickBestLocalUnityPath(
      '/D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions',
      null,
      'darwin'
    );
    expect(res.resolvedPath).toBe('');
    expect(res.ignoredForeignPath).toBe(
      'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions'
    );
  });

  it('works symmetrically when opening a macOS-synced project on Windows', () => {
    const macProjectPath = '/Users/alice/warcodes/unity/BarcodeChampions';
    const winLocalDefault =
      'D:\\Entidades\\EmergentsWorlds\\warcodes\\unity\\BarcodeChampions';

    expect(
      pickBestLocalUnityPath(macProjectPath, winLocalDefault, 'win32')
    ).toEqual({
      resolvedPath: winLocalDefault,
      ignoredForeignPath: macProjectPath,
    });
  });
});
