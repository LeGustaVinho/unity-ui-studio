import type { Command } from 'commander';
import { formatTable } from '../core/output.js';
import { connectBackend, withCliAction } from './context.js';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function registerBackupCommands(program: Command): void {
  const backup = program
    .command('backup')
    .description(
      'Inspect, create, and restore rotating project backups stored outside the primary persistence folder'
    );

  backup
    .command('info')
    .description('Show backup storage directory, rotation policy, and all backed-up projects')
    .action(
      withCliAction('backup.info', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const overview = await backend.getBackupsOverview();
        return {
          data: overview,
          text: () => {
            const header = [
              `Backups Root:   ${overview.backupsRootDir}`,
              `Policy:         every ${Math.max(1, Math.round(overview.intervalMs / 60_000))} min, max ${overview.maxSnapshotsPerProject} rotating snapshots/project`,
              `Auto Enabled:   ${overview.enabled ? 'yes' : 'no'}`,
              `Projects:       ${overview.projects.length}`,
            ];
            if (overview.projects.length === 0) {
              return header.join('\n');
            }
            const rows = overview.projects.map((p) => [
              p.projectId,
              p.projectName,
              String(p.snapshotCount),
              formatBytes(p.totalSizeBytes),
              p.existsInWorkspace ? 'active' : 'deleted/external',
              p.latestSnapshotAt ?? '-',
            ]);
            return [
              ...header,
              '',
              formatTable(
                ['PROJECT ID', 'NAME', 'SNAPSHOTS', 'SIZE', 'STATUS', 'LATEST'],
                rows
              ),
            ].join('\n');
          },
        };
      })
    );

  backup
    .command('list')
    .description('List rotating backup snapshots for a project')
    .action(
      withCliAction('backup.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        let projectId: string;
        try {
          projectId = await backend.resolveProjectId(globalOpts.project);
        } catch (err) {
          // Allow listing backups for an explicitly named/deleted project ID
          if (globalOpts.project?.trim()) {
            projectId = globalOpts.project.trim();
          } else {
            throw err;
          }
        }
        const status = await backend.listProjectBackups(projectId);
        return {
          data: status,
          text: () => {
            const lines = [
              `Project:     ${status.projectId}`,
              `Backup Dir:  ${status.projectBackupDir}`,
              `Snapshots:   ${status.snapshots.length}/${status.maxSnapshotsPerProject}`,
            ];
            if (status.snapshots.length === 0) {
              lines.push('(no snapshots saved yet)');
              return lines.join('\n');
            }
            const rows = status.snapshots.map((s) => [
              s.snapshotId,
              s.createdAt,
              s.trigger,
              `${s.stats.screenCount}s / ${s.stats.prefabCount}t`,
              formatBytes(s.sizeBytes),
            ]);
            lines.push(
              '',
              formatTable(
                ['SNAPSHOT ID', 'CREATED AT', 'TRIGGER', 'CONTENT', 'SIZE'],
                rows
              )
            );
            return lines.join('\n');
          },
        };
      })
    );

  backup
    .command('create')
    .description('Create an immediate verified backup snapshot for the project')
    .option('--if-changed', 'Skip creating a new snapshot if content matches the latest backup')
    .action(
      withCliAction(
        'backup.create',
        async ({ globalOpts }, opts: { ifChanged?: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const projectId = await backend.resolveProjectId(globalOpts.project);
          const force = !opts.ifChanged;
          const res = await backend.createProjectBackup(projectId, force);
          return {
            data: res,
            text: () => {
              if (res.result.status === 'created') {
                return `Created snapshot ${res.result.snapshot.snapshotId} (${formatBytes(
                  res.result.snapshot.sizeBytes
                )}, ${res.status.snapshots.length}/${
                  res.status.maxSnapshotsPerProject
                } stored)`;
              }
              if (res.result.status === 'skipped-unchanged') {
                return 'Skipped: project matches the latest backup snapshot.';
              }
              return `Backup result: ${res.result.status}`;
            },
          };
        }
      )
    );

  backup
    .command('restore <snapshotId>')
    .description(
      'Verify and restore a project backup snapshot (use "latest" for the most recent snapshot)'
    )
    .option(
      '--target-dir <absPath>',
      'Restore into a custom folder instead of the original project directory'
    )
    .option(
      '--no-pre-restore-backup',
      'Skip creating a safety backup of the current live directory before restoring'
    )
    .action(
      withCliAction(
        'backup.restore',
        async (
          { globalOpts },
          snapshotId: string,
          opts: { targetDir?: string; preRestoreBackup: boolean }
        ) => {
          const backend = await connectBackend(globalOpts);
          let projectId: string;
          try {
            projectId = await backend.resolveProjectId(globalOpts.project);
          } catch (err) {
            if (globalOpts.project?.trim()) {
              projectId = globalOpts.project.trim();
            } else {
              throw err;
            }
          }
          const res = await backend.restoreProjectBackup(projectId, snapshotId, {
            targetDir: opts.targetDir,
            createPreRestoreBackup: opts.preRestoreBackup,
          });
          return {
            data: res,
            text: () =>
              [
                `Restored project "${res.restore.projectName}" (${res.restore.projectId})`,
                `Snapshot:    ${res.restore.snapshotId}`,
                `Target Dir:  ${res.restore.restoredDir}`,
                `Files:       ${res.restore.restoredJsonFiles} JSON, ${res.restore.restoredLocalAssets} local assets`,
                ...(res.restore.preRestoreSnapshotId
                  ? [`Pre-Restore: ${res.restore.preRestoreSnapshotId}`]
                  : []),
              ].join('\n'),
          };
        }
      )
    );
}
