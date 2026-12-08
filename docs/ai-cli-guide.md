# Unity UI Studio CLI (`uistudio`) — Quick Start

> **Complete Documentation:** The canonical, full English reference for every command, flag, schema introspection tool, JSON DSL, batch transaction, multi-device audit, headless PNG renderer, and Studio ↔ Web HTML/CSS workflow lives at **[`CLI.md`](../CLI.md)** (and is bundled at the root of both the installer and portable desktop builds).

The `@unity-ui-studio/cli` package provides an AI-first command-line interface (`uistudio` / `unity-ui-studio`) covering 100% of Unity UI Studio operations: inspecting projects, creating and editing screens/popups/alternatives/templates/flows/comments, building UI trees via declarative JSON DSL or HTML/CSS (`Studio ↔ Web`), auditing layouts across multiple devices, exporting pixel-perfect screen images, and syncing/exporting to Unity 6.

## Installation & Quick Start

From the monorepo root:

```bash
npm ci
npm run build
npm link -w @unity-ui-studio/cli   # installs `uistudio` globally on PATH
# Or invoke directly:
npm run cli -- status
```

## Dual Execution Mode (Live Sync + Offline Disk)

- **Bridge Live Mode (automatic when Desktop app or `npm run dev:bridge` is running):** CLI sends mutations to `http://127.0.0.1:4173` with `X-UIStudio-Client-Id`. The Bridge broadcasts `project:saved`, `screen:saved`, and `template:saved` over WebSocket so the open editor refreshes in real time.
- **Standalone Disk Mode (when app is closed, or with `--offline` / `--root <absPath>`):** CLI reads/writes the exact `sharded-v1` project store directly on disk with zero daemon required.

## AI-Friendly Output & Exit Codes

Pass `--json` (or `--format compact-json`, or `UISTUDIO_OUTPUT=json`) on any command to receive a deterministic JSON envelope:

```json
{
  "ok": true,
  "command": "screen.create",
  "data": { ... },
  "warnings": [],
  "meta": { "elapsedMs": 14 }
}
```

Exit codes: `0` success, `1` general/IO error, `2` reference not found or ambiguous (returns `candidates`), `3` Zod schema validation error, `4` missing precondition (workspace unset, Direct Prefab confirmation missing, browser unavailable, or `--css-visuals strict` block).

## Essential Workflows

### 1. Inspect Project & Screen Tree

```bash
uistudio status --json
uistudio project list
uistudio project use "UI Prototype"
uistudio project info
uistudio screen tree ShopMainScreen
uistudio schema components
uistudio schema component TMP_Text --json
uistudio guide
```

### 2. Build a Complete Popup via Declarative JSON DSL

```bash
uistudio screen build --file reward-popup.json --replace
```

Example `reward-popup.json`:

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
      "name": "Card",
      "anchor": "middle-center",
      "size": [860, 560],
      "components": [
        { "type": "Image", "color": "#1E293B" },
        {
          "type": "VerticalLayoutGroup",
          "padding": [48, 48, 48, 48],
          "spacing": 24,
          "childAlignment": "MiddleCenter",
          "childControlWidth": true,
          "childForceExpandWidth": true
        }
      ],
      "children": [
        {
          "name": "Title",
          "components": [
            { "type": "TMP_Text", "text": "<b>Reward Unlocked!</b>", "fontSize": 52, "color": "#FACC15" },
            { "type": "LayoutElement", "preferredHeight": 72 }
          ]
        },
        {
          "widget": "Button",
          "name": "ClaimButton",
          "size": [420, 96],
          "overrides": { "color": "#22C55E", "label": "Claim 500 Gold", "labelFontSize": 34 },
          "transition": { "action": "closePopup" }
        }
      ]
    }
  ]
}
```

### 3. Export Pixel-Perfect Screen Images (`render`)

Uses the exact same `web-editor` renderer (`/render` route with `NodeRenderer`, 9-slice SVG, TMP Rich Text, custom fonts, and popup backdrops) via a zero-dependency headless Chromium/Edge CDP driver:

```bash
# Single screen with AI inspection bounding boxes + computed layout map
uistudio render screen RewardPopup --out preview.png --annotate --layout-out preview.layout.json

# Clean 2x retina screenshot on a specific device preset
uistudio render screen ShopMainScreen --device iphone-se --scale 2 --out shop-se.png

# Batch-render every screen, popup, alternative, and template in one browser session
uistudio render all --out-dir ./renders --include-alternatives --include-templates
```

### 4. Bidirectional Studio ↔ Web HTML/CSS Bridge (`web`)

Let AIs author or refine screens/popups using HTML/CSS while respecting Unity uGUI constraints:

```bash
# Export an existing screen to clean HTML/CSS + uistudio.meta.json
uistudio web export ShopMainScreen --out-dir ./web-work

# Generate a uGUI-safe starter HTML/CSS for a new popup
uistudio web template --kind popup --name DailyDeals --out ./daily-deals.html

# Inspect compatibility without modifying the project
uistudio web check ./daily-deals.html --json

# Import a new HTML/CSS popup (auto-splits Button+Text, infers responsive anchors,
# rasterizes border-radius/gradients into deduplicated 9-slice sprites)
uistudio web import ./daily-deals.html --feature "Monster Market" --name DailyDeals --kind popup --css-visuals rasterize --infer-anchors

# Round-trip merge back into an existing screen (preserves unityPreservedData,
# Direct/Variant prefab bindings, transitions, and comments by data-uistudio-id)
uistudio web import ./web-work/index.html --screen ShopMainScreen --merge
```

#### CSS Visual Policies (`--css-visuals`)
- `rasterize` *(default)*: captures procedural CSS visuals (`border-radius`, gradients, `box-shadow`, `<svg>`) as transparent local PNG sprites, deduplicates identical visuals by SHA-256 hash, and auto-computes 9-slice borders for uniform rounded boxes.
- `strict`: blocks import (exit code `4`) whenever an element relies on non-uGUI CSS visuals without a `data-sprite` reference.
- `approximate`: falls back to solid-color `Image` components and records structured warnings in `compatibilityReport`.

### 5. Multi-Device Audit & Atomic Batch Operations

```bash
uistudio audit --all --devices mobile-tall,iphone-se,hd-landscape --json
uistudio batch --file changes.json --dry-run --json
uistudio export impact
uistudio export zip --out handoff.uistudio.zip
```
