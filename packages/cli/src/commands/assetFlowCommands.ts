import fs from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import type {
  AssetFavoriteKind,
  CommentCategory,
  TransitionAction,
} from '@unity-ui-studio/schema';
import { parseVec2 } from '../core/color.js';
import { validationError } from '../core/errors.js';
import { formatTable } from '../core/output.js';
import { resolveFeatureRef, resolveScreenRef } from '../core/refs.js';
import {
  createSpriteAtlasOp,
  deleteFontOp,
  deleteSpriteAtlasOp,
  deleteSpriteOp,
  toggleFavoriteAssetOp,
  updateSpriteAtlasOp,
  updateSpriteMetaOp,
} from '../ops/assetOps.js';
import {
  addCommentOp,
  addCommentReplyOp,
  deleteCommentOp,
  deleteCommentReplyOp,
  setCommentResolvedOp,
  updateCommentOp,
  updateCommentReplyOp,
} from '../ops/commentOps.js';
import {
  deleteTransitionOp,
  simulateFlowOp,
  upsertTransitionOp,
  validateFlowOp,
} from '../ops/flowOps.js';
import { connectBackend, loadActiveProject, withCliAction } from './context.js';

export function registerAssetFlowCommentCommands(program: Command): void {
  // asset
  const asset = program
    .command('asset')
    .description('Manage Sprites (with 9-slice), Fonts, SpriteAtlases, and Favorites');

  const sprite = asset.command('sprite').description('Manage Sprite assets');

  sprite
    .command('list')
    .description('List sprites in the active project')
    .action(
      withCliAction('asset.sprite.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const items = Object.values(proj.assets.sprites);
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'SIZE', 'PPU', '9-SLICE (L,B,R,T)', 'SOURCE'],
              items.map((s) => [
                s.id,
                s.name,
                `${s.width}×${s.height}`,
                String(s.pixelsPerUnit),
                `${s.border.left},${s.border.bottom},${s.border.right},${s.border.top}`,
                s.source,
              ])
            ),
        };
      })
    );

  sprite
    .command('add <imageFile>')
    .description('Upload a local PNG/JPG/WebP image as a SpriteAsset')
    .option('--name <name>', 'Override sprite name')
    .option('--ppu <num>', 'Pixels per unit')
    .option('--nine-slice <l,b,r,t>', 'Initial 9-slice borders')
    .action(
      withCliAction(
        'asset.sprite.add',
        async (
          { globalOpts },
          imageFile: string,
          opts: { name?: string; ppu?: string; nineSlice?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const abs = path.resolve(imageFile);
          const buf = await fs.readFile(abs);
          if (globalOpts.dryRun) {
            return { data: { file: abs, bytes: buf.length, dryRun: true } };
          }
          const created = await backend.uploadLocalSprite(
            proj.id,
            path.basename(abs),
            buf
          );
          if (opts.name) created.name = opts.name.trim();
          if (opts.ppu) created.pixelsPerUnit = Number(opts.ppu);
          if (opts.nineSlice) {
            const parts = opts.nineSlice.split(',').map((n) => Number(n.trim()));
            if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
              throw validationError('Expected --nine-slice left,bottom,right,top');
            }
            created.border = {
              left: parts[0],
              bottom: parts[1],
              right: parts[2],
              top: parts[3],
            };
          }
          proj.assets.sprites[created.id] = created;
          await backend.saveProject(proj);
          return {
            data: created,
            text: () =>
              `Added sprite "${created.name}" [${created.id}] (${created.width}×${created.height})`,
          };
        }
      )
    );

  sprite
    .command('nine-slice <spriteRef> <borders>')
    .description('Set 9-slice borders: left,bottom,right,top')
    .option('--ppu <num>', 'Also update pixelsPerUnit')
    .action(
      withCliAction(
        'asset.sprite.nineSlice',
        async (
          { globalOpts },
          spriteRef: string,
          borders: string,
          opts: { ppu?: string }
        ) => {
          const parts = borders.split(',').map((n) => Number(n.trim()));
          if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
            throw validationError('Expected borders format: left,bottom,right,top');
          }
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const updated = updateSpriteMetaOp(proj, spriteRef, {
            border: {
              left: parts[0],
              bottom: parts[1],
              right: parts[2],
              top: parts[3],
            },
            ...(opts.ppu ? { pixelsPerUnit: Number(opts.ppu) } : {}),
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: updated };
        }
      )
    );

  sprite
    .command('update <spriteRef>')
    .description('Update sprite name or PPU')
    .option('--name <name>', 'New name')
    .option('--ppu <num>', 'Pixels per unit')
    .action(
      withCliAction(
        'asset.sprite.update',
        async ({ globalOpts }, spriteRef: string, opts: { name?: string; ppu?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const updated = updateSpriteMetaOp(proj, spriteRef, {
            name: opts.name,
            pixelsPerUnit: opts.ppu ? Number(opts.ppu) : undefined,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: updated };
        }
      )
    );

  sprite
    .command('delete <spriteRef>')
    .description('Remove a sprite from the project catalog')
    .action(
      withCliAction('asset.sprite.delete', async ({ globalOpts }, spriteRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteSpriteOp(proj, spriteRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res };
      })
    );

  const font = asset.command('font').description('Manage Font assets');

  font
    .command('list')
    .description('List fonts in the active project')
    .action(
      withCliAction('asset.font.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const items = Object.values(proj.assets.fonts);
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'FAMILY', 'FORMAT', 'SOURCE'],
              items.map((f) => [f.id, f.name, f.familyName, f.format, f.source])
            ),
        };
      })
    );

  font
    .command('add <fontFile>')
    .description('Upload a local TTF/OTF/WOFF2 font file')
    .action(
      withCliAction('asset.font.add', async ({ globalOpts }, fontFile: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const abs = path.resolve(fontFile);
        const buf = await fs.readFile(abs);
        if (globalOpts.dryRun) return { data: { file: abs, bytes: buf.length, dryRun: true } };
        const created = await backend.uploadLocalFont(proj.id, path.basename(abs), buf);
        proj.assets.fonts[created.id] = created;
        await backend.saveProject(proj);
        return { data: created, text: () => `Added font "${created.name}" [${created.id}]` };
      })
    );

  font
    .command('delete <fontRef>')
    .description('Remove a font from the project catalog')
    .action(
      withCliAction('asset.font.delete', async ({ globalOpts }, fontRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteFontOp(proj, fontRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res };
      })
    );

  const atlas = asset.command('atlas').description('Manage SpriteAtlases');

  atlas
    .command('list')
    .action(
      withCliAction('asset.atlas.list', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const items = Object.values(proj.assets.spriteAtlases ?? {});
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'NAME', 'SPRITES', 'SOURCE'],
              items.map((a) => [a.id, a.name, String(a.spriteIds.length), a.source])
            ),
        };
      })
    );

  atlas
    .command('create <name> [spriteRefs...]')
    .action(
      withCliAction(
        'asset.atlas.create',
        async ({ globalOpts }, name: string, spriteRefs: string[]) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const created = createSpriteAtlasOp(proj, name, spriteRefs);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: created };
        }
      )
    );

  atlas
    .command('update <atlasRef>')
    .option('--name <name>', 'Rename atlas')
    .option('--sprites <refs>', 'Comma-separated sprite IDs/names')
    .action(
      withCliAction(
        'asset.atlas.update',
        async ({ globalOpts }, atlasRef: string, opts: { name?: string; sprites?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const updated = updateSpriteAtlasOp(proj, atlasRef, {
            name: opts.name,
            spriteRefs: opts.sprites
              ? opts.sprites.split(',').map((s) => s.trim()).filter(Boolean)
              : undefined,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: updated };
        }
      )
    );

  atlas
    .command('delete <atlasRef>')
    .action(
      withCliAction('asset.atlas.delete', async ({ globalOpts }, atlasRef: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteSpriteAtlasOp(proj, atlasRef);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res };
      })
    );

  asset
    .command('favorites')
    .description('List all favorited templates, sprites, atlases, and fonts')
    .action(
      withCliAction('asset.favorites', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const favs = (proj.assets.favorites ?? []).map((key) => {
          const [kind, id] = key.split(':');
          let name = id;
          if (kind === 'sprite') name = proj.assets.sprites[id]?.name ?? id;
          else if (kind === 'font') name = proj.assets.fonts[id]?.name ?? id;
          else if (kind === 'atlas') name = proj.assets.spriteAtlases?.[id]?.name ?? id;
          else if (kind === 'template') name = proj.prefabs[id]?.name ?? id;
          return { key, kind, id, name };
        });
        return {
          data: favs,
          text: () =>
            formatTable(
              ['KIND', 'ID', 'NAME'],
              favs.map((f) => [f.kind, f.id, f.name])
            ),
        };
      })
    );

  asset
    .command('favorite <kind> <ref>')
    .description('Toggle favorite on a template | sprite | atlas | font')
    .action(
      withCliAction(
        'asset.favorite',
        async ({ globalOpts }, kind: AssetFavoriteKind, ref: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const res = toggleFavoriteAssetOp(proj, kind, ref);
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return { data: res };
        }
      )
    );

  // flow
  const flow = program
    .command('flow')
    .description('Manage navigation transitions, validate flow graph, and simulate prototype clicks');

  flow
    .command('list')
    .option('--feature <featureRef>', 'Filter by feature')
    .action(
      withCliAction('flow.list', async ({ globalOpts }, opts: { feature?: string }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const featId = opts.feature ? resolveFeatureRef(proj, opts.feature).id : null;
        const items = Object.values(proj.transitions)
          .filter((t) => !featId || t.featureId === featId)
          .map((t) => {
            const srcSc = proj.screens[t.sourceScreenId];
            const dstSc = t.targetScreenId
              ? proj.screens[t.targetScreenId]
              : undefined;
            const srcAltName =
              t.sourceAlternativeId && srcSc?.alternatives?.[t.sourceAlternativeId]
                ? srcSc.alternatives[t.sourceAlternativeId].name
                : null;
            const dstAltName =
              t.targetAlternativeId && dstSc?.alternatives?.[t.targetAlternativeId]
                ? dstSc.alternatives[t.targetAlternativeId].name
                : null;
            return {
              ...t,
              sourceScreenName: srcSc?.name ?? t.sourceScreenId,
              sourceAlternativeName: srcAltName,
              targetScreenName: t.targetScreenId
                ? dstSc?.name ?? t.targetScreenId
                : null,
              targetAlternativeName: dstAltName,
            };
          });
        return {
          data: items,
          text: () =>
            formatTable(
              ['ID', 'SOURCE SCREEN', 'BUTTON NODE', 'ACTION', 'TARGET'],
              items.map((t) => [
                t.id,
                t.sourceAlternativeName
                  ? `${t.sourceScreenName} · ${t.sourceAlternativeName}`
                  : t.sourceScreenName,
                t.sourceButtonNodeId,
                t.action,
                t.targetScreenName
                  ? t.targetAlternativeName
                    ? `${t.targetScreenName} · ${t.targetAlternativeName}`
                    : t.targetScreenName
                  : '-',
              ])
            ),
        };
      })
    );

  flow
    .command('connect <screenRef> <buttonNodeRef>')
    .description('Connect a Button node to a screen/popup (or alternative/state) navigation action')
    .requiredOption('--action <action>', 'openScreen | openPopup | closePopup | goBack')
    .option('--source-alt <altRef>', 'Optional source alternative/state on <screenRef>')
    .option('--target <screenRef>', 'Target screen/popup (required for openScreen/openPopup)')
    .option('--target-alt <altRef>', 'Optional target alternative UI state or visual option on --target')
    .option('--label <text>', 'Optional edge label')
    .action(
      withCliAction(
        'flow.connect',
        async (
          { globalOpts },
          screenRef: string,
          buttonNodeRef: string,
          opts: {
            action: TransitionAction;
            sourceAlt?: string;
            target?: string;
            targetAlt?: string;
            label?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const tr = upsertTransitionOp(proj, {
            sourceScreenRef: screenRef,
            sourceAlternativeRef: opts.sourceAlt ?? null,
            sourceButtonNodeRef: buttonNodeRef,
            action: opts.action,
            targetScreenRef: opts.target ?? null,
            targetAlternativeRef: opts.targetAlt ?? null,
            label: opts.label,
          });
          if (!globalOpts.dryRun) await backend.saveProject(proj);
          return {
            data: tr,
            text: () =>
              `Connected ${screenRef}${tr.sourceAlternativeId ? `@${tr.sourceAlternativeId}` : ''}/${buttonNodeRef} -> ${tr.action}${tr.targetScreenId ? ` (${tr.targetScreenId}${tr.targetAlternativeId ? `@${tr.targetAlternativeId}` : ''})` : ''} [${tr.id}]`,
          };
        }
      )
    );

  flow
    .command('disconnect <transitionId>')
    .description('Delete a flow transition')
    .action(
      withCliAction('flow.disconnect', async ({ globalOpts }, transitionId: string) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const res = deleteTransitionOp(proj, transitionId);
        if (!globalOpts.dryRun) await backend.saveProject(proj);
        return { data: res };
      })
    );

  flow
    .command('validate')
    .description('Validate all transitions and screen reachability across features')
    .action(
      withCliAction('flow.validate', async ({ globalOpts }) => {
        const backend = await connectBackend(globalOpts);
        const proj = await loadActiveProject(backend, globalOpts);
        const report = validateFlowOp(proj);
        return {
          data: report,
          text: () => {
            const head = `Flow Validation: ${report.valid ? 'OK' : 'ERRORS'} (${report.issues.length} issue(s), ${report.stats.transitions} transitions)`;
            if (report.issues.length === 0) return head;
            return [
              head,
              ...report.issues.map((i) => `  [${i.severity}] ${i.code}: ${i.message}`),
            ].join('\n');
          },
        };
      })
    );

  flow
    .command('simulate <featureRef>')
    .description('Simulate a sequence of button clicks headlessly against the feature flow')
    .option('--click <buttonRef>', 'Button node ID/name/path to click (repeatable)', (v, a: string[]) => [...a, v], [])
    .action(
      withCliAction(
        'flow.simulate',
        async ({ globalOpts }, featureRef: string, opts: { click: string[] }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const sim = simulateFlowOp(proj, featureRef, opts.click);
          return {
            data: sim,
            text: () =>
              sim.history
                .map(
                  (h) =>
                    `#${h.step} ${h.click ? `click(${h.click}) -> ` : ''}${h.action} | screen=${h.activeScreen ?? 'none'} | popups=[${h.popupStack.join(', ')}]`
                )
                .join('\n'),
          };
        }
      )
    );

  // comment
  const comment = program
    .command('comment')
    .description('Manage Studio-only design comments and handoff notes on screens');

  comment
    .command('list <screenRef>')
    .option('--open', 'Show only unresolved comments')
    .option('--resolved', 'Show only resolved comments')
    .action(
      withCliAction(
        'comment.list',
        async ({ globalOpts }, screenRef: string, opts: { open?: boolean; resolved?: boolean }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          let list = scr.comments ?? [];
          if (opts.open) list = list.filter((c) => !c.resolved);
          if (opts.resolved) list = list.filter((c) => c.resolved);
          return {
            data: list,
            text: () =>
              formatTable(
                ['#', 'ID', 'CAT', 'STATUS', 'NODE', 'BODY'],
                list.map((c) => [
                  `#${c.number}`,
                  c.id,
                  c.category,
                  c.resolved ? 'resolved' : 'open',
                  c.nodeNameSnapshot ?? c.nodeId ?? '-',
                  c.body.slice(0, 60),
                ])
              ),
          };
        }
      )
    );

  comment
    .command('add <screenRef>')
    .requiredOption('--body <text>', 'Comment body')
    .option('--category <note|spec|fix|question>', 'Comment category', 'note')
    .option('--node <nodeRef>', 'Anchor comment to a specific node')
    .option('--alt <altRef>', 'Alternative/state')
    .option('--pos <x,y>', 'Normalized 0..1 pin position', '0.5,0.5')
    .option('--author <name>', 'Author name')
    .action(
      withCliAction(
        'comment.add',
        async (
          { globalOpts },
          screenRef: string,
          opts: {
            body: string;
            category: CommentCategory;
            node?: string;
            alt?: string;
            pos: string;
            author?: string;
          }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const created = addCommentOp(proj, scr.id, {
            body: opts.body,
            category: opts.category,
            nodeRef: opts.node,
            alternativeRef: opts.alt,
            position: parseVec2(opts.pos, 'pos'),
            author: opts.author,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return {
            data: created,
            text: () => `Added comment #${created.number} [${created.id}] on "${scr.name}"`,
          };
        }
      )
    );

  comment
    .command('update <screenRef> <commentRef>')
    .description('Update comment body, category, anchored node, or pin position')
    .option('--body <text>', 'New body')
    .option('--category <note|spec|fix|question>', 'New category')
    .option('--node <nodeRef|none>', 'Anchor to a node or "none" to detach')
    .option('--pos <x,y>', 'Normalized 0..1 pin position')
    .action(
      withCliAction(
        'comment.update',
        async (
          { globalOpts },
          screenRef: string,
          commentRef: string,
          opts: { body?: string; category?: CommentCategory; node?: string; pos?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = updateCommentOp(proj, scr.id, commentRef, {
            body: opts.body,
            category: opts.category,
            nodeRef: opts.node,
            position: opts.pos ? parseVec2(opts.pos, 'pos') : undefined,
          });
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: updated };
        }
      )
    );

  comment
    .command('reply <screenRef> <commentRef>')
    .requiredOption('--body <text>', 'Reply text')
    .option('--author <name>', 'Author name')
    .action(
      withCliAction(
        'comment.reply',
        async (
          { globalOpts },
          screenRef: string,
          commentRef: string,
          opts: { body: string; author?: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const reply = addCommentReplyOp(proj, scr.id, commentRef, opts);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: reply };
        }
      )
    );

  comment
    .command('reply-update <screenRef> <commentRef> <replyId>')
    .description('Edit the text of an existing comment reply')
    .requiredOption('--body <text>', 'Updated reply body')
    .action(
      withCliAction(
        'comment.replyUpdate',
        async (
          { globalOpts },
          screenRef: string,
          commentRef: string,
          replyId: string,
          opts: { body: string }
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = updateCommentReplyOp(proj, scr.id, commentRef, replyId, opts.body);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: updated };
        }
      )
    );

  comment
    .command('reply-delete <screenRef> <commentRef> <replyId>')
    .description('Delete a reply from a comment thread')
    .action(
      withCliAction(
        'comment.replyDelete',
        async (
          { globalOpts },
          screenRef: string,
          commentRef: string,
          replyId: string
        ) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = deleteCommentReplyOp(proj, scr.id, commentRef, replyId);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: res };
        }
      )
    );

  comment
    .command('resolve <screenRef> <commentRef>')
    .option('--author <name>', 'Resolved by')
    .action(
      withCliAction(
        'comment.resolve',
        async ({ globalOpts }, screenRef: string, commentRef: string, opts: { author?: string }) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = setCommentResolvedOp(proj, scr.id, commentRef, true, opts.author);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: updated };
        }
      )
    );

  comment
    .command('reopen <screenRef> <commentRef>')
    .action(
      withCliAction(
        'comment.reopen',
        async ({ globalOpts }, screenRef: string, commentRef: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const updated = setCommentResolvedOp(proj, scr.id, commentRef, false);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: updated };
        }
      )
    );

  comment
    .command('delete <screenRef> <commentRef>')
    .action(
      withCliAction(
        'comment.delete',
        async ({ globalOpts }, screenRef: string, commentRef: string) => {
          const backend = await connectBackend(globalOpts);
          const proj = await loadActiveProject(backend, globalOpts);
          const scr = resolveScreenRef(proj, screenRef);
          const res = deleteCommentOp(proj, scr.id, commentRef);
          if (!globalOpts.dryRun) await backend.saveScreen(proj.id, scr);
          return { data: res };
        }
      )
    );
}
