import {
  discoverChromiumBrowser as bridgeDiscoverChromiumBrowser,
  RenderEngineError,
  requireChromiumBrowser as bridgeRequireChromiumBrowser,
  type DiscoveredBrowser,
} from '@unity-ui-studio/bridge-server';
import { CliError } from '../core/errors.js';

export type { DiscoveredBrowser };

export function discoverChromiumBrowser(
  explicitPath?: string
): DiscoveredBrowser | null {
  try {
    return bridgeDiscoverChromiumBrowser(explicitPath);
  } catch (err) {
    if (err instanceof RenderEngineError) {
      throw new CliError(err.message, {
        code: err.code,
        exitCode: err.exitCode === 4 ? 4 : 1,
        hint: err.hint,
        details: err.details,
      });
    }
    throw err;
  }
}

export function requireChromiumBrowser(
  explicitPath?: string
): DiscoveredBrowser {
  try {
    return bridgeRequireChromiumBrowser(explicitPath);
  } catch (err) {
    if (err instanceof RenderEngineError) {
      throw new CliError(err.message, {
        code: err.code,
        exitCode: err.exitCode === 4 ? 4 : 1,
        hint: err.hint,
        details: err.details,
      });
    }
    throw err;
  }
}
