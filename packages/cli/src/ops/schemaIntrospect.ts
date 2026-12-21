import type { Command } from 'commander';
import {
  canvasScalerConfigSchema,
  commentCategorySchema,
  createDefaultComponent,
  DEFAULT_CANVAS_CONFIG,
  screenTransitionSchema,
  UIComponentType,
  uiComponentSchema,
  unityPrefabImportModeSchema,
} from '@unity-ui-studio/schema';
import { UNITY_ANCHOR_PRESETS } from '@unity-ui-studio/layout-engine';
import { ALL_COMPONENT_TYPES, resolveComponentType } from './componentOps.js';
import { ALL_WIDGET_KINDS } from './nodeOps.js';

interface ZodDefLike {
  typeName?: string;
  innerType?: { _def?: ZodDefLike };
  values?: unknown[];
  value?: unknown;
  type?: { _def?: ZodDefLike };
  shape?: () => Record<string, { _def?: ZodDefLike }>;
  checks?: { kind?: string; value?: number }[];
  options?: { _def?: ZodDefLike }[];
}

export interface IntrospectedFieldSchema {
  type: string;
  optional?: boolean;
  nullable?: boolean;
  enum?: unknown[];
  min?: number;
  max?: number;
  int?: boolean;
  items?: IntrospectedFieldSchema;
  fields?: Record<string, IntrospectedFieldSchema>;
  default?: unknown;
}

/**
 * Introspects a Zod v3 schema node directly into a clean JSON-friendly descriptor
 * so AI agents always get exact enum values, constraints, and nested object shapes
 * with zero manual drift from @unity-ui-studio/schema.
 */
export function describeZodSchema(
  schema: { _def?: ZodDefLike } | undefined,
  sampleDefault?: unknown
): IntrospectedFieldSchema {
  if (!schema?._def) {
    return {
      type: sampleDefault === null ? 'nullable' : typeof sampleDefault,
      ...(sampleDefault !== undefined ? { default: sampleDefault } : {}),
    };
  }

  let def: ZodDefLike | undefined = schema._def;
  let optional = false;
  let nullable = false;

  while (
    def &&
    (def.typeName === 'ZodOptional' ||
      def.typeName === 'ZodNullable' ||
      def.typeName === 'ZodDefault')
  ) {
    if (def.typeName === 'ZodOptional') optional = true;
    if (def.typeName === 'ZodNullable') nullable = true;
    def = def.innerType?._def;
  }

  const base: IntrospectedFieldSchema = {
    type: 'unknown',
    ...(optional ? { optional: true } : {}),
    ...(nullable ? { nullable: true } : {}),
  };

  if (!def) return base;

  switch (def.typeName) {
    case 'ZodString':
      base.type = 'string';
      break;
    case 'ZodBoolean':
      base.type = 'boolean';
      break;
    case 'ZodNumber': {
      base.type = 'number';
      for (const chk of def.checks ?? []) {
        if (chk.kind === 'min' && typeof chk.value === 'number') base.min = chk.value;
        if (chk.kind === 'max' && typeof chk.value === 'number') base.max = chk.value;
        if (chk.kind === 'int') base.int = true;
      }
      break;
    }
    case 'ZodEnum':
      base.type = 'enum';
      base.enum = Array.isArray(def.values) ? [...def.values] : [];
      break;
    case 'ZodLiteral':
      base.type = 'literal';
      base.enum = [def.value];
      break;
    case 'ZodArray':
      base.type = 'array';
      base.items = describeZodSchema(def.type);
      break;
    case 'ZodObject': {
      base.type = 'object';
      const shape = typeof def.shape === 'function' ? def.shape() : {};
      const fields: Record<string, IntrospectedFieldSchema> = {};
      const sampleObj =
        sampleDefault && typeof sampleDefault === 'object' && !Array.isArray(sampleDefault)
          ? (sampleDefault as Record<string, unknown>)
          : undefined;
      for (const [k, v] of Object.entries(shape)) {
        fields[k] = describeZodSchema(v, sampleObj?.[k]);
      }
      base.fields = fields;
      break;
    }
    case 'ZodUnion':
      base.type = 'union';
      break;
    default:
      base.type = def.typeName?.replace(/^Zod/, '').toLowerCase() ?? 'unknown';
      break;
  }

  if (sampleDefault !== undefined && base.type !== 'object') {
    base.default = sampleDefault;
  }
  return base;
}

