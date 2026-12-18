import { describe, expect, it } from 'vitest';
import {
  type PrefabAsset,
  type RectTransformData,
  type UINode,
} from '@unity-ui-studio/schema';
import { expandNodeTreeWithPrefabs, solveUnityLayoutTree } from '../src/index';

function makeRect(overrides?: Partial<RectTransformData>): RectTransformData {
  return {
    anchorMin: { x: 0.5, y: 0.5 },
    anchorMax: { x: 0.5, y: 0.5 },
    pivot: { x: 0.5, y: 0.5 },
    anchoredPosition: { x: 0, y: 0 },
    sizeDelta: { x: 180, y: 48 },
    rotationZ: 0,
    scale: { x: 1, y: 1 },
    ...overrides,
  };
}

function makeNode(
  id: string,
  name: string,
  parentId: string | null,
  overrides?: Partial<UINode>
): UINode {
  return {
    id,
    name,
    parentId,
    childrenIds: [],
    active: true,
    rectTransform: makeRect(),
    components: [],
    ...overrides,
  };
}

function buildLargeHierarchy(targetNodeCount = 2000): {
  rootId: string;
  nodes: Record<string, UINode>;
  prefabs: Record<string, PrefabAsset>;
} {
  const prefabs: Record<string, PrefabAsset> = {
    prefab_btn: {
      id: 'prefab_btn',
      name: 'ReusableButton',
      rootNodeId: 'p_root',
      nodes: {
        p_root: makeNode('p_root', 'ButtonRoot', null, {
          childrenIds: ['p_label'],
          components: [
            {
              type: 'Image',
              enabled: true,
              spriteId: null,
              color: { r: 0.2, g: 0.5, b: 0.9, a: 1 },
              imageType: 'Sliced',
              preserveAspect: false,
              fillCenter: true,
              raycastTarget: true,
              maskable: true,
            },
            {
              type: 'Button',
              enabled: true,
              interactable: true,
              targetGraphicNodeId: 'p_root',
              transition: 'ColorTint',
              normalColor: { r: 1, g: 1, b: 1, a: 1 },
              highlightedColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 },
              pressedColor: { r: 0.78, g: 0.78, b: 0.78, a: 1 },
              disabledColor: { r: 0.78, g: 0.78, b: 0.78, a: 0.5 },
            },
          ],
        }),
        p_label: makeNode('p_label', 'Label', 'p_root', {
          rectTransform: makeRect({
            anchorMin: { x: 0, y: 0 },
            anchorMax: { x: 1, y: 1 },
            sizeDelta: { x: 0, y: 0 },
          }),
          components: [
            {
              type: 'TMP_Text',
              enabled: true,
              text: 'Action',
              fontAssetId: null,
              fontSize: 22,
              color: { r: 1, g: 1, b: 1, a: 1 },
              horizontalAlignment: 'Center',
              verticalAlignment: 'Middle',
              fontStyle: {
                bold: true,
                italic: false,
                underline: false,
                strikethrough: false,
              },
              wordWrap: true,
              overflow: 'Overflow',
              autoSize: false,
              fontSizeMin: 12,
              fontSizeMax: 48,
              characterSpacing: 0,
              lineSpacing: 0,
              richText: true,
              raycastTarget: false,
              maskable: true,
            },
          ],
        }),
      },
    },
  };

  const nodes: Record<string, UINode> = {};
  const rootId = 'root';
  nodes[rootId] = makeNode(rootId, 'Canvas', null, {
    rectTransform: makeRect({
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      sizeDelta: { x: 0, y: 0 },
    }),
  });

  // 1) Layout section with VerticalLayoutGroup + ContentSizeFitter + 120 rows
  const vlgId = 'vlg_container';
  nodes[vlgId] = makeNode(vlgId, 'ListContainer', rootId, {
    rectTransform: makeRect({
      anchorMin: { x: 0, y: 1 },
      anchorMax: { x: 0, y: 1 },
      pivot: { x: 0, y: 1 },
      sizeDelta: { x: 520, y: 0 },
    }),
    components: [
      {
        type: 'VerticalLayoutGroup',
        enabled: true,
        padding: { left: 12, right: 12, top: 12, bottom: 12 },
        spacing: 8,
        childAlignment: 'UpperLeft',
        childControlWidth: true,
        childControlHeight: false,
        childForceExpandWidth: true,
        childForceExpandHeight: false,
        childScaleWidth: false,
        childScaleHeight: false,
      },
      {
        type: 'ContentSizeFitter',
        enabled: true,
        horizontalFit: 'Unconstrained',
        verticalFit: 'PreferredSize',
      },
    ],
  });
  nodes[rootId].childrenIds.push(vlgId);

  let count = 2;
  let textCount = 0;
  for (let i = 0; i < 120; i++) {
    const rowId = `row_${i}`;
    nodes[rowId] = makeNode(rowId, `Row ${i}`, vlgId, {
      rectTransform: makeRect({
        sizeDelta: { x: 480, y: 54 },
      }),
      components: [
        {
          type: 'Image',
          enabled: true,
          spriteId: null,
          color: { r: 0.14, g: 0.16, b: 0.22, a: 1 },
          imageType: 'Simple',
          preserveAspect: false,
          fillCenter: true,
          raycastTarget: true,
          maskable: true,
        },
        {
          type: 'LayoutElement',
          enabled: true,
          ignoreLayout: false,
          preferredHeight: 54,
        },
      ],
    });
    nodes[vlgId].childrenIds.push(rowId);
    count++;

    const labelId = `row_txt_${i}`;
    nodes[labelId] = makeNode(labelId, `RowText ${i}`, rowId, {
      components: [
        {
          type: 'TMP_Text',
          enabled: true,
          text: `Inventory item #${i} - Legendary Sword`,
          fontAssetId: null,
          fontSize: 18,
          color: { r: 1, g: 1, b: 1, a: 1 },
          horizontalAlignment: 'Left',
          verticalAlignment: 'Middle',
          fontStyle: {
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
          },
          wordWrap: true,
          overflow: 'Ellipsis',
          autoSize: false,
          fontSizeMin: 12,
          fontSizeMax: 36,
          characterSpacing: 0,
          lineSpacing: 0,
          richText: true,
          raycastTarget: false,
          maskable: true,
        },
      ],
    });
    nodes[rowId].childrenIds.push(labelId);
    count++;
    textCount++;
  }

  // 2) Repeated Prefab instances (60 instances -> 120 expanded nodes)
  const prefabHostId = 'prefab_host';
  nodes[prefabHostId] = makeNode(prefabHostId, 'PrefabHost', rootId);
  nodes[rootId].childrenIds.push(prefabHostId);
  count++;

  for (let i = 0; i < 60; i++) {
    const instId = `inst_${i}`;
    nodes[instId] = makeNode(instId, `BtnInstance_${i}`, prefabHostId, {
      prefabInstance: {
        prefabId: 'prefab_btn',
        overrides: [
          {
            targetSourceNodeId: 'p_label',
            propertyPath: 'name',
            value: `ActionLabel_${i}`,
          },
        ],
      },
    });
    nodes[prefabHostId].childrenIds.push(instId);
    count += 2;
  }

  // 3) Free-positioned HUD / decoration subtrees (no LayoutGroup) up to targetNodeCount
  const hudId = 'hud_layer';
  nodes[hudId] = makeNode(hudId, 'HudLayer', rootId, {
    rectTransform: makeRect({
      anchorMin: { x: 0, y: 0 },
      anchorMax: { x: 1, y: 1 },
      sizeDelta: { x: 0, y: 0 },
    }),
  });
  nodes[rootId].childrenIds.push(hudId);
  count++;

  let groupIdx = 0;
  while (count < targetNodeCount) {
    const grpId = `hud_grp_${groupIdx++}`;
    nodes[grpId] = makeNode(grpId, `Group ${groupIdx}`, hudId, {
      rectTransform: makeRect({
        anchoredPosition: {
          x: (groupIdx % 10) * 80 - 400,
          y: Math.floor(groupIdx / 10) * 60 - 200,
        },
        sizeDelta: { x: 72, y: 52 },
      }),
    });
    nodes[hudId].childrenIds.push(grpId);
    count++;

    for (let c = 0; c < 8 && count < targetNodeCount; c++) {
      const leafId = `${grpId}_leaf_${c}`;
      const isText = textCount < 300 && c % 2 === 0;
      if (isText) textCount++;
      nodes[leafId] = makeNode(leafId, `Leaf ${c}`, grpId, {
        components: isText
          ? [
              {
                type: 'TMP_Text',
                enabled: true,
                text: `Stat ${groupIdx}-${c}`,
                fontAssetId: null,
                fontSize: 16,
                color: { r: 0.9, g: 0.95, b: 1, a: 1 },
                horizontalAlignment: 'Center',
                verticalAlignment: 'Middle',
                fontStyle: {
                  bold: false,
                  italic: false,
                  underline: false,
                  strikethrough: false,
                },
                wordWrap: true,
                overflow: 'Overflow',
                autoSize: false,
                fontSizeMin: 10,
                fontSizeMax: 32,
                characterSpacing: 0,
                lineSpacing: 0,
                richText: true,
                raycastTarget: false,
                maskable: true,
              },
            ]
          : [
              {
                type: 'Image',
                enabled: true,
                spriteId: null,
                color: { r: 0.3, g: 0.4, b: 0.6, a: 0.9 },
                imageType: 'Simple',
                preserveAspect: false,
                fillCenter: true,
                raycastTarget: false,
                maskable: true,
              },
            ],
      });
      nodes[grpId].childrenIds.push(leafId);
      count++;
    }
  }

  return { rootId, nodes, prefabs };
}

