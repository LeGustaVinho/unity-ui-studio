import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  computeCanvasMetrics,
  expandNodeTreeWithPrefabs,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import {
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import {
  NodeRenderer,
  PlayRuntimeState,
} from '../../components/canvas/NodeRenderer';
import { ResizeHandleBar } from '../../components/layout/ResizeHandleBar';
import { rgbaToCss } from '../../utils/color';
import { measureBrowserText } from '../../utils/textMeasure';
import {
  ArrowLeft,
  Copy,
  CornerDownLeft,
  FolderKanban,
  Layers,
  Pencil,
  RotateCcw,
  RotateCw,
  Smartphone,
  Sparkles,
  SquareStack,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import { computePlayFitScale } from '../../utils/viewportNavigation';
import {
  ContextMenuEntry,
  openContextMenuFromEvent,
} from '../../store/useContextMenuStore';

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export const PrototypePlayer: React.FC = () => {
  const { t } = useI18n();
  const project = useStudioStore((s) => s.project);
  const activeFeatureId = useStudioStore((s) => s.activeFeatureId);
  const playPanelWidth = useStudioStore((s) => s.playPanelWidth);
  const setPlayPanelWidth = useStudioStore((s) => s.setPlayPanelWidth);
  const setMode = useStudioStore((s) => s.setMode);
  const selectScreen = useStudioStore((s) => s.selectScreen);
  const flipActiveDeviceOrientation = useStudioStore(
    (s) => s.flipActiveDeviceOrientation
  );
  const playStartTarget = useStudioStore((s) => s.playStartTarget);
  const clearPlayStartTarget = useStudioStore((s) => s.clearPlayStartTarget);
  const showToast = useStudioStore((s) => s.showToast);

  const [featureId, setFeatureId] = useState<string>(
    activeFeatureId ?? project.featureOrder[0] ?? ''
  );

  const feature =
    project.features[featureId] ?? Object.values(project.features)[0];
  const initialScreenId =
    feature?.entryScreenId ??
    feature?.screenIds.find((id) => project.screens[id]?.kind === 'screen') ??
    Object.values(project.screens).find((s) => s.kind === 'screen')?.id ??
    Object.keys(project.screens)[0] ??
    null;

  const [currentScreenId, setCurrentScreenId] = useState<string | null>(
    initialScreenId
  );
  const [screenHistory, setScreenHistory] = useState<
    Array<{ screenId: string; alternativeId: string | null }>
  >([]);
  const [popupStack, setPopupStack] = useState<string[]>([]);
  /** Active alternative/state override per screenId during Play testing */
  const [activeAltByScreen, setActiveAltByScreen] = useState<
    Record<string, string | null>
  >({});

  // Interactive widget states
  const [toggles, setToggles] = useState<Record<string, boolean>>({});
  const [sliders, setSliders] = useState<Record<string, number>>({});
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [dropdowns, setDropdowns] = useState<Record<string, number>>({});
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const [scrollOffsets, setScrollOffsets] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [pressedNodeId, setPressedNodeId] = useState<string | null>(null);
  const [eventLog, setEventLog] = useState<string[]>(() => [
    t('play.log.started'),
  ]);

  useEffect(() => {
    if (playStartTarget && project.screens[playStartTarget.screenId]) return;
    const hasValidScreen = Boolean(
      currentScreenId && project.screens[currentScreenId]
    );
    const hasValidFeature = Boolean(featureId && project.features[featureId]);
    if (hasValidScreen && hasValidFeature) return;

    const nextFeatureId =
      (activeFeatureId && project.features[activeFeatureId]
        ? activeFeatureId
        : null) ??
      project.featureOrder.find((id) => Boolean(project.features[id])) ??
      Object.keys(project.features)[0] ??
      '';
    const nextFeature = project.features[nextFeatureId];
    const nextStartScreenId =
      (nextFeature?.entryScreenId && project.screens[nextFeature.entryScreenId]
        ? nextFeature.entryScreenId
        : null) ??
      nextFeature?.screenIds.find(
        (id) => project.screens[id]?.kind === 'screen'
      ) ??
      Object.values(project.screens).find((s) => s.kind === 'screen')?.id ??
      Object.keys(project.screens)[0] ??
      null;

    setFeatureId(nextFeatureId);
    setCurrentScreenId(nextStartScreenId);
    setScreenHistory([]);
    setPopupStack([]);
    setActiveAltByScreen({});
    setToggles({});
    setSliders({});
    setInputs({});
    setDropdowns({});
    setOpenDropdownId(null);
    setScrollOffsets({});
    setHoveredNodeId(null);
    setPressedNodeId(null);
  }, [
    project.id,
    project.features,
    project.featureOrder,
    project.screens,
    activeFeatureId,
    featureId,
    currentScreenId,
    playStartTarget,
  ]);

  useEffect(() => {
    if (!playStartTarget) return;
    const targetScreen = project.screens[playStartTarget.screenId];
    if (targetScreen) {
      setFeatureId(targetScreen.featureId);
      const validAltId =
        playStartTarget.alternativeId &&
        targetScreen.alternatives?.[playStartTarget.alternativeId]
          ? playStartTarget.alternativeId
          : null;
      setScreenHistory([]);
      setToggles({});
      setSliders({});
      setInputs({});
      setDropdowns({});
      setOpenDropdownId(null);
      setScrollOffsets({});
      if (targetScreen.kind === 'popup') {
        const ownerFeat = project.features[targetScreen.featureId];
        const previewBackdropId =
          targetScreen.popupOptions?.previewBackdropScreenId;
        const backdropId =
          previewBackdropId && project.screens[previewBackdropId]
            ? previewBackdropId
            : ownerFeat?.entryScreenId ??
              ownerFeat?.screenIds.find(
                (id) => project.screens[id]?.kind === 'screen'
              ) ??
              Object.values(project.screens).find((s) => s.kind === 'screen')
                ?.id ??
              null;
        setCurrentScreenId(backdropId);
        setPopupStack([targetScreen.id]);
        setActiveAltByScreen({ [targetScreen.id]: validAltId });
      } else {
        setCurrentScreenId(targetScreen.id);
        setPopupStack([]);
        setActiveAltByScreen({ [targetScreen.id]: validAltId });
      }
      setEventLog([
        t('play.log.reset', { target: targetScreen.name }),
      ]);
    }
    clearPlayStartTarget();
  }, [playStartTarget, project.screens, project.features, clearPlayStartTarget, t]);

  const activePreset =
    project.devicePresets.find((p) => p.id === project.activeDevicePresetId) ??
    project.devicePresets[0];

  const metrics = useMemo(
    () =>
      computeCanvasMetrics(
        project.canvasConfig,
        { x: activePreset.width, y: activePreset.height },
        activePreset.dpi
      ),
    [project.canvasConfig, activePreset]
  );

  const pushLog = (msg: string) =>
    setEventLog((prev) => [msg, ...prev.slice(0, 14)]);

  const handleReset = (nextFeatureId = featureId) => {
    const f = project.features[nextFeatureId];
    const start =
      f?.entryScreenId ??
      f?.screenIds.find((id) => project.screens[id]?.kind === 'screen') ??
      Object.keys(project.screens)[0] ??
      null;
    setCurrentScreenId(start);
    setScreenHistory([]);
    setPopupStack([]);
    setActiveAltByScreen({});
    setToggles({});
    setSliders({});
    setInputs({});
    setDropdowns({});
    setOpenDropdownId(null);
    setScrollOffsets({});
    pushLog(
      t('play.log.reset', {
        target: start
          ? (project.screens[start]?.name ?? t('common.none'))
          : t('common.none'),
      })
    );
  };

  const makePlayStateForScreen = (
    ownerScreenId: string,
    ownerAltId: string | null,
    expandedNodes: Record<string, import('@unity-ui-studio/schema').UINode>
  ): PlayRuntimeState => ({
    toggles,
    sliders,
    inputs,
    dropdowns,
    openDropdownId,
    scrollOffsets,
    hoveredNodeId,
    pressedNodeId,
    setHoveredNodeId,
    setPressedNodeId,
    onButtonClick: (btnNodeId) => {
      const transitions = Object.values(project.transitions);
      const exactTr = transitions.find(
        (trItem) =>
          trItem.sourceScreenId === ownerScreenId &&
          (trItem.sourceAlternativeId || null) === ownerAltId &&
          trItem.sourceButtonNodeId === btnNodeId
      );
      const tr =
        exactTr ??
        (ownerAltId !== null
          ? transitions.find(
              (trItem) =>
                trItem.sourceScreenId === ownerScreenId &&
                (trItem.sourceAlternativeId || null) === null &&
                trItem.sourceButtonNodeId === btnNodeId
            )
          : undefined);
      if (!tr) {
        pushLog(t('play.log.clickedUnbound', { node: btnNodeId }));
        return;
      }

      if (tr.action === 'openScreen' && tr.targetScreenId) {
        const dest = project.screens[tr.targetScreenId];
        if (!dest) return;
        const validTargetAltId =
          tr.targetAlternativeId && dest.alternatives?.[tr.targetAlternativeId]
            ? tr.targetAlternativeId
            : null;
        const currentAlt = currentScreenId
          ? (activeAltByScreen[currentScreenId] ?? null)
          : null;
        if (
          currentScreenId &&
          (currentScreenId !== dest.id || currentAlt !== validTargetAltId)
        ) {
          setScreenHistory((h) => [
            ...h,
            { screenId: currentScreenId, alternativeId: currentAlt },
          ]);
        }
        setCurrentScreenId(dest.id);
        setActiveAltByScreen((prev) => ({
          ...prev,
          [dest.id]: validTargetAltId,
        }));
        setPopupStack([]);
        const targetAlt = validTargetAltId
          ? dest.alternatives?.[validTargetAltId]
          : null;
        pushLog(
          targetAlt
            ? t('play.log.openScreenVariant', {
                name: dest.name,
                variant: targetAlt.name,
              })
            : t('play.log.openScreen', { name: dest.name })
        );
      } else if (tr.action === 'openPopup' && tr.targetScreenId) {
        const dest = project.screens[tr.targetScreenId];
        if (!dest) return;
        const validTargetAltId =
          tr.targetAlternativeId && dest.alternatives?.[tr.targetAlternativeId]
            ? tr.targetAlternativeId
            : null;
        setActiveAltByScreen((prev) => ({
          ...prev,
          [dest.id]: validTargetAltId,
        }));
        setPopupStack((stack) =>
          stack.includes(dest.id) ? stack : [...stack, dest.id]
        );
        const targetAlt = validTargetAltId
          ? dest.alternatives?.[validTargetAltId]
          : null;
        pushLog(
          targetAlt
            ? t('play.log.openPopupVariant', {
                name: dest.name,
                variant: targetAlt.name,
              })
            : t('play.log.openPopup', { name: dest.name })
        );
      } else if (tr.action === 'closePopup') {
        if (popupStack.length > 0) {
          const closedId = popupStack[popupStack.length - 1];
          setPopupStack((stack) => stack.slice(0, -1));
          pushLog(
            t('play.log.closePopup', {
              name: project.screens[closedId]?.name ?? closedId,
            })
          );
        }
      } else if (tr.action === 'goBack') {
        if (popupStack.length > 0) {
          setPopupStack((s) => s.slice(0, -1));
          pushLog(t('play.log.backClosedPopup'));
        } else if (screenHistory.length > 0) {
          const prevEntry = screenHistory[screenHistory.length - 1];
          setScreenHistory((h) => h.slice(0, -1));
          setCurrentScreenId(prevEntry.screenId);
          setActiveAltByScreen((prev) => ({
            ...prev,
            [prevEntry.screenId]: prevEntry.alternativeId,
          }));
          const prevScreen = project.screens[prevEntry.screenId];
          const prevAlt =
            prevScreen && prevEntry.alternativeId
              ? prevScreen.alternatives?.[prevEntry.alternativeId]
              : null;
          pushLog(
            prevAlt
              ? t('play.log.backToScreenVariant', {
                  name: prevScreen?.name ?? prevEntry.screenId,
                  variant: prevAlt.name,
                })
              : t('play.log.backToScreen', {
                  name: prevScreen?.name ?? prevEntry.screenId,
                })
          );
        }
      }
    },
    onToggleChange: (id, val) => {
      const clickedNode = expandedNodes[id];
      const clickedToggle = clickedNode?.components.find(
        (c) => c.type === 'Toggle' && c.enabled
      );
      const groupNodeId =
        clickedToggle && clickedToggle.type === 'Toggle'
          ? clickedToggle.toggleGroupNodeId
          : null;

      setToggles((prev) => {
        const next = { ...prev };
        if (groupNodeId) {
          const groupNode = expandedNodes[groupNodeId];
          const groupComp = groupNode?.components.find(
            (c) => c.type === 'ToggleGroup' && c.enabled
          );
          const allowSwitchOff =
            groupComp && groupComp.type === 'ToggleGroup'
              ? groupComp.allowSwitchOff
              : false;
          if (!val && !allowSwitchOff) {
            return prev; // Unity ToggleGroup keeps at least one toggle active
          }
          if (val) {
            for (const other of Object.values(expandedNodes)) {
              if (other.id === id) continue;
              const ot = other.components.find(
                (c) => c.type === 'Toggle' && c.enabled
              );
              if (
                ot &&
                ot.type === 'Toggle' &&
                ot.toggleGroupNodeId === groupNodeId
              ) {
                next[other.id] = false;
              }
            }
          }
        }
        next[id] = val;
        return next;
      });
      pushLog(
        t('play.log.toggle', {
          name: clickedNode?.name ?? id,
          value: String(val),
        })
      );
    },
    onSliderChange: (id, val) => {
      setSliders((prev) => ({ ...prev, [id]: val }));
    },
    onInputChange: (id, text) => {
      setInputs((prev) => ({ ...prev, [id]: text }));
    },
    onDropdownChange: (id, idx) => {
      setDropdowns((prev) => ({ ...prev, [id]: idx }));
      pushLog(
        t('play.log.dropdown', {
          name: expandedNodes[id]?.name ?? id,
          index: idx,
        })
      );
    },
    onToggleDropdownOpen: (id) => {
      setOpenDropdownId(id);
    },
    onScrollChange: (id, dx, dy) => {
      setScrollOffsets((prev) => {
        const cur = prev[id] ?? { x: 0, y: 0 };
        return {
          ...prev,
          [id]: {
            x: Math.min(0, cur.x + dx),
            y: Math.min(0, Math.max(-1600, cur.y + dy)),
          },
        };
      });
    },
  });

  const renderLayer = (screenId: string) => {
    const sc = project.screens[screenId];
    const currentAltId =
      activeAltByScreen[screenId] &&
      sc?.alternatives?.[activeAltByScreen[screenId]!]
        ? activeAltByScreen[screenId]!
        : null;
    const view = getScreenVariantView(sc, currentAltId);
    if (!sc || !view) return null;
    const exp = expandNodeTreeWithPrefabs(
      view.rootNodeId,
      view.nodes,
      project.prefabs
    );
    const lay = resolveTreeLayout(
      view.rootNodeId,
      exp.nodes,
      {
        x: metrics.canvasWidth,
        y: metrics.canvasHeight,
      },
      {
        sprites: project.assets.sprites,
        fonts: project.assets.fonts,
        tmpStyles: project.assets.tmpStyles,
        referencePixelsPerUnit: metrics.referencePixelsPerUnit,
        measureText: measureBrowserText,
      }
    );
    return (
      <NodeRenderer
        nodeId={view.rootNodeId}
        nodes={exp.nodes}
        layout={lay}
        sprites={project.assets.sprites}
        fonts={project.assets.fonts}
        tmpStyles={project.assets.tmpStyles}
        referencePixelsPerUnit={metrics.referencePixelsPerUnit}
        interactive
        showSpecialFxPlaceholders={false}
        playState={makePlayStateForScreen(sc.id, currentAltId, exp.nodes)}
      />
    );
  };

  const renderAltSelector = (screenId: string) => {
    const sc = project.screens[screenId];
    if (!sc) return null;
    const order = sc.alternativeOrder ?? Object.keys(sc.alternatives ?? {});
    const alts = order
      .map((id) => sc.alternatives?.[id])
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    if (alts.length === 0) return null;

    return (
      <select
        value={activeAltByScreen[screenId] ?? ''}
        onChange={(e) => {
          const val = e.target.value || null;
          setActiveAltByScreen((prev) => ({ ...prev, [screenId]: val }));
          const altName = val
            ? (sc.alternatives?.[val]?.name ?? t('common.default'))
            : t('common.default');
          pushLog(
            t('play.log.switchedVariant', {
              screen: sc.name,
              variant: altName,
            })
          );
        }}
        className="mt-1.5 w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-[11px] text-zinc-200"
      >
        <option value="">{t('common.default')}</option>
        {alts.map((a) => (
          <option key={a.id} value={a.id}>
            [{a.kind === 'state' ? t('common.state') : t('common.visual')}]{' '}
            {a.name}
          </option>
        ))}
      </select>
    );
  };

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(
    { width: 0, height: 0 }
  );

  useIsomorphicLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      setStageSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height }
      );
    };

    const readRectSize = () => {
      const rect = el.getBoundingClientRect();
      updateSize(rect.width, rect.height);
    };

    readRectSize();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        updateSize(entry.contentRect.width, entry.contentRect.height);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', readRectSize);
    return () => window.removeEventListener('resize', readRectSize);
  }, []);

  const fitScale = computePlayFitScale({
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
    canvasWidth: metrics.canvasWidth,
    canvasHeight: metrics.canvasHeight,
  });

  const currentScreen = currentScreenId
    ? project.screens[currentScreenId]
    : null;

  const buildVariantSubmenuItems = (screenId: string): ContextMenuEntry[] => {
    const sc = project.screens[screenId];
    if (!sc) return [];
    const order = sc.alternativeOrder ?? Object.keys(sc.alternatives ?? {});
    const alts = order
      .map((id) => sc.alternatives?.[id])
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
    if (alts.length === 0) return [];
    const curAlt = activeAltByScreen[screenId] ?? null;
    const setAlt = (val: string | null) => {
      setActiveAltByScreen((prev) => ({ ...prev, [screenId]: val }));
      const altName = val
        ? (sc.alternatives?.[val]?.name ?? t('common.default'))
        : t('common.default');
      pushLog(
        t('play.log.switchedVariant', {
          screen: sc.name,
          variant: altName,
        })
      );
    };
    return [
      {
        type: 'item',
        id: `var-default-${screenId}`,
        label: t('common.default'),
        checked: curAlt === null,
        onSelect: () => setAlt(null),
      },
      ...alts.map<ContextMenuEntry>((a) => ({
        type: 'item',
        id: `var-${a.id}`,
        label: a.name,
        checked: curAlt === a.id,
        onSelect: () => setAlt(a.id),
      })),
    ];
  };

  const handleGoBackAction = () => {
    if (popupStack.length > 0) {
      setPopupStack((s) => s.slice(0, -1));
      pushLog(t('play.log.backClosedPopup'));
    } else if (screenHistory.length > 0) {
      const prevEntry = screenHistory[screenHistory.length - 1];
      setScreenHistory((h) => h.slice(0, -1));
      setCurrentScreenId(prevEntry.screenId);
      setActiveAltByScreen((prev) => ({
        ...prev,
        [prevEntry.screenId]: prevEntry.alternativeId,
      }));
      const prevScreen = project.screens[prevEntry.screenId];
      const prevAlt =
        prevScreen && prevEntry.alternativeId
          ? prevScreen.alternatives?.[prevEntry.alternativeId]
          : null;
      pushLog(
        prevAlt
          ? t('play.log.backToScreenVariant', {
              name: prevScreen?.name ?? prevEntry.screenId,
              variant: prevAlt.name,
            })
          : t('play.log.backToScreen', {
              name: prevScreen?.name ?? prevEntry.screenId,
            })
      );
    }
  };

  const handleStageContextMenu = (e: React.MouseEvent) => {
    const topScreenId =
      popupStack.length > 0
        ? popupStack[popupStack.length - 1]
        : currentScreenId;
    const variantItems = topScreenId
      ? buildVariantSubmenuItems(topScreenId)
      : [];
    const featureItems: ContextMenuEntry[] = project.featureOrder
      .map((fid) => project.features[fid])
      .filter((f): f is NonNullable<typeof f> => Boolean(f))
      .map((f) => ({
        type: 'item',
        id: `feat-${f.id}`,
        label: f.name,
        checked: f.id === featureId,
        onSelect: () => {
          setFeatureId(f.id);
          handleReset(f.id);
        },
      }));

    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'restart',
        label: t('contextMenu.restartPrototype'),
        icon: <RotateCcw className="w-3.5 h-3.5" />,
        onSelect: () => handleReset(),
      },
      {
        type: 'item',
        id: 'go-back',
        label: t('contextMenu.goBack'),
        icon: <CornerDownLeft className="w-3.5 h-3.5" />,
        disabled: popupStack.length === 0 && screenHistory.length === 0,
        onSelect: handleGoBackAction,
      },
      {
        type: 'item',
        id: 'close-top-popup',
        label: t('contextMenu.closeTopPopup'),
        icon: <XCircle className="w-3.5 h-3.5" />,
        hidden: popupStack.length === 0,
        onSelect: () => {
          const closedId = popupStack[popupStack.length - 1];
          setPopupStack((s) => s.slice(0, -1));
          if (closedId) {
            pushLog(
              t('play.log.closePopup', {
                name: project.screens[closedId]?.name ?? closedId,
              })
            );
          }
        },
      },
      { type: 'separator', id: 'sep-play-1' },
      {
        type: 'item',
        id: 'edit-current-design',
        label: t('contextMenu.editCurrentScreen'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        disabled: !topScreenId,
        onSelect: () => {
          if (!topScreenId) return;
          selectScreen(topScreenId, activeAltByScreen[topScreenId] ?? null);
          setMode('design');
        },
      },
      ...(variantItems.length > 0
        ? [
            {
              type: 'submenu' as const,
              id: 'switch-variant',
              label: t('contextMenu.switchVariant'),
              icon: <Sparkles className="w-3.5 h-3.5" />,
              items: variantItems,
            },
          ]
        : []),
      { type: 'separator', id: 'sep-play-2' },
      {
        type: 'item',
        id: 'rotate-device',
        label: t('topBar.rotateOrientationTooltip'),
        icon: <RotateCw className="w-3.5 h-3.5" />,
        onSelect: flipActiveDeviceOrientation,
      },
      ...(featureItems.length > 1
        ? [
            {
              type: 'submenu' as const,
              id: 'switch-feature',
              label: t('contextMenu.switchFeature'),
              icon: <FolderKanban className="w-3.5 h-3.5" />,
              items: featureItems,
            },
          ]
        : []),
    ];
    openContextMenuFromEvent(e, items);
  };

  const handleStackCardContextMenu = (
    e: React.MouseEvent,
    screenId: string,
    isPopup: boolean
  ) => {
    const variantItems = buildVariantSubmenuItems(screenId);
    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'edit-stack-design',
        label: t('contextMenu.openInDesign'),
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          selectScreen(screenId, activeAltByScreen[screenId] ?? null);
          setMode('design');
        },
      },
      ...(variantItems.length > 0
        ? [
            {
              type: 'submenu' as const,
              id: 'stack-variant',
              label: t('contextMenu.switchVariant'),
              icon: <Sparkles className="w-3.5 h-3.5" />,
              items: variantItems,
            },
          ]
        : []),
      ...(isPopup
        ? [
            { type: 'separator' as const, id: 'sep-stack-pop' },
            {
              type: 'item' as const,
              id: 'close-popup-card',
              label: t('contextMenu.closePopup'),
              icon: <XCircle className="w-3.5 h-3.5" />,
              onSelect: () => {
                setPopupStack((s) => s.filter((id) => id !== screenId));
                pushLog(
                  t('play.log.closePopup', {
                    name: project.screens[screenId]?.name ?? screenId,
                  })
                );
              },
            },
          ]
        : []),
    ];
    openContextMenuFromEvent(e, items);
  };

  const handleLogContextMenu = (e: React.MouseEvent) => {
    openContextMenuFromEvent(e, [
      {
        type: 'item',
        id: 'copy-log',
        label: t('contextMenu.copyLog'),
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: eventLog.length === 0,
        onSelect: () => {
          void copyTextToClipboard(eventLog.join('\n'));
          showToast(t('contextMenu.toastCopied'));
        },
      },
      {
        type: 'item',
        id: 'clear-log',
        label: t('contextMenu.clearLog'),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        disabled: eventLog.length === 0,
        onSelect: () => setEventLog([]),
      },
    ]);
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden bg-[#101116]">
      {/* Main Interactive Device Stage */}
      <div
        ref={stageRef}
        data-testid="play-device-stage"
        onContextMenu={handleStageContextMenu}
        className="flex-1 min-w-0 min-h-0 flex items-center justify-center overflow-hidden bg-[#101116]"
      >
        <div
          data-testid="play-device-canvas"
          className="relative shrink-0 overflow-hidden bg-black ring-1 ring-zinc-700/70 shadow-[0_0_60px_rgba(0,0,0,0.7)]"
          style={{
            width: metrics.canvasWidth * fitScale,
            height: metrics.canvasHeight * fitScale,
          }}
        >
          <div
            style={{
              width: metrics.canvasWidth,
              height: metrics.canvasHeight,
              transform: `scale(${fitScale})`,
              transformOrigin: 'top left',
              position: 'relative',
            }}
          >
            {/* Layer 1: Exclusive Active Full-Screen (100% Canvas) */}
            {currentScreenId && (
              <div className="absolute inset-0">
                {renderLayer(currentScreenId)}
              </div>
            )}

            {/* Layer 2: Stacked Popups (Above Screen, NOT 100% Canvas) */}
            {popupStack.map((popId) => {
              const pop = project.screens[popId];
              const popView = getScreenVariantView(
                pop,
                activeAltByScreen[popId]
              );
              if (!pop || !popView) return null;
              return (
                <div key={popId} className="absolute inset-0">
                  {/* Backdrop Dim */}
                  <div
                    onClick={() => {
                      if (popView.popupOptions?.closeOnBackdropClick) {
                        setPopupStack((s) => s.filter((id) => id !== popId));
                        pushLog(
                          t('play.log.backdropClosedPopup', {
                            name: pop.name,
                          })
                        );
                      }
                    }}
                    className="absolute inset-0"
                    style={{
                      backgroundColor: rgbaToCss(
                        popView.popupOptions?.backdropColor ?? {
                          r: 0,
                          g: 0,
                          b: 0,
                          a: 0.65,
                        }
                      ),
                    }}
                  />
                  {renderLayer(popId)}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <ResizeHandleBar
        side="right"
        width={playPanelWidth}
        minWidth={240}
        maxWidth={480}
        onResize={setPlayPanelWidth}
        onResetWidth={() => setPlayPanelWidth(312)}
      />

      {/* Right Runtime State Inspector */}
      <aside
        style={{ width: `${playPanelWidth}px` }}
        className="bg-[#1c1d23] p-4 flex flex-col gap-4 text-xs overflow-y-auto shrink-0"
      >
        {/* Play Mode Controls */}
        <div
          data-testid="play-sidebar-controls"
          className="space-y-2 pb-3 border-b border-zinc-800/80"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
              {t('play.modeBadge')}
            </span>
          </div>
          <select
            value={featureId}
            onChange={(e) => {
              setFeatureId(e.target.value);
              handleReset(e.target.value);
            }}
            className="w-full bg-zinc-950 border border-zinc-700 rounded-md px-2 py-1.5 text-xs text-zinc-100"
          >
            {project.featureOrder.map((fid) => {
              const f = project.features[fid];
              return f ? (
                <option key={fid} value={fid}>
                  {t('flow.featureOption', { name: f.name })}
                </option>
              ) : null;
            })}
          </select>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleReset()}
              title={t('common.reset')}
              className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer min-w-0"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t('common.reset')}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('design')}
              title={t('play.backToDesign')}
              className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer min-w-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t('play.backToDesign')}</span>
            </button>
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase text-zinc-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5" /> {t('play.activeStack')}
          </div>
          {currentScreen && (
            <div
              onContextMenu={(e) =>
                handleStackCardContextMenu(e, currentScreen.id, false)
              }
              className="p-2.5 rounded-lg bg-zinc-900 border border-blue-500/40"
            >
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] text-blue-300 uppercase font-semibold">
                    {t('play.screenFullLabel')}
                  </div>
                  <div className="font-semibold text-zinc-100 truncate">
                    {currentScreen.name}
                  </div>
                </div>
              </div>
              {renderAltSelector(currentScreen.id)}
            </div>
          )}

          {popupStack.map((pid, idx) => (
            <div
              key={pid}
              onContextMenu={(e) => handleStackCardContextMenu(e, pid, true)}
              className="p-2.5 rounded-lg bg-zinc-900 border border-amber-500/40"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <SquareStack className="w-4 h-4 text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[10px] text-amber-300 uppercase font-semibold">
                      {t('play.popupLayer', { index: idx + 1 })}
                    </div>
                    <div className="font-semibold text-zinc-100 truncate">
                      {project.screens[pid]?.name}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() =>
                    setPopupStack((s) => s.filter((id) => id !== pid))
                  }
                  className="text-[10px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  {t('common.close')}
                </button>
              </div>
              {renderAltSelector(pid)}
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase text-zinc-400">
            {t('play.canvasScalerRuntime')}
          </div>
          <div className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 font-mono text-[11px] space-y-1 text-zinc-300">
            <div>
              {t('play.device', {
                width: activePreset.width,
                height: activePreset.height,
              })}
            </div>
            <div>
              {t('play.canvas', {
                width: Math.round(metrics.canvasWidth),
                height: Math.round(metrics.canvasHeight),
              })}
            </div>
            <div>
              {t('play.scaleFactor', {
                value: metrics.scaleFactor.toFixed(4),
              })}
            </div>
            <div>
              {t('play.mode', { mode: project.canvasConfig.screenMatchMode })}
            </div>
          </div>
        </div>

        <div className="flex-1 flex flex-col min-h-0 space-y-1.5">
          <div className="text-[11px] font-semibold uppercase text-zinc-400">
            {t('play.interactionLog')}
          </div>
          <div
            onContextMenu={handleLogContextMenu}
            className="flex-1 min-h-[96px] overflow-y-auto rounded-lg bg-zinc-950 border border-zinc-800 p-2 space-y-1 font-mono text-[10px] text-zinc-300"
          >
            {eventLog.map((entry, idx) => (
              <div key={idx} className="border-b border-zinc-900 pb-1">
                {entry}
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
};
