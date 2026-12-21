import fsSync from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export class RenderEngineError extends Error {
  readonly code: string;
  readonly exitCode: number;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(
    message: string,
    opts?: {
      code?: string;
      exitCode?: number;
      hint?: string;
      details?: unknown;
    }
  ) {
    super(message);
    this.name = 'RenderEngineError';
    this.code = opts?.code ?? 'RENDER_ERROR';
    this.exitCode = opts?.exitCode ?? 1;
    this.hint = opts?.hint;
    this.details = opts?.details;
  }
}

export interface DiscoveredBrowser {
  executablePath: string;
  name: string;
  source: 'flag' | 'env' | 'system';
}

function getCandidatePaths(): { name: string; paths: string[] }[] {
  if (process.platform === 'win32') {
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
    const programFilesX86 =
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env['LOCALAPPDATA'] || '';
    return [
      {
        name: 'Microsoft Edge',
        paths: [
          path.join(
            programFilesX86,
            'Microsoft',
            'Edge',
            'Application',
            'msedge.exe'
          ),
          path.join(
            programFiles,
            'Microsoft',
            'Edge',
            'Application',
            'msedge.exe'
          ),
          localAppData
            ? path.join(
                localAppData,
                'Microsoft',
                'Edge',
                'Application',
                'msedge.exe'
              )
            : '',
        ],
      },
      {
        name: 'Google Chrome',
        paths: [
          path.join(
            programFiles,
            'Google',
            'Chrome',
            'Application',
            'chrome.exe'
          ),
          path.join(
            programFilesX86,
            'Google',
            'Chrome',
            'Application',
            'chrome.exe'
          ),
          localAppData
            ? path.join(
                localAppData,
                'Google',
                'Chrome',
                'Application',
                'chrome.exe'
              )
            : '',
        ],
      },
      {
        name: 'Brave',
        paths: [
          path.join(
            programFiles,
            'BraveSoftware',
            'Brave-Browser',
            'Application',
            'brave.exe'
          ),
          localAppData
            ? path.join(
                localAppData,
                'BraveSoftware',
                'Brave-Browser',
                'Application',
                'brave.exe'
              )
            : '',
        ],
      },
    ];
  }

  if (process.platform === 'darwin') {
    return [
      {
        name: 'Google Chrome',
        paths: [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ],
      },
      {
        name: 'Microsoft Edge',
        paths: [
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ],
      },
      {
        name: 'Brave',
        paths: [
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ],
      },
      {
        name: 'Chromium',
        paths: ['/Applications/Chromium.app/Contents/MacOS/Chromium'],
      },
    ];
  }

  // Linux
  return [
    {
      name: 'Google Chrome',
      paths: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
    },
    {
      name: 'Chromium',
      paths: [
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
      ],
    },
    {
      name: 'Microsoft Edge',
      paths: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    },
  ];
}

function tryWhich(cmd: string): string | null {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const first = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first && fsSync.existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

export function discoverChromiumBrowser(
  explicitPath?: string
): DiscoveredBrowser | null {
  if (explicitPath?.trim()) {
    const resolved = path.resolve(explicitPath.trim());
    if (fsSync.existsSync(resolved)) {
      return {
        executablePath: resolved,
        name: path.basename(resolved),
        source: 'flag',
      };
    }
    throw new RenderEngineError(
      `Browser executable not found at --browser-path: ${resolved}`,
      { code: 'BROWSER_NOT_FOUND', exitCode: 4 }
    );
  }

  const envPath = process.env.UISTUDIO_BROWSER_PATH?.trim();
  if (envPath && fsSync.existsSync(envPath)) {
    return {
      executablePath: path.resolve(envPath),
      name: path.basename(envPath),
      source: 'env',
    };
  }

  for (const group of getCandidatePaths()) {
    for (const candidate of group.paths) {
      if (candidate && fsSync.existsSync(candidate)) {
        return {
          executablePath: candidate,
          name: group.name,
          source: 'system',
        };
      }
    }
  }

  for (const bin of [
    'google-chrome',
    'chromium',
    'chromium-browser',
    'msedge',
    'microsoft-edge',
  ]) {
    const found = tryWhich(bin);
    if (found) {
      return {
        executablePath: found,
        name: bin,
        source: 'system',
      };
    }
  }

  return null;
}

export function requireChromiumBrowser(
  explicitPath?: string
): DiscoveredBrowser {
  const found = discoverChromiumBrowser(explicitPath);
  if (!found) {
    throw new RenderEngineError(
      'No Chromium-based browser (Edge, Chrome, Chromium, or Brave) was found on this machine.',
      {
        code: 'BROWSER_NOT_FOUND',
        exitCode: 4,
        hint: 'Install Microsoft Edge / Google Chrome / Chromium, or pass --browser-path <executable> (or set UISTUDIO_BROWSER_PATH).',
      }
    );
  }
  return found;
}
