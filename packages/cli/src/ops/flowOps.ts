import {
  createId,
  ScreenTransition,
  TransitionAction,
  UIStudioProject,
} from '@unity-ui-studio/schema';
import {
  expandNodeTreeWithPrefabs,
  resolveScreenAlternativeTree,
} from '@unity-ui-studio/layout-engine';
import { validationError } from '../core/errors.js';
import {
  resolveAlternativeRef,
  resolveFeatureRef,
  resolveNodeRef,
  resolveScreenRef,
  resolveTransitionRef,
} from '../core/refs.js';
import { assertValidProject } from './projectOps.js';

export function upsertTransitionOp(
  project: UIStudioProject,
  opts: {
    sourceScreenRef: string;
    sourceAlternativeRef?: string | null;
    sourceButtonNodeRef: string;
    action: TransitionAction;
    targetScreenRef?: string | null;
    targetAlternativeRef?: string | null;
    label?: string;
  }
): ScreenTransition {
  const sourceScreen = resolveScreenRef(project, opts.sourceScreenRef);
  const sourceAlt = opts.sourceAlternativeRef
    ? resolveAlternativeRef(sourceScreen, opts.sourceAlternativeRef)
    : null;
  const sourceView = resolveScreenAlternativeTree(sourceScreen, sourceAlt?.id ?? null);
  const sourceRootId = sourceView.rootNodeId;
  const sourceNodes = sourceView.nodes;
  const expanded = expandNodeTreeWithPrefabs(
    sourceRootId,
    sourceNodes,
    project.prefabs
  );
  const sourceNode = resolveNodeRef(
    sourceRootId,
    expanded.nodes,
    opts.sourceButtonNodeRef
  );

  let targetScreenId: string | null = null;
  let targetAlternativeId: string | null = null;
  if (opts.action === 'openScreen' || opts.action === 'openPopup') {
    if (!opts.targetScreenRef) {
      throw validationError(
        `Transition action "${opts.action}" requires a target screen/popup.`
      );
    }
    const targetScreen = resolveScreenRef(project, opts.targetScreenRef);
    targetScreenId = targetScreen.id;
    if (opts.targetAlternativeRef) {
      targetAlternativeId = resolveAlternativeRef(
        targetScreen,
        opts.targetAlternativeRef
      ).id;
    }
  }

  const normSourceAltId = sourceAlt?.id ?? null;
  const existing = Object.values(project.transitions).find(
    (t) =>
      t.sourceScreenId === sourceScreen.id &&
      (t.sourceAlternativeId || null) === normSourceAltId &&
      t.sourceButtonNodeId === sourceNode.id
  );
  const id = existing?.id ?? createId('tr');
  const transition: ScreenTransition = {
    id,
    featureId: sourceScreen.featureId,
    sourceScreenId: sourceScreen.id,
    ...(normSourceAltId ? { sourceAlternativeId: normSourceAltId } : {}),
    sourceButtonNodeId: sourceNode.id,
    action: opts.action,
    targetScreenId,
    ...(targetAlternativeId ? { targetAlternativeId } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  };
  project.transitions[id] = transition;
  assertValidProject(project);
  return transition;
}

export function deleteTransitionOp(
  project: UIStudioProject,
  transitionRef: string
): { deletedTransitionId: string } {
  const tr = resolveTransitionRef(project, transitionRef);
  delete project.transitions[tr.id];
  return { deletedTransitionId: tr.id };
}

export interface FlowValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  transitionId?: string;
  screenId?: string;
  featureId?: string;
}

