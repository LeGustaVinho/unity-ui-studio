import {
  CommentCategory,
  CommentReply,
  createId,
  ScreenComment,
  UIStudioProject,
  Vec2,
} from '@unity-ui-studio/schema';
import { validationError } from '../core/errors.js';
import {
  getScreenTargetNodes,
  resolveCommentRef,
  resolveNodeRef,
  resolveScreenRef,
} from '../core/refs.js';
import { assertValidProject } from './projectOps.js';

export function addCommentOp(
  project: UIStudioProject,
  screenRef: string,
  input: {
    body: string;
    category?: CommentCategory;
    nodeRef?: string;
    alternativeRef?: string | null;
    position?: Vec2;
    author?: string;
  }
): ScreenComment {
  const screen = resolveScreenRef(project, screenRef);
  const view = getScreenTargetNodes(screen, input.alternativeRef);
  if (!screen.comments) screen.comments = [];

  let nodeId: string | null = null;
  let nodeNameSnapshot: string | undefined;
  if (input.nodeRef) {
    const node = resolveNodeRef(view.rootNodeId, view.nodes, input.nodeRef);
    nodeId = node.id;
    nodeNameSnapshot = node.name;
  }

  const nextNum =
    screen.comments.reduce((max, c) => Math.max(max, c.number), 0) + 1;

  const comment: ScreenComment = {
    id: createId('cmt'),
    number: nextNum,
    ...(view.alternative ? { alternativeId: view.alternative.id } : {}),
    ...(nodeId ? { nodeId, nodeNameSnapshot } : {}),
    position: input.position ?? { x: 0.5, y: 0.5 },
    category: input.category ?? 'note',
    ...(input.author ? { author: input.author } : {}),
    body: input.body.trim(),
    resolved: false,
    createdAt: new Date().toISOString(),
    replies: [],
  };

  screen.comments.push(comment);
  assertValidProject(project);
  return comment;
}

export function updateCommentOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string,
  partial: {
    body?: string;
    category?: CommentCategory;
    nodeRef?: string | null;
    position?: Vec2;
  }
): ScreenComment {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  if (partial.body !== undefined) cmt.body = partial.body.trim() || cmt.body;
  if (partial.category !== undefined) cmt.category = partial.category;
  if (partial.position !== undefined) cmt.position = { ...partial.position };
  if (partial.nodeRef !== undefined) {
    if (partial.nodeRef === null || partial.nodeRef === '' || partial.nodeRef === 'none') {
      cmt.nodeId = null;
      delete cmt.nodeNameSnapshot;
    } else {
      const view = getScreenTargetNodes(screen, cmt.alternativeId ?? null);
      const node = resolveNodeRef(view.rootNodeId, view.nodes, partial.nodeRef);
      cmt.nodeId = node.id;
      cmt.nodeNameSnapshot = node.name;
    }
  }
  cmt.updatedAt = new Date().toISOString();
  assertValidProject(project);
  return cmt;
}

export function addCommentReplyOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string,
  input: { body: string; author?: string }
): CommentReply {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  const reply: CommentReply = {
    id: createId('rep'),
    ...(input.author ? { author: input.author } : {}),
    body: input.body.trim(),
    createdAt: new Date().toISOString(),
  };
  cmt.replies.push(reply);
  assertValidProject(project);
  return reply;
}

export function updateCommentReplyOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string,
  replyId: string,
  body: string
): CommentReply {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  const reply = cmt.replies.find((r) => r.id === replyId);
  if (!reply) {
    throw validationError(`Reply "${replyId}" not found on comment #${cmt.number}.`);
  }
  reply.body = body.trim() || reply.body;
  reply.updatedAt = new Date().toISOString();
  assertValidProject(project);
  return reply;
}

export function deleteCommentReplyOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string,
  replyId: string
): { deletedReplyId: string } {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  const before = cmt.replies.length;
  cmt.replies = cmt.replies.filter((r) => r.id !== replyId);
  if (cmt.replies.length === before) {
    throw validationError(`Reply "${replyId}" not found on comment #${cmt.number}.`);
  }
  return { deletedReplyId: replyId };
}

export function setCommentResolvedOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string,
  resolved: boolean,
  author?: string
): ScreenComment {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  cmt.resolved = resolved;
  if (resolved) {
    cmt.resolvedAt = new Date().toISOString();
    if (author) cmt.resolvedBy = author;
  } else {
    delete cmt.resolvedAt;
    delete cmt.resolvedBy;
  }
  assertValidProject(project);
  return cmt;
}

export function deleteCommentOp(
  project: UIStudioProject,
  screenRef: string,
  commentRef: string
): { deletedCommentId: string } {
  const screen = resolveScreenRef(project, screenRef);
  const cmt = resolveCommentRef(screen, commentRef);
  screen.comments = (screen.comments ?? []).filter((c) => c.id !== cmt.id);
  return { deletedCommentId: cmt.id };
}