describe('Layout Engine Performance & Structural Sharing Benchmarks', () => {
  it('structurally shares non-prefab nodes in expandNodeTreeWithPrefabs and expands 2,000+ nodes cleanly', () => {
    const { rootId, nodes, prefabs } = buildLargeHierarchy(2000);

    const t0 = performance.now();
    const { nodes: expanded } = expandNodeTreeWithPrefabs(rootId, nodes, prefabs);
    const elapsedMs = performance.now() - t0;

    expect(Object.keys(expanded).length).toBeGreaterThanOrEqual(2000);
    // Structural sharing: non-prefab nodes whose parentId already matches return the exact same object reference
    expect(expanded[rootId]).toBe(nodes[rootId]);
    expect(expanded['vlg_container']).toBe(nodes['vlg_container']);
    expect(expanded['hud_layer']).toBe(nodes['hud_layer']);
    expect(expanded['row_0']).toBe(nodes['row_0']);

    // Prefab instances expand with remapped child IDs and applied overrides
    expect(expanded['inst_0::p_label']?.name).toBe('ActionLabel_0');
    expect(expanded['inst_59::p_label']?.name).toBe('ActionLabel_59');
    expect(
      (
        expanded['inst_0']?.components.find((c) => c.type === 'Button') as
          | { targetGraphicNodeId?: string }
          | undefined
      )?.targetGraphicNodeId
    ).toBe('inst_0');

    expect(elapsedMs).toBeLessThan(150);
  });

  it('solves a 2,000-node hierarchy with VLG + ContentSizeFitter + 300 TMP_Text fast and deterministically', () => {
    const { rootId, nodes, prefabs } = buildLargeHierarchy(2000);
    const { nodes: expanded } = expandNodeTreeWithPrefabs(rootId, nodes, prefabs);

    // Warm run
    const layoutA = solveUnityLayoutTree(rootId, expanded, { x: 1920, y: 1080 });

    // Timed run
    const t0 = performance.now();
    const layoutB = solveUnityLayoutTree(rootId, expanded, { x: 1920, y: 1080 });
    const elapsedMs = performance.now() - t0;

    expect(Object.keys(layoutB).length).toBeGreaterThanOrEqual(2000);
    // Verify VLG + ContentSizeFitter computed exact expected height: 120 * 54 + 119 * 8 + 24 = 7456
    expect(layoutB['vlg_container'].height).toBeCloseTo(7456, 3);
    expect(layoutB['row_0'].width).toBeCloseTo(496, 3); // 520 - 12 - 12
    expect(layoutB['row_119'].height).toBeCloseTo(54, 3);
    // Deterministic parity
    expect(layoutB['vlg_container']).toEqual(layoutA['vlg_container']);
    expect(layoutB['row_50']).toEqual(layoutA['row_50']);

    expect(elapsedMs).toBeLessThan(250);
  });
});
