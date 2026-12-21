import type {
  AlternativeKind,
  CommentCategory,
  ScreenKind,
  TransitionAction,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import { parseVec2 } from '../core/color.js';
import { validationError } from '../core/errors.js';
import { updateSpriteMetaOp } from './assetOps.js';
import {
  addCommentOp,
  addCommentReplyOp,
  deleteCommentOp,
  setCommentResolvedOp,
} from './commentOps.js';
import { addComponentOp, removeComponentOp, setComponentOp } from './componentOps.js';
import { addTreeFromDslOp, buildScreenFromDslOp, DslNodeSpec, DslScreenSpec } from './dslBuilder.js';
import { deleteTransitionOp, upsertTransitionOp } from './flowOps.js';
import {
  addWidgetNodeOp,
  applyNodeAnchorPresetOp,
  applyNodeStretchOffsetsOp,
  deleteNodesOp,
  dropSpriteNodeOp,
  duplicateNodeOp,
  reanchorNodeOp,
  reorderNodeOp,
  reparentNodeOp,
  repivotNodeOp,
  resolveEditableContainer,
  updateNodeOp,
  WidgetKind,
} from './nodeOps.js';
import {
  addFeatureOp,
  addScreenAlternativeOp,
  addScreenOrPopupOp,
  applyAlternativeOverridesOp,
  assertValidProject,
  batchReskinAlternativeOp,
  cloneProject,
  convertScreenAlternativeOp,
  deleteFeatureOp,
  deleteScreenAlternativeOp,
  deleteScreenOp,
  duplicateScreenAlternativeOp,
  duplicateScreenOp,
  promoteAlternativeToDefaultOp,
  renameScreenOp,
  revertAlternativeOverridesOp,
  setAlternativeOverrideOp,
  updateCanvasConfigOp,
  updatePopupOptionsOp,
  updateScreenAlternativeOp,
} from './projectOps.js';
import {
  applyTemplateOverridesToSourceOp,
  groupNodeAsTemplateOp,
  instantiateTemplateOp,
  setTemplateOverrideOp,
  swapTemplateInVisualAltOp,
  unpackTemplateInstanceOp,
} from './templateOps.js';

export interface BatchStep {
  op: string;
  [key: string]: unknown;
}

export interface BatchExecutionResult {
  project: UIStudioProject;
  stepCount: number;
  results: { step: number; op: string; result: unknown }[];
}

export function executeBatchOps(
  sourceProject: UIStudioProject,
  steps: BatchStep[]
): BatchExecutionResult {
  if (!Array.isArray(steps) || steps.length === 0) {
    throw validationError('Batch payload must be a non-empty array of operations (or { operations: [...] }).');
  }

  // Clone once so any failure automatically rolls back the original project
  const draft = cloneProject(sourceProject);
  const results: { step: number; op: string; result: unknown }[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step.op !== 'string') {
      throw validationError(`Batch step #${i} is missing an "op" string.`);
    }

    try {
      const result = runSingleBatchStep(draft, step);
      results.push({ step: i, op: step.op, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw validationError(
        `Batch failed at step #${i} (${step.op}): ${msg}. All changes rolled back.`,
        { failedStep: i, op: step.op }
      );
    }
  }

  assertValidProject(draft);
  return {
    project: draft,
    stepCount: steps.length,
    results,
  };
}

function getContainer(draft: UIStudioProject, step: BatchStep) {
  return resolveEditableContainer(draft, {
    screenRef: typeof step.screen === 'string' ? step.screen : undefined,
    alternativeRef:
      typeof step.alternative === 'string' ? step.alternative : undefined,
    templateRef: typeof step.template === 'string' ? step.template : undefined,
  });
}

function runSingleBatchStep(draft: UIStudioProject, step: BatchStep): unknown {
  switch (step.op) {
    case 'canvas.set':
      return updateCanvasConfigOp(
        draft,
        (step.config as Record<string, unknown>) ?? {}
      );

    case 'feature.create':
      return addFeatureOp(draft, String(step.name ?? 'New Feature'), {
        color: typeof step.color === 'string' ? step.color : undefined,
        description:
          typeof step.description === 'string' ? step.description : undefined,
        withInitialScreen: step.withInitialScreen !== false,
      });

    case 'feature.delete':
      return deleteFeatureOp(draft, String(step.feature));

    case 'screen.create':
      return addScreenOrPopupOp(
        draft,
        String(step.feature),
        String(step.name),
        (step.kind as ScreenKind) ?? 'screen'
      );

    case 'screen.build':
      return buildScreenFromDslOp(
        draft,
        (step.spec as DslScreenSpec) ?? (step as unknown as DslScreenSpec),
        { replace: Boolean(step.replace) }
      );

    case 'screen.rename':
      return renameScreenOp(draft, String(step.screen), String(step.name));

    case 'screen.duplicate':
      return duplicateScreenOp(
        draft,
        String(step.screen),
        typeof step.name === 'string' ? step.name : undefined
      );

    case 'screen.delete':
      return deleteScreenOp(draft, String(step.screen));

    case 'screen.popupOptions':
      return updatePopupOptionsOp(draft, String(step.screen), {
        backdropColor: step.backdropColor,
        closeOnBackdropClick:
          typeof step.closeOnBackdropClick === 'boolean'
            ? step.closeOnBackdropClick
            : undefined,
        previewBackdropScreenRef:
          step.previewBackdropScreen !== undefined
            ? (step.previewBackdropScreen as string | null)
            : undefined,
      });

    case 'alt.create':
      return addScreenAlternativeOp(draft, String(step.screen), {
        name: String(step.name),
        kind: (step.kind as AlternativeKind) ?? 'state',
        from: typeof step.from === 'string' ? step.from : 'default',
        description:
          typeof step.description === 'string' ? step.description : undefined,
      });

    case 'alt.rename':
      return updateScreenAlternativeOp(
        draft,
        String(step.screen),
        String(step.alternative),
        { name: String(step.name) }
      );

    case 'alt.duplicate':
      return duplicateScreenAlternativeOp(
        draft,
        String(step.screen),
        String(step.alternative),
        typeof step.name === 'string' ? step.name : undefined
      );

    case 'alt.convert':
      return convertScreenAlternativeOp(
        draft,
        String(step.screen),
        String(step.alternative),
        String(step.to ?? step.kind) as AlternativeKind,
        { force: Boolean(step.force) }
      );

    case 'alt.promote':
      return promoteAlternativeToDefaultOp(
        draft,
        String(step.screen),
        String(step.alternative)
      );

    case 'alt.override.set':
      return setAlternativeOverrideOp(
        draft,
        String(step.screen),
        String(step.alternative),
        {
          nodeRef: String(step.node),
          propertyPath: String(step.propertyPath),
          value: step.value,
        }
      );

    case 'alt.override.revert':
      return revertAlternativeOverridesOp(
        draft,
        String(step.screen),
        String(step.alternative),
        {
          nodeRef: typeof step.node === 'string' ? step.node : undefined,
          propertyPath:
            typeof step.propertyPath === 'string'
              ? step.propertyPath
              : undefined,
        }
      );

    case 'alt.apply':
      return applyAlternativeOverridesOp(
        draft,
        String(step.screen),
        String(step.alternative),
        {
          nodeRef: typeof step.node === 'string' ? step.node : undefined,
        }
      );

    case 'alt.reskin':
      return batchReskinAlternativeOp(
        draft,
        String(step.screen),
        String(step.alternative),
        {
          replaceFonts: Array.isArray(step.replaceFonts)
            ? (step.replaceFonts as Array<{ from: string | null; to: string | null }>)
            : undefined,
          replaceSprites: Array.isArray(step.replaceSprites)
            ? (step.replaceSprites as Array<{ from: string | null; to: string | null }>)
            : undefined,
          replaceColors: Array.isArray(step.replaceColors)
            ? (step.replaceColors as Array<{ from: unknown; to: unknown; tolerance?: number }>)
            : undefined,
        }
      );

    case 'alt.delete':
      return deleteScreenAlternativeOp(
        draft,
        String(step.screen),
        String(step.alternative)
      );

    case 'node.dropSprite': {
      const c = getContainer(draft, step);
      return dropSpriteNodeOp(draft, c, {
        spriteRef: String(step.sprite),
        parentRef: typeof step.parent === 'string' ? step.parent : 'root',
        position: step.pos !== undefined ? parseVec2(step.pos, 'pos') : undefined,
        name: typeof step.name === 'string' ? step.name : undefined,
      });
    }

    case 'node.add': {
      const c = getContainer(draft, step);
      return addWidgetNodeOp(draft, c, {
        widget: (step.widget as WidgetKind) ?? 'Empty',
        parentRef: typeof step.parent === 'string' ? step.parent : 'root',
        name: typeof step.name === 'string' ? step.name : undefined,
        position: step.pos !== undefined ? parseVec2(step.pos, 'pos') : undefined,
        size: step.size !== undefined ? parseVec2(step.size, 'size') : undefined,
        anchorPreset: typeof step.anchor === 'string' ? step.anchor : undefined,
      });
    }

    case 'node.addTree': {
      const c = getContainer(draft, step);
      return addTreeFromDslOp(
        draft,
        c,
        typeof step.parent === 'string' ? step.parent : 'root',
        (step.tree ?? step.nodes ?? step.children) as DslNodeSpec | DslNodeSpec[]
      );
    }

    case 'node.set': {
      const c = getContainer(draft, step);
      return updateNodeOp(draft, c, String(step.node), {
        name: typeof step.name === 'string' ? step.name : undefined,
        active: typeof step.active === 'boolean' ? step.active : undefined,
        locked: typeof step.locked === 'boolean' ? step.locked : undefined,
        rectTransform:
          step.rectTransform || step.pos !== undefined || step.size !== undefined
            ? {
                ...((step.rectTransform as Record<string, unknown>) ?? {}),
                ...(step.pos !== undefined
                  ? { anchoredPosition: parseVec2(step.pos, 'pos') }
                  : {}),
                ...(step.size !== undefined
                  ? { sizeDelta: parseVec2(step.size, 'size') }
                  : {}),
              }
            : undefined,
      });
    }

    case 'node.anchor': {
      const c = getContainer(draft, step);
      return applyNodeAnchorPresetOp(
        draft,
        c,
        String(step.node),
        String(step.preset),
        {
          alsoSetPivot: Boolean(step.alsoSetPivot ?? step.pivot),
          alsoSetPosition: Boolean(step.alsoSetPosition ?? step.snap),
        }
      );
    }

    case 'node.stretch': {
      const c = getContainer(draft, step);
      return applyNodeStretchOffsetsOp(
        draft,
        c,
        String(step.node),
        (step.offsets as Record<string, number>) ?? {}
      );
    }

    case 'node.reanchor': {
      const c = getContainer(draft, step);
      return reanchorNodeOp(
        draft,
        c,
        String(step.node),
        parseVec2(step.anchorMin, 'anchorMin'),
        parseVec2(step.anchorMax, 'anchorMax')
      );
    }

    case 'node.repivot': {
      const c = getContainer(draft, step);
      return repivotNodeOp(
        draft,
        c,
        String(step.node),
        parseVec2(step.pivot, 'pivot')
      );
    }

    case 'node.reorder': {
      const c = getContainer(draft, step);
      const target =
        step.index === 'front' ||
        step.index === 'back' ||
        step.index === 'up' ||
        step.index === 'down'
          ? step.index
          : Number(step.index);
      return reorderNodeOp(draft, c, String(step.node), target);
    }

    case 'node.reparent': {
      const c = getContainer(draft, step);
      return reparentNodeOp(
        draft,
        c,
        String(step.node),
        String(step.newParent),
        {
          index: typeof step.index === 'number' ? step.index : undefined,
          keepVisual: step.keepVisual !== false,
        }
      );
    }

    case 'node.duplicate': {
      const c = getContainer(draft, step);
      return duplicateNodeOp(
        draft,
        c,
        String(step.node),
        typeof step.name === 'string' ? step.name : undefined
      );
    }

    case 'node.delete': {
      const c = getContainer(draft, step);
      const nodes = Array.isArray(step.nodes)
        ? step.nodes.map(String)
        : [String(step.node)];
      return deleteNodesOp(draft, c, nodes, {
        forceShared: Boolean(step.forceShared),
      });
    }

    case 'comp.add': {
      const c = getContainer(draft, step);
      return addComponentOp(
        draft,
        c,
        String(step.node),
        String(step.type),
        (step.values as Record<string, unknown>) ?? {}
      );
    }

    case 'comp.set': {
      const c = getContainer(draft, step);
      return setComponentOp(
        draft,
        c,
        String(step.node),
        String(step.type),
        (step.values as Record<string, unknown>) ?? {}
      );
    }

    case 'comp.remove': {
      const c = getContainer(draft, step);
      return removeComponentOp(draft, c, String(step.node), String(step.type), {
        forceShared: Boolean(step.forceShared),
      });
    }

    case 'template.group': {
      const c = getContainer(draft, step);
      return groupNodeAsTemplateOp(draft, c, String(step.node), {
        name: typeof step.name === 'string' ? step.name : undefined,
      });
    }

    case 'template.instantiate': {
      const c = getContainer(draft, step);
      return instantiateTemplateOp(draft, c, String(step.prefab ?? step.sourceTemplate), {
        parentRef: typeof step.parent === 'string' ? step.parent : 'root',
        position: step.pos !== undefined ? parseVec2(step.pos, 'pos') : undefined,
        name: typeof step.name === 'string' ? step.name : undefined,
      });
    }

    case 'template.swap': {
      const c = getContainer(draft, step);
      return swapTemplateInVisualAltOp(
        draft,
        c,
        String(step.node),
        step.revert ? null : String(step.prefab ?? step.sourceTemplate ?? 'default')
      );
    }

    case 'template.override': {
      const c = getContainer(draft, step);
      return setTemplateOverrideOp(draft, c, String(step.node), {
        targetSourceNodeId:
          typeof step.targetSourceNodeId === 'string'
            ? step.targetSourceNodeId
            : undefined,
        propertyPath: String(step.propertyPath),
        value: step.value,
      });
    }

    case 'template.apply': {
      const c = getContainer(draft, step);
      return applyTemplateOverridesToSourceOp(draft, c, String(step.node));
    }

    case 'template.unpack': {
      const c = getContainer(draft, step);
      return unpackTemplateInstanceOp(draft, c, String(step.node));
    }

    case 'flow.connect':
      return upsertTransitionOp(draft, {
        sourceScreenRef: String(step.screen),
        sourceAlternativeRef:
          typeof step.sourceAlt === 'string' ? step.sourceAlt : null,
        sourceButtonNodeRef: String(step.button),
        action: step.action as TransitionAction,
        targetScreenRef:
          step.target !== undefined ? (step.target as string | null) : null,
        targetAlternativeRef:
          typeof step.targetAlt === 'string' ? step.targetAlt : null,
        label: typeof step.label === 'string' ? step.label : undefined,
      });

    case 'flow.disconnect':
      return deleteTransitionOp(draft, String(step.transition));

    case 'comment.add':
      return addCommentOp(draft, String(step.screen), {
        body: String(step.body),
        category: (step.category as CommentCategory) ?? 'note',
        nodeRef: typeof step.node === 'string' ? step.node : undefined,
        author: typeof step.author === 'string' ? step.author : undefined,
      });

    case 'comment.reply':
      return addCommentReplyOp(draft, String(step.screen), String(step.comment), {
        body: String(step.body),
        author: typeof step.author === 'string' ? step.author : undefined,
      });

    case 'asset.sprite.nineSlice':
      return updateSpriteMetaOp(draft, String(step.sprite), {
        border: step.border as { left: number; bottom: number; right: number; top: number },
        ...(typeof step.pixelsPerUnit === 'number'
          ? { pixelsPerUnit: step.pixelsPerUnit }
          : {}),
      });

    case 'comment.resolve':
      return setCommentResolvedOp(
        draft,
        String(step.screen),
        String(step.comment),
        true
      );

    case 'comment.delete':
      return deleteCommentOp(draft, String(step.screen), String(step.comment));

    default:
      throw validationError(`Unsupported batch op "${step.op}".`);
  }
}