function getComponentZodMap(): Map<string, { _def?: ZodDefLike }> {
  const map = new Map<string, { _def?: ZodDefLike }>();
  const options = (
    uiComponentSchema as unknown as { options?: { _def?: ZodDefLike }[] }
  ).options;
  if (Array.isArray(options)) {
    for (const opt of options) {
      const shape = typeof opt._def?.shape === 'function' ? opt._def.shape() : {};
      const typeLiteral = shape?.type?._def?.value;
      if (typeof typeLiteral === 'string') {
        map.set(typeLiteral, opt);
      }
    }
  }
  return map;
}

export function getComponentSchemaInfo(rawType?: string) {
  const zodMap = getComponentZodMap();

  if (rawType) {
    const type = resolveComponentType(rawType);
    const defaults = createDefaultComponent(type);
    const zodObj = zodMap.get(type);
    const described = describeZodSchema(zodObj, defaults);
    const fields = described.fields ?? {};
    delete fields.type;

    return {
      type,
      defaults,
      fields,
      shorthands: {
        colors: 'Any *color field accepts #RGB, #RRGGBB, #RRGGBBAA, rgba(...), or {r,g,b,a}',
        assets: 'sprite / spriteId, texture / textureId, font / fontId accept ID, exact Name, or Unity GUID/path',
        padding: 'padding / margin accept number, [h,v], [l,r,t,b], "l,r,t,b", or {left,right,top,bottom}',
        nestedPaths: 'Use dot paths with `comp set`, e.g. --set fontStyle.bold=true --set colors.normalColor=#FFFFFF',
      },
    };
  }

  return ALL_COMPONENT_TYPES.map((type: UIComponentType) => {
    const def = createDefaultComponent(type);
    const zodObj = zodMap.get(type);
    const described = describeZodSchema(zodObj, def);
    const enumFields: Record<string, unknown[]> = {};
    for (const [k, f] of Object.entries(described.fields ?? {})) {
      if (k === 'type') continue;
      if (f.enum && f.enum.length > 0) enumFields[k] = f.enum;
    }
    return {
      type,
      fields: Object.keys(def).filter((k) => k !== 'type'),
      ...(Object.keys(enumFields).length > 0 ? { enums: enumFields } : {}),
    };
  });
}

export function getEnumsSchemaInfo() {
  const canvasFields = describeZodSchema(
    canvasScalerConfigSchema as unknown as { _def?: ZodDefLike },
    DEFAULT_CANVAS_CONFIG
  ).fields;
  const transitionFields = describeZodSchema(
    screenTransitionSchema as unknown as { _def?: ZodDefLike }
  ).fields;

  return {
    canvasConfig: canvasFields,
    screenKind: ['screen', 'popup'],
    alternativeKind: ['state', 'visual', 'standalone'],
    transitionAction: transitionFields?.action?.enum ?? [
      'openScreen',
      'openPopup',
      'closePopup',
      'goBack',
    ],
    commentCategory:
      describeZodSchema(commentCategorySchema as unknown as { _def?: ZodDefLike })
        .enum ?? ['note', 'spec', 'fix', 'question'],
    unityPrefabImportMode:
      describeZodSchema(
        unityPrefabImportModeSchema as unknown as { _def?: ZodDefLike }
      ).enum ?? ['direct', 'variant'],
    assetFavoriteKind: ['template', 'sprite', 'atlas', 'font'],
    cssVisualPolicies: ['rasterize', 'strict', 'approximate'],
    widgetKinds: [...ALL_WIDGET_KINDS],
    anchorPresets: UNITY_ANCHOR_PRESETS.map((p) => p.id),
  };
}

