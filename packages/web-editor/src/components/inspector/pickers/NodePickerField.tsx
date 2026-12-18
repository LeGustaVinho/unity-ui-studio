import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { UIComponentType, UINode } from '@unity-ui-studio/schema';
import {
  Box,
  Copy,
  Crosshair,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  MousePointerClick,
  Search,
  Sliders,
  ToggleLeft,
  Type,
  X,
} from 'lucide-react';
import { useI18n } from '../../../i18n';
import { useStudioStore } from '../../../store/useStudioStore';
import { openContextMenuFromEvent } from '../../../store/useContextMenuStore';
import { copyTextToClipboard } from '../../../utils/clipboard';
import { FloatingPickerPopover } from './FloatingPickerPopover';
import {
  buildNodePickerEntries,
  filterNodePickerEntries,
  getNodeHierarchyPath,
  NodePickerEntry,
  NodeRelation,
} from '../../../utils/assetPicker';

export interface NodePickerFieldProps {
  label: string;
  value: string | null;
  currentNodeId: string;
  allNodes: Record<string, UINode>;
  requiredComponent?: UIComponentType;
  preferredComponents?: UIComponentType[];
  onChange: (nodeId: string | null) => void;
  testId?: string;
}

function renderNodeIcon(types: UIComponentType[], className = 'w-3.5 h-3.5') {
  if (types.includes('TMP_Text')) {
    return <Type className={`${className} text-purple-400 shrink-0`} />;
  }
  if (types.includes('Image') || types.includes('RawImage')) {
    return <ImageIcon className={`${className} text-blue-400 shrink-0`} />;
  }
  if (types.includes('Button')) {
    return (
      <MousePointerClick className={`${className} text-emerald-400 shrink-0`} />
    );
  }
  if (types.includes('Toggle') || types.includes('ToggleGroup')) {
    return <ToggleLeft className={`${className} text-cyan-400 shrink-0`} />;
  }
  if (types.includes('ScrollRect') || types.includes('Slider')) {
    return <Sliders className={`${className} text-amber-400 shrink-0`} />;
  }
  if (types.includes('Mask') || types.includes('RectMask2D') || types.includes('SoftMask')) {
    return <Layers className={`${className} text-pink-400 shrink-0`} />;
  }
  return <Box className={`${className} text-zinc-400 shrink-0`} />;
}