export function validateFlowOp(project: UIStudioProject): {
  valid: boolean;
  issues: FlowValidationIssue[];
  stats: {
    features: number;
    screens: number;
    transitions: number;
    unreachableScreens: string[];
  };
} {
  const issues: FlowValidationIssue[] = [];

  for (const tr of Object.values(project.transitions)) {
    const srcScreen = project.screens[tr.sourceScreenId];
    if (!srcScreen) {
      issues.push({
        severity: 'error',
        code: 'BROKEN_SOURCE_SCREEN',
        message: `Transition ${tr.id} references missing source screen "${tr.sourceScreenId}".`,
        transitionId: tr.id,
      });
      continue;
    }

    const srcAlt = tr.sourceAlternativeId
      ? srcScreen.alternatives?.[tr.sourceAlternativeId] ?? null
      : null;
    if (tr.sourceAlternativeId && !srcAlt) {
      issues.push({
        severity: 'error',
        code: 'BROKEN_SOURCE_ALTERNATIVE',
        message: `Transition ${tr.id} on "${srcScreen.name}" references missing source alternative "${tr.sourceAlternativeId}".`,
        transitionId: tr.id,
        screenId: srcScreen.id,
      });
      continue;
    }

    const srcView = resolveScreenAlternativeTree(srcScreen, srcAlt?.id ?? null);
    const srcRootId = srcView.rootNodeId;
    const srcNodes = srcView.nodes;
    const expanded = expandNodeTreeWithPrefabs(
      srcRootId,
      srcNodes,
      project.prefabs
    );
    const btnNode = expanded.nodes[tr.sourceButtonNodeId];
    if (!btnNode) {
      issues.push({
        severity: 'error',
        code: 'BROKEN_SOURCE_BUTTON',
        message: `Transition ${tr.id} on "${srcScreen.name}${srcAlt ? ` · ${srcAlt.name}` : ''}" references missing button node "${tr.sourceButtonNodeId}".`,
        transitionId: tr.id,
        screenId: srcScreen.id,
      });
    } else if (!btnNode.components.some((c) => c.type === 'Button' && c.enabled)) {
      issues.push({
        severity: 'warning',
        code: 'SOURCE_NOT_BUTTON',
        message: `Transition ${tr.id} source node "${btnNode.name}" on "${srcScreen.name}${srcAlt ? ` · ${srcAlt.name}` : ''}" has no enabled Button component.`,
        transitionId: tr.id,
        screenId: srcScreen.id,
      });
    }

    if (tr.action === 'openScreen' || tr.action === 'openPopup') {
      const dst = tr.targetScreenId ? project.screens[tr.targetScreenId] : null;
      if (!dst) {
        issues.push({
          severity: 'error',
          code: 'BROKEN_TARGET_SCREEN',
          message: `Transition ${tr.id} (${tr.action}) references missing target screen "${tr.targetScreenId}".`,
          transitionId: tr.id,
        });
      } else {
        if (tr.action === 'openPopup' && dst.kind !== 'popup') {
          issues.push({
            severity: 'warning',
            code: 'ACTION_KIND_MISMATCH',
            message: `Transition ${tr.id} uses openPopup targeting "${dst.name}" which has kind="${dst.kind}".`,
            transitionId: tr.id,
          });
        }
        if (
          tr.targetAlternativeId &&
          !dst.alternatives?.[tr.targetAlternativeId]
        ) {
          issues.push({
            severity: 'error',
            code: 'BROKEN_TARGET_ALTERNATIVE',
            message: `Transition ${tr.id} (${tr.action}) references missing target alternative "${tr.targetAlternativeId}" on "${dst.name}".`,
            transitionId: tr.id,
            screenId: dst.id,
          });
        }
      }
    }
  }

  // Reachability check per feature
  const reachable = new Set<string>();
  const queue: string[] = [];
  for (const feat of Object.values(project.features)) {
    if (feat.entryScreenId && project.screens[feat.entryScreenId]) {
      reachable.add(feat.entryScreenId);
      queue.push(feat.entryScreenId);
    } else if (feat.screenIds.length > 0) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_ENTRY_SCREEN',
        message: `Feature "${feat.name}" has no valid entryScreenId.`,
        featureId: feat.id,
      });
    }
  }

  while (queue.length > 0) {
    const sid = queue.shift()!;
    for (const tr of Object.values(project.transitions)) {
      if (tr.sourceScreenId === sid && tr.targetScreenId && !reachable.has(tr.targetScreenId)) {
        if (project.screens[tr.targetScreenId]) {
          reachable.add(tr.targetScreenId);
          queue.push(tr.targetScreenId);
        }
      }
    }
  }

  const unreachableScreens: string[] = [];
  for (const sc of Object.values(project.screens)) {
    if (!reachable.has(sc.id)) {
      unreachableScreens.push(`${sc.name} [${sc.id}]`);
      issues.push({
        severity: 'warning',
        code: 'UNREACHABLE_SCREEN',
        message: `Screen/Popup "${sc.name}" [${sc.id}] is not reachable from any feature entry screen.`,
        screenId: sc.id,
      });
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
    stats: {
      features: Object.keys(project.features).length,
      screens: Object.keys(project.screens).length,
      transitions: Object.keys(project.transitions).length,
      unreachableScreens,
    },
  };
}