export function getBatchSchemaInfo() {
  return {
    description:
      'Transactional batch execution (`uistudio batch --file ops.json [--dry-run]`). Accepts either BatchStep[] or { operations: BatchStep[] }. Rolls back completely if any step fails.',
    commonContainerFields:
      'Node/component/template steps accept `screen` (+ optional `alternative`) OR `template`.',
    operations: [
      { op: 'canvas.set', fields: ['config (Partial<CanvasScalerConfig>)'] },
      { op: 'feature.create', fields: ['name', 'color?', 'description?', 'withInitialScreen?'] },
      { op: 'feature.delete', fields: ['feature'] },
      { op: 'screen.create', fields: ['feature', 'name', 'kind? ("screen"|"popup")'] },
      { op: 'screen.build', fields: ['spec (DslScreenSpec)', 'replace?'] },
      { op: 'screen.rename', fields: ['screen', 'name'] },
      { op: 'screen.duplicate', fields: ['screen', 'name?'] },
      { op: 'screen.delete', fields: ['screen'] },
      { op: 'screen.popupOptions', fields: ['screen', 'backdropColor?', 'closeOnBackdropClick?', 'previewBackdropScreen?'] },
      { op: 'alt.create', fields: ['screen', 'name', 'kind? ("state"|"visual"|"standalone")', 'from?', 'description?'] },
      { op: 'alt.rename', fields: ['screen', 'alternative', 'name'] },
      { op: 'alt.duplicate', fields: ['screen', 'alternative', 'name?'] },
      { op: 'alt.convert', fields: ['screen', 'alternative', 'to ("state"|"visual"|"standalone")', 'force?'] },
      { op: 'alt.promote', fields: ['screen', 'alternative'] },
      { op: 'alt.override.set', fields: ['screen', 'alternative', 'node', 'propertyPath', 'value'] },
      { op: 'alt.override.revert', fields: ['screen', 'alternative', 'node?', 'propertyPath?'] },
      { op: 'alt.apply', fields: ['screen', 'alternative', 'node?'] },
      { op: 'alt.reskin', fields: ['screen', 'alternative', 'replaceFonts?', 'replaceSprites?', 'replaceColors?'] },
      { op: 'alt.delete', fields: ['screen', 'alternative'] },
      { op: 'node.add', fields: ['screen|template', 'widget', 'parent?', 'name?', 'pos?', 'size?', 'anchor?'] },
      { op: 'node.addTree', fields: ['screen|template', 'parent?', 'tree (DslNodeSpec|DslNodeSpec[])'] },
      { op: 'node.dropSprite', fields: ['screen|template', 'sprite', 'parent?', 'pos?', 'name?'] },
      { op: 'node.set', fields: ['screen|template', 'node', 'name?', 'active?', 'locked?', 'pos?', 'size?', 'rectTransform?'] },
      { op: 'node.anchor', fields: ['screen|template', 'node', 'preset', 'pivot?', 'snap?'] },
      { op: 'node.stretch', fields: ['screen|template', 'node', 'offsets ({left,right,top,bottom})'] },
      { op: 'node.reanchor', fields: ['screen|template', 'node', 'anchorMin', 'anchorMax'] },
      { op: 'node.repivot', fields: ['screen|template', 'node', 'pivot'] },
      { op: 'node.reparent', fields: ['screen|template', 'node', 'newParent', 'index?', 'keepVisual?'] },
      { op: 'node.reorder', fields: ['screen|template', 'node', 'index ("front"|"back"|number)'] },
      { op: 'node.duplicate', fields: ['screen|template', 'node', 'name?'] },
      { op: 'node.delete', fields: ['screen|template', 'node | nodes[]'] },
      { op: 'comp.add', fields: ['screen|template', 'node', 'type', 'values?'] },
      { op: 'comp.set', fields: ['screen|template', 'node', 'type', 'values'] },
      { op: 'comp.remove', fields: ['screen|template', 'node', 'type'] },
      { op: 'template.group', fields: ['screen', 'node', 'name?'] },
      { op: 'template.instantiate', fields: ['screen', 'prefab', 'parent?', 'pos?', 'name?'] },
      { op: 'template.swap', fields: ['screen', 'alternative (visual)', 'node', 'prefab?', 'revert?'] },
      { op: 'template.override', fields: ['screen', 'node', 'targetSourceNodeId?', 'propertyPath', 'value'] },
      { op: 'template.apply', fields: ['screen', 'node'] },
      { op: 'template.unpack', fields: ['screen', 'node'] },
      { op: 'asset.sprite.nineSlice', fields: ['sprite', 'border ({left,bottom,right,top})', 'pixelsPerUnit?'] },
      {
        op: 'flow.connect',
        fields: ['screen', 'button', 'action', 'sourceAlt?', 'target?', 'targetAlt?', 'label?'],
      },
      { op: 'flow.disconnect', fields: ['transition'] },
      { op: 'comment.add', fields: ['screen', 'body', 'category?', 'node?', 'author?'] },
      { op: 'comment.reply', fields: ['screen', 'comment', 'body', 'author?'] },
      { op: 'comment.resolve', fields: ['screen', 'comment'] },
      { op: 'comment.delete', fields: ['screen', 'comment'] },
    ],
  };
}

