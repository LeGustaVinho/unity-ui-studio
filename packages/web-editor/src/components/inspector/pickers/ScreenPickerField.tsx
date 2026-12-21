import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ScreenDocument, ScreenKind } from '@unity-ui-studio/schema';
import {
  Activity,
  GitBranch,
  Layers,
  Monitor,
  Palette,
  Pencil,
  Search,
  SquareStack,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../../store/useStudioStore';
import { openContextMenuFromEvent } from '../../../store/useContextMenuStore';
import { useI18n } from '../../../i18n';
import { FloatingPickerPopover } from './FloatingPickerPopover';
import {
  buildScreenPickerGroups,
  getOrderedScreenAlternatives,
} from '../../../utils/assetPicker';

export interface ScreenPickerFieldProps {
  value: string | null;
  alternativeValue?: string | null;
  allowAlternatives?: boolean;
  kindFilter?: ScreenKind | 'all';
  excludeScreenId?: string | null;
  placeholder?: string;
  noneLabel?: string;
  preferredSide?: 'left' | 'bottom';
  compact?: boolean;
  onChange: (screenId: string | null) => void;
  onSelectTarget?: (screenId: string | null, alternativeId: string | null) => void;
  testId?: string;
}

export const ScreenPickerField: React.FC<ScreenPickerFieldProps> = React.memo(({
  value,
  alternativeValue = null,
  allowAlternatives = false,
  kindFilter = 'all',
  excludeScreenId = null,
  placeholder,
  noneLabel,
  preferredSide = 'left',
  compact = false,
  onChange,
  onSelectTarget,
  testId,
}) => {
  const { t } = useI18n();
  // Narrow primitive selectors on the closed trigger so node drags/edits never re-render closed ScreenPickerFields!
  const selectedScreenName = useStudioStore((s) =>
    value ? s.project.screens[value]?.name ?? null : null
  );
  const selectedScreenKind = useStudioStore((s) =>
    value ? s.project.screens[value]?.kind ?? null : null
  );
  const selectedScreenFeatureId = useStudioStore((s) =>
    value ? s.project.screens[value]?.featureId ?? null : null
  );
  const selectedAltName = useStudioStore((s) =>
    allowAlternatives && value && alternativeValue
      ? s.project.screens[value]?.alternatives?.[alternativeValue]?.name ?? null
      : null
  );
  const selectedAltKind = useStudioStore((s) =>
    allowAlternatives && value && alternativeValue
      ? s.project.screens[value]?.alternatives?.[alternativeValue]?.kind ?? null
      : null
  );
  const selectedFeatureName = useStudioStore((s) =>
    selectedScreenFeatureId ? s.project.features[selectedScreenFeatureId]?.name ?? null : null
  );
  const selectedFeatureColor = useStudioStore((s) =>
    selectedScreenFeatureId ? s.project.features[selectedScreenFeatureId]?.color ?? null : null
  );

  const selectedScreen = selectedScreenName !== null && value
    ? { id: value, name: selectedScreenName, kind: selectedScreenKind!, featureId: selectedScreenFeatureId! }
    : null;
  const selectedAlternative = selectedAltName !== null && alternativeValue
    ? { id: alternativeValue, name: selectedAltName, kind: selectedAltKind! }
    : null;
  const selectedFeature = selectedFeatureName !== null
    ? { name: selectedFeatureName, color: selectedFeatureColor ?? '#3b82f6' }
    : null;

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const commitSelection = (screenId: string | null, altId: string | null) => {
    if (onSelectTarget) {
      onSelectTarget(screenId, altId);
    } else {
      onChange(screenId);
    }
  };

  const resolvedPlaceholder =
    placeholder ?? t('components.button.selectDestination');
  const resolvedNoneLabel = noneLabel ?? t('common.none');

  return (
    <div ref={anchorRef} className={compact ? 'min-w-[170px]' : 'w-full'}>
      <div
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          openContextMenuFromEvent(
            e,
            [
              ...(selectedScreen
                ? [
                    { type: 'label' as const, text: selectedScreen.name },
                    {
                      type: 'item' as const,
                      id: 'scrp-goto',
                      label: t('contextMenu.goToSelectedScreen'),
                      icon: <Pencil className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        st.selectScreen(
                          selectedScreen.id,
                          selectedAlternative?.id ?? null
                        );
                        st.setMode('design');
                      },
                    },
                    {
                      type: 'item' as const,
                      id: 'scrp-flow',
                      label: t('contextMenu.openInFlow'),
                      icon: <GitBranch className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        st.setSelectedScreenIds([selectedScreen.id], { focus: true });
                        st.setMode('flow');
                      },
                    },
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'scrp-clear',
                      label: t('contextMenu.clearSelectionField'),
                      icon: <X className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => commitSelection(null, null),
                    },
                  ]
                : [
                    {
                      type: 'item' as const,
                      id: 'scrp-open',
                      label: t('contextMenu.selectDestination'),
                      icon: <Search className="w-3.5 h-3.5" />,
                      onSelect: () => setOpen(true),
                    },
                  ]),
            ],
            { testId: 'ctx-screen-picker-field' }
          );
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className={`group flex items-center gap-1.5 rounded-lg border cursor-pointer transition ${
          compact ? 'px-2 py-0.5 text-xs' : 'px-2 py-1.5 text-xs'
        } ${
          open
            ? 'bg-zinc-800/90 border-blue-500'
            : compact
              ? 'bg-zinc-900 border-amber-500/40 hover:border-amber-400/80'
              : 'bg-zinc-900/95 border-zinc-700/80 hover:border-zinc-500'
        }`}
      >
        {selectedScreen ? (
          <>
            {selectedFeature && (
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: selectedFeature.color }}
              />
            )}
            {selectedScreen.kind === 'popup' ? (
              <SquareStack className="w-3 h-3 text-amber-400 shrink-0" />
            ) : (
              <Monitor className="w-3 h-3 text-blue-400 shrink-0" />
            )}
            <span className="flex-1 min-w-0 truncate text-zinc-100 font-medium">
              {selectedScreen.name}
            </span>
            {selectedAlternative && (
              <span
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-semibold shrink-0 max-w-[100px] ${
                  selectedAlternative.kind === 'state'
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : selectedAlternative.kind === 'visual'
                      ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                      : 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                }`}
              >
                {selectedAlternative.kind === 'state' ? (
                  <Activity className="w-2.5 h-2.5 shrink-0 text-cyan-300" />
                ) : selectedAlternative.kind === 'visual' ? (
                  <Palette className="w-2.5 h-2.5 shrink-0 text-purple-300" />
                ) : (
                  <Layers className="w-2.5 h-2.5 shrink-0 text-amber-300" />
                )}
                <span className="truncate">{selectedAlternative.name}</span>
              </span>
            )}
          </>
        ) : (
          <span className="flex-1 min-w-0 truncate text-zinc-400">
            {resolvedPlaceholder}
          </span>
        )}
        <div className="flex items-center gap-0.5 shrink-0">
          {selectedScreen && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                commitSelection(null, null);
              }}
              title={t('common.clear')}
              className="p-0.5 rounded hover:bg-zinc-700 text-zinc-500 hover:text-red-400 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <Search className="w-3 h-3 text-zinc-500 group-hover:text-zinc-200" />
        </div>
      </div>

      {open && (
        <ScreenPickerPopoverBody
          anchorRef={anchorRef}
          value={value}
          alternativeValue={alternativeValue}
          allowAlternatives={allowAlternatives}
          kindFilter={kindFilter}
          excludeScreenId={excludeScreenId}
          preferredSide={preferredSide}
          resolvedNoneLabel={resolvedNoneLabel}
          onClose={() => setOpen(false)}
          onCommit={(sid, aid) => {
            commitSelection(sid, aid);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
});

type ScreenPickerFlatRow =
  | { kind: 'group'; key: string; featureName: string; featureColor: string }
  | { kind: 'screen'; key: string; screen: ScreenDocument; hasAlts: boolean }
  | { kind: 'alt'; key: string; screen: ScreenDocument; alt: ReturnType<typeof getOrderedScreenAlternatives>[number] };

interface ScreenPickerPopoverBodyProps {
  anchorRef: React.RefObject<HTMLDivElement | null>;
  value: string | null;
  alternativeValue: string | null;
  allowAlternatives: boolean;
  kindFilter: ScreenKind | 'all';
  excludeScreenId: string | null;
  preferredSide: 'left' | 'bottom';
  resolvedNoneLabel: string;
  onClose: () => void;
  onCommit: (screenId: string | null, altId: string | null) => void;
}

const ScreenPickerPopoverBody: React.FC<ScreenPickerPopoverBodyProps> = ({
  anchorRef,
  value,
  alternativeValue,
  allowAlternatives,
  kindFilter,
  excludeScreenId,
  preferredSide,
  resolvedNoneLabel,
  onClose,
  onCommit,
}) => {
  const { t } = useI18n();
  const screens = useStudioStore((s) => s.project.screens);
  const features = useStudioStore((s) => s.project.features);
  const featureOrder = useStudioStore((s) => s.project.featureOrder);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [listScrollEl, setListScrollEl] = useState<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, []);

  const groups = useMemo(
    () =>
      buildScreenPickerGroups({
        screens,
        features,
        featureOrder,
        kindFilter,
        excludeScreenId,
        query,
        matchAlternatives: allowAlternatives,
      }),
    [screens, features, featureOrder, kindFilter, excludeScreenId, query, allowAlternatives]
  );

  const { totalCount, flatRows } = useMemo(() => {
    let count = 0;
    const rows: ScreenPickerFlatRow[] = [];
    for (const grp of groups) {
      rows.push({
        kind: 'group',
        key: `grp:${grp.featureId}`,
        featureName: grp.featureName,
        featureColor: grp.featureColor,
      });
      for (const sc of grp.screens) {
        count++;
        const alts = allowAlternatives ? getOrderedScreenAlternatives(sc) : [];
        rows.push({
          kind: 'screen',
          key: `sc:${sc.id}`,
          screen: sc,
          hasAlts: alts.length > 0,
        });
        for (const alt of alts) {
          rows.push({
            kind: 'alt',
            key: `alt:${sc.id}:${alt.id}`,
            screen: sc,
            alt,
          });
        }
      }
    }
    return { totalCount: count, flatRows: rows };
  }, [groups, allowAlternatives]);

  const rowVirtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => listScrollEl,
    estimateSize: (idx) => {
      const row = flatRows[idx];
      if (!row) return 32;
      if (row.kind === 'group') return 22;
      if (row.kind === 'alt') return 28;
      return 34;
    },
    overscan: 10,
  });

  return (
      <FloatingPickerPopover
        open
        anchorRef={anchorRef}
        onClose={onClose}
        width={340}
        maxHeight={420}
        preferredSide={preferredSide}
        testId="screen-picker-popover"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-[#181a21] shrink-0">
          <span className="text-xs font-semibold text-zinc-100">
            {kindFilter === 'popup'
              ? t('picker.screen.titlePopup')
              : kindFilter === 'screen'
                ? t('picker.screen.titleScreen')
                : t('picker.screen.titleAll')}
          </span>
          <span className="text-[10px] font-mono text-zinc-400 bg-zinc-800 px-1.5 py-0.5 rounded">
            {totalCount}
          </span>
        </div>

        <div className="p-2 border-b border-zinc-800 bg-[#1a1c24] shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="screen-picker-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('picker.screen.searchPlaceholder')}
              className="w-full bg-zinc-900 border border-zinc-700/80 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-blue-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div ref={setListScrollEl} className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
          <button
            type="button"
            onClick={() => onCommit(null, null)}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer transition ${
              value === null
                ? 'bg-blue-500/15 border-blue-400/80 text-blue-100'
                : 'bg-zinc-900/60 border-dashed border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <span>{resolvedNoneLabel}</span>
            {value === null && (
              <span className="text-[9px] uppercase font-semibold text-blue-300">
                {t('picker.selected')}
              </span>
            )}
          </button>

          {flatRows.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              {t('picker.noResults')}
            </div>
          ) : (
            <div
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {rowVirtualizer.getVirtualItems().map((vi) => {
                const row = flatRows[vi.index];
                if (!row) return null;
                return (
                  <div
                    key={row.key}
                    data-index={vi.index}
                    ref={rowVirtualizer.measureElement}
                    className="absolute left-0 right-0 pb-1"
                    style={{ transform: `translateY(${vi.start}px)` }}
                  >
                    {row.kind === 'group' ? (
                      <div className="flex items-center gap-1.5 px-1 pt-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.featureColor }}
                        />
                        <span className="truncate">{row.featureName}</span>
                      </div>
                    ) : row.kind === 'screen' ? (
                      <button
                        type="button"
                        onClick={() => onCommit(row.screen.id, null)}
                        onContextMenu={(e) => {
                          const st = useStudioStore.getState();
                          openContextMenuFromEvent(
                            e,
                            [
                              { type: 'label', text: row.screen.name },
                              {
                                type: 'item',
                                id: 'scrp-item-select',
                                label: t('contextMenu.selectDestination'),
                                icon: <Monitor className="w-3.5 h-3.5" />,
                                onSelect: () => onCommit(row.screen.id, null),
                              },
                              {
                                type: 'item',
                                id: 'scrp-item-edit',
                                label: t('contextMenu.openInDesign'),
                                icon: <Pencil className="w-3.5 h-3.5" />,
                                onSelect: () => {
                                  onClose();
                                  st.selectScreen(row.screen.id, null);
                                  st.setMode('design');
                                },
                              },
                            ],
                            { testId: `ctx-screen-picker-item-${row.screen.id}` }
                          );
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs cursor-pointer transition ${
                          row.screen.id === value && (!allowAlternatives || !alternativeValue)
                            ? 'bg-blue-500/20 border-blue-400/80 text-blue-100'
                            : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-200 hover:bg-zinc-800/80 hover:border-zinc-600'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {row.screen.kind === 'popup' ? (
                            <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          ) : (
                            <Monitor className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          )}
                          <span className="truncate">{row.screen.name}</span>
                          {row.hasAlts && (
                            <span className="text-[9px] text-zinc-500 shrink-0">
                              ({t('common.default')})
                            </span>
                          )}
                        </span>
                        <span
                          className={`text-[9px] px-1.5 py-0.2 rounded uppercase font-semibold shrink-0 ${
                            row.screen.kind === 'popup'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-blue-500/15 text-blue-300'
                          }`}
                        >
                          {row.screen.kind === 'popup'
                            ? t('common.popup')
                            : t('common.screen')}
                        </span>
                      </button>
                    ) : (
                      <div className="ml-4 pl-2 border-l border-zinc-800/90">
                        <button
                          type="button"
                          data-testid={`screen-picker-alt-${row.screen.id}-${row.alt.id}`}
                          onClick={() => onCommit(row.screen.id, row.alt.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-left text-[11px] cursor-pointer transition ${
                            row.screen.id === value && alternativeValue === row.alt.id
                              ? row.alt.kind === 'state'
                                ? 'bg-cyan-500/20 border-cyan-400/80 text-cyan-100'
                                : row.alt.kind === 'visual'
                                  ? 'bg-purple-500/20 border-purple-400/80 text-purple-100'
                                  : 'bg-amber-500/20 border-amber-400/80 text-amber-100'
                              : 'bg-zinc-900/40 border-zinc-800/60 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {row.alt.kind === 'state' ? (
                              <Activity className="w-3 h-3 text-cyan-400 shrink-0" />
                            ) : row.alt.kind === 'visual' ? (
                              <Palette className="w-3 h-3 text-purple-400 shrink-0" />
                            ) : (
                              <Layers className="w-3 h-3 text-amber-400 shrink-0" />
                            )}
                            <span className="truncate">{row.alt.name}</span>
                          </span>
                          <span
                            className={`text-[9px] px-1.5 py-0.2 rounded uppercase font-semibold shrink-0 ${
                              row.alt.kind === 'state'
                                ? 'bg-cyan-500/15 text-cyan-300'
                                : row.alt.kind === 'visual'
                                  ? 'bg-purple-500/15 text-purple-300'
                                  : 'bg-amber-500/15 text-amber-300'
                            }`}
                          >
                            {row.alt.kind === 'state'
                              ? t('common.state')
                              : row.alt.kind === 'visual'
                                ? t('common.visual')
                                : t('common.standalone')}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </FloatingPickerPopover>
  );
};
