# Visual QA, Multi-Device Audit, Flow Simulation & Design Comments

## 1. Multi-Device Layout & Integrity Audit (`uistudio audit`)

Runs `@unity-ui-studio/layout-engine` headlessly (instant, zero browser needed) across one or more device resolutions:

```bash
uistudio audit --all --devices mobile-tall,iphone-se,hd-landscape --json
uistudio audit RewardPopup --devices mobile-tall,iphone-se,ipad-portrait --json
```

### Audit Diagnostic Codes & Fixes
- **`MULTIPLE_GRAPHICS_ON_NODE`**: Split `Image`/`RawImage` and `TMP_Text` onto parent + child nodes.
- **`OUT_OF_CANVAS_BOUNDS`**: Visible node overflows canvas on a target device (`ScrollRect` content is skipped). Fix with stretch anchors (`top-stretch`, `stretch-full`), responsive margins, or `CanvasScaler` settings.
- **`DEGENERATE_RECT`**: Visible node resolved to `<= 0.5px` width or height — most often caused by missing `LayoutElement` (`preferredWidth`/`preferredHeight`) inside a `HorizontalLayoutGroup` / `VerticalLayoutGroup` with `childControl* = true`.
- **`OVERLAPPING_BUTTONS`**: Sibling interactive `Button` rects overlap significantly. Adjust layout spacing, padding, or positions.
- **`MISSING_SPRITE_REF` / `MISSING_TEXTURE_REF` / `MISSING_FONT_REF` / `MISSING_TEMPLATE_REF` / `BROKEN_COMPONENT_NODE_REF`**: Fix dangling IDs or run `uistudio unity sync --wait --merge` if synced Unity assets are missing.
- **`FLOW_*`**: Broken transition button/target references or unreachable screens. Fix via `uistudio flow connect` / `flow disconnect`.
- **`DUPLICATE_DIRECT_PREFAB_GUID`**: Two screens target the same Unity prefab GUID in `direct` mode. Switch one to `variant` or unlink it (`screen prefab-link` / `screen prefab-unlink`).

## 2. Pixel-Perfect Visual Inspection (`uistudio render`)

Renders screens, popups (with optional backdrop screen & dimming), alternatives, and templates through Unity UI Studio's exact `/render` engine (9-slice SVG, TMP Rich Text, custom fonts, masks, SoftMask, `CanvasScaler`):

```bash
# AI visual QA mode: numbered bounding boxes + companion layout JSON
uistudio render screen RewardPopup \
  --device mobile-tall \
  --annotate \
  --layout-out ./qa/reward.layout.json \
  --out ./qa/reward.annotated.png \
  --json

# Clean 2x Retina export on another aspect ratio
uistudio render screen RewardPopup --device iphone-se --scale 2 --out ./qa/reward-se.png --json

# Render a reusable template in isolation (transparent background by default)
uistudio render template PrimaryActionButton --out ./qa/button.png --json

# Batch-render the entire project in ONE browser session (fast!)
uistudio render all --out-dir ./qa/renders --include-alternatives --include-templates --layout-out --json
```

### Visual QA Checklist (When Inspecting Rendered PNGs)
1. **Hierarchy & Containment:** Are cards, headers, footers, and popups cleanly contained within safe margins on both tall (`1080x2160`), compact (`iphone-se`), and landscape (`1920x1080`) viewports?
2. **Typography & Truncation:** Is `TMP_Text` readable, unclipped, and aligned? Check `fontSize`, `textWrappingMode`, `overflowMode`, and `autoSize`.
3. **Interactive Targets:** Do buttons have comfortable tap targets (`>= 80–96px` at 1080p ref res) with zero overlap?
4. **9-Slice Integrity:** Are sliced button/panel corners crisp without stretching artifacts? Adjust with `uistudio asset sprite nine-slice <ref> <l,b,r,t>`.
5. **Popup Composition:** Does the dimming backdrop separate the popup from the underlying screen clearly?

## 3. Flow Validation & Headless Prototype Simulation

```bash
uistudio flow list --json
uistudio flow validate --json
uistudio flow simulate "Monster Market" --click "Btn_QuickBuy" --click "Btn_Cancel" --json
```

`flow simulate` tracks the active screen history stack and popup overlay stack headlessly, reporting exact transition firing and stack states.

## 4. Design Review Comments (Studio-Only, Auto-Stripped on Unity Export)

```bash
uistudio comment list ShopMainScreen --open --json
uistudio comment add ShopMainScreen --body "Button overlaps badge on iPhone SE" --category fix --node "Btn_QuickBuy" --author "AI"
uistudio comment reply ShopMainScreen "#1" --body "Fixed spacing to 24px and verified on iphone-se" --author "AI"
uistudio comment resolve ShopMainScreen "#1" --author "AI"
```
