import { t } from '../i18n';
import { openConfirmDialog } from '../store/useDialogStore';
import { getScreenVariantView, useStudioStore } from '../store/useStudioStore';

/**
 * Shared Smart Unity / Prefab Variant delete guard for all editor entry points
 * (keyboard Delete/Backspace, menu bar, hierarchy toolbar, canvas/hierarchy/inspector context menus).
 *
 * - Outside linked alternatives (Default, Standalone, or Template Isolation): delegates straight to `deleteNodes`.
 * - Inside a linked UI State or Visual Option:
 *   - Pure decorative `extraNodes` can be deleted immediately.
 *   - Shared base GameObjects show a confirmation dialog recommending Hide (`active: false`) instead.
 */
export function requestDeleteNodesSafe(ids: string[]): void {
  if (ids.length === 0) return;

  const state = useStudioStore.getState();
  const { project, activeScreenId, activeAlternativeId, editingPrefabId } = state;

  if (!editingPrefabId && activeScreenId && activeAlternativeId) {
    const screen = project.screens[activeScreenId];
    if (screen) {
      const view = getScreenVariantView(screen, activeAlternativeId);
      const alt = view?.alternative;
      if (view && alt && (alt.kind === 'state' || alt.kind === 'visual')) {
        const nonRoot = ids.filter((id) => id !== view.rootNodeId);
        if (nonRoot.length === 0) return;

        const baseTargets = nonRoot.filter((id) => !view.extraNodeIds.has(id));
        const extraTargets = nonRoot.filter((id) => view.extraNodeIds.has(id));

        if (baseTargets.length > 0) {
          const altName = alt.name;
          const firstName = view.nodes[baseTargets[0]]?.name ?? baseTargets[0];
          void (async () => {
            const hideIt = await openConfirmDialog({
              title: t('dialog.deleteBaseNodeInAltTitle'),
              message:
                alt.kind === 'state'
                  ? t('dialog.deleteBaseNodeInStateMsg', {
                      name: firstName,
                      alt: altName,
                    })
                  : t('dialog.deleteBaseNodeInVisualMsg', {
                      name: firstName,
                      alt: altName,
                    }),
              confirmLabel: t('dialog.hideInAlternative', { alt: altName }),
              tone: 'warning',
            });
            if (hideIt) {
              const latest = useStudioStore.getState();
              latest.hideNodesInAlternative(baseTargets);
              if (extraTargets.length > 0) {
                latest.deleteNodes(extraTargets);
              }
            }
          })();
          return;
        }
      }
    }
  }

  state.deleteNodes(ids);
}