export interface IntrospectedCommand {
  command: string;
  aliases: string[];
  description: string;
  arguments: { name: string; required: boolean; variadic: boolean; description: string }[];
  options: { flags: string; description: string; defaultValue?: unknown; mandatory: boolean }[];
}

export function introspectCliCommands(
  program: Command,
  groupFilter?: string
): {
  globalOptions: IntrospectedCommand['options'];
  commands: IntrospectedCommand[];
} {
  const globalOptions = program.options.map((o) => ({
    flags: o.flags,
    description: o.description,
    ...(o.defaultValue !== undefined ? { defaultValue: o.defaultValue } : {}),
    mandatory: Boolean(o.mandatory),
  }));

  const commands: IntrospectedCommand[] = [];
  const filterLower = groupFilter?.trim().toLowerCase();

  const walk = (cmd: Command, prefix: string) => {
    const subs = cmd.commands;
    for (const sub of subs) {
      const name = sub.name();
      if (name === 'help') continue;
      const full = prefix ? `${prefix} ${name}` : name;

      if (filterLower && !full.toLowerCase().startsWith(filterLower)) {
        const aliasMatch = sub
          .aliases()
          .some((a) => (prefix ? `${prefix} ${a}` : a).toLowerCase().startsWith(filterLower));
        if (!aliasMatch) continue;
      }

      if (sub.commands.length === 0) {
        commands.push({
          command: full,
          aliases: sub.aliases(),
          description: sub.description(),
          arguments: sub.registeredArguments.map((a) => ({
            name: a.name(),
            required: a.required,
            variadic: a.variadic,
            description: a.description,
          })),
          options: sub.options.map((o) => ({
            flags: o.flags,
            description: o.description,
            ...(o.defaultValue !== undefined ? { defaultValue: o.defaultValue } : {}),
            mandatory: Boolean(o.mandatory),
          })),
        });
      } else {
        walk(sub, full);
      }
    }
  };

  walk(program, '');
  return { globalOptions, commands };
}

