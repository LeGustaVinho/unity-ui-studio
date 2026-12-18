import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ButtonComponent,
  createDefaultComponent,
  createRectTransform,
  ImageComponent,
  TmpTextComponent,
  UINode,
} from '@unity-ui-studio/schema';
import {
  computeCanvasMetrics,
  resolveTreeLayout,
} from '@unity-ui-studio/layout-engine';
import {
  NodeRenderer,
  PlayRuntimeState,
  resolvePlayInteractionState,
} from '../src/components/canvas/NodeRenderer';
import { PrototypePlayer } from '../src/features/play/PrototypePlayer';
import { useStudioStore } from '../src/store/useStudioStore';

function makeImage(raycastTarget = true): ImageComponent {
  return {
    ...(createDefaultComponent('Image') as ImageComponent),
    raycastTarget,
  };
}

function makeTmpText(raycastTarget = true): TmpTextComponent {
  return {
    ...(createDefaultComponent('TMP_Text') as TmpTextComponent),
    text: 'Title',
    raycastTarget,
  };
}

function makeButton(interactable = true): ButtonComponent {
  return {
    ...(createDefaultComponent('Button') as ButtonComponent),
    interactable,
  };
}

function makeNode(overrides: Partial<UINode> & { id: string }): UINode {
  return {
    name: overrides.id,
    active: true,
    parentId: 'root',
    childrenIds: [],
    rectTransform: createRectTransform(),
    components: [],
    ...overrides,
  };
}

function makeNoopPlayState(): PlayRuntimeState {
  return {
    toggles: {},
    sliders: {},
    inputs: {},
    dropdowns: {},
    openDropdownId: null,
    scrollOffsets: {},
    hoveredNodeId: null,
    pressedNodeId: null,
    onButtonClick: () => {},
    onToggleChange: () => {},
    onSliderChange: () => {},
    onInputChange: () => {},
    onDropdownChange: () => {},
    onToggleDropdownOpen: () => {},
    onScrollChange: () => {},
    setHoveredNodeId: () => {},
    setPressedNodeId: () => {},
  };
}

/**
 * Extracts every rendered `[data-node-id]` element in DOM paint order along with
 * its rendered CSS `pointer-events` value (defaulting to `'auto'` when omitted,
 * matching browser behavior).
 */
function parseRenderedNodes(
  html: string
): Array<{ nodeId: string; pointerEvents: 'auto' | 'none' }> {
  const results: Array<{ nodeId: string; pointerEvents: 'auto' | 'none' }> = [];
  const tagRegex = /<div\b[^>]*data-node-id="([^"]+)"[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(html)) !== null) {
    const tag = match[0];
    const nodeId = match[1];
    const peMatch = tag.match(/pointer-events:\s*(none|auto)/i);
    const pointerEvents: 'auto' | 'none' =
      peMatch && peMatch[1].toLowerCase() === 'none' ? 'none' : 'auto';
    results.push({ nodeId, pointerEvents });
  }
  return results;
}

/**
 * Simulates browser `document.elementFromPoint(x, y)` over the actual rendered
 * DOM paint order and resolved Unity layout bounds, skipping `pointer-events: none`.
 */
function simulateDomHitTest(
  renderedNodes: Array<{ nodeId: string; pointerEvents: 'auto' | 'none' }>,
  layout: ReturnType<typeof resolveTreeLayout>,
  x: number,
  y: number
): string | null {
  for (let i = renderedNodes.length - 1; i >= 0; i--) {
    const entry = renderedNodes[i];
    if (entry.pointerEvents === 'none') continue;
    const rect = layout[entry.nodeId];
    if (!rect || rect.canvasBounds.width <= 0 || rect.canvasBounds.height <= 0) {
      continue;
    }
    const b = rect.canvasBounds;
    if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) {
      return entry.nodeId;
    }
  }
  return null;
}

function isSameOrDescendant(
  candidateId: string | null,
  ancestorId: string,
  nodes: Record<string, UINode>
): boolean {
  let cur = candidateId ? nodes[candidateId] : undefined;
  while (cur) {
    if (cur.id === ancestorId) return true;
    cur = cur.parentId ? nodes[cur.parentId] : undefined;
  }
  return false;
}

