import { UINode } from '@unity-ui-studio/schema';

export interface NodeSpecialFxInfo {
  hasSpecialFx: boolean;
  /** Custom Unity Material names attached to Image / RawImage / TMP_Text */
  materials: string[];
  /** Graphic effect components (IMaterialModifier / IMeshModifier / ParticleSystem / standard UI FX) */
  fxComponents: string[];
  /** True when node has an enabled Image with spriteId === null and a custom Unity Material */
  isShaderOnlyImage: boolean;
  /** Short human-readable label for compact UI badges */
  summaryLabel: string;
}

/**
 * Standard Unity uGUI / well-known open-source graphic effect types recognized as
 * backward-compatible fallback for prefabs exported before `isGraphicEffect` was added.
 * Strictly project-agnostic (no game-specific script names).
 */
const GENERIC_GRAPHIC_FX_NAMES = new Set([
  'shadow',
  'outline',
  'positionasuv1',
  'particlesystem',
  'uieffect',
  'uishadow',
  'uigradient',
  'uishiny',
  'uidissolve',
  'uitransitioneffect',
  'uiparticle',
]);

const GENERIC_GRAPHIC_FX_NAMESPACE_PREFIXES = [
  'coffee.uieffects.',
  'coffee.uiextensions.',
];

function extractAssetDisplayName(assetPath?: string, subAssetName?: string): string {
  if (subAssetName && subAssetName.trim().length > 0) return subAssetName.trim();
  if (!assetPath) return 'Custom Material';
  const last = assetPath.replace(/\\/g, '/').split('/').pop() ?? assetPath;
  return last.replace(/\.[^.]+$/, '') || last;
}

function isCustomTmpFontMaterial(assetPath?: string): boolean {
  if (!assetPath) return false;
  // Standard TMP_FontAsset embeds its default material inside the `.asset` file itself;
  // separate `.mat` files represent custom TMP shader/outline/underlay material presets.
  return assetPath.toLowerCase().endsWith('.mat');
}

const EMPTY_SPECIAL_FX: NodeSpecialFxInfo = Object.freeze({
  hasSpecialFx: false,
  materials: Object.freeze([]) as unknown as string[],
  fxComponents: Object.freeze([]) as unknown as string[],
  isShaderOnlyImage: false,
  summaryLabel: '',
});

const specialFxCache = new WeakMap<UINode, NodeSpecialFxInfo>();

/**
 * Project-agnostic detector for Unity Shader Materials and Graphic FX components
 * (IMaterialModifier / IMeshModifier / ParticleSystem / custom m_Material) preserved
 * on a UINode. Used purely to signal special Unity-only FX in the Studio UI without
 * attempting browser shader emulation.
 * Memoized in a WeakMap keyed by immutable UINode reference so React.memo consumers
 * (ImageRenderer, HierarchyRow) keep referential stability across renders.
 */
export function detectNodeSpecialFx(node?: UINode | null): NodeSpecialFxInfo {
  if (!node) {
    return EMPTY_SPECIAL_FX;
  }

  const cached = specialFxCache.get(node);
  if (cached) return cached;

  const extras = node.unityPreservedData?.supportedComponentExtras;
  const customComps = node.unityPreservedData?.customComponents;
  if (!extras && (!customComps || customComps.length === 0)) {
    specialFxCache.set(node, EMPTY_SPECIAL_FX);
    return EMPTY_SPECIAL_FX;
  }

  const materials: string[] = [];
  const materialSet = new Set<string>();
  const fxComponents: string[] = [];
  const fxSet = new Set<string>();

  let imageHasCustomMaterial = false;

  if (extras) {
    for (const [studioType, extra] of Object.entries(extras)) {
      if (!extra?.objectRefs) continue;
      for (const ref of extra.objectRefs) {
        if (ref.kind !== 'asset') continue;
        if (
          (studioType === 'Image' || studioType === 'RawImage') &&
          ref.propertyPath === 'm_Material'
        ) {
          const name = extractAssetDisplayName(ref.assetPath, ref.subAssetName);
          if (!materialSet.has(name)) {
            materialSet.add(name);
            materials.push(name);
          }
          if (studioType === 'Image') {
            imageHasCustomMaterial = true;
          }
        } else if (
          studioType === 'TMP_Text' &&
          ref.propertyPath === 'm_sharedMaterial' &&
          isCustomTmpFontMaterial(ref.assetPath)
        ) {
          const name = extractAssetDisplayName(ref.assetPath, ref.subAssetName);
          if (!materialSet.has(name)) {
            materialSet.add(name);
            materials.push(name);
          }
        }
      }
    }
  }

  if (customComps) {
    for (const cc of customComps) {
      const shortLower = (cc.shortName || '').toLowerCase();
      const fullLower = (cc.typeName || '').toLowerCase();
      // Ignore SoftMask family (first-class supported components, not unrendered FX)
      if (
        shortLower === 'softmask' ||
        shortLower === 'softmaskable' ||
        shortLower === 'maskingshape' ||
        fullLower.includes('coffee.uisoftmask.')
      ) {
        continue;
      }

      const isFx =
        cc.isGraphicEffect === true ||
        GENERIC_GRAPHIC_FX_NAMES.has(shortLower) ||
        GENERIC_GRAPHIC_FX_NAMESPACE_PREFIXES.some((p) => fullLower.includes(p));

      if (isFx) {
        const label = cc.shortName || cc.typeName;
        if (!fxSet.has(label)) {
          fxSet.add(label);
          fxComponents.push(label);
        }
      }
    }
  }

  if (materials.length === 0 && fxComponents.length === 0) {
    specialFxCache.set(node, EMPTY_SPECIAL_FX);
    return EMPTY_SPECIAL_FX;
  }

  const enabledImage = node.components.find(
    (c) => c.type === 'Image' && c.enabled
  );
  const isShaderOnlyImage = Boolean(
    enabledImage &&
      enabledImage.type === 'Image' &&
      !enabledImage.spriteId &&
      imageHasCustomMaterial
  );

  const info: NodeSpecialFxInfo = {
    hasSpecialFx: true,
    materials,
    fxComponents,
    isShaderOnlyImage,
    summaryLabel: materials[0] ?? fxComponents[0] ?? '',
  };
  specialFxCache.set(node, info);
  return info;
}
