import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScreenKind } from '@unity-ui-studio/schema';
import {
  Activity,
  GitBranch,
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

export const ScreenPickerField: React.FC<ScreenPickerFieldProps> = ({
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
  const screens = useStudioStore((s) => s.project.screens);
  const features = useStudioStore((s) => s.project.features);
  const featureOrder = useStudioStore((s) => s.project.featureOrder);

  const anchorRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedScreen = value ? screens[value] ?? null : null;
  const selectedAlternative =
    allowAlternatives && selectedScreen && alternativeValue
      ? selectedScreen.alternatives?.[alternativeValue] ?? null
      : null;
  const selectedFeature = selectedScreen
    ? features[selectedScreen.featureId] ?? null
    : null;

  const commitSelection = (screenId: string | null, altId: string | null) => {
    if (onSelectTarget) {
      onSelectTarget(screenId, altId);
    } else {
      onChange(screenId);
    }
  };

  const groups = useMemo(() => {
    if (!open) return [];
    return buildScreenPickerGroups({
      screens,
      features,
      featureOrder,
      kindFilter,
      excludeScreenId,
      query,
      matchAlternatives: allowAlternatives,
    });
  }, [
    open,
    screens,
    features,
    featureOrder,
    kindFilter,
    excludeScreenId,
    query,
    allowAlternatives,
  ]);

  const totalCount = useMemo(
    () => groups.reduce((acc, g) => acc + g.screens.length, 0),
    [groups]
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [open]);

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
                    : 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                }`}
              >
                {selectedAlternative.kind === 'state' ? (
                  <Activity className="w-2.5 h-2.5 shrink-0 text-cyan-300" />
                ) : (
                  <Palette className="w-2.5 h-2.5 shrink-0 text-purple-300" />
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

      <FloatingPickerPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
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

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
          <button
            type="button"
            onClick={() => {
              commitSelection(null, null);
              setOpen(false);
            }}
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

          {groups.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              {t('picker.noResults')}
            </div>
          ) : (
            groups.map((grp) => (
              <div key={grp.featureId} className="space-y-1">
                <div className="flex items-center gap-1.5 px-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: grp.featureColor }}
                  />
                  <span className="truncate">{grp.featureName}</span>
                </div>
                <div className="space-y-0.5">
                  {grp.screens.map((sc) => {
                    const isDefaultSelected =
                      sc.id === value && (!allowAlternatives || !alternativeValue);
                    const alts = allowAlternatives
                      ? getOrderedScreenAlternatives(sc)
                      : [];
                    return (
                      <div key={sc.id} className="space-y-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            commitSelection(sc.id, null);
                            setOpen(false);
                          }}
                          onContextMenu={(e) => {
                            const st = useStudioStore.getState();
                            openContextMenuFromEvent(
                              e,
                              [
                                { type: 'label', text: sc.name },
                                {
                                  type: 'item',
                                  id: 'scrp-item-select',
                                  label: t('contextMenu.selectDestination'),
                                  icon: <Monitor className="w-3.5 h-3.5" />,
                                  onSelect: () => {
                                    commitSelection(sc.id, null);
                                    setOpen(false);
                                  },
                                },
                                {
                                  type: 'item',
                                  id: 'scrp-item-edit',
                                  label: t('contextMenu.openInDesign'),
                                  icon: <Pencil className="w-3.5 h-3.5" />,
                                  onSelect: () => {
                                    setOpen(false);
                                    st.selectScreen(sc.id, null);
                                    st.setMode('design');
                                  },
                                },
                              ],
                              { testId: `ctx-screen-picker-item-${sc.id}` }
                            );
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs cursor-pointer transition ${
                            isDefaultSelected
                              ? 'bg-blue-500/20 border-blue-400/80 text-blue-100'
                              : 'bg-zinc-900/60 border-zinc-800/80 text-zinc-200 hover:bg-zinc-800/80 hover:border-zinc-600'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {sc.kind === 'popup' ? (
                              <SquareStack className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            ) : (
                              <Monitor className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                            )}
                            <span className="truncate">{sc.name}</span>
                            {alts.length > 0 && (
                              <span className="text-[9px] text-zinc-500 shrink-0">
                                ({t('common.default')})
                              </span>
                            )}
                          </span>
                          <span
                            className={`text-[9px] px-1.5 py-0.2 rounded uppercase font-semibold shrink-0 ${
                              sc.kind === 'popup'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-blue-500/15 text-blue-300'
                            }`}
                          >
                            {sc.kind === 'popup'
                              ? t('common.popup')
                              : t('common.screen')}
                          </span>
                        </button>

                        {alts.length > 0 && (
                          <div className="ml-4 pl-2 border-l border-zinc-800/90 space-y-0.5">
                            {alts.map((alt) => {
                              const isAltSelected =
                                sc.id === value && alternativeValue === alt.id;
                              const isState = alt.kind === 'state';
                              return (
                                <button
                                  key={alt.id}
                                  type="button"
                                  data-testid={`screen-picker-alt-${sc.id}-${alt.id}`}
                                  onClick={() => {
                                    commitSelection(sc.id, alt.id);
                                    setOpen(false);
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md border text-left text-[11px] cursor-pointer transition ${
                                    isAltSelected
                                      ? isState
                                        ? 'bg-cyan-500/20 border-cyan-400/80 text-cyan-100'
                                        : 'bg-purple-500/20 border-purple-400/80 text-purple-100'
                                      : 'bg-zinc-900/40 border-zinc-800/60 text-zinc-300 hover:bg-zinc-800/80 hover:border-zinc-600'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    {isState ? (
                                      <Activity className="w-3 h-3 text-cyan-400 shrink-0" />
                                    ) : (
                                      <Palette className="w-3 h-3 text-purple-400 shrink-0" />
                                    )}
                                    <span className="truncate">{alt.name}</span>
                                  </span>
                                  <span
                                    className={`text-[9px] px-1.5 py-0.2 rounded uppercase font-semibold shrink-0 ${
                                      isState
                                        ? 'bg-cyan-500/15 text-cyan-300'
                                        : 'bg-purple-500/15 text-purple-300'
                                    }`}
                                  >
                                    {isState
                                      ? t('common.state')
                                      : t('common.visual')}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </FloatingPickerPopover>
    </div>
  );
};
