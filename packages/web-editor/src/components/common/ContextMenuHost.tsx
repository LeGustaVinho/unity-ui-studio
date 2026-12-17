import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';
import {
  type ContextMenuEntry,
  type ContextMenuItemEntry,
  type ContextMenuSubmenuEntry,
  useContextMenuStore,
} from '../../store/useContextMenuStore';
import {
  computeClampedMenuPosition,
  formatShortcutForPlatform,
  type ComputedMenuPosition,
} from '../../utils/contextMenuHelpers';
import { isMacPlatform } from '../../utils/viewportNavigation';

type InteractiveEntry = ContextMenuItemEntry | ContextMenuSubmenuEntry;

function isInteractiveEntry(entry: ContextMenuEntry): entry is InteractiveEntry {
  return (
    (entry.type === 'item' || entry.type === 'submenu') && !entry.disabled
  );
}

interface ContextMenuPanelProps {
  items: ContextMenuEntry[];
  anchorX: number;
  anchorY: number;
  anchorWidth?: number;
  anchorHeight?: number;
  isSubmenu?: boolean;
  autoFocusFirst?: boolean;
  depth: number;
  testId?: string;
  isMac: boolean;
  onCloseAll: () => void;
  onCloseThis?: () => void;
  onPanelMouseEnter?: () => void;
}

