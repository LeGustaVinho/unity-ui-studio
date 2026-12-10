---
name: uistudio-audit-qa
description: >-
  Audit Unity UI Studio projects across multiple mobile, tablet, and desktop resolutions;
  render pixel-perfect annotated PNG previews and layout bounding maps; validate and headlessly
  simulate button navigation flows; and file or resolve Studio design review comments.
  Use when the user asks to review, QA, debug layout glitches, test responsive scaling,
  verify flows, or capture screenshots of Unity UI Studio screens/popups/templates.
---

# Multi-Device Layout Audit, Visual QA & Flow Verification

Catch responsive layout bugs, overlapping buttons, broken references, and flow dead-ends before handoff to Unity.

## Workflow

### 1. Run Headless Multi-Device Audit
```bash
uistudio device list --json
uistudio audit --all --devices mobile-tall,iphone-se,ipad-portrait,hd-landscape --json
```
Or target a single screen:
```bash
uistudio audit "<screen>" --devices mobile-tall,iphone-se,hd-landscape --json
```
Inspect every issue by code (`DEGENERATE_RECT`, `OUT_OF_CANVAS_BOUNDS`, `OVERLAPPING_BUTTONS`, `MULTIPLE_GRAPHICS_ON_NODE`, `MISSING_*_REF`, `FLOW_*`, `DUPLICATE_DIRECT_PREFAB_GUID`) — see [visual-qa-and-audit.md](../unity-ui-studio/references/visual-qa-and-audit.md).

### 2. Validate & Simulate Interactive Flows
```bash
uistudio flow validate --json
uistudio flow list --json
uistudio flow simulate "<feature>" --click "<ButtonA>" --click "<ButtonB>" --json
```
Verify every screen is reachable and popup close/back stacks behave cleanly.

### 3. Capture Pixel-Perfect Annotated Visual Previews
```bash
# Single screen with numbered bounding boxes & layout JSON:
uistudio render screen "<screen>" --device mobile-tall --annotate --layout-out ./qa/layout.json --out ./qa/annotated.png --json

# Batch-render the entire project in one fast Chromium session:
uistudio render all --out-dir ./qa/all --include-alternatives --include-templates --layout-out --json
```
Inspect the rendered PNGs visually for text clipping, misaligned icons, cramped tap targets, poor contrast, or distorted 9-slice borders.

### 4. Report Findings or Apply Fixes
- **If reporting QA findings for a designer:** leave pinned Studio comments (auto-stripped on Unity export):
  ```bash
  uistudio comment add "<screen>" --body "..." --category fix --node "<nodeRef>" --author "AI" --json
  ```
- **If fixing directly:** apply atomic fixes with `uistudio batch --file fixes.json --dry-run --json` → commit → re-run `audit` + `render` to prove zero regressions.
