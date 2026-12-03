# Unity UI Studio

A project-agnostic, Figma-like WYSIWYG web UI design tool built directly on **Unity 6 uGUI + TextMeshPro** math so UX Designers can design screens, popups, reusable Templates, and macro navigation flows that any Unity 6 project reproduces **100% deterministically** — with **lossless round-trip** preservation for existing Unity prefabs.

## Features

- **Deterministic Unity uGUI Engine**: Exact `Canvas`, `CanvasScaler` (`ScaleWithScreenSize`, `ConstantPixelSize`, `ConstantPhysicalSize`), `RectTransform` (anchors, stretch offsets, pivot, rotation, scale), and **9-Sliced Image** border clamping & PPU multiplier math.
- **Figma-like WYSIWYG Editor**: Infinite pan/zoom canvas, drag-and-drop creation, smart alignment snap guides, 8 resize handles, rotation handle, visual Unity Anchor pins & 4×4 Anchor Preset matrix, resizable panels, Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`), and keyboard shortcuts (`V`, `H`, `F`, `R`, `T`, `B`, `Ctrl+D`, `Del`).
- **Collapsible Features → Screens, Popups & Alternatives**:
  - **Screen**: locked to 100% of the Canvas; only one active at a time.
  - **Popup**: floats above the active Screen without occupying 100% of the Canvas, with configurable backdrop dim and live preview over any chosen Screen.
  - **Alternatives / States**: create visual options or UI states (Empty, Loading, Error) per Screen or Popup.
- **Unity Component Selector (`+ Add Component`)**:
  - **Standard Mode**: `Image` (Simple / 9-Sliced / Tiled / Filled), `RawImage` (with UV Rect), `TMP_Text`, `Button`, `Toggle`, `ToggleGroup`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `ScrollRect`, `RectMask2D`, `Mask`, `CanvasGroup`.
  - **Advanced Mode**: unlocks editable `Canvas` & `CanvasScaler` settings (including Reference Resolution), nested `Canvas` (`overrideSorting`, `sortingOrder`, `sortingLayerName`), `GraphicRaycaster`, and Unity Layout components (`HorizontalLayoutGroup`, `VerticalLayoutGroup`, `GridLayoutGroup`, `LayoutElement`, `ContentSizeFitter`, `AspectRatioFitter`).
- **Reusable Templates with Overrides**: Group any UI hierarchy into a reusable Template, edit the source in Template Isolation Mode, drag instances onto any screen, and override properties per instance (Apply / Revert / Unpack).
- **Images, 9-Slice Editor & Custom Fonts**: Upload PNG/JPG/WebP and `.ttf`/`.otf` fonts locally, or sync directly from any local Unity project. Edit 9-slice borders interactively with live stretched preview.
- **Macro Flow Map & Prototype Play Mode**: Visualize all Screens and Popups grouped by Feature with live miniature previews, drag arrows from individual Buttons to wire transitions, and click through the live interactive prototype across device resolutions.
- **Hybrid Local Unity Sync & Lossless Unity 6 Importer (`packages/unity-package`)**:
  - **Tier 1 (Disk Scan)**: Reads local Unity Sprites + `.meta` 9-slice borders/PPU/GUIDs, Fonts, and standalone Prefabs even while Unity is closed.
  - **Tier 2 (Unity Editor Plugin)**: `Tools > Unity UI Studio` resolves Nested Prefabs & Prefab Variants directly inside Unity, preserves custom `MonoBehaviour` scripts, UI subclasses, `Animator`, `Shadow`/`Outline`, persistent `UnityEvent`s, custom `Material`s, `Navigation`, `Tag`, `Layer`, 3D transforms, and non-RectTransform children during round-trip (`unityPreservedData`), and imports `.uistudio.json` / `.uistudio.zip` bundles deterministically into Prefabs, `UIStudioFlowManifest`, and a 1-click Playable Preview Scene.

## Quick Start

```bash
npm install
npm run dev
```

- **Web Editor**: http://localhost:5173
- **Companion Bridge Server**: http://localhost:4173

## Standalone Desktop App (Windows & macOS)

Build standalone installers locally (output in `release/`):

```bash
npm install
npm run dist:win   # Windows NSIS installer + portable .exe (run on Windows)
npm run dist:mac   # macOS .dmg + .zip for arm64 & x64 (run on macOS)
```

You can also trigger the **Build & Release Desktop App** GitHub Actions workflow manually (or push a `v*` tag like `v1.0.0`) to build Windows and macOS binaries automatically.

> **macOS Gatekeeper note (unsigned builds):** If macOS blocks opening an unsigned build, run `xattr -cr "/Applications/Unity UI Studio.app"` in Terminal before opening.

## Installing the Unity 6 Editor Package

In any Unity 6 project's `Packages/manifest.json`, add a local file reference to `packages/unity-package`:

```json
"com.cozyorchards.unity-ui-studio": "file:<relative-path-to>/packages/unity-package"
```

Then open **Tools → Unity UI Studio** in Unity Editor to:
1. **Sync to Web Studio**: Push 100%-resolved Unity Prefabs, Sprites (with 9-slice borders), Textures, and Fonts to the web editor.
2. **Import from Web Studio**: Import any `.uistudio.json` or `.uistudio.zip` export into Unity Prefabs + Flow Manifest + Playable Preview Scene.

## Scripts

```bash
npm run dev        # Run Bridge Server + Web Editor together
npm test           # Run all Vitest unit tests (schema, layout engine, bridge)
npm run typecheck  # Strict TypeScript check across all packages
npm run build      # Build all packages for production
```