export function simulateFlowOp(
  project: UIStudioProject,
  featureRef: string,
  clicks: string[] = []
): {
  feature: { id: string; name: string };
  history: {
    step: number;
    click?: string;
    action: string;
    activeScreen: string | null;
    activeAlternativeId: string | null;
    popupStack: string[];
  }[];
  activeScreenId: string | null;
  activeAlternativeId: string | null;
  activeAltByScreen: Record<string, string | null>;
  popupStack: string[];
} {
  const feat = resolveFeatureRef(project, featureRef);
  let activeScreenId = feat.entryScreenId ?? feat.screenIds[0] ?? null;
  const screenHistory: Array<{ screenId: string; alternativeId: string | null }> =
    [];
  const popupStack: string[] = [];
  const activeAltByScreen: Record<string, string | null> = {};

  const screenLabel = (id: string | null, altId?: string | null) => {
    if (!id) return null;
    const sc = project.screens[id];
    const resolvedAltId =
      altId !== undefined ? altId : (activeAltByScreen[id] ?? null);
    const alt =
      resolvedAltId && sc?.alternatives?.[resolvedAltId]
        ? sc.alternatives[resolvedAltId]
        : null;
    return `${sc?.name ?? id}${alt ? ` · ${alt.name}` : ''} [${id}${alt ? `@${alt.id}` : ''}]`;
  };

  const history: {
    step: number;
    click?: string;
    action: string;
    activeScreen: string | null;
    activeAlternativeId: string | null;
    popupStack: string[];
  }[] = [
    {
      step: 0,
      action: 'start',
      activeScreen: screenLabel(activeScreenId),
      activeAlternativeId: activeScreenId
        ? (activeAltByScreen[activeScreenId] ?? null)
        : null,
      popupStack: [],
    },
  ];

  for (let i = 0; i < clicks.length; i++) {
    const clickRef = clicks[i];
    const topScreenId =
      popupStack.length > 0 ? popupStack[popupStack.length - 1] : activeScreenId;
    if (!topScreenId || !project.screens[topScreenId]) {
      throw validationError(`No active screen to click "${clickRef}" at step ${i + 1}.`);
    }
    const topScreen = project.screens[topScreenId];
    const topAltId =
      activeAltByScreen[topScreenId] &&
      topScreen.alternatives?.[activeAltByScreen[topScreenId]!]
        ? activeAltByScreen[topScreenId]!
        : null;
    const topAlt = topAltId ? topScreen.alternatives?.[topAltId] ?? null : null;
    const topView = resolveScreenAlternativeTree(topScreen, topAltId);
    const topRootId = topView.rootNodeId;
    const topNodes = topView.nodes;
    const expanded = expandNodeTreeWithPrefabs(
      topRootId,
      topNodes,
      project.prefabs
    );
    const btn = resolveNodeRef(topRootId, expanded.nodes, clickRef);
    const transitions = Object.values(project.transitions);
    const tr =
      transitions.find(
        (t) =>
          t.sourceScreenId === topScreen.id &&
          (t.sourceAlternativeId || null) === topAltId &&
          t.sourceButtonNodeId === btn.id
      ) ??
      (topAltId !== null
        ? transitions.find(
            (t) =>
              t.sourceScreenId === topScreen.id &&
              (t.sourceAlternativeId || null) === null &&
              t.sourceButtonNodeId === btn.id
          )
        : undefined);
    if (!tr) {
      history.push({
        step: i + 1,
        click: `${topScreen.name}${topAlt ? ` · ${topAlt.name}` : ''}/${btn.name}`,
        action: 'noop (no transition bound)',
        activeScreen: screenLabel(activeScreenId),
        activeAlternativeId: activeScreenId
          ? (activeAltByScreen[activeScreenId] ?? null)
          : null,
        popupStack: popupStack.map((id) => screenLabel(id)!),
      });
      continue;
    }

    if (tr.action === 'openScreen' && tr.targetScreenId) {
      const dst = project.screens[tr.targetScreenId];
      const dstAltId =
        tr.targetAlternativeId && dst?.alternatives?.[tr.targetAlternativeId]
          ? tr.targetAlternativeId
          : null;
      const curAlt = activeScreenId
        ? (activeAltByScreen[activeScreenId] ?? null)
        : null;
      if (
        activeScreenId &&
        (activeScreenId !== tr.targetScreenId || curAlt !== dstAltId)
      ) {
        screenHistory.push({ screenId: activeScreenId, alternativeId: curAlt });
      }
      activeScreenId = tr.targetScreenId;
      activeAltByScreen[tr.targetScreenId] = dstAltId;
      popupStack.length = 0;
    } else if (tr.action === 'openPopup' && tr.targetScreenId) {
      const dst = project.screens[tr.targetScreenId];
      const dstAltId =
        tr.targetAlternativeId && dst?.alternatives?.[tr.targetAlternativeId]
          ? tr.targetAlternativeId
          : null;
      activeAltByScreen[tr.targetScreenId] = dstAltId;
      if (!popupStack.includes(tr.targetScreenId)) {
        popupStack.push(tr.targetScreenId);
      }
    } else if (tr.action === 'closePopup') {
      popupStack.pop();
    } else if (tr.action === 'goBack') {
      if (popupStack.length > 0) {
        popupStack.pop();
      } else if (screenHistory.length > 0) {
        const prev = screenHistory.pop()!;
        activeScreenId = prev.screenId;
        activeAltByScreen[prev.screenId] = prev.alternativeId;
      }
    }

    history.push({
      step: i + 1,
      click: `${topScreen.name}${topAlt ? ` · ${topAlt.name}` : ''}/${btn.name}`,
      action: `${tr.action}${tr.targetScreenId ? ` -> ${screenLabel(tr.targetScreenId, tr.targetAlternativeId ?? null)}` : ''}`,
      activeScreen: screenLabel(activeScreenId),
      activeAlternativeId: activeScreenId
        ? (activeAltByScreen[activeScreenId] ?? null)
        : null,
      popupStack: popupStack.map((id) => screenLabel(id)!),
    });
  }

  return {
    feature: { id: feat.id, name: feat.name },
    history,
    activeScreenId,
    activeAlternativeId: activeScreenId
      ? (activeAltByScreen[activeScreenId] ?? null)
      : null,
    activeAltByScreen,
    popupStack,
  };
}
