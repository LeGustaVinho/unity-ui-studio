# Unity UI Studio CLI (`uistudio`)

**Unity UI Studio CLI** (`uistudio` / `unity-ui-studio`) is an AI-first, deterministic command-line interface that exposes **100% of Unity UI Studio's capabilities** — allowing AI coding agents, designers, automation scripts, and CI pipelines to inspect, create, edit, audit, render, convert (`Studio ↔ Web`), sync with Unity 6, and export game interfaces without touching the GUI.

---

## Table of Contents

1. [How It Works (Architecture & Execution Modes)](#1-how-it-works-architecture--execution-modes)
2. [Getting Started & Invocation](#2-getting-started--invocation)
3. [Global Flags, Output Contract & Exit Codes](#3-global-flags-output-contract--exit-codes)
4. [AI Self-Discovery (Zero-Hallucination Introspection)](#4-ai-self-discovery-zero-hallucination-introspection)
5. [Smart References, Coordinates & Value Shorthands](#5-smart-references-coordinates--value-shorthands)
6. [Complete Command Reference](#6-complete-command-reference)
   - [Status, Workspace & Projects](#status-workspace--projects)
   - [Canvas Scaler & Device Presets](#canvas-scaler--device-presets)
   - [Features, Screens, Popups & Alternatives](#features-screens-popups--alternatives)
   - [Nodes, RectTransform, Anchors & Search](#nodes-recttransform-anchors--search)
   - [Unity uGUI, TMP & SoftMask Components (All 26 Types)](#unity-ugui-tmp--softmask-components-all-26-types)
   - [Reusable Templates / Prefabs & Overrides](#reusable-templates--prefabs--overrides)
   - [Assets (Sprites, 9-Slice, Fonts, Atlases & Favorites)](#assets-sprites-9-slice-fonts-atlases--favorites)
   - [Flow Transitions & Headless Simulation](#flow-transitions--headless-simulation)
   - [Design Comments & Handoff Threads](#design-comments--handoff-threads)
   - [Unity 6 Incremental Sync & Catalog](#unity-6-incremental-sync--catalog)
   - [Unity Export & Direct Prefab Safety](#unity-export--direct-prefab-safety)
7. [Declarative JSON DSL (`screen build` & `node add-tree`)](#7-declarative-json-dsl-screen-build--node-add-tree)
8. [Transactional Batch Execution (`batch`)](#8-transactional-batch-execution-batch)
9. [Multi-Device Layout & Integrity Audit (`audit`)](#9-multi-device-layout--integrity-audit-audit)
10. [Pixel-Perfect Screen Image Export (`render`)](#10-pixel-perfect-screen-image-export-render)
11. [Bidirectional Studio ↔ Web Bridge (`web`)](#11-bidirectional-studio--web-bridge-web)
    - [Studio → Web (`web export` & `web template`)](#studio--web-web-export--web-template)
    - [Web → Studio (`web import` & `web check`)](#web--studio-web-import--web-check)
    - [Web → uGUI Limitations & Mitigations](#web--ugui-limitations--mitigations)
12. [Recommended AI Agent Workflow](#12-recommended-ai-agent-workflow)
13. [Environment Variables & Troubleshooting](#13-environment-variables--troubleshooting)

---

## 1. How It Works (Architecture & Execution Modes)

Unity UI Studio stores projects in a **compact, sharded, Git-friendly plain-text JSON format (`sharded-v2`)** capped at **2 MB per JSON file** inside your configured **Workspace Root (Features Root)** folder (legacy `monolithic` and `sharded-v1` projects are automatically detected and migrated cleanly on open or via `uistudio project migrate`):

```text
<WorkspaceRoot>/
  .gitignore                           # Auto-managed block ignoring _unity-sync/ and _unity-raster-cache/
  <projectId>/
    project.uistudio.json              # Lightweight manifest (storageFormat: "sharded-v2")
    assets/                            # Sparse referenced sprites, fonts, atlases & local binaries (<= 2 MB/chunk)
    features/<Feature>/                # Sparse Screen/Popup JSON + sharded *.alts/ files (<= 2 MB/chunk)
    templates/                         # Sparse reusable Template / Prefab JSON (<= 2 MB/chunk)
    preserved/                         # Content-addressed deduplicated Unity round-trip payloads (<= 2 MB/chunk)
```

The CLI transparently operates in **two automatic modes**:

| Mode | When It Activates | Behavior |
| --- | --- | --- |
| **Bridge Live Mode** | Automatically whenever the Unity UI Studio Desktop app or Bridge Server is running on `http://127.0.0.1:4173` (or `--bridge-url`). | Sends HTTP requests tagged with `X-UIStudio-Client-Id: cli_<pid>`. The Bridge validates, saves to disk, and broadcasts WebSocket events (`project:saved`, `screen:saved`, `template:saved`) so **any open Desktop/Web Editor window reloads your changes live in real time**. |
| **Standalone Disk Mode** | Automatically when the app is closed, or whenever you pass `--offline` or `--root <absPath>`. | Reads and writes `sharded-v2` (and migrates legacy `monolithic` / `sharded-v1`) directly on disk using `@unity-ui-studio/bridge-server`'s `LocalProjectStore` and `@unity-ui-studio/schema` Zod validation — zero daemon required. |

For **image rendering (`render`)** and **HTML/CSS import (`web import`)**, the CLI drives your system's Chromium-based browser (Microsoft Edge, Google Chrome, Chromium, or Brave) via a lightweight, zero-dependency Chrome DevTools Protocol (CDP) client over Node 22's native WebSocket. If the Bridge Server is not running (or does not serve the compiled web editor), `render` automatically boots an ephemeral local Bridge on `127.0.0.1:0` and shuts it down cleanly on exit.

---

## 2. Getting Started & Invocation

### Option A — From Installed or Portable Desktop Builds (No Node.js Required)

Both the **Windows Installer** and **Portable** desktop distributions include `CLI.md` and the `uistudio` launcher right at the application root (powered by Electron's built-in Node.js runtime):

- **Windows (Installed or Unpacked Portable):**
  ```powershell
  # From the Unity UI Studio installation root folder:
  .\uistudio.cmd status
  .\uistudio.cmd guide

  # Optional: add the installation folder to your PATH, then call `uistudio` anywhere:
  uistudio status --json
  ```
- **macOS (`.app` bundle):**
  ```bash
  "/Applications/Unity UI Studio.app/Contents/uistudio" status
  # Optional symlink onto PATH:
  ln -sf "/Applications/Unity UI Studio.app/Contents/uistudio" /usr/local/bin/uistudio
  ```

> **Tip for single-file Windows Portable (`.exe`):** Launch the app and use **File → Open CLI Documentation (`CLI.md`)** to view this guide at any time.

### Option B — From Source Repository (Node.js 22+)

```bash
npm ci
npm run build

# Install `uistudio` globally on PATH:
npm link -w @unity-ui-studio/cli
uistudio status

# Or invoke without linking:
npm run cli -- status
```

### First-Time Workspace & Project Setup

```bash
# 1. Check bridge, workspace root, active project, and headless browser
uistudio status

# 2. Configure the workspace folder (if not already set in the Desktop app)
uistudio workspace set "C:/UIStudioProjects"   # macOS/Linux: "/Users/you/UIStudioProjects"

# 3. List projects or create a new one, then select it as the active CLI context
uistudio project list
uistudio project create "My Game UI" --use     # includes Monster Market starter (--blank for empty)
uistudio project info
```

Project selection precedence: `--project <id|name>` → `UISTUDIO_PROJECT` env var → active context saved by `uistudio project use <ref>` → auto-select when the workspace contains only 1 project.

---

## 3. Global Flags, Output Contract & Exit Codes

Global flags can be placed before or after subcommands:

| Flag | Description |
| --- | --- |
| `--json` | Pretty-printed structured JSON envelope (recommended for AI agents and scripts). |
| `--format <text\|json\|compact-json>` | Output format (`compact-json` minimizes LLM token usage). Defaults to `text` (or `UISTUDIO_OUTPUT`). |
| `-p, --project <idOrName>` | Target project by ID or exact name (safe for parallel stateless calls). |
| `--root <absPath>` | Explicit workspace folder (forces direct disk mode). |
| `--bridge-url <url>` | Custom Bridge Server URL (default `http://127.0.0.1:4173`). |
| `--offline` | Force direct disk mode even if Bridge Server is running. |
| `--dry-run` | Validate, compute layout/audit/compatibility, and preview results without writing anything. |
| `-q, --quiet` | Suppress stdout in `text` mode on success. |

### Structured JSON Envelope (`--json` / `--format compact-json`)

Every command returns a consistent schema:

```json
{
  "ok": true,
  "command": "screen.create",
  "data": { "screenId": "pop_abc123", "name": "RewardPopup", "kind": "popup" },
  "warnings": [],
  "meta": { "elapsedMs": 14 }
}
```

On failure:

```json
{
  "ok": false,
  "command": "screen.tree",
  "error": {
    "code": "REF_NOT_FOUND",
    "message": "Screen not found: \"Shop\"",
    "candidates": ["Monster Market/ShopMainScreen [screen_shop_main]"],
    "hint": "Available screens: Monster Market/ShopMainScreen [screen_shop_main]"
  }
}
```

### Standardized Exit Codes

| Exit Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | General, I/O, or network error |
| `2` | Reference not found or ambiguous (`error.candidates` lists valid matches) |
| `3` | Zod schema or input validation error (`error.details` lists exact field issues) |
| `4` | Missing precondition (workspace unconfigured, Direct Prefab confirmation missing, browser not found, or `--css-visuals strict` violation) |

---

## 4. AI Self-Discovery (Zero-Hallucination Introspection)

Any AI agent can discover **100% of the CLI grammar, every component's live Zod enums, every batch operation, and the DSL/Web contracts** without reading repository source code:

```bash
# Machine-readable catalog of EVERY command, alias, argument, option, and default
uistudio schema commands --json
uistudio schema commands screen --json      # filter by command group

# Live Zod introspection for all 26 Unity uGUI/TMP/SoftMask components (exact enums, min/max, nested objects, defaults)
uistudio schema components --json
uistudio schema component Image --json
uistudio schema component TMP_Text --json
uistudio schema component SoftMask --json

# All canonical enums (CanvasScaler, TransitionAction, CommentCategory, widgets, anchor presets, CSS policies)
uistudio schema enums --json

# Declarative DSL, transactional batch operations, widgets, 16 anchor presets, and Web contract
uistudio schema dsl --json
uistudio schema batch --json
uistudio schema widgets --json
uistudio schema anchors --json
uistudio schema web-contract --json

# Compact LLM prompt cheat sheet & Multi-Agent Plugin Installer (Codex, Claude Code, Antigravity)
uistudio guide
uistudio skill print
uistudio plugin status
uistudio plugin install                          # auto-detects Codex, Claude Code & Antigravity
uistudio plugin install --target all             # pre-install for all 3 agents
uistudio plugin uninstall --target all
```

---

## 5. Smart References, Coordinates & Value Shorthands

### Flexible Reference Resolution

You rarely need to track opaque internal IDs (`scr_...`, `node_...`):

- **Feature:** ID or exact name (`"Monster Market"`).
- **Screen / Popup:** ID, exact name (`"ShopMainScreen"`), or `"Feature/Screen"` (`"Monster Market/ShopMainScreen"`).
- **Node:**
  - `"root"` or `"."` → root node of the screen/alternative/template
  - Exact node ID (including expanded template children like `"shop_btn_buy_popup::pbtn_label"`)
  - Hierarchy path relative to root (`"FeaturedOfferCard/OfferTitle"`)
  - Indexed path when sibling names collide (`"List/Item[0]"`, `"List/Item[1]"`)
  - Unique node name anywhere in the tree (`"OfferTitle"`)
- **Sprite / Font / Atlas / Template:** ID, exact name, asset path, or Unity GUID.
- **Comment:** ID or pin number (`#1`, `1`).

### Unity uGUI Coordinate Rules

- **Y-up space:** `+Y` is **up**, `-Y` is **down** (canonical Unity `RectTransform`).
- **Pivot & Anchors:** `(0, 0)` = bottom-left, `(0.5, 0.5)` = center, `(1, 1)` = top-right.
- **1 MaskableGraphic Rule:** Unity uGUI allows at most **one** `Image`, `RawImage`, or `TMP_Text` per GameObject. Put text on a child node of an `Image` or `Button`.

### Value Shorthands

- **Colors** (any `*color` field): `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgba(r, g, b, a)`, named colors (`white`, `black`, `transparent`), or canonical `{ "r": 0..1, "g": 0..1, "b": 0..1, "a": 0..1 }`.
- **Vec2** (`--pos`, `--size`, `--pivot`, `--scale`, `--ref-res`): `"x,y"`, `"WxH"`, `[x, y]`, or `{ "x": 0, "y": 0 }`.
- **Padding / Margin:** single number `24`, `[horizontal, vertical]`, `[left, right, top, bottom]`, `"l,r,t,b"`, or `{ "left", "right", "top", "bottom" }`.
- **Component field aliases:** `sprite` → `spriteId`, `font` → `fontId`, `texture` → `textureId`, `spriteAtlas` → `spriteAtlasId` (auto-resolved by name, ID, or GUID).

---

## 6. Complete Command Reference

### Status, Workspace & Projects

```bash
uistudio status
uistudio workspace get
uistudio workspace set "<absPath>" [--no-create]

uistudio project list
uistudio project use <projectRef>
uistudio project create "<name>" [--blank] [--use]
uistudio project info                          # compact project summary (alias: inspect)
uistudio project rename "<newName>"
uistudio project delete [projectRef] --yes
uistudio project migrate [projectRef] [--all] [--dry-run]
uistudio project import <file.uistudio.json>
uistudio project export-json [--out <file.json>]

uistudio backup info                           # show backup root (outside workspace), 5 min / 12-snapshot policy & all backed-up projects
uistudio backup list [-p <projectRef>]         # list rotating snapshots for a project (works even after accidental deletion)
uistudio backup create [-p <projectRef>] [--if-changed]
uistudio backup restore <snapshotId|latest> [-p <projectRef>] [--target-dir "<absPath>"] [--no-pre-restore-backup]
```

### Canvas Scaler & Device Presets

```bash
uistudio canvas get
uistudio canvas set \
  --scale-mode ScaleWithScreenSize \
  --ref-res 1080x2160 \
  --match-mode Expand \
  --match 0.5 \
  --scale-factor 1 \
  --ref-ppu 100 \
  --physical-unit Points \
  --fallback-dpi 96 \
  --default-sprite-dpi 96 \
  --render-mode ScreenSpaceOverlay \
  --sorting-order 0 \
  --target-display 0 \
  --plane-distance 100 \
  --pixel-perfect false

uistudio device list
uistudio device set <presetIdOrName>
uistudio device add "<name>" <WxH> [--id <id>] [--dpi <num>] [--category mobile|tablet|desktop|custom]
uistudio device remove <presetRef>
```

### Features, Screens, Popups & Alternatives

```bash
# Features
uistudio feature list
uistudio feature create "<name>" [--color #3b82f6] [--description "..."] [--no-initial-screen]
uistudio feature update <featureRef> [--name "..."] [--color "..."] [--description "..."] [--entry-screen <screenRef>]
uistudio feature reorder <featureRef1> <featureRef2> ...
uistudio feature delete <featureRef> --yes

# Screens & Popups
uistudio screen list [--feature <feat>] [--kind screen|popup]
uistudio screen create "<name>" [--feature <feat>] [--kind screen|popup]
uistudio screen get <screenRef>
uistudio screen tree <screenRef> [--alt <altRef>] [--device <preset|WxH>] [--depth <n>]
uistudio screen layout <screenRef> [--alt <altRef>] [--device <preset|WxH>]
uistudio screen build --file <spec.json> [--feature <feat>] [--replace] [--dry-run]
uistudio screen rename <screenRef> "<newName>"
uistudio screen move <screenRef> --feature <targetFeature>
uistudio screen duplicate <screenRef> ["<newName>"]
uistudio screen delete <screenRef> --yes
uistudio screen popup-options <screenRef> [--backdrop-color #000000B3] [--close-on-click true|false] [--preview-backdrop <screenRef|none>] [--alt <altRef>]
uistudio screen flow-pos <screenRef> <x> <y>

# Linked Unity Prefabs (Direct in-place update or Prefab Variant)
uistudio screen import-unity-prefab <prefabRef> --feature <feat> [--kind screen|popup] [--mode variant|direct] [--name "<name>"] [--confirm-direct]
uistudio screen prefab-link <screenRef> --mode variant|direct [--confirm-direct]
uistudio screen prefab-unlink <screenRef>

# Alternatives: UI States (shared prefab), Visual Options (Prefab Variant reskin), & Standalone Variants
uistudio alt list <screenRef>
uistudio alt inspect <screenRef> <altRef>
uistudio alt create <screenRef> "<name>" [--kind state|visual|standalone] [--from default|blank|<altRef>] [--description "..."]
uistudio alt rename <screenRef> <altRef> "<newName>"
uistudio alt convert <screenRef> <altRef> --to state|visual|standalone [--force]
uistudio alt set-kind <screenRef> <altRef> state|visual|standalone [--force]
uistudio alt overrides <screenRef> <altRef> [--node <nodeRef>]
uistudio alt override-set <screenRef> <altRef> <nodeRef> <propertyPath> <value>
uistudio alt revert <screenRef> <altRef> [--node <nodeRef>] [--prop <propertyPath>] [--all]
uistudio alt apply <screenRef> <altRef> [--node <nodeRef>] [--all]
uistudio alt reskin <screenRef> <altRef> [--replace-font <from=to>] [--replace-sprite <from=to>] [--replace-color <from=to>]
uistudio alt duplicate <screenRef> <altRef> ["<newName>"]
uistudio alt promote <screenRef> <altRef>
uistudio alt delete <screenRef> <altRef>
```

### Nodes, RectTransform, Anchors & Search

All `node` commands support `--alt <altRef>` (edit a specific screen alternative) and `--template` (treat the first argument as a reusable Template instead of a Screen):

```bash
uistudio node list <screenRef> [--alt <alt>] [--template]
uistudio node find <screenRef> [--name <q>] [--text <q>] [--component <type>] [--sprite <ref>] [--active true|false] [--alt <alt>] [--template]
uistudio node get <screenRef> <nodeRef> [--alt <alt>] [--template]    # supports expanded template children inst::src

# Create widgets or subtrees
# Widgets: Empty, Image, RawImage, TMP_Text, Button, Toggle, ToggleGroup, Slider,
#          TMP_InputField, TMP_Dropdown, ScrollRect, Mask, Canvas,
#          HorizontalLayout, VerticalLayout, GridLayout
uistudio node add <screenRef> --widget Button [--parent <nodeRef>] [--name "BuyBtn"] [--pos 0,-120] [--size 420,96] [--anchor bottom-center] [--index <n>]
uistudio node add-tree <screenRef> [--parent <nodeRef>] --file <nodes.json>
uistudio node drop-sprite <screenRef> <spriteRef> [--parent <nodeRef>] [--pos x,y] [--name "<name>"] [--atlas <id>]

# Transform, anchors, stretch offsets, z-order & hierarchy
uistudio node set <screenRef> <nodeRef> [--name "..."] [--active true|false] [--locked true|false] [--pos x,y] [--size w,h] [--anchor-min x,y] [--anchor-max x,y] [--pivot x,y] [--rot deg] [--scale x,y]
uistudio node anchor <screenRef> <nodeRef> <preset> [--pivot] [--snap]
uistudio node stretch <screenRef> <nodeRef> [--left n] [--right n] [--top n] [--bottom n]
uistudio node reanchor <screenRef> <nodeRef> <minX,minY> <maxX,maxY>
uistudio node repivot <screenRef> <nodeRef> <px,py>
uistudio node reorder <screenRef> <nodeRef> <front|back|up|down|index>
uistudio node reparent <screenRef> <nodeRef> <newParentRef> [--index <n>] [--no-keep-visual]
uistudio node duplicate <screenRef> <nodeRef> ["<newName>"]
uistudio node delete <screenRef> <nodeRef1> [nodeRef2 ...]
```

### Unity uGUI, TMP & SoftMask Components (All 26 Types)

Supported components: `Image`, `RawImage`, `TMP_Text`, `Button`, `Toggle`, `ToggleGroup`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `Scrollbar`, `ScrollRect`, `RectMask2D`, `Mask`, `SoftMask`, `SoftMaskable`, `MaskingShape`, `CanvasGroup`, `CanvasRenderer`, `Canvas`, `GraphicRaycaster`, `HorizontalLayoutGroup`, `VerticalLayoutGroup`, `GridLayoutGroup`, `LayoutElement`, `ContentSizeFitter`, `AspectRatioFitter`.

Short aliases are also accepted (`text`/`tmp` → `TMP_Text`, `img` → `Image`, `btn` → `Button`, `sm`/`softmask` → `SoftMask`, `softmaskable` → `SoftMaskable`, `maskingshape` → `MaskingShape`, `hlg`/`vlg`/`glg`, `le`, `csf`, `arf`, `cg`, `input`, `dropdown`).

```bash
uistudio comp list <screenRef> <nodeRef> [--alt <alt>] [--template]
uistudio comp add <screenRef> <nodeRef> <type> [--set k=v ...] [--values '<json>'] [--alt <alt>] [--template]
uistudio comp set <screenRef> <nodeRef> <type> [--set k=v ...] [--values '<json>'] [--alt <alt>] [--template]
uistudio comp toggle <screenRef> <nodeRef> <type> <on|off> [--alt <alt>] [--template]
uistudio comp remove <screenRef> <nodeRef> <type> [--alt <alt>] [--template]
```

> **Transparent Template Overrides:** Running `comp set` against an expanded prefab instance child (e.g. `shop_btn_buy_popup::pbtn_label`) automatically records a `PropertyOverride` on the owning instance root, just like the visual inspector.

### Reusable Templates / Prefabs & Overrides

```bash
uistudio template list
uistudio template get <templateRef>
uistudio template tree <templateRef>
uistudio template create "<name>" [--category Templates] --file <rootNodeSpec.json>
uistudio template update <templateRef> [--name "<newName>"] [--category "<cat>"]
uistudio template group <screenRef> <nodeRef> [--name "<templateName>"] [--category Templates]
uistudio template instantiate <templateRef> --screen <screenRef> [--parent <nodeRef>] [--pos x,y] [--name "<instName>"] [--alt <alt>]
uistudio template unpack <screenRef> <instanceNodeRef>
uistudio template delete <templateRef>

# Property overrides on template instances
uistudio template override list <screenRef> <instanceNodeRef> [--alt <alt>]
uistudio template override set <screenRef> <instanceNodeRef> <propertyPath> <value> [--source-node <ref>]
uistudio template override revert <screenRef> <instanceNodeRef> [propertyPath]
uistudio template override apply <screenRef> <instanceNodeRef>
```

> When Bridge Server is running, `template instantiate` automatically fetches synced Unity prefabs from the Unity catalog on demand if they are not yet cached in `project.prefabs`.

### Assets (Sprites, 9-Slice, Fonts, Atlases & Favorites)

```bash
# Sprites & 9-slice borders (left,bottom,right,top in source pixels)
uistudio asset sprite list
uistudio asset sprite add <imageFile> [--name "<name>"] [--ppu 100] [--nine-slice 16,16,16,16]
uistudio asset sprite nine-slice <spriteRef> <left,bottom,right,top> [--ppu <num>]
uistudio asset sprite update <spriteRef> [--name "<name>"] [--ppu <num>]
uistudio asset sprite delete <spriteRef>

# Fonts (TTF / OTF / WOFF2)
uistudio asset font list
uistudio asset font add <fontFile>
uistudio asset font delete <fontRef>

# SpriteAtlases
uistudio asset atlas list
uistudio asset atlas create "<name>" [spriteRef1 spriteRef2 ...]
uistudio asset atlas update <atlasRef> [--name "<name>"] [--sprites <csv>]
uistudio asset atlas delete <atlasRef>

# Favorites
uistudio asset favorites
uistudio asset favorite <template|sprite|atlas|font> <ref>
```

### Flow Transitions & Headless Simulation

```bash
uistudio flow list [--feature <featureRef>]
uistudio flow connect <screenRef> <buttonNodeRef> --action <openScreen|openPopup|closePopup|goBack> [--target <screenRef>] [--label "..."]
uistudio flow disconnect <transitionId>
uistudio flow validate

# Simulate prototype click sequences headlessly (tracks screen history + popup overlay stack)
uistudio flow simulate "<featureRef>" --click "Btn_QuickBuy" --click "Btn_Cancel"
```

### Design Comments & Handoff Threads

Comments are Studio-only notes (automatically stripped from Unity exports):

```bash
uistudio comment list <screenRef> [--open] [--resolved]
uistudio comment add <screenRef> --body "..." [--category note|spec|fix|question] [--node <nodeRef>] [--pos 0.5,0.5] [--author "AI"] [--alt <alt>]
uistudio comment update <screenRef> <commentRef> [--body "..."] [--category ...] [--node <nodeRef|none>] [--pos x,y]
uistudio comment reply <screenRef> <commentRef> --body "..." [--author "AI"]
uistudio comment reply-update <screenRef> <commentRef> <replyId> --body "..."
uistudio comment reply-delete <screenRef> <commentRef> <replyId>
uistudio comment resolve <screenRef> <commentRef> [--author "AI"]
uistudio comment reopen <screenRef> <commentRef>
uistudio comment delete <screenRef> <commentRef>
```

### Unity 6 Incremental Sync & Catalog

Requires the Desktop app or Bridge Server running:

```bash
# Inspect local Unity CLI, installed/running Editors, and registered projects
uistudio unity env

# Configure project Unity link & scan folders
uistudio unity link get
uistudio unity link set --unity-project "C:/Games/MyUnityProject" --folders "Assets,Assets/UI"

# Run unified incremental sync, wait for completion, and merge catalog into active project
uistudio unity sync --unity-project "C:/Games/MyUnityProject" --folders "Assets/UI" --wait --merge

# Control paused or running sync jobs (e.g. missing editor version, auth, license)
uistudio unity job status [jobId]
uistudio unity job resolve-editor <jobId> --use-installed 6000.0.25f1   # or --install
uistudio unity job resume <jobId>
uistudio unity job cancel <jobId>
uistudio unity auth-login
uistudio unity license-activate [--mode entitlement|personal]

# Browse or manually merge the Bridge's Unity catalog into the active project
uistudio unity catalog list [--kind all|sprites|fonts|atlases|prefabs]
uistudio unity catalog prefab <id> [--mode full|preview]
uistudio unity catalog merge
```

### Unity Export & Direct Prefab Safety

```bash
# Pre-flight inspection for Direct Prefab overwrites & Prefab Variants
uistudio export impact [--features "Shop,Inventory"]

# Export clean manifest JSON (comments stripped)
uistudio export json --out ./handoff.uistudio.json [--features "..."] [--confirm-direct-overwrite]

# Export portable ZIP bundle (manifest + all local sprites & fonts)
uistudio export zip --out ./handoff.uistudio.zip [--features "..."] [--confirm-direct-overwrite]

# Export directly into a local Unity project under Assets/UIStudioExports/
uistudio export unity --unity-project "C:/Games/MyUnityProject" [--subfolder Assets/UIStudioExports] [--features "..."] [--confirm-direct-overwrite]
```

> **Safety Gate:** If any screen/popup in the export scope is linked in **Direct Prefab** mode (in-place overwrite preserving GUID), export refuses with exit code `4` unless `--confirm-direct-overwrite` is explicitly passed.

---

## 7. Declarative JSON DSL (`screen build` & `node add-tree`)

Instead of issuing dozens of individual commands, an AI can author an **entire Screen or Popup** in one schema-validated JSON document:

```json
{
  "name": "RewardPopup",
  "feature": "Monster Market",
  "kind": "popup",
  "popupOptions": {
    "backdropColor": "#000000B3",
    "closeOnBackdropClick": true,
    "previewBackdropScreen": "ShopMainScreen"
  },
  "children": [
    {
      "ref": "card",
      "name": "Card",
      "anchor": "middle-center",
      "size": [860, 560],
      "components": [
        { "type": "Image", "color": "#1E293B" },
        {
          "type": "VerticalLayoutGroup",
          "padding": [48, 48, 48, 48],
          "spacing": 28,
          "childAlignment": "MiddleCenter",
          "childControlWidth": true,
          "childForceExpandWidth": true
        }
      ],
      "children": [
        {
          "name": "Title",
          "components": [
            { "type": "TMP_Text", "text": "<b>Reward Unlocked!</b>", "fontSize": 56, "color": "#FACC15" },
            { "type": "LayoutElement", "preferredHeight": 76 }
          ]
        },
        {
          "ref": "claimBtn",
          "widget": "Button",
          "name": "ClaimButton",
          "size": [480, 100],
          "components": [
            { "type": "LayoutElement", "preferredHeight": 100 }
          ],
          "overrides": {
            "color": "#22C55E",
            "label": "Claim 500 Tokens",
            "labelFontSize": 36
          },
          "transition": { "action": "closePopup" }
        }
      ]
    }
  ]
}
```

```bash
# Preview + run built-in audit without saving:
uistudio screen build --file reward-popup.json --dry-run --json

# Create (or overwrite with --replace):
uistudio screen build --file reward-popup.json --replace
```

Key DSL conveniences:
- `"ref": "myTarget"` lets any component node-reference field (such as `targetGraphicNodeId`, `contentNodeId`, `viewportNodeId`, `fillRectNodeId`, `handleRectNodeId`, `toggleGroupNodeId`) point to `"@myTarget"`.
- `"template": "PrimaryActionButton"` instantiates a reusable template with `"overrides"`.
- Supports stdin via `--file -` or `--stdin`, or inline JSON via `--spec '...'`.

---

## 8. Transactional Batch Execution (`batch`)

Execute multiple heterogeneous operations **atomically**. If any step fails validation or reference resolution, **every previous step is rolled back** and nothing is written:

```json
{
  "operations": [
    { "op": "screen.create", "feature": "Monster Market", "name": "PromoScreen", "kind": "screen" },
    { "op": "node.add", "screen": "PromoScreen", "widget": "Button", "name": "CloseBtn", "anchor": "top-right", "size": [96, 96] },
    { "op": "comp.set", "screen": "PromoScreen", "node": "CloseBtn/Text (TMP)", "type": "TMP_Text", "values": { "text": "X", "fontSize": 42 } },
    { "op": "flow.connect", "screen": "PromoScreen", "button": "CloseBtn", "action": "goBack" }
  ]
}
```

```bash
uistudio batch --file ops.json --dry-run --json
uistudio batch --file ops.json
```

Run `uistudio schema batch --json` for the full list of 35+ supported batch operations.

---

## 9. Multi-Device Layout & Integrity Audit (`audit`)

Runs `@unity-ui-studio/layout-engine` headlessly (instant, no browser needed) across one or multiple device resolutions:

```bash
uistudio audit --all --devices mobile-tall,iphone-se,hd-landscape --json
uistudio audit RewardPopup --devices mobile-tall,iphone-se
```

Checks performed:
- **`MULTIPLE_GRAPHICS_ON_NODE`** — enforces Unity's 1 `MaskableGraphic` per GameObject rule.
- **`OUT_OF_CANVAS_BOUNDS`** — detects visible nodes overflowing canvas bounds on any target device (skipping `ScrollRect` content).
- **`DEGENERATE_RECT`** — flags visible nodes resolving to `width <= 0.5` or `height <= 0.5` (e.g., missing `LayoutElement` inside a `VerticalLayoutGroup`).
- **`OVERLAPPING_BUTTONS`** — flags sibling interactive `Button` nodes overlapping significantly.
- **`MISSING_SPRITE_REF` / `MISSING_TEXTURE_REF` / `MISSING_FONT_REF` / `MISSING_TEMPLATE_REF` / `BROKEN_COMPONENT_NODE_REF`** — detects dangling asset or node references.
- **`FLOW_*`** — broken button/target transitions and unreachable screens.
- **`DUPLICATE_DIRECT_PREFAB_GUID`** — detects Direct Prefab overwrite conflicts.

---

## 10. Pixel-Perfect Screen Image Export (`render`)

Renders screens, popups (with optional backdrop screen & dimming), alternatives, and templates through Unity UI Studio's exact web renderer (`/render` route — full 9-slice SVG, TMP Rich Text, custom fonts, color tinting, masks, and `CanvasScaler` metrics):

```bash
# Clean PNG at active device preset
uistudio render screen ShopMainScreen --out ./shop.png

# AI visual inspection mode: numbered bounding boxes + companion computed layout JSON
uistudio render screen RewardPopup --device 540x1080 --annotate --layout-out ./reward.layout.json --out ./reward-annotated.png

# 2x Retina WebP on iPhone SE without popup backdrop (tightly cropped)
uistudio render screen RewardPopup --device iphone-se --scale 2 --format webp --transparent --no-backdrop --crop --padding 16 --out ./reward-2x.webp

# Render a UI element hierarchy or multi-node group with transparency & tight cropping
uistudio render node ShopMainScreen HeaderBar --scale 2 --padding 16 --out ./header.png
uistudio render node ShopMainScreen Icon Title PriceBadge --out ./group.png
uistudio render node ShopMainScreen HeaderBar --no-crop --out ./header-fullcanvas.png

# Render a reusable template in isolation (transparent by default; add --crop to trim tightly)
uistudio render template PrimaryActionButton --crop --padding 16 --out ./button.png

# Render the Flow map (full project, specific feature, or subset of screens) with transparency
uistudio render flow --transparent --scale 2 --out ./flow.png
uistudio render flow --feature "Monster Market" --mode view --padding 48 --out ./shop-flow.png
uistudio render flow --screens "ShopMainScreen,RewardPopup" --mode edit --out ./subset-flow.png

# Batch-render the entire project in ONE browser session (fast!)
uistudio render all --out-dir ./renders --include-alternatives --include-templates --include-flow --layout-out
```

Browser auto-discovery order: `--browser-path` → `UISTUDIO_BROWSER_PATH` → installed Microsoft Edge / Google Chrome / Brave / Chromium.

---

## 11. Bidirectional Studio ↔ Web Bridge (`web`)

AI agents excel at writing and iterating in HTML/CSS. The `web` command group bridges Unity UI Studio screens/popups with clean HTML/CSS while keeping Unity uGUI constraints explicit and safe.

### Studio → Web (`web export` & `web template`)

```bash
# Export an existing screen to clean HTML + CSS + uistudio.meta.json + assets/
uistudio web export ShopMainScreen --out-dir ./web-work

# Export as a single self-contained HTML file (embedded base64 assets & JSON metadata)
uistudio web export ShopMainScreen --single-file ./shop.html

# Generate a uGUI-safe HTML/CSS starter template tailored to your project's canvas & catalog
uistudio web template --kind popup --name DailyDeals --out ./daily-deals.html
```

What `web export` produces:
- `HorizontalLayoutGroup` / `VerticalLayoutGroup` export as real **`display: flex`** (`gap`, `padding`, `align-items`, `justify-content`).
- `GridLayoutGroup` exports as real **`display: grid`**.
- `TMP_Text` exports with `@font-face` and inline tags (`<b>`, `<i>`, `<span style="color:...">`).
- `uistudio.meta.json` (or `<script type="application/json" id="uistudio-meta">`) preserves `data-uistudio-id` → `unityPreservedData` (custom `MonoBehaviour`s, `UnityEvent`s, tags, layers), `ScreenUnityPrefabLink`, transitions, and lists available project sprites & fonts.

### Web → Studio (`web import` & `web check`)

`web import` loads the HTML file in a **sandboxed headless Chromium** instance (external network requests blocked unless `--allow-external`; executable `<script>` tags stripped and blocked via CSP unless `--allow-scripts`), resolves real CSS layout (`getBoundingClientRect` + `getComputedStyle`), and converts the computed DOM into canonical Unity uGUI nodes:

```bash
# Inspect compatibility without touching the project
uistudio web check ./daily-deals.html --json

# Import a new HTML/CSS popup into a feature
uistudio web import ./daily-deals.html \
  --feature "Monster Market" \
  --name "DailyDeals" \
  --kind popup \
  --css-visuals rasterize \
  --infer-anchors

# Round-trip merge back into an existing screen (preserves Unity scripts, GUIDs, transitions & comments!)
uistudio web import ./web-work/index.html --screen ShopMainScreen --merge --css-visuals rasterize

# Import HTML as a new Alternative/State/Reskin on an existing screen
uistudio web import ./shop-empty.html --screen ShopMainScreen --merge --as-alternative "Empty" --alt-kind state
uistudio web import ./shop-dark.html --screen ShopMainScreen --merge --as-alternative "Dark Theme" --alt-kind visual
```

### Web → uGUI Limitations & Mitigations

Every `web import` and `web check` emits a structured `compatibilityReport` (`exactNodes`, `autoSplitNodes`, `rasterizedNodes`, `approximatedNodes`, and `issues`) so nothing is silently lost:

| Area | Web/CSS vs Unity uGUI Difference | How `uistudio web import` Handles It |
| --- | --- | --- |
| **Procedural CSS Visuals** (`border-radius`, `linear-gradient`, `box-shadow`, `border`, `<svg>`) | Unity `Image` requires a `Sprite` for rounded corners, gradients, and shadows. | Configurable via `--css-visuals`:<br>• **`rasterize`** *(default)*: captures the element's pure box visual as a transparent PNG sprite, **deduplicates identical visuals** by style signature + SHA-256 hash (e.g., 20 identical grid cards share 1 sprite), and auto-computes **9-slice borders** for uniform rounded boxes.<br>• **`strict`**: blocks import (exit code `4`) so teams strictly use Design System sprites via `data-sprite`.<br>• **`approximate`**: falls back to solid-color `Image` + warning. |
| **1 Graphic per GameObject** | A single `<button>` or `<div>` in HTML can have both background and text; Unity forbids `Image` + `TMP_Text` on one GameObject. | **Automatic canonical split:** creates parent container with `Image` (+ `Button`) and child `Text (TMP)` inset by CSS padding. |
| **Responsive Anchors** | Single-viewport DOM measurements lose responsiveness across aspect ratios. | Respects explicit `data-anchor` attributes first; maps Flexbox/Grid to native Unity LayoutGroups; runs **dual-viewport anchor inference** (`--infer-anchors`, comparing base `W×H` against `(W+200)×(H+200)`) to automatically detect `top-stretch`, `bottom-right`, `middle-center`, `stretch-full`, etc. |
| **Advanced Flexbox / Grid** (`flex-wrap`, `space-between`, heterogeneous CSS Grid) | Unity `HorizontalLayoutGroup`/`VerticalLayoutGroup` have no wrap; `GridLayoutGroup` requires uniform cell sizes. | Linear flex → HLG/VLG; uniform grid → `GridLayoutGroup`; `flex-wrap` or heterogeneous grids bake to computed `RectTransform`s with explicit warnings. |
| **Unity Scripts & Direct Prefabs** | Raw HTML does not contain Unity `MonoBehaviour`s, `UnityEvent`s, or prefab bindings. | `--merge` reconciles every element by `data-uistudio-id`, preserving `unityPreservedData`, `ScreenUnityPrefabLink`, transitions, and comments. |
| **Scripts & External CDNs** | Arbitrary JS or remote CDN fonts/images are unsafe or unavailable in offline Unity builds. | Localhost-only sandbox and `<script>` stripping + `CSP: script-src 'none'` are enforced by default (`--allow-external` / `--allow-scripts` are explicit opt-ins). |

---

## 12. Recommended AI Agent Workflow

```text
1. Discover   ->  uistudio status --json
                  uistudio schema commands --json
                  uistudio project info --json
                  uistudio screen tree "<screen>"

2. Author     ->  Option A (Native uGUI):  uistudio screen build --file spec.json --dry-run --json
                  Option B (HTML/CSS):     uistudio web export / web template -> edit -> uistudio web import --css-visuals rasterize
                  Option C (Granular):     uistudio node add / comp set / batch

3. Audit      ->  uistudio audit --all --devices mobile-tall,iphone-se,hd-landscape --json

4. Verify     ->  uistudio render screen "<screen>" --annotate --layout-out layout.json --out preview.png
                  (Inspect preview.png visually, fix any spacing/overlap, re-render clean PNG)

5. Hand Off   ->  uistudio export impact --json
                  uistudio export zip --out handoff.uistudio.zip
```

---

## 13. Environment Variables & Troubleshooting

| Variable | Effect |
| --- | --- |
| `UISTUDIO_PROJECTS_ROOT` | Absolute workspace (Features Root) folder path. |
| `UISTUDIO_PROJECT` | Default target project ID or name when `--project` is omitted. |
| `UISTUDIO_BRIDGE_URL` | Bridge Server base URL (default `http://127.0.0.1:4173`). |
| `UISTUDIO_OUTPUT` | Default output format (`text`, `json`, or `compact-json`). |
| `UISTUDIO_BROWSER_PATH` | Explicit path to Chrome / Edge / Chromium executable for `render` and `web import`. |
| `UISTUDIO_WEB_DIST_DIR` | Override path to compiled `web-editor/dist` used by `render` (set automatically by the packaged launcher). |

### Common Issues

- **`WORKSPACE_NOT_CONFIGURED` (exit code 4):** Run `uistudio workspace set "<absPath>"` or pass `--root "<absPath>"`.
- **`BROWSER_NOT_FOUND` (exit code 4):** Install Microsoft Edge, Google Chrome, or Chromium, or pass `--browser-path <exe>`.
- **Edits don't appear in an already-open Desktop window:** Run `uistudio status` and verify `Mode: bridge`. If you passed `--offline` or `--root`, the CLI wrote directly to disk bypassing the Bridge WebSocket broadcast — reload the project in the editor or omit `--offline`/`--root` when the app is running.
- **`DIRECT_OVERWRITE_CONFIRMATION_REQUIRED` (exit code 4):** Inspect `uistudio export impact` first, then pass `--confirm-direct-overwrite` to explicitly acknowledge in-place Unity prefab updates.
