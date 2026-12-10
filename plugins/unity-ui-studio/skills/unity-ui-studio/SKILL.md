---
name: unity-ui-studio
description: >-
  Control 100% of Unity UI Studio via the deterministic `uistudio` CLI (no MCP required):
  inspect workspaces and projects, build or edit Unity 6 uGUI screens, popups, alternatives/states,
  reusable templates, sprites/9-slice/fonts/atlases, interactive flows, and design comments;
  convert bidirectionally between HTML/CSS and uGUI; audit multi-device layouts; render pixel-perfect
  annotated PNG previews; and sync/export safely to Unity 6 (including Direct & Variant Prefabs).
  Use whenever the user asks to create, edit, inspect, audit, render, prototype, sync, or export
  game UI in Unity UI Studio or via `uistudio`.
---

# Unity UI Studio (`uistudio` CLI)

Drive **Unity UI Studio** deterministically from the terminal. All mutations pass through Zod schema validation and automatically operate in:
- **Bridge Live Mode** (when Unity UI Studio Desktop or Bridge Server is running on `http://127.0.0.1:4173`): edits broadcast over WebSocket and refresh the open visual editor in real time.
- **Standalone Disk Mode** (when the app is closed, or with `--offline` / `--root <absPath>`): reads/writes the `sharded-v1` store directly on disk with zero daemon required.

> **Never hand-edit `sharded-v1` project JSON files** (`project.uistudio.json`, `assets.json`, `features/*.json`, `templates/*.json`). Always use `uistudio`.

## Step 1: Preflight & Binary Resolution

Invoke `uistudio` directly if it is on `PATH`, or use the bundled zero-config launcher [uistudio-run.mjs](../../scripts/uistudio-run.mjs) (auto-discovers `~/.unity-ui-studio/cli-runtime.json`, `PATH`, Windows/macOS Desktop installs, and local monorepo builds):

```bash
# Preferred when `uistudio` is on PATH:
uistudio status --json

# Fallback / zero-config portable invocation (works even when Desktop app is not on PATH):
node ../../scripts/uistudio-run.mjs status --json
```

Check the `status` JSON response:
- `mode`: `"bridge"` (live editor sync) vs `"disk"` (offline).
- `workspaceConfigured`: if `false` (exit code `4`), configure with `uistudio workspace set "<absPath>"` or pass `--root "<absPath>"`.
- `activeProjectContext`: run `uistudio project list --json` and `uistudio project use "<name>"` (or pass `-p "<name>"` on every call for stateless/parallel safety).
- `headlessBrowser`: confirms Chromium/Edge/Chrome is available for `render` and `web import`.

## Step 2: Discover Before Editing (Zero Hallucination)

Never guess component fields, enum spellings, or subcommands — query live Zod schemas directly:

```bash
uistudio project info --json                      # features, screens, popups, templates, counts
uistudio screen tree "<screen>"                   # token-efficient hierarchy + computed rects
uistudio node find "<screen>" --component Button  # targeted search across expanded template children
uistudio schema commands [group] --json           # full live catalog of 95+ commands & flags
uistudio schema component <Type> --json           # live Zod fields, enums & defaults (all 26 types)
uistudio schema dsl --json                        # declarative JSON DSL contract
uistudio schema batch --json                      # 38 atomic batch operations
uistudio schema web-contract --json               # HTML/CSS data-* attributes & policies
```

## Step 3: Pick the Right Authoring Strategy

| Task | Best Approach | Deep Reference |
| --- | --- | --- |
| Build a new screen, popup, or rich subtree deterministically | **Declarative JSON DSL**: `uistudio screen build --file spec.json --dry-run --json` → `--replace` | [dsl-and-batch.md](./references/dsl-and-batch.md) |
| Apply multiple coordinated edits atomically | **Transactional Batch**: `uistudio batch --file ops.json --dry-run --json` (full rollback on error) | [dsl-and-batch.md](./references/dsl-and-batch.md) |
| Prototype visually or restyle an existing screen with HTML/CSS | **Studio ↔ Web Bridge**: `web export` / `web template` → edit → `web check` → `web import --merge` | [web-bridge.md](./references/web-bridge.md) |
| Targeted edits (nodes, 26 components, 9-slice, templates, flows, comments) | **Granular CLI**: `node`, `comp`, `template`, `asset`, `alt`, `flow`, `comment` | [cli-reference.md](./references/cli-reference.md) & [ugui-layout-rules.md](./references/ugui-layout-rules.md) |
| Layout QA, multi-device verification, flow testing | **Audit + Annotated Render**: `audit`, `render screen --annotate`, `flow simulate` | [visual-qa-and-audit.md](./references/visual-qa-and-audit.md) |
| Unity 6 sync, Direct/Variant Prefabs, safe export | **Unity Sync & Export**: `unity sync --wait --merge`, `export impact`, `export unity\|zip\|json` | [unity-sync-and-handoff.md](./references/unity-sync-and-handoff.md) |

## Core Unity uGUI Rules (Always Enforce)

1. **Y-up coordinates:** `+Y` moves **up**, `-Y` moves **down**. Pivot `(0,0)` is bottom-left; `(1,1)` is top-right.
2. **Max 1 `MaskableGraphic` per GameObject:** Never put `Image`, `RawImage`, and `TMP_Text` on the same node. Put text on a child node of an `Image` or `Button`.
3. **Smart references:** Most commands accept ID, exact name, `"Feature/Screen"`, `"Parent/Child"`, `"List/Item[0]"`, or expanded prefab child `"instId::sourceId"`.
4. **Value shorthands:** Colors accept `#RGB`, `#RRGGBB`, `#RRGGBBAA`, `rgba(...)`, or `{r,g,b,a}`; `Vec2` accepts `"x,y"`, `"WxH"`, or `[x,y]`; padding accepts `24`, `[h,v]`, `[l,r,t,b]`; component fields accept `sprite`, `font`, `texture`, `spriteAtlas` aliases.
5. **Direct Prefab Safety Gate:** Always inspect `uistudio export impact --json` before exporting. **Never** pass `--confirm-direct-overwrite` or `--confirm-direct` without explicit user approval after showing the affected Unity prefab paths and GUIDs.

## Step 4: Mandatory Verification Loop

After any screen, popup, alternative, or template edit:

```bash
# 1. Headless multi-device layout & reference audit (instant, no browser)
uistudio audit "<screen>" --devices mobile-tall,iphone-se,hd-landscape --json

# 2. Pixel-perfect annotated PNG + computed bounding boxes JSON
uistudio render screen "<screen>" --annotate --layout-out ./qa/layout.json --out ./qa/preview.png --json

# Or run both in one command:
node ../../scripts/verify-screen.mjs "<screen>" --out-dir ./qa
```

Inspect the rendered PNG visually (open/read the image file when your environment supports image viewing) to verify spacing, alignment, text wrapping, contrast, and 9-slice fidelity. Fix any issues and re-render a clean PNG before finishing.
