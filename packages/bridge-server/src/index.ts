import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBridgeServer, detectLocalUnityProject } from './server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const studioRoot = path.resolve(__dirname, '..', '..', '..');
const webDistDir = path.join(studioRoot, 'packages', 'web-editor', 'dist');
const bundledUnityPackageDir = path.join(studioRoot, 'packages', 'unity-package');
const bundledAgentPluginDir = path.join(studioRoot, 'plugins', 'unity-ui-studio');
const cliLauncherPath = path.join(studioRoot, 'packages', 'cli', 'dist', 'cli.js');

const defaultUnityProjectPath = detectLocalUnityProject(studioRoot);

const port = Number(process.env.PORT ?? 4173);

const { server, getProjectsRoot, backupManager } = createBridgeServer({
  port,
  defaultUnityProjectPath,
  webDistDir,
  bundledUnityPackageDir,
  bundledAgentPluginDir,
  cliLauncherPath,
});

const shutdownBridge = async () => {
  await backupManager.dispose(1500).catch(() => undefined);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
};
process.once('SIGINT', () => {
  void shutdownBridge();
});
process.once('SIGTERM', () => {
  void shutdownBridge();
});

server.listen(port, () => {
  console.log(
    `[Unity UI Studio Bridge] Running on http://localhost:${port}`
  );
  const activeRoot = getProjectsRoot();
  if (activeRoot) {
    console.log(
      `[Unity UI Studio Bridge] Features root folder: ${activeRoot}`
    );
  } else {
    console.log(
      '[Unity UI Studio Bridge] No features root folder configured yet — waiting for user declaration.'
    );
  }
  if (defaultUnityProjectPath) {
    console.log(
      `[Unity UI Studio Bridge] Detected local Unity project: ${defaultUnityProjectPath}`
    );
  }
});
