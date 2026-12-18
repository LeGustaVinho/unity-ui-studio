import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface FloatingPickerPopoverProps {
  open: boolean;
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  maxHeight?: number;
  /** 'left' opens beside Right Inspector leaving Canvas visible; 'bottom' opens below trigger */
  preferredSide?: 'left' | 'bottom';
  testId?: string;
  children: React.ReactNode;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

/**
 * Portal-based floating picker panel that anchors intelligently beside the
 * Right Inspector (keeping the Canvas visible for live preview) or below a
 * top-bar trigger, clamped safely inside the viewport.
 */
function calculatePopoverCoords(
  anchor: HTMLElement | null,
  width: number,
  maxHeight: number,
  preferredSide: 'left' | 'bottom'
): PopoverCoords | null {
  if (typeof window === 'undefined') return null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 10;
  const clampedWidth = Math.min(width, vw - margin * 2);
  const clampedMaxHeight = Math.min(maxHeight, vh - margin * 2);

  if (!anchor) {
    return {
      left: Math.max(margin, Math.round((vw - clampedWidth) / 2)),
      top: Math.max(margin, Math.round((vh - clampedMaxHeight) / 2)),
      width: clampedWidth,
      maxHeight: clampedMaxHeight,
    };
  }

  const rect = anchor.getBoundingClientRect();
  let left: number;
  let top: number;

  if (preferredSide === 'left') {
    const aside = anchor.closest('aside');
    const boundaryLeft = aside ? aside.getBoundingClientRect().left : rect.left;
    if (boundaryLeft - clampedWidth - margin >= margin) {
      left = boundaryLeft - clampedWidth - margin;
      top = Math.min(
        Math.max(margin, rect.top - 40),
        Math.max(margin, vh - clampedMaxHeight - margin)
      );
    } else {
      left = Math.max(margin, Math.round((vw - clampedWidth) / 2));
      top = Math.max(margin, Math.round((vh - clampedMaxHeight) / 2));
    }
  } else {
    left = Math.min(
      Math.max(margin, rect.left),
      Math.max(margin, vw - clampedWidth - margin)
    );
    const spaceBelow = vh - rect.bottom - margin;
    if (spaceBelow >= 220) {
      top = rect.bottom + 6;
    } else {
      top = Math.max(margin, rect.top - clampedMaxHeight - 6);
    }
  }

  left = Math.max(margin, Math.min(left, vw - clampedWidth - margin));
  top = Math.max(margin, Math.min(top, vh - Math.min(clampedMaxHeight, 260) - margin));
  const availableHeight = Math.max(220, Math.min(clampedMaxHeight, vh - top - margin));

  return {
    top: Math.round(top),
    left: Math.round(left),
    width: Math.round(clampedWidth),
    maxHeight: Math.round(availableHeight),
  };
}

export const FloatingPickerPopover: React.FC<FloatingPickerPopoverProps> = ({
  open,
  anchorRef,
  onClose,
  width = 520,
  maxHeight = 620,
  preferredSide = 'left',
  testId,
  children,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  // Synchronously compute initial coords so the portal mounts on render 1 (allowing child useVirtualizer to attach immediately)
  const [coords, setCoords] = useState<PopoverCoords | null>(() =>
    open ? calculatePopoverCoords(anchorRef.current, width, maxHeight, preferredSide) : null
  );

  const computePosition = React.useCallback(() => {
    setCoords(calculatePopoverCoords(anchorRef.current, width, maxHeight, preferredSide));
  }, [anchorRef, maxHeight, preferredSide, width]);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;

    const handleResize = () => computePosition();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (target instanceof Element && target.closest('[data-studio-context-menu="true"]')) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('mousedown', handlePointerDown, true);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('mousedown', handlePointerDown, true);
    };
  }, [open, onClose, anchorRef, computePosition]);

  if (!open || !coords || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={popoverRef}
      data-testid={testId}
      role="dialog"
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        width: `${coords.width}px`,
        maxHeight: `${coords.maxHeight}px`,
        zIndex: 60,
      }}
      className="flex flex-col bg-[#1d1f27] border border-zinc-700/90 rounded-xl shadow-[0_20px_60px_rgba(0,0,0,0.7)] text-zinc-100 overflow-hidden"
    >
      {children}
    </div>,
    document.body
  );
};
