import { describe, expect, it } from 'vitest';
import {
  createDefaultComponent,
  createRectTransform,
  uiComponentSchema,
  UINode,
} from '@unity-ui-studio/schema';
import {
  resolveNodeMaskingConfig,
  resolveNodeMaskingShape,
  resolveNodeSoftMaskable,
} from '../src/components/canvas/MaskLayer';

function makeNode(overrides: Partial<UINode> = {}): UINode {
  return {
    id: 'n_mask',
    name: 'MaskNode',
    active: true,
    parentId: 'root',
    childrenIds: [],
    rectTransform: createRectTransform(),
    components: [],
    ...overrides,
  };
}

describe('SoftMask / SoftMaskable / MaskingShape schema & resolver', () => {
  it('creates and validates default SoftMask, SoftMaskable, and MaskingShape components', () => {
    const sm = createDefaultComponent('SoftMask');
    const smable = createDefaultComponent('SoftMaskable');
    const shape = createDefaultComponent('MaskingShape');

    expect(uiComponentSchema.parse(sm)).toMatchObject({
      type: 'SoftMask',
      enabled: true,
      maskingMode: 'SoftMasking',
      softnessRange: { min: 0, max: 1 },
    });
    expect(uiComponentSchema.parse(smable)).toMatchObject({
      type: 'SoftMaskable',
      enabled: true,
      ignoreSelf: false,
      ignoreChildren: false,
      power: 1,
    });
    expect(uiComponentSchema.parse(shape)).toMatchObject({
      type: 'MaskingShape',
      enabled: true,
      maskingMethod: 'Additive',
      showMaskGraphic: false,
    });
  });

  it('resolves first-class SoftMask and backward-compatible preserved SoftMask / SoftMaskable', () => {
    const firstClass = makeNode({
      components: [
        {
          type: 'SoftMask',
          enabled: true,
          showMaskGraphic: true,
          maskingMode: 'SoftMasking',
          softnessRange: { min: 0.1, max: 0.8 },
          antiAliasingThreshold: 0.25,
        },
      ],
    });
    expect(resolveNodeMaskingConfig(firstClass)).toEqual({
      kind: 'SoftMask',
      showMaskGraphic: true,
      maskingMode: 'SoftMasking',
      softnessRange: { min: 0.1, max: 0.8 },
      antiAliasingThreshold: 0.25,
    });

    // Legacy synced prefab where SoftMask was exported as Mask + supportedComponentExtras
    const legacySoftMask = makeNode({
      components: [{ type: 'Mask', enabled: true, showMaskGraphic: false }],
      unityPreservedData: {
        supportedComponentExtras: {
          Mask: {
            actualTypeName: 'Coffee.UISoftMask.SoftMask, Coffee.SoftMaskForUGUI',
            serializedJson: JSON.stringify({
              MonoBehaviour: {
                m_MaskingMode: 1,
                m_SoftnessRange: { m_Min: 0.2, m_Max: 0.9 },
                m_AntiAliasingThreshold: 0.4,
              },
            }),
          },
        },
        customComponents: [
          {
            typeName: 'Coffee.UISoftMask.SoftMaskable, Coffee.SoftMaskForUGUI',
            shortName: 'SoftMaskable',
            serializedJson: JSON.stringify({
              MonoBehaviour: {
                m_Enabled: true,
                m_IgnoreSelf: true,
                m_IgnoreChildren: false,
                m_Power: 1.5,
              },
            }),
          },
        ],
      },
    });
    expect(resolveNodeMaskingConfig(legacySoftMask)).toEqual({
      kind: 'SoftMask',
      showMaskGraphic: false,
      maskingMode: 'AntiAliasing',
      softnessRange: { min: 0.2, max: 0.9 },
      antiAliasingThreshold: 0.4,
    });
    expect(resolveNodeSoftMaskable(legacySoftMask)).toEqual({
      type: 'SoftMaskable',
      enabled: true,
      ignoreSelf: true,
      ignoreChildren: false,
      power: 1.5,
    });

    const shapeNode = makeNode({
      components: [
        {
          type: 'MaskingShape',
          enabled: true,
          maskingMethod: 'Subtract',
          showMaskGraphic: false,
        },
      ],
    });
    expect(resolveNodeMaskingShape(shapeNode)).toMatchObject({
      type: 'MaskingShape',
      maskingMethod: 'Subtract',
    });
  });
});