function buildOverlayRegressionTree(): Record<string, UINode> {
  const stretchFull = createRectTransform({
    anchorMin: { x: 0, y: 0 },
    anchorMax: { x: 1, y: 1 },
    pivot: { x: 0.5, y: 0.5 },
    anchoredPosition: { x: 0, y: 0 },
    sizeDelta: { x: 0, y: 0 },
  });

  return {
    root: makeNode({
      id: 'root',
      parentId: null,
      rectTransform: stretchFull,
      childrenIds: [
        'content_layer',
        'empty_fullscreen_overlay',
        'non_raycast_title_overlay',
        'non_blocking_canvas_group',
      ],
      components: [makeImage(true)],
    }),
    content_layer: makeNode({
      id: 'content_layer',
      parentId: 'root',
      rectTransform: stretchFull,
      childrenIds: ['btn_direct', 'btn_container', 'btn_hitbox_only'],
      components: [],
    }),
    btn_direct: makeNode({
      id: 'btn_direct',
      parentId: 'content_layer',
      rectTransform: createRectTransform({
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 200 },
        sizeDelta: { x: 300, y: 100 },
      }),
      components: [makeImage(true), makeButton(true)],
    }),
    btn_container: makeNode({
      id: 'btn_container',
      parentId: 'content_layer',
      rectTransform: createRectTransform({
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: 0 },
        sizeDelta: { x: 300, y: 100 },
      }),
      childrenIds: ['btn_container_bg'],
      components: [makeButton(true)],
    }),
    btn_container_bg: makeNode({
      id: 'btn_container_bg',
      parentId: 'btn_container',
      rectTransform: stretchFull,
      components: [makeImage(true)],
    }),
    btn_hitbox_only: makeNode({
      id: 'btn_hitbox_only',
      parentId: 'content_layer',
      rectTransform: createRectTransform({
        anchorMin: { x: 0.5, y: 0.5 },
        anchorMax: { x: 0.5, y: 0.5 },
        anchoredPosition: { x: 0, y: -200 },
        sizeDelta: { x: 300, y: 100 },
      }),
      components: [makeButton(true)],
    }),
    // Sibling painted AFTER content_layer: empty full-screen container (like ScanTutorialInactive)
    empty_fullscreen_overlay: makeNode({
      id: 'empty_fullscreen_overlay',
      parentId: 'root',
      rectTransform: stretchFull,
      childrenIds: ['overlay_back_btn'],
      components: [],
    }),
    overlay_back_btn: makeNode({
      id: 'overlay_back_btn',
      parentId: 'empty_fullscreen_overlay',
      rectTransform: createRectTransform({
        anchorMin: { x: 0, y: 1 },
        anchorMax: { x: 0, y: 1 },
        pivot: { x: 0, y: 1 },
        anchoredPosition: { x: 24, y: -24 },
        sizeDelta: { x: 100, y: 100 },
      }),
      components: [makeImage(true), makeButton(true)],
    }),
    // Sibling painted AFTER buttons: TMP_Text with raycastTarget=false covering the buttons
    non_raycast_title_overlay: makeNode({
      id: 'non_raycast_title_overlay',
      parentId: 'root',
      rectTransform: stretchFull,
      components: [makeTmpText(false)],
    }),
    // Sibling painted AFTER buttons: CanvasGroup with blocksRaycasts=false containing a full-screen Image
    non_blocking_canvas_group: makeNode({
      id: 'non_blocking_canvas_group',
      parentId: 'root',
      rectTransform: stretchFull,
      childrenIds: ['non_blocking_group_img'],
      components: [
        {
          type: 'CanvasGroup',
          enabled: true,
          alpha: 1,
          interactable: true,
          blocksRaycasts: false,
          ignoreParentGroups: false,
        },
      ],
    }),
    non_blocking_group_img: makeNode({
      id: 'non_blocking_group_img',
      parentId: 'non_blocking_canvas_group',
      rectTransform: stretchFull,
      components: [makeImage(true)],
    }),
  };
}

