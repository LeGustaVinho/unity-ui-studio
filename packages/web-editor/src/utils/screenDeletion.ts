import { openConfirmDialog } from '../store/useDialogStore';
import { useStudioStore } from '../store/useStudioStore';
import type { TranslationKey, TranslationParams } from '../i18n';

type TranslateFn = (key: TranslationKey, params?: TranslationParams) => string;

/**
 * Prompts a danger confirmation dialog for deleting 1 or multiple screens/popups,
 * then executes a single atomic undoable `deleteScreens` action on confirmation.
 */
export async function confirmAndDeleteScreens(
  screenIds: string[],
  t: TranslateFn
): Promise<boolean> {
  const { project, deleteScreens } = useStudioStore.getState();
  const validIds = Array.from(new Set(screenIds)).filter((id) =>
    Boolean(project.screens[id])
  );
  if (validIds.length === 0) return false;

  if (validIds.length === 1) {
    const sc = project.screens[validIds[0]];
    const ok = await openConfirmDialog({
      title:
        sc.kind === 'screen'
          ? t('dialog.deleteScreenTitle')
          : t('dialog.deletePopupTitle'),
      message: t('sidebar.deleteScreenConfirm', { name: sc.name }),
      confirmLabel: t('common.delete'),
      tone: 'danger',
    });
    if (!ok) return false;
    deleteScreens(validIds);
    return true;
  }

  const maxPreview = 5;
  const previewLines = validIds.slice(0, maxPreview).map((id) => {
    const sc = project.screens[id];
    const kindLabel =
      sc.kind === 'popup' ? t('common.popup') : t('common.screen');
    return `• ${sc.name} (${kindLabel})`;
  });
  if (validIds.length > maxPreview) {
    previewLines.push(
      t('sidebar.deleteMultipleScreensMore', {
        count: validIds.length - maxPreview,
      })
    );
  }

  const ok = await openConfirmDialog({
    title: t('dialog.deleteMultipleScreensTitle', { count: validIds.length }),
    message: `${t('sidebar.deleteMultipleScreensConfirm', {
      count: validIds.length,
    })}\n\n${previewLines.join('\n')}`,
    confirmLabel: t('sidebar.deleteSelectedButton', { count: validIds.length }),
    tone: 'danger',
  });
  if (!ok) return false;

  deleteScreens(validIds);
  return true;
}
