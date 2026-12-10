---
name: uistudio-web-bridge
description: >-
  Use Unity UI Studio's bidirectional Studio <-> Web HTML/CSS bridge (`uistudio web export`,
  `web template`, `web check`, `web import --merge`) to prototype Unity uGUI screens/popups in
  HTML/CSS or restyle existing screens without losing Unity MonoBehaviours, UnityEvents, GUIDs,
  Direct/Variant Prefab links, transitions, or comments.
  Use when the user asks to convert HTML/CSS to Unity UI, export a Studio screen to HTML/CSS,
  or iterate visually in web markup and merge back into Unity UI Studio.
---

# Bidirectional HTML/CSS <-> Unity uGUI Workflow

Use HTML/CSS for rapid visual iteration while preserving Unity uGUI determinism and lossless round-trip metadata.

## Workflow

### 1. Start from Export (Existing Screen) or Template (New Screen)
- **Editing an existing screen/popup (preserves Unity scripts/GUIDs/transitions):**
  ```bash
  uistudio web export "<screen>" --out-dir ./web-work --json
  ```
- **Creating a new screen/popup from scratch:**
  ```bash
  uistudio web template --kind popup --name "<Name>" --out ./web-work/index.html --json
  ```

### 2. Edit HTML/CSS Safely for Unity uGUI
Follow [web-bridge.md](../unity-ui-studio/references/web-bridge.md) and these key rules:
- **Never strip `data-uistudio-id`** on existing elements when editing exported screens — `--merge` reconciles Unity metadata, transitions, and prefab bindings by `data-uistudio-id`.
- Prefer linear `display: flex` (maps to `HorizontalLayoutGroup` / `VerticalLayoutGroup`) and uniform `display: grid` (maps to `GridLayoutGroup`). Avoid `flex-wrap` and irregular grid tracks unless fixed baking is acceptable.
- Annotate key containers with `data-anchor` (`top-stretch`, `bottom-stretch`, `middle-center`, `stretch-full`), `data-name`, `data-sprite`, `data-font`, `data-uistudio-widget`, and `data-transition`.

### 3. Pre-Check Compatibility
```bash
uistudio web check ./web-work/index.html --css-visuals rasterize --json
```
Review `compatibilityReport` (`exactNodes`, `autoSplitNodes`, `rasterizedNodes`, `approximatedNodes`, and `issues`). Choose `--css-visuals`:
- `rasterize` *(default)*: turns rounded corners/gradients/shadows/SVGs into deduplicated PNG sprites with automatic 9-slice borders.
- `strict`: enforces Design System sprites only (`data-sprite`); fails with exit code `4` on procedural CSS visuals.
- `approximate`: solid-color `Image` fallback with warnings.

### 4. Import or Round-Trip Merge
- **Round-trip update of existing screen:**
  ```bash
  uistudio web import ./web-work/index.html --screen "<screen>" --merge --css-visuals rasterize --infer-anchors --json
  ```
- **New screen or popup:**
  ```bash
  uistudio web import ./web-work/index.html --feature "<Feature>" --name "<Name>" --kind popup --css-visuals rasterize --infer-anchors --json
  ```
- **New state/alternative on existing screen:**
  ```bash
  uistudio web import ./web-work/index.html --screen "<screen>" --as-alternative "Empty" --css-visuals rasterize --json
  ```

### 5. Post-Import Multi-Device Audit & Render
Always verify the imported uGUI tree:
```bash
node ../../scripts/verify-screen.mjs "<screen>" --out-dir ./qa --devices mobile-tall,iphone-se,hd-landscape
```
Inspect the rendered PNG to confirm the uGUI result matches the HTML/CSS intent.