export function getDslSchemaInfo() {
  return {
    screenSpec: {
      name: 'string (required)',
      feature: 'string (feature ID or name; defaults to first feature)',
      kind: "'screen' | 'popup' (default 'screen')",
      popupOptions: {
        backdropColor: 'hex "#RRGGBBAA" | rgba(...) | {r,g,b,a}',
        closeOnBackdropClick: 'boolean',
        previewBackdropScreen: 'screen ID or name | null',
      },
      children: 'DslNodeSpec[]',
    },
    nodeSpec: {
      ref: 'optional local identifier usable as "@refName" in nodeId fields',
      name: 'string',
      active: 'boolean (default true)',
      widget: ALL_WIDGET_KINDS,
      template: 'reusable template ID or name',
      overrides: '{ color, sprite, imageType, label, labelColor, labelFontSize, font, ... }',
      anchor: UNITY_ANCHOR_PRESETS.map((p) => p.id),
      stretch: '{ left, right, top, bottom }',
      pos: '[x, y] | "x,y" | {x, y} (Unity Y-up anchoredPosition)',
      size: '[w, h] | "w,h" | {x, y} (sizeDelta)',
      pivot: '[px, py] (0..1, default [0.5, 0.5])',
      rotationZ: 'number (degrees CCW)',
      scale: '[sx, sy]',
      components:
        'Array<{ type: UIComponentType, ...fields }> (supports hex colors, sprite/font names, padding shorthands, @ref nodeIds)',
      transition:
        "{ action: 'openScreen'|'openPopup'|'closePopup'|'goBack', target?: string, targetAlternative?: string, label?: string }",
      children: 'DslNodeSpec[]',
    },
  };
}

export function getWebContractInfo() {
  return {
    exportCommand:
      'uistudio web export <screen> --out-dir <dir> [--single-file <file.html>]',
    importCommand:
      'uistudio web import <file.html> [--screen <existing> --merge | --feature <f> --name <n> --kind screen|popup] [--css-visuals rasterize|strict|approximate] [--infer-anchors]',
    supportedDataAttributes: {
      'data-uistudio-root': 'Marks the canvas root container element',
      'data-uistudio-id':
        'Preserves node ID, Unity scripts/events, transitions & Direct Prefab bindings on --merge',
      'data-name': 'Unity GameObject name',
      'data-anchor':
        'Explicit Unity anchor preset (e.g. top-stretch, middle-center, stretch-full)',
      'data-sprite': 'Existing SpriteAsset ID or name in project',
      'data-image-type': 'Simple | Sliced | Tiled | Filled',
      'data-font': 'Existing FontAsset ID or name in project',
      'data-uistudio-widget':
        'Explicit Unity widget hint (Button, Toggle, Slider, TMP_InputField, TMP_Dropdown, ScrollRect)',
      'data-transition':
        'Transition shorthand e.g. "openPopup:ConfirmModal", "openScreen:Shop@Empty", or "closePopup"',
      'data-uistudio-ignore':
        'Exclude element from import (used for preview backdrop layers)',
    },
    cssVisualPolicies: {
      rasterize:
        'Default: rasterizes CSS border-radius/gradients/box-shadow/svg to deduplicated local PNG sprites with auto 9-slice detection.',
      strict:
        'Fails or flags non-uGUI CSS visuals so teams stick strictly to Design System sprites.',
      approximate:
        'Falls back to solid-color Image components with structured warnings.',
    },
  };
}

