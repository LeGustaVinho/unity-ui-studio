---
name: uistudio-design-screen
description: >-
  Design, build, or refactor Unity 6 uGUI screens, popups, alternatives/states (Loading, Empty, Error),
  reusable templates, and interactive button flows in Unity UI Studio using declarative JSON DSL,
  atomic batch operations, multi-device audits, and annotated PNG visual QA.
  Use when the user asks to create or redesign a game UI screen, HUD, modal/popup, card template,
  or state variant in Unity UI Studio.
---

# Design & Build Screens, Popups, States & Templates

End-to-end deterministic workflow for authoring production-grade Unity 6 uGUI screens and popups in Unity UI Studio.

## Workflow

### 1. Inspect Context & Existing Design System
Run `uistudio` (or `node ../../scripts/uistudio-run.mjs` if not on `PATH`):
```bash
uistudio status --json
uistudio project info --json
uistudio canvas get --json
uistudio asset sprite list --json
uistudio asset font list --json
uistudio template list --json
```
Reuse existing sprites, 9-slice panels, fonts, and reusable templates whenever available so the new UI matches the project's visual language.

### 2. Author via Declarative JSON DSL (or Atomic Batch)
- For a **new screen/popup** (or major rebuild), write a declarative DSL JSON spec and validate it with `--dry-run` (which also runs layout audit!):
  ```bash
  uistudio screen build --file ./spec.json --dry-run --json
  uistudio screen build --file ./spec.json --replace --json
  ```
- For **targeted updates** across multiple nodes/components/flows, use `uistudio batch --file ./ops.json --dry-run --json` so any mistake rolls back atomically.
- For **repeated UI elements** (cards, buttons, item slots), group them into a reusable template (`uistudio template group`) and place instances with `template instantiate` + `template override set` (or `comp set` on `instId::srcId`).
- For **UI states** (`Loading`, `Empty`, `Error`, visual directions), create alternatives with:
  ```bash
  uistudio alt create "<screen>" "Empty" --kind state --from default --json
  ```
- Wire interactive buttons using inline DSL `"transition"` or `uistudio flow connect`.

Consult [dsl-and-batch.md](../unity-ui-studio/references/dsl-and-batch.md) and [ugui-layout-rules.md](../unity-ui-studio/references/ugui-layout-rules.md) for exact DSL fields, `@ref` bindings, 16 anchor presets, and all 26 uGUI/TMP/SoftMask components.

### 3. Verify Across Devices & Inspect Visually
```bash
node ../../scripts/verify-screen.mjs "<screen>" --out-dir ./qa --devices mobile-tall,iphone-se,hd-landscape
```
1. Resolve **all** `audit` errors (`DEGENERATE_RECT`, `OUT_OF_CANVAS_BOUNDS`, `OVERLAPPING_BUTTONS`, `MULTIPLE_GRAPHICS_ON_NODE`).
2. Visually inspect the rendered `./qa/<screen>.annotated.png` (and `./qa/<screen>.layout.json`). Check margins, font hierarchy, alignment, contrast, and 9-slice edges.
3. If refining, patch via `batch` / `screen build --replace` and re-render a clean final PNG (without `--annotate`) for presentation.
