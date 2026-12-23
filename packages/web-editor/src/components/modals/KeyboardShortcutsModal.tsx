import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import { useI18n, type TranslationKey } from '../../i18n';

interface ShortcutRow {
  labelKey: TranslationKey;
  keys: string[];
}

interface ShortcutGroup {
  titleKey: TranslationKey;
  items: ShortcutRow[];
}

export const KeyboardShortcutsModal: React.FC = () => {
  const { t } = useI18n();
  const open = useStudioStore((s) => s.shortcutsModalOpen);
  const setOpen = useStudioStore((s) => s.setShortcutsModalOpen);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const isMac =
    typeof navigator !== 'undefined' &&
    /mac/i.test(window.uistudioDesktop?.platform || navigator.platform || '');
  const mod = isMac ? '⌘' : 'Ctrl';

  const groups: ShortcutGroup[] = [
    {
      titleKey: 'shortcuts.group.file',
      items: [
        { labelKey: 'shortcuts.newProject', keys: [mod, 'N'] },
        { labelKey: 'shortcuts.openFolder', keys: [mod, 'O'] },
        { labelKey: 'shortcuts.save', keys: [mod, 'S'] },
        { labelKey: 'shortcuts.export', keys: [mod, 'E'] },
        { labelKey: 'shortcuts.syncUnity', keys: [mod, 'Shift', 'U'] },
        { labelKey: 'shortcuts.settings', keys: [mod, ','] },
      ],
    },
    {
      titleKey: 'shortcuts.group.edit',
      items: [
        { labelKey: 'shortcuts.undo', keys: [mod, 'Z'] },
        {
          labelKey: 'shortcuts.redo',
          keys: isMac ? ['⌘', 'Shift', 'Z'] : ['Ctrl', 'Y'],
        },
        { labelKey: 'shortcuts.copy', keys: [mod, 'C'] },
        { labelKey: 'shortcuts.cut', keys: [mod, 'X'] },
        { labelKey: 'shortcuts.paste', keys: [mod, 'V'] },
        { labelKey: 'shortcuts.duplicate', keys: [mod, 'D'] },
        { labelKey: 'shortcuts.delete', keys: ['Del'] },
        { labelKey: 'shortcuts.nudge1px', keys: ['↑', '↓', '←', '→'] },
        { labelKey: 'shortcuts.nudge10px', keys: ['Shift', '↑ ↓ ← →'] },
        { labelKey: 'shortcuts.deselect', keys: ['Esc'] },
        { labelKey: 'shortcuts.findHierarchy', keys: [mod, 'F'] },
      ],
    },
    {
      titleKey: 'shortcuts.group.view',
      items: [
        { labelKey: 'shortcuts.modeDesign', keys: [mod, '1'] },
        { labelKey: 'shortcuts.modeFlow', keys: [mod, '2'] },
        { labelKey: 'shortcuts.modePlay', keys: [mod, '3'] },
        { labelKey: 'shortcuts.zoomIn', keys: [mod, '+'] },
        { labelKey: 'shortcuts.zoomOut', keys: [mod, '-'] },
        { labelKey: 'shortcuts.zoom100', keys: [mod, '0'] },
        { labelKey: 'shortcuts.zoomFit', keys: ['Shift', '1'] },
        { labelKey: 'shortcuts.zoomSelection', keys: ['Shift', '2'] },
        { labelKey: 'shortcuts.toggleComments', keys: ['Shift', 'C'] },
      ],
    },
    {
      titleKey: 'shortcuts.group.window',
      items: [
        { labelKey: 'shortcuts.toggleLeftSidebar', keys: [mod, 'B'] },
        { labelKey: 'shortcuts.toggleRightInspector', keys: [mod, '\\'] },
        { labelKey: 'shortcuts.openShortcuts', keys: [mod, '/'] },
      ],
    },
    {
      titleKey: 'shortcuts.group.tools',
      items: [
        { labelKey: 'shortcuts.toolSelect', keys: ['V'] },
        { labelKey: 'shortcuts.toolHand', keys: ['H'] },
        { labelKey: 'shortcuts.toolComment', keys: ['C'] },
        { labelKey: 'shortcuts.toolEmpty', keys: ['F'] },
        { labelKey: 'shortcuts.toolImage', keys: ['R'] },
        { labelKey: 'shortcuts.toolText', keys: ['T'] },
        { labelKey: 'shortcuts.toolButton', keys: ['B'] },
      ],
    },
    {
      titleKey: 'shortcuts.group.alignment',
      items: [
        { labelKey: 'shortcuts.alignLeft', keys: [isMac ? '⌥' : 'Alt', 'A'] },
        { labelKey: 'shortcuts.alignCenterH', keys: [isMac ? '⌥' : 'Alt', 'H'] },
        { labelKey: 'shortcuts.alignRight', keys: [isMac ? '⌥' : 'Alt', 'D'] },
        { labelKey: 'shortcuts.alignTop', keys: [isMac ? '⌥' : 'Alt', 'W'] },
        { labelKey: 'shortcuts.alignCenterV', keys: [isMac ? '⌥' : 'Alt', 'V'] },
        { labelKey: 'shortcuts.alignBottom', keys: [isMac ? '⌥' : 'Alt', 'S'] },
        {
          labelKey: 'shortcuts.distributeH',
          keys: isMac ? ['⌃', '⌥', 'H'] : ['Ctrl', 'Alt', 'H'],
        },
        {
          labelKey: 'shortcuts.distributeV',
          keys: isMac ? ['⌃', '⌥', 'V'] : ['Ctrl', 'Alt', 'V'],
        },
        {
          labelKey: 'shortcuts.tidyUp',
          keys: isMac ? ['⌃', '⌥', '⇧', 'T'] : ['Ctrl', 'Alt', 'Shift', 'T'],
        },
        {
          labelKey: 'shortcuts.wrapLayoutGroup',
          keys: ['Shift', 'A'],
        },
        {
          labelKey: 'shortcuts.measureDistances',
          keys: [isMac ? '⌥' : 'Alt', 'Hover'],
        },
      ],
    },
  ];

  return (
    <div
      data-testid="keyboard-shortcuts-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-xl bg-[#1c1d23] border border-zinc-700/90 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-[#18191e] shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
              <Keyboard className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                {t('shortcuts.title')}
              </h2>
              <p className="text-[11px] text-zinc-400">
                {t('shortcuts.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-4">
          {groups.map((group) => (
            <div
              key={group.titleKey}
              className="rounded-lg bg-zinc-900/60 border border-zinc-800 p-3 space-y-2"
            >
              <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                {t(group.titleKey)}
              </div>
              <div className="space-y-1.5">
                {group.items.map((item) => (
                  <div
                    key={item.labelKey}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="text-zinc-300">{t(item.labelKey)}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k, idx) => (
                        <kbd
                          key={`${item.labelKey}-${idx}`}
                          className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-[10px] font-mono text-zinc-200"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
