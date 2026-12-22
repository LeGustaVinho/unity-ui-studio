import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useStudioStore } from '../../store/useStudioStore';
import { useI18n } from '../../i18n';
import {
  clampNumber,
  computeNextScrubState,
  formatNumericDisplay,
  getScrubModifierMultiplier,
  parseNumericDraft,
  quantizeNumber,
  resolveDefaultDragSpeed,
  SCRUB_DRAG_THRESHOLD_PX,
} from '../../utils/numberScrub';
import { registerBeforeHistoryAction } from '../../utils/historyInputBridge';

export interface ScrubNumberBaseProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Units changed per horizontal pixel dragged. Defaults based on `step` / `integer`. */
  dragSpeed?: number;
  integer?: boolean;
  precision?: number;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  'data-testid'?: string;
}

export interface ScrubNumberInputProps extends ScrubNumberBaseProps {
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  externalScrubbing?: boolean;
  onScrubStateChange?: (scrubbing: boolean) => void;
}

interface UseNumberScrubOptions {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step: number;
  dragSpeed: number;
  integer: boolean;
  precision: number;
  disabled?: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  onScrubStateChange?: (scrubbing: boolean) => void;
}

function suppressNextWindowClick(): void {
  const suppress = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  window.addEventListener('click', suppress, true);
  window.setTimeout(() => {
    window.removeEventListener('click', suppress, true);
  }, 50);
}

export function useNumberScrub({
  value,
  onChange,
  min,
  max,
  step,
  dragSpeed,
  integer,
  precision,
  disabled,
  inputRef,
  onScrubStateChange,
}: UseNumberScrubOptions) {
  const [isScrubbing, setIsScrubbing] = useState(false);

  const latestRef = useRef({
    value,
    onChange,
    min,
    max,
    step,
    dragSpeed,
    integer,
    precision,
    disabled,
    onScrubStateChange,
  });
  latestRef.current = {
    value,
    onChange,
    min,
    max,
    step,
    dragSpeed,
    integer,
    precision,
    disabled,
    onScrubStateChange,
  };

  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const startPointerGesture = useCallback(
    (
      e: React.PointerEvent<HTMLElement>,
      options?: { allowWhenFocused?: boolean }
    ) => {
      if (latestRef.current.disabled) return;
      if (e.button !== 0) return;

      const inputEl = inputRef.current;
      if (
        !options?.allowWhenFocused &&
        inputEl &&
        document.activeElement === inputEl
      ) {
        return;
      }

      // Prevent browser text selection / immediate label focus so we can distinguish click vs drag
      e.preventDefault();

      cleanupRef.current?.();

      const startX = e.clientX;
      let lastX = startX;
      const startValue = Number.isFinite(latestRef.current.value)
        ? latestRef.current.value
        : 0;
      let accumulated = startValue;
      let lastCommitted = quantizeNumber(
        startValue,
        latestRef.current.integer,
        latestRef.current.precision
      );
      let hasDragged = false;
      let prevCursor = '';
      let prevUserSelect = '';
      let finished = false;

      const finish = (mode: 'commit' | 'cancel' | 'unmount') => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerCancel, true);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onWindowBlur);
        cleanupRef.current = null;

        if (hasDragged) {
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevUserSelect;
          if (mode === 'cancel') {
            useStudioStore.getState().cancelHistoryBatch();
          } else {
            useStudioStore.getState().endHistoryBatch();
          }
          if (mode !== 'unmount') {
            setIsScrubbing(false);
            latestRef.current.onScrubStateChange?.(false);
            suppressNextWindowClick();
          }
        } else if (mode === 'commit') {
          const el = inputRef.current;
          if (el && !latestRef.current.disabled) {
            suppressNextWindowClick();
            el.focus();
            el.select();
            window.requestAnimationFrame(() => {
              if (document.activeElement === el) {
                el.select();
              }
            });
          }
        }
      };

      const onPointerMove = (ev: PointerEvent) => {
        if (finished) return;
        const cfg = latestRef.current;
        if (!hasDragged) {
          if (Math.abs(ev.clientX - startX) < SCRUB_DRAG_THRESHOLD_PX) {
            return;
          }
          hasDragged = true;
          const el = inputRef.current;
          if (el && document.activeElement === el) {
            el.blur();
          }
          prevCursor = document.body.style.cursor;
          prevUserSelect = document.body.style.userSelect;
          document.body.style.cursor = 'ew-resize';
          document.body.style.userSelect = 'none';
          useStudioStore.getState().beginHistoryBatch();
          setIsScrubbing(true);
          cfg.onScrubStateChange?.(true);
        }

        const dx = ev.clientX - lastX;
        lastX = ev.clientX;
        if (dx === 0) return;

        const nextState = computeNextScrubState({
          accumulated,
          deltaPx: dx,
          dragSpeed: cfg.dragSpeed,
          modifiers: { shiftKey: ev.shiftKey, altKey: ev.altKey },
          min: cfg.min,
          max: cfg.max,
          integer: cfg.integer,
          precision: cfg.precision,
        });
        accumulated = nextState.accumulated;
        if (nextState.value !== lastCommitted) {
          lastCommitted = nextState.value;
          cfg.onChange(nextState.value);
        }
      };

      const onPointerUp = () => finish('commit');
      const onPointerCancel = () => finish('cancel');
      const onWindowBlur = () => finish('commit');
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape' && hasDragged) {
          ev.preventDefault();
          ev.stopPropagation();
          finish('cancel');
        }
      };

      cleanupRef.current = () => finish('unmount');
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerCancel, true);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onWindowBlur);
    },
    [inputRef]
  );

  return { isScrubbing, startPointerGesture };
}