describe('resolvePlayInteractionState (Unity GraphicRaycaster & CanvasGroup semantics)', () => {
  it('sets pointerEvents=none on empty RectTransform container overlays', () => {
    const overlay = makeNode({ id: 'overlay', components: [] });
    const nodes = { overlay };
    expect(resolvePlayInteractionState(overlay, nodes, true, true)).toEqual({
      blocksRaycasts: true,
      interactable: true,
      pointerEvents: 'none',
    });
  });

  it('sets pointerEvents=none on graphics with raycastTarget=false and auto when raycastTarget=true', () => {
    const nonBlockingText = makeNode({
      id: 'title',
      components: [makeTmpText(false)],
    });
    const blockingImage = makeNode({
      id: 'bg',
      components: [makeImage(true)],
    });
    const nodes = { title: nonBlockingText, bg: blockingImage };

    expect(resolvePlayInteractionState(nonBlockingText, nodes).pointerEvents).toBe(
      'none'
    );
    expect(resolvePlayInteractionState(blockingImage, nodes).pointerEvents).toBe(
      'auto'
    );
  });

  it('delegates clicks to raycastable child graphics on container buttons, and falls back to auto for empty hit-box buttons', () => {
    const childImg = makeNode({
      id: 'child_img',
      parentId: 'btn_with_child',
      components: [makeImage(true)],
    });
    const btnWithChild = makeNode({
      id: 'btn_with_child',
      childrenIds: ['child_img'],
      components: [makeButton()],
    });
    const emptyHitBoxBtn = makeNode({
      id: 'btn_empty',
      components: [makeButton()],
    });
    const nodes = {
      child_img: childImg,
      btn_with_child: btnWithChild,
      btn_empty: emptyHitBoxBtn,
    };

    expect(resolvePlayInteractionState(btnWithChild, nodes).pointerEvents).toBe(
      'none'
    );
    expect(resolvePlayInteractionState(childImg, nodes).pointerEvents).toBe(
      'auto'
    );
    expect(resolvePlayInteractionState(emptyHitBoxBtn, nodes).pointerEvents).toBe(
      'auto'
    );
  });

  it('cascades CanvasGroup blocksRaycasts and interactable, respecting ignoreParentGroups', () => {
    const groupNode = makeNode({
      id: 'group',
      childrenIds: ['child', 'override'],
      components: [
        {
          type: 'CanvasGroup',
          enabled: true,
          alpha: 1,
          interactable: false,
          blocksRaycasts: false,
          ignoreParentGroups: false,
        },
        makeImage(true),
      ],
    });
    const child = makeNode({
      id: 'child',
      parentId: 'group',
      components: [makeImage(true)],
    });
    const override = makeNode({
      id: 'override',
      parentId: 'group',
      components: [
        {
          type: 'CanvasGroup',
          enabled: true,
          alpha: 1,
          interactable: true,
          blocksRaycasts: true,
          ignoreParentGroups: true,
        },
        makeImage(true),
      ],
    });
    const nodes = { group: groupNode, child, override };

    const groupState = resolvePlayInteractionState(groupNode, nodes, true, true);
    expect(groupState).toEqual({
      blocksRaycasts: false,
      interactable: false,
      pointerEvents: 'none',
    });

    const childState = resolvePlayInteractionState(
      child,
      nodes,
      groupState.blocksRaycasts,
      groupState.interactable
    );
    expect(childState).toEqual({
      blocksRaycasts: false,
      interactable: false,
      pointerEvents: 'none',
    });

    const overrideState = resolvePlayInteractionState(
      override,
      nodes,
      groupState.blocksRaycasts,
      groupState.interactable
    );
    expect(overrideState).toEqual({
      blocksRaycasts: true,
      interactable: true,
      pointerEvents: 'auto',
    });
  });
});

