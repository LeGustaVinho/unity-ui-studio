import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  RenderEngineError,
  requireChromiumBrowser,
} from './browserDiscovery.js';

interface CdpPending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

interface CdpMessage {
  id?: number;
  method?: string;
  sessionId?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string };
}

export interface CdpLaunchOptions {
  browserPath?: string;
  timeoutMs?: number;
}

export class HeadlessCdpBrowser {
  private proc: ChildProcess;
  private ws: WebSocket;
  private tempProfileDir: string;
  private nextId = 1;
  private pending = new Map<number, CdpPending>();
  private eventListeners = new Map<
    string,
    Set<(params: Record<string, unknown>, sessionId?: string) => void>
  >();
  private closed = false;

  private constructor(
    proc: ChildProcess,
    ws: WebSocket,
    tempProfileDir: string
  ) {
    this.proc = proc;
    this.ws = ws;
    this.tempProfileDir = tempProfileDir;

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as CdpMessage;
        if (typeof msg.id === 'number') {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(
                new Error(msg.error.message || `CDP error ${msg.error.code}`)
              );
            } else {
              entry.resolve(msg.result);
            }
          }
        } else if (msg.method) {
          const listeners = this.eventListeners.get(msg.method);
          if (listeners) {
            for (const fn of listeners) {
              fn(msg.params ?? {}, msg.sessionId);
            }
          }
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.addEventListener('close', () => {
      for (const entry of this.pending.values()) {
        entry.reject(new Error('CDP WebSocket closed unexpectedly'));
      }
      this.pending.clear();
    });
  }

  static async launch(opts: CdpLaunchOptions = {}): Promise<HeadlessCdpBrowser> {
    const browser = requireChromiumBrowser(opts.browserPath);
    const tempProfileDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'uistudio-cdp-')
    );
    const timeoutMs = opts.timeoutMs ?? 20000;

    const args = [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--hide-scrollbars',
      '--remote-debugging-port=0',
      `--user-data-dir=${tempProfileDir}`,
      'about:blank',
    ];

    if (process.platform === 'linux') {
      args.push('--no-sandbox');
    }

    const proc = spawn(browser.executablePath, args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });

    const wsEndpoint = await new Promise<string>((resolve, reject) => {
      let stderrBuf = '';
      let settled = false;
      const devToolsPortFile = path.join(tempProfileDir, 'DevToolsActivePort');

      const finish = (endpoint: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(portPoll);
        resolve(endpoint);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(portPoll);
        reject(err);
      };

      const portPoll = setInterval(() => {
        void fs
          .readFile(devToolsPortFile, 'utf8')
          .then((txt) => {
            const lines = txt
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean);
            if (lines.length >= 2 && /^\d+$/.test(lines[0])) {
              const wsPath = lines[1].startsWith('/') ? lines[1] : `/${lines[1]}`;
              finish(`ws://127.0.0.1:${lines[0]}${wsPath}`);
            }
          })
          .catch(() => undefined);
      }, 60);

      const timer = setTimeout(() => {
        proc.kill();
        fail(
          new RenderEngineError(
            `Timed out waiting for headless browser (${browser.name}) DevTools endpoint.`,
            {
              code: 'CDP_LAUNCH_TIMEOUT',
              exitCode: 1,
              details: stderrBuf.slice(-800),
            }
          )
        );
      }, timeoutMs);

      proc.once('error', (err) => {
        fail(
          new RenderEngineError(
            `Failed to spawn browser ${browser.executablePath}: ${err.message}`,
            {
              code: 'CDP_SPAWN_ERROR',
              exitCode: 1,
            }
          )
        );
      });

      proc.once('exit', (code) => {
        fail(
          new RenderEngineError(`Headless browser exited early (code ${code}).`, {
            code: 'CDP_EARLY_EXIT',
            exitCode: 1,
            details: stderrBuf.slice(-800),
          })
        );
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
        if (m) {
          finish(m[1].trim());
        }
      });
    });

    const ws = new WebSocket(wsEndpoint);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out connecting to CDP WebSocket'));
      }, 10000);
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        (ev) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket connection failed: ${String(ev)}`));
        },
        { once: true }
      );
    });

    return new HeadlessCdpBrowser(proc, ws, tempProfileDir);
  }

  on(
    method: string,
    handler: (params: Record<string, unknown>, sessionId?: string) => void
  ): () => void {
    let set = this.eventListeners.get(method);
    if (!set) {
      set = new Set();
      this.eventListeners.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string
  ): Promise<T> {
    const id = this.nextId++;
    const payload = JSON.stringify({
      id,
      method,
      ...(params ? { params } : {}),
      ...(sessionId ? { sessionId } : {}),
    });
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.ws.send(payload);
    });
  }

  async createPageSession(): Promise<CdpPageSession> {
    const created = await this.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
    });
    const attached = await this.send<{ sessionId: string }>(
      'Target.attachToTarget',
      {
        targetId: created.targetId,
        flatten: true,
      }
    );
    const session = new CdpPageSession(this, created.targetId, attached.sessionId);
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    return session;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await Promise.race([
        this.send('Browser.close').catch(() => undefined),
        new Promise((r) => setTimeout(r, 500)),
      ]);
    } catch {
      // ignore
    }
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    try {
      if (!this.proc.killed) {
        this.proc.kill();
      }
    } catch {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 120));
    await fs
      .rm(this.tempProfileDir, { recursive: true, force: true })
      .catch(() => undefined);
  }
}

export class CdpPageSession {
  constructor(
    private readonly browser: HeadlessCdpBrowser,
    readonly targetId: string,
    readonly sessionId: string
  ) {}

  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>
  ): Promise<T> {
    return this.browser.send<T>(method, params, this.sessionId);
  }

  on(
    method: string,
    handler: (params: Record<string, unknown>) => void
  ): () => void {
    return this.browser.on(method, (params, sid) => {
      if (sid === this.sessionId) handler(params);
    });
  }

  async setViewport(
    width: number,
    height: number,
    deviceScaleFactor = 1
  ): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      deviceScaleFactor,
      mobile: false,
    });
  }

  async setTransparentBackground(transparent: boolean): Promise<void> {
    await this.send(
      'Emulation.setDefaultBackgroundColorOverride',
      transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {}
    );
  }

  async setScriptExecutionDisabled(disabled: boolean): Promise<void> {
    await this.send('Emulation.setScriptExecutionDisabled', {
      value: disabled,
    });
  }

  /**
   * Blocks non-localhost network requests while letting 127.0.0.1/localhost/data/blob through.
   */
  async enableLocalhostSandbox(): Promise<() => Promise<void>> {
    await this.send('Fetch.enable', {
      patterns: [{ urlPattern: '*' }],
    });
    const off = this.on('Fetch.requestPaused', (params) => {
      const requestId = String(params.requestId ?? '');
      const req = params.request as { url?: string } | undefined;
      const url = req?.url ?? '';
      const allowed =
        url.startsWith('http://127.0.0.1') ||
        url.startsWith('http://localhost') ||
        url.startsWith('data:') ||
        url.startsWith('blob:') ||
        url === 'about:blank';
      if (allowed) {
        void this.send('Fetch.continueRequest', { requestId }).catch(
          () => undefined
        );
      } else {
        void this.send('Fetch.failRequest', {
          requestId,
          errorReason: 'BlockedByClient',
        }).catch(() => undefined);
      }
    });
    return async () => {
      off();
      await this.send('Fetch.disable').catch(() => undefined);
    };
  }

  async navigate(url: string, timeoutMs = 15000): Promise<void> {
    const loadPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out navigating to ${url}`));
      }, timeoutMs);
      const off = this.on('Page.loadEventFired', () => {
        clearTimeout(timer);
        off();
        resolve();
      });
    });
    await this.send('Page.navigate', { url });
    await loadPromise;
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send<{
      result?: { value?: T; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Runtime.evaluate exception'
      );
    }
    return res.result?.value as T;
  }

  async captureScreenshot(
    opts: {
      format?: 'png' | 'jpeg' | 'webp';
      quality?: number;
      clip?: {
        x: number;
        y: number;
        width: number;
        height: number;
        scale?: number;
      };
    } = {}
  ): Promise<Buffer> {
    const format = opts.format ?? 'png';
    const res = await this.send<{ data: string }>('Page.captureScreenshot', {
      format,
      ...(format !== 'png' && opts.quality !== undefined
        ? { quality: opts.quality }
        : {}),
      ...(opts.clip
        ? {
            clip: {
              x: opts.clip.x,
              y: opts.clip.y,
              width: Math.max(1, opts.clip.width),
              height: Math.max(1, opts.clip.height),
              scale: opts.clip.scale ?? 1,
            },
          }
        : {}),
      fromSurface: true,
    });
    return Buffer.from(res.data, 'base64');
  }

  async close(): Promise<void> {
    await this.browser
      .send('Target.closeTarget', { targetId: this.targetId })
      .catch(() => undefined);
  }
}
