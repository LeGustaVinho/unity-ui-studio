import { create } from 'zustand';
import { t } from '../i18n';
import type { BridgeProjectSummary } from '../services/bridgeApi';
import { openConfirmDialog, openPromptDialog } from '../store/useDialogStore';
import { useStudioStore } from '../store/useStudioStore';

interface FolderPickerState {
  dirPath: string | null;
  projects: BridgeProjectSummary[];
  open: (dirPath: string, projects: BridgeProjectSummary[]) => void;
  close: () => void;
}

export const useFolderPickerStore = create<FolderPickerState>((set) => ({
  dirPath: null,
  projects: [],
  open: (dirPath, projects) => set({ dirPath, projects }),
  close: () => set({ dirPath: null, projects: [] }),
}));

/**
 * Opens a Unity UI Studio project located in ANY folder on disk.
 * - Desktop: opens native OS folder picker.
 * - Browser: prompts for absolute folder path.
 * Handles single project folders, multi-project roots, and empty folders cleanly.
 */
export async function runOpenProjectFolderFlow(
  explicitPath?: string
): Promise<boolean> {
  const store = useStudioStore.getState();
  let targetPath = explicitPath?.trim() || null;

  if (!targetPath) {
    if (window.uistudioDesktop?.pickFolder) {
      targetPath = await window.uistudioDesktop.pickFolder(
        store.activeProjectDir || store.workspaceRootPath || undefined,
        t('openFolder.pickTitle')
      );
    } else {
      targetPath = await openPromptDialog({
        title: t('openFolder.promptPathTitle'),
        message: t('openFolder.promptPathMessage'),
        defaultValue: store.activeProjectDir || store.workspaceRootPath || '',
        confirmLabel: t('common.confirm'),
      });
    }
  }

  if (!targetPath || !targetPath.trim()) {
    return false;
  }

  const res = await useStudioStore.getState().openProjectFromPath(targetPath);
  if (!res.ok) {
    return false;
  }

  const data = res.response;
  if (data.kind === 'opened') {
    return true;
  }

  if (data.kind === 'multi-project') {
    if (data.projects.length === 1 && data.projects[0].projectDir) {
      const opened = await useStudioStore
        .getState()
        .openProjectFromPath(data.projects[0].projectDir);
      return opened.ok && opened.response.kind === 'opened';
    }
    useFolderPickerStore.getState().open(data.dirPath, data.projects);
    return true;
  }

  if (data.kind === 'empty-folder') {
    const confirmed = await openConfirmDialog({
      title: t('openFolder.emptyFolderTitle'),
      message: t('openFolder.emptyFolderMessage', { path: data.dirPath }),
      confirmLabel: t('openFolder.createHereConfirm'),
    });
    if (!confirmed) return false;

    const folderBase =
      data.dirPath.split(/[\\/]/).filter(Boolean).pop() ||
      t('topBar.newProjectDefault');
    const name = await openPromptDialog({
      title: t('dialog.newProjectTitle'),
      message: t('topBar.newProjectPrompt'),
      defaultValue: folderBase,
      confirmLabel: t('common.create'),
    });
    if (!name) return false;

    const created = await useStudioStore
      .getState()
      .openProjectFromPath(data.dirPath, {
        createIfEmpty: true,
        projectName: name,
      });
    return created.ok && created.response.kind === 'opened';
  }

  return false;
}

/**
 * Opens a Unity UI Studio project directly from a `project.uistudio.json` or
 * standalone `.uistudio.json` manifest file located anywhere on disk.
 */
export async function runOpenProjectFileFlow(): Promise<boolean> {
  const store = useStudioStore.getState();

  if (window.uistudioDesktop?.pickFile) {
    const picked = await window.uistudioDesktop.pickFile({
      defaultPath: store.activeProjectDir || store.workspaceRootPath || undefined,
      title: t('openFolder.pickFileTitle'),
      filters: [{ name: 'Unity UI Studio Project', extensions: ['json'] }],
    });
    if (!picked) return false;
    const res = await useStudioStore.getState().openProjectFromPath(picked);
    return res.ok && res.response.kind === 'opened';
  }

  // Web browser fallback: use standard <input type="file">
  return await new Promise<boolean>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.uistudio.json,application/json';
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(false);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result ?? '');
        const result = useStudioStore.getState().importProjectJson(text);
        if (!result.ok) {
          useStudioStore.getState().showToast(result.error);
          resolve(false);
          return;
        }
        resolve(true);
      };
      reader.onerror = () => resolve(false);
      reader.readAsText(file);
    };
    input.click();
  });
}

/**
 * Creates a new clean blank project either in the default workspace root
 * or in any folder chosen by the user.
 */
export async function runNewProjectFlow(options?: {
  chooseFolder?: boolean;
}): Promise<boolean> {
  const store = useStudioStore.getState();
  let targetDir: string | undefined;

  if (options?.chooseFolder || (store.bridgeOnline && !store.workspaceRootPath)) {
    if (window.uistudioDesktop?.pickFolder) {
      const picked = await window.uistudioDesktop.pickFolder(
        store.activeProjectDir || store.workspaceRootPath || undefined,
        t('openFolder.newInFolderPickTitle')
      );
      if (!picked) return false;
      targetDir = picked;
    } else if (options?.chooseFolder) {
      const picked = await openPromptDialog({
        title: t('openFolder.newInFolderPickTitle'),
        message: t('openFolder.promptPathMessage'),
        defaultValue: store.activeProjectDir || store.workspaceRootPath || '',
        confirmLabel: t('common.confirm'),
      });
      if (!picked) return false;
      targetDir = picked;
    }
  }

  const defaultName = targetDir
    ? targetDir.split(/[\\/]/).filter(Boolean).pop() || t('topBar.newProjectDefault')
    : t('topBar.newProjectDefault');

  const name = await openPromptDialog({
    title: t('dialog.newProjectTitle'),
    message: t('topBar.newProjectPrompt'),
    defaultValue: defaultName,
    confirmLabel: t('common.create'),
  });
  if (!name) return false;

  await useStudioStore.getState().createNewProject(name, targetDir);
  return true;
}

/**
 * Prompts the user for a new name and renames either the active project
 * or a specific project by ID.
 */
export async function runRenameProjectFlow(projectId?: string): Promise<boolean> {
  const store = useStudioStore.getState();
  const targetId = projectId ?? store.project.id;
  const currentName =
    targetId === store.project.id
      ? store.project.name
      : store.projectList.find((p) => p.id === targetId)?.name ?? '';

  const nextName = await openPromptDialog({
    title: t('dialog.renameProjectTitle'),
    message: t('dialog.renameProjectMessage'),
    defaultValue: currentName,
    confirmLabel: t('common.rename'),
  });
  if (!nextName || nextName.trim() === currentName) {
    return false;
  }

  await useStudioStore.getState().renameProject(nextName, targetId);
  return true;
}
