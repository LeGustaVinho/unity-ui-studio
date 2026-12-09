import { describe, expect, it } from 'vitest';
import { createRectTransform, UINode } from '@unity-ui-studio/schema';
import { detectNodeSpecialFx } from '../src/utils/specialFx';

function makeNode(overrides: Partial<UINode> = {}): UINode {
  return {
    id: 'n1',
    name: 'TestNode',
    active: true,
    parentId: 'root',
    childrenIds: [],
    rectTransform: createRectTransform(),
    components: [],
    ...overrides,
  };
}

describe('detectNodeSpecialFx (project-agnostic shader/FX signaling)', () => {
  it('returns no FX for standard Image, TMP_Text, and SoftMask nodes', () => {
    const plainImg = makeNode({
      components: [
        {
          type: 'Image',
          enabled: true,
          color: { r: 1, g: 1, b: 1, a: 1 },
          imageType: 'Simple',
          fillCenter: true,
          pixelsPerUnitMultiplier: 1,
          preserveAspect: false,
          fillMethod: 'Horizontal',
          fillAmount: 1,
          fillOrigin: 0,
          fillClockwise: true,
          raycastTarget: true,
        },
        {
          type: 'SoftMask',
          enabled: true,
          showMaskGraphic: true,
          maskingMode: 'SoftMasking',
          softnessRange: { min: 0, max: 1 },
          antiAliasingThreshold: 0,
        },
        {
          type: 'SoftMaskable',
          enabled: true,
          ignoreSelf: false,
          ignoreChildren: false,
          power: 1,
        },
      ],
    });
    expect(detectNodeSpecialFx(plainImg)).toEqual({
      hasSpecialFx: false,
      isShaderOnlyImage: false,
      materials: [],
      fxComponents: [],
      summaryLabel: '',
    });
  });

  it('flags spriteless Image with a custom m_Material as isShaderOnlyImage', () => {
    const glowNode = makeNode({
      components: [
        {
          type: 'Image',
          enabled: true,
          spriteId: undefined,
          color: { r: 1, g: 0.5, b: 0, a: 1 },
          imageType: 'Simple',
          fillCenter: true,
          pixelsPerUnitMultiplier: 1,
          preserveAspect: false,
          fillMethod: 'Horizontal',
          fillAmount: 1,
          fillOrigin: 0,
          fillClockwise: true,
          raycastTarget: false,
        },
      ],
      unityPreservedData: {
        supportedComponentExtras: {
          Image: {
            actualTypeName: 'UnityEngine.UI.Image, UnityEngine.UI',
            objectRefs: [
              {
                propertyPath: 'm_Material',
                kind: 'asset',
                assetGuid: 'abcd1234abcd1234abcd1234abcd1234',
                assetPath: 'Assets/Shaders/Effects/PulseGlow.mat',
              },
            ],
          },
        },
      },
    });

    const fx = detectNodeSpecialFx(glowNode);
    expect(fx.hasSpecialFx).toBe(true);
    expect(fx.isShaderOnlyImage).toBe(true);
    expect(fx.materials).toEqual(['PulseGlow']);
    expect(fx.summaryLabel).toBe('PulseGlow');
  });

  it('flags Image WITH a sprite and custom material as hasSpecialFx but NOT isShaderOnlyImage', () => {
    const spriteWithShader = makeNode({
      components: [
        {
          type: 'Image',
          enabled: true,
          spriteId: 'sp_icon',
          color: { r: 1, g: 1, b: 1, a: 1 },
          imageType: 'Simple',
          fillCenter: true,
          pixelsPerUnitMultiplier: 1,
          preserveAspect: false,
          fillMethod: 'Horizontal',
          fillAmount: 1,
          fillOrigin: 0,
          fillClockwise: true,
          raycastTarget: true,
        },
      ],
      unityPreservedData: {
        supportedComponentExtras: {
          Image: {
            actualTypeName: 'UnityEngine.UI.Image, UnityEngine.UI',
            objectRefs: [
              {
                propertyPath: 'm_Material',
                kind: 'asset',
                assetGuid: 'efgh5678efgh5678efgh5678efgh5678',
                assetPath: 'Assets/Materials/HologramFoil.mat',
              },
            ],
          },
        },
      },
    });

    const fx = detectNodeSpecialFx(spriteWithShader);
    expect(fx.hasSpecialFx).toBe(true);
    expect(fx.isShaderOnlyImage).toBe(false);
    expect(fx.materials).toEqual(['HologramFoil']);
  });

  it('ignores TMP font base .asset materials but flags custom TMP .mat shader presets', () => {
    const baseTmpNode = makeNode({
      components: [
        {
          type: 'TMP_Text',
          enabled: true,
          text: 'Hello',
          fontSize: 24,
          color: { r: 1, g: 1, b: 1, a: 1 },
          horizontalAlignment: 'Center',
          verticalAlignment: 'Middle',
          fontStyle: [],
          autoSize: false,
          fontSizeMin: 10,
          fontSizeMax: 48,
          enableWordWrapping: true,
          overflowMode: 'Overflow',
          richText: true,
          characterSpacing: 0,
          lineSpacing: 0,
          paragraphSpacing: 0,
          margin: { left: 0, top: 0, right: 0, bottom: 0 },
          raycastTarget: false,
        },
      ],
      unityPreservedData: {
        supportedComponentExtras: {
          TMP_Text: {
            actualTypeName: 'TMPro.TextMeshProUGUI',
            objectRefs: [
              {
                propertyPath: 'm_sharedMaterial',
                kind: 'asset',
                assetGuid: '11111111111111111111111111111111',
                assetPath: 'Assets/Fonts/MyFont SDF.asset',
              },
            ],
          },
        },
      },
    });
    expect(detectNodeSpecialFx(baseTmpNode).hasSpecialFx).toBe(false);

    const customTmpMatNode = makeNode({
      unityPreservedData: {
        supportedComponentExtras: {
          TMP_Text: {
            actualTypeName: 'TMPro.TextMeshProUGUI',
            objectRefs: [
              {
                propertyPath: 'm_sharedMaterial',
                kind: 'asset',
                assetGuid: '22222222222222222222222222222222',
                assetPath: 'Assets/Fonts/MyFont SDF - GoldOutline.mat',
              },
            ],
          },
        },
      },
    });
    const customFx = detectNodeSpecialFx(customTmpMatNode);
    expect(customFx.hasSpecialFx).toBe(true);
    expect(customFx.materials).toEqual(['MyFont SDF - GoldOutline']);
  });

  it('flags Unity graphic effect components via isGraphicEffect flag or generic effect types', () => {
    const fxNode = makeNode({
      unityPreservedData: {
        customComponents: [
          {
            typeName: 'Custom.Shaders.DistortionWave, Assembly-CSharp',
            shortName: 'DistortionWave',
            isGraphicEffect: true,
          },
          {
            typeName: 'Coffee.UIEffects.UIEffect, Coffee.UIEffect',
            shortName: 'UIEffect',
          },
        ],
      },
    });

    const fx = detectNodeSpecialFx(fxNode);
    expect(fx.hasSpecialFx).toBe(true);
    expect(fx.isShaderOnlyImage).toBe(false);
    expect(fx.fxComponents).toContain('DistortionWave');
    expect(fx.fxComponents).toContain('UIEffect');
  });
});