describe('Play Mode rendered DOM clickability regression (NodeRenderer & PrototypePlayer)', () => {
  it('keeps all buttons clickable in NodeRenderer Play Mode even beneath empty containers, raycastTarget=false text, and blocksRaycasts=false CanvasGroups', () => {
    const nodes = buildOverlayRegressionTree();
    const layout = resolveTreeLayout('root', nodes, { x: 1080, y: 2160 });

    const html = renderToStaticMarkup(
      React.createElement(NodeRenderer, {
        nodeId: 'root',
        nodes,
        layout,
        sprites: {},
        fonts: {},
        referencePixelsPerUnit: 100,
        interactive: true,
        playState: makeNoopPlayState(),
      })
    );

    const rendered = parseRenderedNodes(html);
    const byId = new Map(rendered.map((r) => [r.nodeId, r.pointerEvents]));

    // Non-raycastable overlays MUST emit pointer-events: none in Play Mode
    expect(byId.get('empty_fullscreen_overlay')).toBe('none');
    expect(byId.get('non_raycast_title_overlay')).toBe('none');
    expect(byId.get('non_blocking_canvas_group')).toBe('none');
    expect(byId.get('non_blocking_group_img')).toBe('none');

    // Every button's center must hit the button itself or one of its descendants!
    for (const btnId of [
      'btn_direct',
      'btn_container',
      'btn_hitbox_only',
      'overlay_back_btn',
    ]) {
      const b = layout[btnId].canvasBounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const hitNodeId = simulateDomHitTest(rendered, layout, cx, cy);
      expect(
        isSameOrDescendant(hitNodeId, btnId, nodes),
        `Button ${btnId} was blocked by ${hitNodeId} at (${cx}, ${cy})`
      ).toBe(true);
    }
  });

  it('does NOT emit pointer-events: none in Design Mode (interactive=false) so canvas selection stays intact', () => {
    const nodes = buildOverlayRegressionTree();
    const layout = resolveTreeLayout('root', nodes, { x: 1080, y: 2160 });

    const html = renderToStaticMarkup(
      React.createElement(NodeRenderer, {
        nodeId: 'root',
        nodes,
        layout,
        sprites: {},
        fonts: {},
        referencePixelsPerUnit: 100,
        interactive: false,
      })
    );

    const rendered = parseRenderedNodes(html);
    const byId = new Map(rendered.map((r) => [r.nodeId, r.pointerEvents]));
    expect(byId.get('empty_fullscreen_overlay')).toBe('auto');
    expect(byId.get('non_raycast_title_overlay')).toBe('auto');
  });

  it('renders PrototypePlayer with clickable buttons despite full-screen empty overlays', () => {
    const initialState = useStudioStore.getInitialState();
    const project = initialState.project;
    const featureId = project.featureOrder[0];
    const screenId =
      project.features[featureId].entryScreenId ??
      project.features[featureId].screenIds[0];
    const origScreen = project.screens[screenId];
    const nodes = buildOverlayRegressionTree();

    try {
      project.screens[screenId] = {
        ...origScreen,
        rootNodeId: 'root',
        nodes,
      };

      const html = renderToStaticMarkup(React.createElement(PrototypePlayer));
      expect(html).toContain('data-testid="play-device-stage"');
      expect(html).toContain('data-testid="play-device-canvas"');
      expect(html).toContain('data-testid="play-sidebar-controls"');
      expect(html).not.toContain('rounded-[28px]');
      const rendered = parseRenderedNodes(html);
      const preset =
        project.devicePresets.find(
          (p) => p.id === project.activeDevicePresetId
        ) ?? project.devicePresets[0];
      const metrics = computeCanvasMetrics(
        project.canvasConfig,
        { x: preset.width, y: preset.height },
        preset.dpi
      );
      const layout = resolveTreeLayout('root', nodes, {
        x: metrics.canvasWidth,
        y: metrics.canvasHeight,
      });

      expect(rendered.map((r) => r.nodeId)).toContain('btn_direct');

      for (const btnId of [
        'btn_direct',
        'btn_container',
        'btn_hitbox_only',
        'overlay_back_btn',
      ]) {
        const b = layout[btnId].canvasBounds;
        const cx = (b.minX + b.maxX) / 2;
        const cy = (b.minY + b.maxY) / 2;
        const hitNodeId = simulateDomHitTest(rendered, layout, cx, cy);
        expect(
          isSameOrDescendant(hitNodeId, btnId, nodes),
          `PrototypePlayer button ${btnId} was blocked by ${hitNodeId}`
        ).toBe(true);
      }
    } finally {
      project.screens[screenId] = origScreen;
    }
  });
});