const ContextMenuPanel: React.FC<ContextMenuPanelProps> = ({
  items,
  anchorX,
  anchorY,
  anchorWidth,
  anchorHeight,
  isSubmenu = false,
  autoFocusFirst = false,
  depth,
  testId,
  isMac,
  onCloseAll,
  onCloseThis,
  onPanelMouseEnter,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});
  const submenuCloseTimerRef = useRef<number | null>(null);

  const [focusedIdx, setFocusedIdx] = useState<number>(-1);
  const [openSubmenu, setOpenSubmenu] = useState<{
    index: number;
    entry: ContextMenuSubmenuEntry;
    rect: { x: number; y: number; width: number; height: number };
    viaKeyboard: boolean;
  } | null>(null);
  const [coords, setCoords] = useState<ComputedMenuPosition>(() =>
    computeClampedMenuPosition(
      { x: anchorX, y: anchorY, width: anchorWidth, height: anchorHeight },
      { width: 230, height: Math.min(420, Math.max(40, items.length * 28 + 12)) },
      {
        width: typeof window !== 'undefined' ? window.innerWidth : 1280,
        height: typeof window !== 'undefined' ? window.innerHeight : 800,
      },
      isSubmenu
    )
  );

  const clearSubmenuTimer = useCallback(() => {
    if (submenuCloseTimerRef.current !== null) {
      window.clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearSubmenuTimer();
    };
  }, [clearSubmenuTimer]);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = computeClampedMenuPosition(
      { x: anchorX, y: anchorY, width: anchorWidth, height: anchorHeight },
      { width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
      isSubmenu
    );
    setCoords(next);
  }, [anchorX, anchorY, anchorWidth, anchorHeight, isSubmenu, items]);

  const interactiveIndices = useMemo(() => {
    const out: number[] = [];
    items.forEach((entry, idx) => {
      if (isInteractiveEntry(entry)) out.push(idx);
    });
    return out;
  }, [items]);

  // Reset submenu & focus when items/position change
  useEffect(() => {
    setOpenSubmenu(null);
    setFocusedIdx(
      autoFocusFirst && interactiveIndices.length > 0
        ? interactiveIndices[0]
        : -1
    );
  }, [items, anchorX, anchorY, autoFocusFirst, interactiveIndices]);

  const openSubmenuAt = useCallback(
    (idx: number, entry: ContextMenuSubmenuEntry, viaKeyboard = false) => {
      clearSubmenuTimer();
      const btn = itemRefs.current[idx];
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      setOpenSubmenu({
        index: idx,
        entry,
        rect: { x: r.left, y: r.top - 4, width: r.width, height: r.height },
        viaKeyboard,
      });
    },
    [clearSubmenuTimer]
  );

  const handlePanelMouseEnter = useCallback(() => {
    clearSubmenuTimer();
    onPanelMouseEnter?.();
  }, [clearSubmenuTimer, onPanelMouseEnter]);

  const scheduleCloseSubmenu = useCallback(() => {
    clearSubmenuTimer();
    submenuCloseTimerRef.current = window.setTimeout(() => {
      setOpenSubmenu(null);
    }, 140);
  }, [clearSubmenuTimer]);

  // Keyboard navigation is active on the deepest open panel
  useEffect(() => {
    if (openSubmenu) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCloseAll();
        return;
      }

      if (e.key === 'ArrowLeft' && isSubmenu && onCloseThis) {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCloseThis();
        return;
      }

      if (interactiveIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const curPos = interactiveIndices.indexOf(focusedIdx);
        const nextIdx =
          curPos < 0
            ? interactiveIndices[0]
            : interactiveIndices[(curPos + 1) % interactiveIndices.length];
        setFocusedIdx(nextIdx);
        itemRefs.current[nextIdx]?.scrollIntoView({ block: 'nearest' });
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const curPos = interactiveIndices.indexOf(focusedIdx);
        const prevIdx =
          curPos <= 0
            ? interactiveIndices[interactiveIndices.length - 1]
            : interactiveIndices[curPos - 1];
        setFocusedIdx(prevIdx);
        itemRefs.current[prevIdx]?.scrollIntoView({ block: 'nearest' });
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const first = interactiveIndices[0];
        setFocusedIdx(first);
        itemRefs.current[first]?.scrollIntoView({ block: 'nearest' });
        return;
      }

      if (e.key === 'End') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const last = interactiveIndices[interactiveIndices.length - 1];
        setFocusedIdx(last);
        itemRefs.current[last]?.scrollIntoView({ block: 'nearest' });
        return;
      }

      if (e.key === 'ArrowRight' && focusedIdx >= 0) {
        const entry = items[focusedIdx];
        if (entry?.type === 'submenu' && !entry.disabled) {
          e.preventDefault();
          e.stopImmediatePropagation();
          openSubmenuAt(focusedIdx, entry, true);
        }
        return;
      }

      if ((e.key === 'Enter' || e.key === ' ') && focusedIdx >= 0) {
        const entry = items[focusedIdx];
        if (!entry || entry.type === 'separator' || entry.type === 'label') return;
        if (entry.disabled) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (entry.type === 'submenu') {
          openSubmenuAt(focusedIdx, entry, true);
        } else {
          onCloseAll();
          entry.onSelect();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    openSubmenu,
    isSubmenu,
    onCloseAll,
    onCloseThis,
    interactiveIndices,
    focusedIdx,
    items,
    openSubmenuAt,
  ]);

  const hasAnyCheck = useMemo(
    () => items.some((e) => e.type === 'item' && e.checked !== undefined),
    [items]
  );

  return (
    <>
      <div
        ref={panelRef}
        role="menu"
        data-testid={testId ?? (depth === 0 ? 'studio-context-menu' : `studio-context-submenu-${depth}`)}
        data-studio-context-menu="true"
        data-studio-wheel-ignore="true"
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={handlePanelMouseEnter}
        style={{
          position: 'fixed',
          left: `${coords.left}px`,
          top: `${coords.top}px`,
          maxHeight: `${coords.maxHeight}px`,
          zIndex: 120 + depth,
        }}
        className="min-w-[216px] max-w-[310px] overflow-y-auto rounded-lg bg-[#1e2028]/98 backdrop-blur-md border border-zinc-700/90 shadow-[0_18px_50px_rgba(0,0,0,0.72)] py-1 px-1 text-xs text-zinc-100 select-none"
      >
        {items.map((entry, idx) => {
          if (entry.type === 'separator') {
            return (
              <div
                key={entry.id ?? `sep-${idx}`}
                role="separator"
                className="my-1 mx-1 h-px bg-zinc-700/70"
              />
            );
          }

          if (entry.type === 'label') {
            return (
              <div
                key={entry.id ?? `lbl-${idx}`}
                className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-400 truncate"
              >
                {entry.text}
              </div>
            );
          }

          const isFocused = focusedIdx === idx;

          if (entry.type === 'submenu') {
            const isSubOpen = openSubmenu?.index === idx;
            return (
              <button
                key={entry.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={isSubOpen}
                aria-disabled={entry.disabled || undefined}
                disabled={entry.disabled}
                data-testid={`ctx-item-${entry.id}`}
                onMouseEnter={() => {
                  if (entry.disabled) return;
                  setFocusedIdx(idx);
                  openSubmenuAt(idx, entry);
                }}
                onMouseLeave={() => {
                  if (openSubmenu?.index === idx) {
                    scheduleCloseSubmenu();
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (entry.disabled) return;
                  openSubmenuAt(idx, entry);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left transition-colors ${
                  entry.disabled
                    ? 'opacity-40 cursor-not-allowed text-zinc-500'
                    : isSubOpen || isFocused
                      ? 'bg-blue-600/30 text-white cursor-pointer'
                      : 'text-zinc-200 hover:bg-zinc-800 cursor-pointer'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {hasAnyCheck && <span className="w-3.5 shrink-0" />}
                  {entry.icon ? (
                    <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-zinc-400">
                      {entry.icon}
                    </span>
                  ) : null}
                  <span className="truncate">{entry.label}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {entry.badge && (
                    <span className="px-1 py-0.2 rounded bg-zinc-800 text-[9.5px] font-mono text-zinc-400">
                      {entry.badge}
                    </span>
                  )}
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                </span>
              </button>
            );
          }

          const formattedShortcut = formatShortcutForPlatform(
            entry.shortcut,
            isMac
          );

          return (
            <button
              key={entry.id}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              aria-disabled={entry.disabled || undefined}
              disabled={entry.disabled}
              data-testid={`ctx-item-${entry.id}`}
              onMouseEnter={() => {
                if (entry.disabled) return;
                setFocusedIdx(idx);
                if (openSubmenu) scheduleCloseSubmenu();
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (entry.disabled) return;
                onCloseAll();
                entry.onSelect();
              }}
              className={`w-full flex items-center justify-between gap-3 px-2 py-1.5 rounded-md text-left transition-colors ${
                entry.disabled
                  ? 'opacity-40 cursor-not-allowed text-zinc-500'
                  : entry.danger
                    ? isFocused
                      ? 'bg-red-600/30 text-red-100 cursor-pointer'
                      : 'text-red-300 hover:bg-red-600/25 hover:text-red-100 cursor-pointer'
                    : isFocused
                      ? 'bg-blue-600/30 text-white cursor-pointer'
                      : 'text-zinc-200 hover:bg-zinc-800 cursor-pointer'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                {hasAnyCheck && (
                  <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                    {entry.checked ? (
                      <Check className="w-3.5 h-3.5 text-blue-400" />
                    ) : null}
                  </span>
                )}
                {entry.icon ? (
                  <span
                    className={`w-3.5 h-3.5 flex items-center justify-center shrink-0 ${
                      entry.danger ? 'text-red-400' : 'text-zinc-400'
                    }`}
                  >
                    {entry.icon}
                  </span>
                ) : null}
                <span className="truncate">{entry.label}</span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {entry.badge && (
                  <span className="px-1 py-0.2 rounded bg-zinc-800 text-[9.5px] font-mono text-zinc-400">
                    {entry.badge}
                  </span>
                )}
                {formattedShortcut && (
                  <span className="text-[10px] font-mono text-zinc-400">
                    {formattedShortcut}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {openSubmenu && (
        <ContextMenuPanel
          items={openSubmenu.entry.items}
          anchorX={openSubmenu.rect.x}
          anchorY={openSubmenu.rect.y}
          anchorWidth={openSubmenu.rect.width}
          anchorHeight={openSubmenu.rect.height}
          isSubmenu
          autoFocusFirst={openSubmenu.viaKeyboard}
          depth={depth + 1}
          isMac={isMac}
          onCloseAll={onCloseAll}
          onCloseThis={() => setOpenSubmenu(null)}
          onPanelMouseEnter={handlePanelMouseEnter}
        />
      )}
    </>
  );
};

/**
 * Global singleton portal host for all Studio context menus.
 * Mounted once at the root of App.tsx so opening/hovering context menus
 * never re-renders the canvas, sidebar, or inspector trees.
 */
export const ContextMenuHost: React.FC = () => {
  const isOpen = useContextMenuStore((s) => s.isOpen);
  const x = useContextMenuStore((s) => s.x);
  const y = useContextMenuStore((s) => s.y);
  const items = useContextMenuStore((s) => s.items);
  const testId = useContextMenuStore((s) => s.testId);
  const closeMenu = useContextMenuStore((s) => s.closeMenu);

  const isMac = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    if (!isOpen) return;

    const isInsideAnyPanel = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      Boolean(target.closest('[data-studio-context-menu="true"]'));

    const handlePointerDown = (e: PointerEvent) => {
      if (isInsideAnyPanel(e.target)) return;
      closeMenu();
    };
    const handleWheel = (e: WheelEvent) => {
      if (isInsideAnyPanel(e.target)) return;
      closeMenu();
    };
    const handleResizeOrBlur = () => closeMenu();

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('wheel', handleWheel, true);
    window.addEventListener('resize', handleResizeOrBlur);
    window.addEventListener('blur', handleResizeOrBlur);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('wheel', handleWheel, true);
      window.removeEventListener('resize', handleResizeOrBlur);
      window.removeEventListener('blur', handleResizeOrBlur);
    };
  }, [isOpen, closeMenu]);

  if (!isOpen || items.length === 0 || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <ContextMenuPanel
      items={items}
      anchorX={x}
      anchorY={y}
      depth={0}
      testId={testId}
      isMac={isMac}
      onCloseAll={closeMenu}
    />,
    document.body
  );
};
