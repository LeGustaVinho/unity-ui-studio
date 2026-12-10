# Bidirectional Studio <-> Web HTML/CSS Bridge (`uistudio web`)

Use the Web Bridge when authoring or polishing visual layouts in HTML/CSS and bringing them cleanly back into Unity uGUI.

## Core Commands

```bash
# Export an existing screen/popup to HTML + CSS + uistudio.meta.json + assets/
uistudio web export ShopMainScreen --out-dir ./web-work

# Or export as a single self-contained HTML file (embedded base64 assets & JSON metadata)
uistudio web export ShopMainScreen --single-file ./shop.html

# Generate a uGUI-safe HTML/CSS starter tailored to the project's canvas & catalog
uistudio web template --kind popup --name DailyDeals --out ./daily-deals.html

# Validate HTML/CSS compatibility without modifying the project
uistudio web check ./daily-deals.html --css-visuals rasterize --json

# Import a new screen/popup
uistudio web import ./daily-deals.html \
  --feature "Monster Market" \
  --name "DailyDeals" \
  --kind popup \
  --css-visuals rasterize \
  --infer-anchors \
  --json

# Round-trip merge back into an existing screen (PRESERVES Unity scripts, GUIDs, transitions & comments!)
uistudio web import ./web-work/index.html --screen ShopMainScreen --merge --css-visuals rasterize --json

# Import HTML as a new Alternative/State (e.g. Empty, Loading, Error)
uistudio web import ./shop-empty.html --screen ShopMainScreen --as-alternative "Empty" --json
```

## Supported `data-*` Contract Attributes (`uistudio schema web-contract --json`)

| Attribute | Effect on `web import` |
| --- | --- |
| `data-uistudio-root` | Marks the canvas root container element |
| `data-uistudio-id` | Preserves node ID, `unityPreservedData` (custom `MonoBehaviour`s, `UnityEvent`s, tags, layers), `ScreenUnityPrefabLink`, transitions & comments during `--merge` |
| `data-name` | Sets Unity GameObject name |
| `data-anchor` | Explicit Unity anchor preset (e.g. `top-stretch`, `middle-center`, `bottom-stretch`, `stretch-full`) |
| `data-sprite` | References an existing `SpriteAsset` by ID or name in the project |
| `data-image-type` | `Simple`, `Sliced`, `Tiled`, or `Filled` |
| `data-font` | References an existing `FontAsset` by ID or name in the project |
| `data-uistudio-widget` | Explicit Unity widget hint (`Button`, `Toggle`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `ScrollRect`) |
| `data-transition` | Flow transition shorthand, e.g. `"openPopup:ConfirmModal"`, `"openScreen:Details"`, `"closePopup"`, `"goBack"` |
| `data-uistudio-ignore` | Excludes helper layers (such as preview backdrops) from import |

## CSS Visual Policies (`--css-visuals`)

| Policy | Behavior | When to Use |
| --- | --- | --- |
| `rasterize` *(default)* | Captures procedural CSS (`border-radius`, gradients, `box-shadow`, borders, `<svg>`) as transparent PNG sprites, **deduplicates identical visuals** by style signature + SHA-256 hash, and auto-computes **9-slice borders** for uniform rounded boxes. | Visual prototyping, rapid UI polish, or when rounded cards/gradients don't have hand-authored Unity sprites yet. |
| `strict` | Blocks import (exit code `4`) whenever an element uses procedural CSS visuals without `data-sprite`. | Production teams enforcing strict Design System sprites from Unity. |
| `approximate` | Falls back to solid-color `Image` components and reports warnings in `compatibilityReport`. | Quick structural wireframes without generating extra sprite PNGs. |

## Important Web -> uGUI Rules & Sandbox Defaults

- **Preserve `data-uistudio-id` during `--merge`!** Never delete or regenerate `data-uistudio-id` on existing elements when editing exported HTML.
- **1 Graphic auto-split:** `<button>` or `<div>` with both background and text is automatically split into parent `Image` (+ `Button`) and child `TMP_Text` inset by CSS padding.
- **Flexbox & Grid:** Linear `display: flex` maps to `HorizontalLayoutGroup` / `VerticalLayoutGroup`; uniform `display: grid` maps to `GridLayoutGroup`. Avoid `flex-wrap` and heterogeneous grids when you want native Unity LayoutGroups (otherwise they bake to computed `RectTransform`s with warnings).
- **Responsive anchors:** Pass `--infer-anchors` (enabled by default) so dual-viewport probing (`W×H` vs `(W+200)×(H+200)`) detects responsive anchors automatically, and annotate critical edges with explicit `data-anchor`.
- **Sandbox security:** External CDN requests and `<script>` execution are blocked by default (`--allow-external` / `--allow-scripts` are explicit opt-ins).
