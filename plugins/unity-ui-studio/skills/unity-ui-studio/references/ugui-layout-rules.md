# Unity uGUI Layout Rules, 26 Components & 16 Widgets

## Coordinate System & RectTransform Mechanics

- **Y-up space:** `+Y` is **up**, `-Y` is **down** (canonical Unity `RectTransform`).
- **Anchors & Pivot:** `(0, 0)` = bottom-left, `(0.5, 0.5)` = center, `(1, 1)` = top-right.
- **Point anchors (`anchorMin == anchorMax`):** `anchoredPosition` is offset from the anchor point; `sizeDelta` is exact width/height.
- **Split/stretch anchors (`anchorMin != anchorMax`):** `sizeDelta` / offsets define margins from parent bounds. Use `uistudio node stretch <screen> <node> --left 24 --right 24 --top 16 --bottom 16` or DSL `"stretch": { "left": 24, "right": 24, "top": 16, "bottom": 16 }`.
- **16 Anchor Presets** (`uistudio schema anchors --json`):
  `top-left`, `top-center`, `top-right`, `top-stretch`,
  `middle-left`, `middle-center`, `middle-right`, `middle-stretch`,
  `bottom-left`, `bottom-center`, `bottom-right`, `bottom-stretch`,
  `stretch-left`, `stretch-center`, `stretch-right`, `stretch-full`.

## Unity LayoutGroup & Fitter Gotchas

- **DEGENERATE_RECT trap:** When a parent has `VerticalLayoutGroup` or `HorizontalLayoutGroup` with `childControlHeight: true` (or `childControlWidth: true`), child nodes without a `LayoutElement` (`preferredHeight` / `preferredWidth` / `flexibleHeight` / `flexibleWidth`) or intrinsic preferred size (like `TMP_Text`) can collapse to `0px`. Always attach `LayoutElement` to structural children inside layout groups.
- **ScrollRect structure:** Requires a `Viewport` (with `RectMask2D` or `Mask` + `Image`) and a `Content` child (`top-stretch` anchor, pivot `(0.5, 1)`, usually `VerticalLayoutGroup` + `ContentSizeFitter` with `verticalFit: "PreferredSize"`). Wire `viewportNodeId` and `contentNodeId` via `@ref` in DSL or `comp set`.
- **1 MaskableGraphic Rule:** A single GameObject may contain at most **one** of `Image`, `RawImage`, or `TMP_Text`. Never attach `TMP_Text` onto a node that already has `Image` — create a child node for the text.
- **CanvasScaler:** Check `uistudio canvas get --json` before designing so typography, card widths, and padding match the project's `referenceResolution` (commonly `1080x2160` portrait or `1920x1080` landscape) and `screenMatchMode` (`Expand`, `Shrink`, `MatchWidthOrHeight`).

## All 26 Supported Unity uGUI / TMP / SoftMask Components

Query exact live Zod fields and enums with `uistudio schema component <Type> --json`:

| Category | Components | Short Aliases |
| --- | --- | --- |
| **Graphics & Text** | `Image` (`Simple`/`Sliced`/`Tiled`/`Filled`), `RawImage`, `TMP_Text`, `CanvasRenderer` | `img`, `text`/`tmp`/`tmptext` |
| **Interaction** | `Button`, `Toggle`, `ToggleGroup`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `Scrollbar`, `ScrollRect` | `btn`, `input`/`inputfield`, `dropdown` |
| **Masking & SoftMask** | `RectMask2D`, `Mask`, `SoftMask`, `SoftMaskable`, `MaskingShape` | `sm`/`softmask`, `softmaskable`, `maskingshape` |
| **Grouping & Canvas** | `CanvasGroup`, `Canvas`, `GraphicRaycaster` | `cg` |
| **Layout & Sizing** | `HorizontalLayoutGroup`, `VerticalLayoutGroup`, `GridLayoutGroup`, `LayoutElement`, `ContentSizeFitter`, `AspectRatioFitter` | `hlg`, `vlg`, `glg`, `le`, `csf`, `arf` |

### SoftMask Notes (`SoftMask`, `SoftMaskable`, `MaskingShape`)
- Attach `SoftMask` to a masking container (with an `Image` whose sprite defines the alpha/softness silhouette; supports `maskingMode`: `SoftMasking` | `AntiAliasing` | `Normal`, `softnessRange`, `downSamplingRate`, `antiAliasingThreshold`, `alphaHitTest`).
- Attach `SoftMaskable` to child graphics that need fine-grained control (`ignoreSelf`, `ignoreChildren`, `power`).
- Attach `MaskingShape` to sub-shapes inside a `SoftMask` hierarchy to compose additive or subtractive mask silhouettes (`maskingMethod`: `Additive` | `Subtract`, `raycastMethod`).

## All 16 Built-in Widget Presets (`node add --widget` & DSL `"widget"`)

`Empty`, `Image`, `RawImage`, `TMP_Text`, `Button`, `Toggle`, `ToggleGroup`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `ScrollRect`, `Mask`, `Canvas`, `HorizontalLayout`, `VerticalLayout`, `GridLayout`.

Use widget presets when you want canonical Unity sub-hierarchies created automatically (e.g., `Button` creates the root `Image`+`Button` and its child `Text (TMP)`; `ScrollRect` creates `Viewport` + `Content`; `Slider` creates `Background`, `Fill Area/Fill`, and `Handle Slide Area/Handle`).