export const ScrubNumberInput: React.FC<ScrubNumberInputProps> = React.memo(
  ({
    value,
    onChange,
    min,
    max,
    step = 1,
    dragSpeed,
    integer = false,
    precision = 2,
    disabled = false,
    title,
    ariaLabel,
    className = '',
    inputRef: externalInputRef,
    externalScrubbing = false,
    onScrubStateChange,
    'data-testid': dataTestId,
  }) => {
    const { t } = useI18n();
    const internalInputRef = useRef<HTMLInputElement | null>(null);
    const inputRef = externalInputRef ?? internalInputRef;

    const effectiveDragSpeed =
      dragSpeed ?? resolveDefaultDragSpeed(step, integer);

    const [isFocused, setIsFocused] = useState(false);
    const [draft, setDraft] = useState('');
    const preEditValueRef = useRef(value);
    const canceledEditRef = useRef(false);
    const typingBatchOpenRef = useRef(false);

    const ensureTypingBatch = () => {
      if (!typingBatchOpenRef.current) {
        typingBatchOpenRef.current = true;
        useStudioStore.getState().beginHistoryBatch();
      }
    };

    const endTypingBatch = () => {
      if (typingBatchOpenRef.current) {
        typingBatchOpenRef.current = false;
        useStudioStore.getState().endHistoryBatch();
      }
    };

    const cancelTypingBatch = () => {
      if (typingBatchOpenRef.current) {
        typingBatchOpenRef.current = false;
        useStudioStore.getState().cancelHistoryBatch();
      }
    };

    useEffect(() => {
      return () => {
        if (typingBatchOpenRef.current) {
          typingBatchOpenRef.current = false;
          useStudioStore.getState().endHistoryBatch();
        }
      };
    }, []);

    // Exit draft mode cleanly when global Undo/Redo fires via macOS Electron menu accelerators
    // (which intercept Cmd+Z before DOM onKeyDown reaches this input)
    useEffect(() => {
      if (!isFocused) return;
      return registerBeforeHistoryAction(() => {
        typingBatchOpenRef.current = false;
        setIsFocused(false);
        const el = inputRef.current;
        if (el && document.activeElement === el) {
          canceledEditRef.current = true;
          el.blur();
        }
      });
    }, [isFocused, inputRef]);

    const { isScrubbing, startPointerGesture } = useNumberScrub({
      value,
      onChange,
      min,
      max,
      step,
      dragSpeed: effectiveDragSpeed,
      integer,
      precision,
      disabled,
      inputRef,
      onScrubStateChange,
    });

    const scrubbing = isScrubbing || externalScrubbing;
    const standaloneScrubbing = isScrubbing && !externalScrubbing;
    const formatted = formatNumericDisplay(value, integer, precision);
    const tooltip = title ?? t('inspector.scrubHintTooltip');

    const commitNumericValue = (rawVal: number) => {
      const clamped = clampNumber(
        quantizeNumber(rawVal, integer, precision),
        min,
        max
      );
      if (clamped !== quantizeNumber(value, integer, precision)) {
        ensureTypingBatch();
        onChange(clamped);
      }
      return clamped;
    };

    return (
      <input
        ref={inputRef}
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        data-scrubbing={scrubbing ? 'true' : undefined}
        title={disabled ? undefined : tooltip}
        value={isFocused ? draft : formatted}
        onPointerDown={(e) => startPointerGesture(e, { allowWhenFocused: false })}
        onFocus={(e) => {
          preEditValueRef.current = value;
          canceledEditRef.current = false;
          setDraft(formatted);
          setIsFocused(true);
          // Select all when focused via Tab keyboard navigation as well
          e.currentTarget.select();
        }}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          const parsed = parseNumericDraft(text);
          if (parsed === null) return;
          // While actively typing, only live-commit when within bounds so typing e.g. "3" on the way to "32"
          // (with min=6) doesn't abruptly jump to the min bound mid-entry.
          const withinMin = min === undefined || parsed >= min;
          const withinMax = max === undefined || parsed <= max;
          if (withinMin && withinMax) {
            const quantized = quantizeNumber(parsed, integer, precision);
            if (quantized !== quantizeNumber(value, integer, precision)) {
              ensureTypingBatch();
              onChange(quantized);
            }
          }
        }}
        onBlur={() => {
          setIsFocused(false);
          if (canceledEditRef.current) {
            canceledEditRef.current = false;
            cancelTypingBatch();
            return;
          }
          const parsed = parseNumericDraft(draft);
          if (parsed !== null) {
            commitNumericValue(parsed);
          }
          endTypingBatch();
        }}
        onKeyDown={(e) => {
          if (
            (e.ctrlKey || e.metaKey) &&
            !e.altKey &&
            (e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'y')
          ) {
            // Let App.tsx global undo/redo run cleanly without stale draft text remaining focused
            canceledEditRef.current = true;
            typingBatchOpenRef.current = false;
            setIsFocused(false);
            e.currentTarget.blur();
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            const parsed = parseNumericDraft(draft);
            if (parsed !== null) {
              const committed = commitNumericValue(parsed);
              setDraft(formatNumericDisplay(committed, integer, precision));
            }
            endTypingBatch();
            e.currentTarget.blur();
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            canceledEditRef.current = true;
            if (typingBatchOpenRef.current) {
              cancelTypingBatch();
            } else if (preEditValueRef.current !== value) {
              onChange(preEditValueRef.current);
            }
            setDraft(
              formatNumericDisplay(preEditValueRef.current, integer, precision)
            );
            e.currentTarget.blur();
            return;
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = parseNumericDraft(draft) ?? value;
            const dir = e.key === 'ArrowUp' ? 1 : -1;
            const mult = getScrubModifierMultiplier({
              shiftKey: e.shiftKey,
              altKey: e.altKey,
            });
            const delta = dir * step * mult;
            const committed = commitNumericValue(base + delta);
            setDraft(formatNumericDisplay(committed, integer, precision));
          }
        }}
        className={`min-w-0 ${className} ${
          disabled
            ? 'cursor-not-allowed'
            : isFocused
              ? 'cursor-text'
              : 'cursor-ew-resize'
        } ${
          standaloneScrubbing
            ? 'border-blue-500 bg-blue-950/35 text-blue-200'
            : scrubbing
              ? 'text-blue-200'
              : ''
        }`}
      />
    );
  }
);