export function getAiGuideMarkdown(): string {
  return `# Unity UI Studio CLI (uistudio) — AI Agent Guide

## Self-Discovery Commands (Start Here!)
- \`uistudio schema commands [group] --json\` — full machine-readable catalog of EVERY command, argument, flag, and default!
- \`uistudio schema components --json\` / \`uistudio schema component <type> --json\` — exact Zod field types, enum values, nested objects, and defaults for all ${ALL_COMPONENT_TYPES.length} uGUI/TMP/SoftMask components.
- \`uistudio plugin status\` / \`uistudio plugin install\` — auto-detect and install the official plugin/skills for Codex, Claude Code, and Antigravity.
- \`uistudio schema enums --json\` — CanvasScaler, TransitionAction, CommentCategory, widgets, anchors, and policies.
- \`uistudio schema dsl --json\` / \`uistudio schema batch --json\` / \`uistudio schema web-contract --json\`.

## Core Principles
- Pass \`--json\` on any command for deterministic \`{ ok, command, data, warnings?, error? }\` output.
- All refs accept **ID, exact Name, or Path** (e.g. \`"Main/MainScreen"\`, \`"Header/Title"\`, \`"List/Item[1]"\`, \`"inst_123::src_456"\`).
- Unity uGUI coordinates are **Y-up** (\`+Y\` = up, \`-Y\` = down), pivot \`(0,0)\` = bottom-left, \`(1,1)\` = top-right.
- Colors accept \`#RRGGBB\`, \`#RRGGBBAA\`, \`rgba(...)\`, or Unity \`{r,g,b,a}\` (0..1).
- Unity allows at most **1 MaskableGraphic** (\`Image\`, \`RawImage\`, or \`TMP_Text\`) per GameObject. Put text on a child node of an Image/Button.
- When Unity UI Studio Desktop/Web is running, CLI edits sync live to the open editor via WebSocket. When closed, CLI edits disk directly.

## Fast Discovery Workflow
1. \`uistudio status --json\` — verify workspace, bridge, and browser availability.
2. \`uistudio project list --json\` & \`uistudio project use "<name>"\` (or pass \`-p "<name>"\`).
3. \`uistudio project info\` — inspect features, screens, popups, templates, assets, and transitions.
4. \`uistudio screen tree "<screen>"\` — compact token-efficient hierarchy with computed layout rects.
5. \`uistudio node find "<screen>" [--component Button] [--text "Buy"] [--name "Card"]\` — search nodes without scanning full trees.

## Creation & Editing Workflows
### Option A: Native Declarative DSL (100% deterministic uGUI, fastest)
- \`uistudio screen build --file screen.json [--replace] [--dry-run]\` (\`--dry-run\` also runs multi-device audit!)
- \`uistudio node add-tree "<screen>" --parent "Content" --file items.json\`
- \`uistudio batch --file ops.json [--dry-run]\` (atomic transaction with full rollback on error)

### Option B: Studio <-> Web HTML/CSS Bridge (great for visual prototyping)
- Export existing screen to editable HTML/CSS: \`uistudio web export "<screen>" --out-dir ./web-ui\`
- Generate uGUI-safe HTML starter: \`uistudio web template --kind popup --out ./popup.html\`
- Validate HTML compatibility without importing: \`uistudio web check ./popup.html --json\`
- Import HTML/CSS into Studio:
  - New screen/popup: \`uistudio web import ./popup.html --feature "Shop" --name "DailyDeal" --kind popup --css-visuals rasterize --infer-anchors\`
  - Round-trip update preserving Unity scripts/GUIDs/transitions: \`uistudio web import ./web-ui/index.html --screen "<screen>" --merge\`

### Option C: Granular Imperative Edits & Unity Sync
- \`uistudio unity sync --unity-project "<path>" --folders Assets,Assets/UI --wait --merge\`
- \`uistudio unity catalog list --kind prefabs --json\` & \`uistudio screen import-unity-prefab <id> --feature Main --mode variant\`
- \`uistudio node reorder "<screen>" "<node>" front|back|<index>\`
- \`uistudio template override list|set|revert|apply "<screen>" "<instanceNode>"\`

## Visual Verification & Handoff Loop
1. \`uistudio audit "<screen>" --devices mobile-tall,iphone-se,hd-landscape --json\`
2. \`uistudio render screen "<screen>" --out preview.png --annotate --layout-out preview.layout.json\`
3. Inspect \`preview.png\`, fix issues, re-render clean PNG.
4. \`uistudio export impact\` & \`uistudio export zip --out handoff.uistudio.zip\` (or \`export unity\`).
`;
}

export function getInstallableSkillMarkdown(): string {
  return `---
name: unity-ui-studio-cli
description: Control Unity UI Studio via the uistudio CLI to inspect projects, build or edit Unity uGUI screens/popups/templates/flows, convert between HTML/CSS and uGUI, sync with Unity 6, audit multi-device layouts, export screen images, and hand off to Unity 6.
---

${getAiGuideMarkdown()}`;
}