export const NodePickerField: React.FC<NodePickerFieldProps> = React.memo(({
  label,
  value,
  currentNodeId,
  allNodes,
  requiredComponent,
  preferredComponents,
  onChange,
  testId,
}) => {
  const { t } = useI18n();
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [scrollContainerEl, setScrollContainerEl] = useState<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [onlyRecommended, setOnlyRecommended] = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(-1);

  const preferredKey = preferredComponents?.join('|') ?? '';
  const selectedNode = value ? allNodes[value] ?? null : null;
  const selectedPath = useMemo(
    () => (value && allNodes[value] ? getNodeHierarchyPath(allNodes, value) : null),
    [allNodes, value]
  );

  const entries = useMemo(() => {
    if (!open) return [];
    return buildNodePickerEntries({
      allNodes,
      currentNodeId,
      requiredComponent,
      preferredComponents,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, allNodes, currentNodeId, requiredComponent, preferredKey]);

  const hasPreferred = useMemo(
    () =>
      Boolean(preferredComponents && preferredComponents.length > 0) &&
      entries.some((e) => e.matchesPreferred),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, preferredKey]
  );

  const filtered = useMemo(
    () => (open ? filterNodePickerEntries(entries, query, onlyRecommended) : []),
    [open, entries, query, onlyRecommended]
  );

  const rowVirtualizer = useVirtualizer({
    count: open ? filtered.length : 0,
    getScrollElement: () => scrollContainerEl,
    estimateSize: () => 44,
    overscan: 10,
  });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setOnlyRecommended(false);
    setFocusedIdx(-1);
    requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }, [open]);

  const relationBadge = (relation: NodeRelation) => {
    switch (relation) {
      case 'child':
        return {
          text: t('picker.node.relation.child'),
          cls: 'bg-blue-500/20 text-blue-300',
        };
      case 'sibling':
        return {
          text: t('picker.node.relation.sibling'),
          cls: 'bg-indigo-500/20 text-indigo-300',
        };
      case 'self':
        return {
          text: t('picker.node.relation.self'),
          cls: 'bg-emerald-500/20 text-emerald-300',
        };
      case 'ancestor':
        return {
          text: t('picker.node.relation.ancestor'),
          cls: 'bg-amber-500/20 text-amber-300',
        };
      default:
        return null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next =
        e.key === 'ArrowDown'
          ? Math.min(filtered.length - 1, focusedIdx + 1)
          : Math.max(0, focusedIdx - 1);
      setFocusedIdx(next);
      rowVirtualizer.scrollToIndex(next, { align: 'auto' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target =
        focusedIdx >= 0 ? filtered[focusedIdx] : filtered.length === 1 ? filtered[0] : null;
      if (target) {
        onChange(target.node.id);
        setOpen(false);
      }
    }
  };

  const renderEntryRow = (entry: NodePickerEntry, idx: number) => {
    const isSelected = entry.node.id === value;
    const isFocused = idx === focusedIdx;
    const rel = relationBadge(entry.relation);

    return (
      <button
        key={entry.node.id}
        type="button"
        onClick={() => {
          onChange(entry.node.id);
          setOpen(false);
        }}
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          const fullPath = getNodeHierarchyPath(allNodes, entry.node.id);
          openContextMenuFromEvent(
            e,
            [
              { type: 'label', text: entry.node.name },
              {
                type: 'item',
                id: 'np-row-link',
                label: t('contextMenu.linkThisNode'),
                icon: <Box className="w-3.5 h-3.5" />,
                onSelect: () => {
                  onChange(entry.node.id);
                  setOpen(false);
                },
              },
              {
                type: 'item',
                id: 'np-row-select',
                label: t('contextMenu.selectReferencedNode'),
                icon: <Crosshair className="w-3.5 h-3.5" />,
                onSelect: () => {
                  setOpen(false);
                  st.selectNodes([entry.node.id]);
                },
              },
              {
                type: 'item',
                id: 'np-row-copy-path',
                label: t('contextMenu.copyHierarchyPath'),
                icon: <Copy className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void copyTextToClipboard(fullPath.fullPath).then((ok) => {
                    if (ok) st.showToast(t('contextMenu.toastCopied'));
                  });
                },
              },
            ],
            { testId: `ctx-node-picker-row-${entry.node.id}` }
          );
        }}
        className={`w-full text-left px-2.5 py-1.5 rounded-lg border flex items-start gap-2 cursor-pointer transition ${
          isSelected
            ? 'bg-blue-500/20 border-blue-400/80'
            : isFocused
              ? 'bg-zinc-800 border-zinc-500'
              : 'bg-zinc-900/60 border-zinc-800/80 hover:border-zinc-600 hover:bg-zinc-800/70'
        }`}
      >
        <div className="pt-0.5">{renderNodeIcon(entry.componentTypes)}</div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span
              className={`text-xs font-medium truncate ${
                entry.node.active
                  ? 'text-zinc-100'
                  : 'text-zinc-400 line-through opacity-65'
              }`}
            >
              {entry.node.name}
            </span>
            {rel && (
              <span
                className={`text-[9px] px-1 py-0.2 rounded font-medium shrink-0 ${rel.cls}`}
              >
                {rel.text}
              </span>
            )}
          </div>
          {entry.parentPath && (
            <div className="text-[9.5px] text-zinc-500 truncate font-mono">
              {entry.parentPath}
            </div>
          )}
          {entry.componentTypes.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {entry.componentTypes.slice(0, 4).map((ct) => (
                <span
                  key={ct}
                  className={`text-[8.5px] px-1 py-0.2 rounded font-mono ${
                    preferredComponents?.includes(ct) || requiredComponent === ct
                      ? 'bg-blue-600/30 text-blue-200 border border-blue-500/40'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {ct}
                </span>
              ))}
            </div>
          )}
        </div>
      </button>
    );
  };

  return (
    <div ref={anchorRef} className="space-y-1">
      <span className="text-[11px] text-zinc-400">{label}</span>

      <div
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={(e) => {
          const st = useStudioStore.getState();
          openContextMenuFromEvent(
            e,
            [
              ...(selectedNode
                ? [
                    { type: 'label' as const, text: selectedNode.name },
                    {
                      type: 'item' as const,
                      id: 'np-field-ping',
                      label: t('contextMenu.selectReferencedNode'),
                      icon: <Crosshair className="w-3.5 h-3.5" />,
                      onSelect: () => st.selectNodes([selectedNode.id]),
                    },
                    {
                      type: 'item' as const,
                      id: 'np-field-reveal',
                      label: t('contextMenu.revealInHierarchy'),
                      icon: <FolderKanban className="w-3.5 h-3.5" />,
                      onSelect: () => st.revealNodeInHierarchy(selectedNode.id),
                    },
                    {
                      type: 'item' as const,
                      id: 'np-field-copy-path',
                      label: t('contextMenu.copyHierarchyPath'),
                      icon: <Copy className="w-3.5 h-3.5" />,
                      onSelect: () => {
                        const path = getNodeHierarchyPath(allNodes, selectedNode.id);
                        void copyTextToClipboard(path.fullPath).then((ok) => {
                          if (ok) st.showToast(t('contextMenu.toastCopied'));
                        });
                      },
                    },
                    { type: 'separator' as const },
                    {
                      type: 'item' as const,
                      id: 'np-field-clear',
                      label: t('contextMenu.clearReference'),
                      icon: <X className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => onChange(null),
                    },
                  ]
                : [
                    {
                      type: 'item' as const,
                      id: 'np-field-open',
                      label: t('contextMenu.selectReferencedNode'),
                      icon: <Search className="w-3.5 h-3.5" />,
                      onSelect: () => setOpen(true),
                    },
                  ]),
            ],
            { testId: 'ctx-node-picker-field' }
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
        className={`group flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer transition ${
          open
            ? 'bg-zinc-800/90 border-blue-500'
            : 'bg-zinc-900/95 border-zinc-700/80 hover:border-zinc-500'
        }`}
      >
        {selectedNode ? (
          renderNodeIcon(selectedNode.components.map((c) => c.type))
        ) : (
          <Box className="w-3.5 h-3.5 text-zinc-600 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div
            className={`text-xs truncate ${
              selectedNode
                ? 'text-zinc-100 font-medium'
                : 'text-zinc-500 italic'
            }`}
          >
            {selectedNode ? selectedNode.name : t('common.none')}
          </div>
          {selectedPath?.parentPath && (
            <div className="text-[9.5px] text-zinc-500 truncate font-mono">
              {selectedPath.parentPath}
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {selectedNode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange(null);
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
      <FloatingPickerPopover
        open={open}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        width={400}
        maxHeight={480}
        preferredSide="left"
        testId="node-picker-popover"
      >
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-[#181a21] shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Box className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="text-xs font-semibold text-zinc-100 truncate">
              {label}
            </span>
            <span className="text-[10px] font-mono text-zinc-400 bg-zinc-800 px-1.5 py-0.5 rounded">
              {filtered.length}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            title={t('common.close')}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-2 border-b border-zinc-800 bg-[#1a1c24] space-y-1.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="node-picker-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('picker.node.searchPlaceholder')}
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

          {hasPreferred && preferredComponents && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOnlyRecommended((v) => !v)}
                className={`px-2 py-0.5 rounded-full text-[10px] border cursor-pointer transition ${
                  onlyRecommended
                    ? 'bg-blue-500/20 border-blue-400/70 text-blue-200'
                    : 'bg-zinc-900 border-zinc-700/80 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t('picker.node.onlyRecommended', {
                  types: preferredComponents.join(' / '),
                })}
              </button>
            </div>
          )}
        </div>

        <div
          ref={setScrollContainerEl}
          className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1"
        >
          <button
            type="button"
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left text-[11px] cursor-pointer transition ${
              value === null
                ? 'bg-blue-500/15 border-blue-400/80 text-blue-100'
                : 'bg-zinc-900/60 border-dashed border-zinc-700 text-zinc-400 hover:text-zinc-200 hover:border-zinc-500'
            }`}
          >
            <span>{t('common.none')}</span>
            {value === null && (
              <span className="text-[9px] uppercase font-semibold text-blue-300">
                {t('picker.selected')}
              </span>
            )}
          </button>

          {filtered.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              {t('picker.noResults')}
            </div>
          ) : (
            <div
              className="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              {rowVirtualizer.getVirtualItems().map((vi) => {
                const entry = filtered[vi.index];
                if (!entry) return null;
                return (
                  <div
                    key={entry.node.id}
                    data-index={vi.index}
                    ref={rowVirtualizer.measureElement}
                    className="absolute left-0 right-0 pb-1"
                    style={{ transform: `translateY(${vi.start}px)` }}
                  >
                    {renderEntryRow(entry, vi.index)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </FloatingPickerPopover>
      )}
    </div>
  );
});