export type ScrubNumberFieldLayout = 'inline' | 'stacked-box' | 'row' | 'stacked';

export interface ScrubNumberFieldProps extends ScrubNumberBaseProps {
  label: React.ReactNode;
  layout?: ScrubNumberFieldLayout;
  containerClassName?: string;
  labelClassName?: string;
  inputClassName?: string;
}

/**
 * Labeled numeric field where horizontal click-and-drag scrubbing works on BOTH
 * the label text AND the numeric input itself.
 */
export const ScrubNumberField: React.FC<ScrubNumberFieldProps> = React.memo(
  ({
    label,
    layout = 'inline',
    containerClassName,
    labelClassName,
    inputClassName,
    value,
    onChange,
    min,
    max,
    step = 1,
    dragSpeed,
    integer = false,
    precision = 2,
    disabled = false,
    title,
    ariaLabel,
    'data-testid': dataTestId,
  }) => {
    const { t } = useI18n();
    const inputRef = useRef<HTMLInputElement | null>(null);
    const [childScrubbing, setChildScrubbing] = useState(false);

    const effectiveDragSpeed =
      dragSpeed ?? resolveDefaultDragSpeed(step, integer);

    const { isScrubbing: labelScrubbing, startPointerGesture } = useNumberScrub({
      value,
      onChange,
      min,
      max,
      step,
      dragSpeed: effectiveDragSpeed,
      integer,
      precision,
      disabled,
      inputRef,
    });

    const scrubbing = labelScrubbing || childScrubbing;
    const tooltip = title ?? t('inspector.scrubHintTooltip');

    const handleLabelPointerDown = (e: React.PointerEvent<HTMLElement>) => {
      startPointerGesture(e, { allowWhenFocused: true });
    };

    if (layout === 'inline') {
      return (
        <label
          className={
            containerClassName ??
            `flex items-center bg-zinc-900 border rounded px-1.5 py-1 gap-1.5 focus-within:border-blue-500 transition-colors ${
              scrubbing
                ? 'border-blue-500 bg-blue-950/35'
                : 'border-zinc-700/80 hover:border-zinc-600'
            }`
          }
        >
          <span
            onPointerDown={handleLabelPointerDown}
            title={disabled ? undefined : tooltip}
            className={
              labelClassName ??
              `text-[10px] font-medium shrink-0 select-none ${
                disabled
                  ? 'text-zinc-500 cursor-not-allowed'
                  : scrubbing
                    ? 'text-blue-300 cursor-ew-resize'
                    : 'text-zinc-400 hover:text-zinc-200 cursor-ew-resize'
              }`
            }
          >
            {label}
          </span>
          <ScrubNumberInput
            inputRef={inputRef}
            value={value}
            onChange={onChange}
            min={min}
            max={max}
            step={step}
            dragSpeed={effectiveDragSpeed}
            integer={integer}
            precision={precision}
            disabled={disabled}
            title={tooltip}
            ariaLabel={ariaLabel}
            data-testid={dataTestId}
            externalScrubbing={scrubbing}
            onScrubStateChange={setChildScrubbing}
            className={
              inputClassName ??
              'w-full bg-transparent text-right text-xs text-zinc-100 font-mono focus:outline-none disabled:opacity-40'
            }
          />
        </label>
      );
    }

    if (layout === 'stacked-box') {
      return (
        <label
          className={
            containerClassName ??
            `flex flex-col bg-zinc-900 border rounded px-1.5 py-0.5 focus-within:border-blue-500 transition-colors ${
              scrubbing
                ? 'border-blue-500 bg-blue-950/35'
                : 'border-zinc-700/80 hover:border-zinc-600'
            }`
          }
        >
          <span
            onPointerDown={handleLabelPointerDown}
            title={disabled ? undefined : tooltip}
            className={
              labelClassName ??
              `text-[9px] uppercase select-none ${
                disabled
                  ? 'text-zinc-600 cursor-not-allowed'
                  : scrubbing
                    ? 'text-blue-300 cursor-ew-resize'
                    : 'text-zinc-500 hover:text-zinc-300 cursor-ew-resize'
              }`
            }
          >
            {label}
          </span>
          <ScrubNumberInput
            inputRef={inputRef}
            value={value}
            onChange={onChange}
            min={min}
            max={max}
            step={step}
            dragSpeed={effectiveDragSpeed}
            integer={integer}
            precision={precision}
            disabled={disabled}
            title={tooltip}
            ariaLabel={ariaLabel}
            data-testid={dataTestId}
            externalScrubbing={scrubbing}
            onScrubStateChange={setChildScrubbing}
            className={
              inputClassName ??
              'w-full bg-transparent text-xs text-zinc-100 font-mono focus:outline-none disabled:opacity-40'
            }
          />
        </label>
      );
    }

    if (layout === 'row') {
      return (
        <label
          className={
            containerClassName ?? 'flex items-center justify-between gap-2'
          }
        >
          <span
            onPointerDown={handleLabelPointerDown}
            title={disabled ? undefined : tooltip}
            className={
              labelClassName ??
              `text-[11px] select-none ${
                disabled
                  ? 'text-zinc-500 cursor-not-allowed'
                  : scrubbing
                    ? 'text-blue-300 cursor-ew-resize'
                    : 'text-zinc-400 hover:text-zinc-200 cursor-ew-resize'
              }`
            }
          >
            {label}
          </span>
          <ScrubNumberInput
            inputRef={inputRef}
            value={value}
            onChange={onChange}
            min={min}
            max={max}
            step={step}
            dragSpeed={effectiveDragSpeed}
            integer={integer}
            precision={precision}
            disabled={disabled}
            title={tooltip}
            ariaLabel={ariaLabel}
            data-testid={dataTestId}
            externalScrubbing={scrubbing}
            onScrubStateChange={setChildScrubbing}
            className={`${
              inputClassName ??
              'w-20 bg-zinc-900 border rounded px-2 py-0.5 text-right font-mono text-xs text-zinc-100 focus:outline-none focus:border-blue-500'
            } ${scrubbing ? 'border-blue-500 bg-blue-950/35' : 'border-zinc-700 hover:border-zinc-600'}`}
          />
        </label>
      );
    }

    // layout === 'stacked'
    return (
      <label className={containerClassName ?? 'space-y-1'}>
        <span
          onPointerDown={handleLabelPointerDown}
          title={disabled ? undefined : tooltip}
          className={
            labelClassName ??
            `block text-[11px] select-none ${
              disabled
                ? 'text-zinc-500 cursor-not-allowed'
                : scrubbing
                  ? 'text-blue-300 cursor-ew-resize'
                  : 'text-zinc-400 hover:text-zinc-200 cursor-ew-resize'
            }`
          }
        >
          {label}
        </span>
        <ScrubNumberInput
          inputRef={inputRef}
          value={value}
          onChange={onChange}
          min={min}
          max={max}
          step={step}
          dragSpeed={effectiveDragSpeed}
          integer={integer}
          precision={precision}
          disabled={disabled}
          title={tooltip}
          ariaLabel={ariaLabel}
          data-testid={dataTestId}
          externalScrubbing={scrubbing}
          onScrubStateChange={setChildScrubbing}
          className={`${
            inputClassName ??
            'w-full bg-zinc-900 border rounded px-2 py-1 font-mono text-xs text-zinc-100 focus:outline-none focus:border-blue-500'
          } ${scrubbing ? 'border-blue-500 bg-blue-950/35' : 'border-zinc-700 hover:border-zinc-600'}`}
        />
      </label>
    );
  }
);
