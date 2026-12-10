import { describe, expect, it } from 'vitest';
import {
  isWindowsPortableOrTempExec,
  resolvePortableRelaunchOptions,
} from '../src/portableRuntime.js';

describe('isWindowsPortableOrTempExec', () => {
  it('returns false for non-packaged (dev) launches even on Windows', () => {
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: false,
        platform: 'win32',
        execPath:
          'C:\\Users\\Gustavo\\AppData\\Local\\Temp\\3NI6XtW5o2s\\Unity UI Studio.exe',
        env: {
          PORTABLE_EXECUTABLE_DIR: 'C:\\Users\\Gustavo\\Downloads',
          TEMP: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
        },
      })
    ).toBe(false);
  });

  it('returns false on macOS and Linux packaged builds', () => {
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/Unity UI Studio.app/Contents/MacOS/Unity UI Studio',
        env: {
          PORTABLE_EXECUTABLE_DIR: '/tmp',
        },
      })
    ).toBe(false);

    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'linux',
        execPath: '/tmp/uistudio/unity-ui-studio',
        env: {},
        tmpDir: '/tmp',
      })
    ).toBe(false);
  });

  it('returns true when PORTABLE_EXECUTABLE_DIR or PORTABLE_EXECUTABLE_FILE is set on Windows', () => {
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath: 'D:\\Custom\\Unity UI Studio.exe',
        env: {
          PORTABLE_EXECUTABLE_DIR: 'C:\\Users\\Gustavo\\Downloads',
        },
      })
    ).toBe(true);

    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath: 'D:\\Custom\\Unity UI Studio.exe',
        env: {
          PORTABLE_EXECUTABLE_FILE:
            'C:\\Users\\Gustavo\\Downloads\\Unity-UI-Studio-1.4.0-win-x64-portable.exe',
        },
      })
    ).toBe(true);
  });

  it('returns true when execPath resides inside Windows TEMP/TMP even without PORTABLE env vars', () => {
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath:
          'C:\\Users\\Gustavo\\AppData\\Local\\Temp\\3NI6XtW5o2sXILAsszTkRyNZPBb\\Unity UI Studio.exe',
        env: {
          TEMP: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
        },
      })
    ).toBe(true);

    // Case-insensitive match
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath: 'c:\\users\\gustavo\\appdata\\local\\temp\\sub\\Unity UI Studio.exe',
        env: {},
        tmpDir: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp\\',
      })
    ).toBe(true);
  });

  it('returns false for standard NSIS installs outside TEMP (including sibling prefix TempOther)', () => {
    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath:
          'C:\\Users\\Gustavo\\AppData\\Local\\Programs\\unity-ui-studio\\Unity UI Studio.exe',
        env: {
          TEMP: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
          TMP: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
        },
        tmpDir: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
      })
    ).toBe(false);

    expect(
      isWindowsPortableOrTempExec({
        isPackaged: true,
        platform: 'win32',
        execPath:
          'C:\\Users\\Gustavo\\AppData\\Local\\TempOther\\Unity UI Studio.exe',
        env: {
          TEMP: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
        },
        tmpDir: 'C:\\Users\\Gustavo\\AppData\\Local\\Temp',
      })
    ).toBe(false);
  });
});

describe('resolvePortableRelaunchOptions', () => {
  it('returns portable exe path when PORTABLE_EXECUTABLE_FILE exists on Windows', () => {
    const portableExe =
      'C:\\Users\\Gustavo\\Downloads\\Unity-UI-Studio-1.4.0-win-x64-portable.exe';
    expect(
      resolvePortableRelaunchOptions({
        platform: 'win32',
        env: { PORTABLE_EXECUTABLE_FILE: portableExe },
        argv: ['C:\\Temp\\inner\\Unity UI Studio.exe', '--flag'],
        fileExists: (p) => p === portableExe,
      })
    ).toEqual({
      execPath: portableExe,
      args: ['--flag'],
    });
  });

  it('returns undefined when not portable, non-Windows, or portable exe no longer exists', () => {
    expect(
      resolvePortableRelaunchOptions({
        platform: 'win32',
        env: {},
        argv: ['C:\\Program Files\\Unity UI Studio\\Unity UI Studio.exe'],
      })
    ).toBeUndefined();

    expect(
      resolvePortableRelaunchOptions({
        platform: 'win32',
        env: { PORTABLE_EXECUTABLE_FILE: 'C:\\Missing\\portable.exe' },
        fileExists: () => false,
      })
    ).toBeUndefined();

    expect(
      resolvePortableRelaunchOptions({
        platform: 'darwin',
        env: { PORTABLE_EXECUTABLE_FILE: '/tmp/app' },
        fileExists: () => true,
      })
    ).toBeUndefined();
  });
});
