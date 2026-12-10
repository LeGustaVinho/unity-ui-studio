<p align="center">
  <img src="packages/desktop/assets/icon.png" alt="Unity UI Studio icon" width="80">
</p>

<h1 align="center">Unity UI Studio</h1>

<p align="center">Design, prototype, and export game interfaces for Unity 6.</p>

<p align="center">
  <a href="https://github.com/LeGustaVinho/unity-ui-studio/releases/latest"><img src="https://img.shields.io/github/v/release/LeGustaVinho/unity-ui-studio?label=release" alt="Latest release"></a>
  <a href="https://github.com/LeGustaVinho/unity-ui-studio/actions/workflows/release.yml"><img src="https://github.com/LeGustaVinho/unity-ui-studio/actions/workflows/release.yml/badge.svg?event=push" alt="Desktop release workflow"></a>
  <a href="#install-the-unity-package"><img src="https://img.shields.io/badge/Unity-6-171717?logo=unity" alt="Unity 6"></a>
  <a href="#get-started"><img src="https://img.shields.io/badge/desktop-Windows%20%7C%20macOS-2563eb" alt="Desktop builds for Windows and macOS"></a>
</p>

**Unity UI Studio** gives game UI designers a visual workspace for building screens, popups, and interactive flows with Unity's uGUI layout model and TextMesh Pro. Prototype with your game's sprites, fonts, and prefabs, then hand the result to developers as Unity prefabs and a playable preview scene.

![Design mode showing the Monster Market example with the component hierarchy, mobile canvas, and RectTransform inspector](docs/images/design-editor.png)

[Download](#get-started) · [Tutorial](#workflow) · [Editor reference](#editor-reference) · [Export](#export-options) · [Unity integration](#unity-integration) · [CLI & AI](CLI.md) · [Development](#development)

## Get started

1. Download Unity UI Studio from the [latest GitHub release](https://github.com/LeGustaVinho/unity-ui-studio/releases/latest).
   - **Windows x64** — choose the setup or portable `.exe`.
   - **macOS** — choose the `.dmg` or `.zip` for Apple silicon (`arm64`) or Intel (`x64`).
2. Open the app and choose a local **Features Root Folder** for your projects. On the desktop you can browse for a folder. In the browser, enter its absolute path.
3. In the project menu, select **New**. The new project comes with the **Monster Market** example, including two screens, a purchase popup, and wired buttons.

The desktop app starts the local companion bridge. Install the [Unity package](#install-the-unity-package) when you want to sync assets through the Unity Editor or import a Studio export.

## Features

| Feature | What you can do |
| --- | --- |
| **Visual uGUI editor** | Arrange UI with alignment guides, undo/redo, and an inspector for `RectTransform` anchors, offsets, pivots, rotation, and scale. Preview across device presets. |
| **Screens, popups, and states** | Group screens by feature, preview popups over a screen, and create alternatives for states such as loading, empty, or error. |
| **Unity components** | Add images, TextMesh Pro text and inputs, buttons, toggles, sliders, dropdowns, scroll views, and masks. **Advanced** mode exposes `CanvasScaler`, nested canvases, and layout groups. |
| **Reusable templates** | Turn a hierarchy into a template, edit it in isolation, and apply, revert, or unpack instance overrides. |
| **Assets and 9-slicing** | Upload images and fonts, fine-tune 9-slice borders with a live preview, and sync Unity sprites, fonts, and prefabs. |
| **Linked Unity prefabs** | Import existing Unity screen/popup prefabs into a feature as a **Direct Prefab** (in-place update retaining GUID) or a **Prefab Variant**, with safety alerts at import, edit, and export. |
| **Flow map and interactive preview** | Wire buttons to screens or popups in **Flow** and test the navigation in **Play**. |
| **AI-first CLI (`uistudio`)** | Inspect, edit, build screens via JSON DSL or bidirectional HTML/CSS (`Studio ↔ Web`), audit multi-device layouts, render PNG screenshots, and sync/export to Unity from the terminal. See [`CLI.md`](CLI.md). |
| **Unity handoff** | Export a JSON manifest or a portable ZIP. The Unity package generates uGUI prefabs, updates direct-linked prefabs or variants, and builds a flow manifest and optional preview scene. |

## Workflow

### 1. Edit a screen

1. In **Design**, open **Features → Monster Market → ShopMainScreen**. Switch to **Hierarchy** and select **FeaturedOfferCard** to see its `RectTransform` and `Image` in the inspector.
2. Select **OfferTitle** under that card and edit its TextMesh Pro text. Use the toolbar to create new elements or **Add Component** to attach a component to the selected GameObject.
3. Try another resolution from the device picker. For example, compare the offer card on **Mobile Tall** and **iPhone SE**. Use **Fit** to bring the canvas back into view.

Anchors control how an element follows its parent when the available space changes. Matching anchors place an element relative to a point. Split anchors stretch it between two bounds, with offsets controlling the margins. The pivot controls the point around which the element rotates and scales. Enable **Advanced** to set the Canvas reference resolution and scaling mode, or to use nested canvases, layout groups, and fitters.

| Item | How it behaves |
| --- | --- |
| **Feature** | Groups the screens and popups for a user journey. Play uses the feature's entry screen as its starting point. |
| **Screen** | Fills the canvas. Screen navigation replaces the active full-screen UI. |
| **Popup** | Appears over the active screen. Select a backdrop screen in Design to review the composition, then adjust dimming and whether a backdrop tap closes the popup. |
| **Alternative / State** | Stores a variation of a screen or popup alongside its default layout. Use it for another visual direction or a named state such as **Loading** or **Empty**. |

### 2. Connect screens and play the prototype

In **Flow**, each card previews a screen or popup. Drag an output dot beside a button to the destination card's input dot. Dropping on a screen creates screen navigation. Dropping on a popup opens an overlay. Double-click a card to return to its layout in **Design**.

![Flow mode showing the two Monster Market screens, the confirmation popup, and their button transitions](docs/images/flow-map.png)

Choose **Test Flow** to try the starter journey.

1. Click **Inspect Bundle** on the shop screen to open the details screen.
2. Click **Purchase Bundle** to open the confirmation popup, then **Cancel** to close it.
3. Click **Reset** and choose **Buy Now — 500 Tokens** to open the same popup from the shop. Use **Active UI Stack** to see the current screen and overlays, and **Interaction Log** to see which transition fired.

![Play mode showing the purchase confirmation popup over the shop screen, with the active UI stack and interaction log](docs/images/prototype-player.png)

### 3. Reuse templates and assets

- In **Hierarchy**, select a GameObject with its children and use **Group as Reusable Template**. In **Assets → Templates**, use **Insert into Canvas** to place an instance. Use **Edit Source** to edit the shared template in isolation.
- When an instance has changes, **Apply** sends the overrides to the template source, **Revert** restores the source values, and **Unpack** turns the instance into an independent GameObject hierarchy.
- Upload PNG, JPG, or WebP files from **Assets → Images**, or TTF and OTF files from **Assets → Fonts**. Assign a sprite to an `Image` or a font to a text component. For a resizable panel, use the [9-slice workflow](#prepare-a-resizable-sprite).

### Build a new inventory popup

Use a separate project to try authoring a transition and exporting just the new feature.

1. In the project menu, choose **New** and name it **Inventory Practice**. In **Design → Features**, click **Feature** and name the feature **Inventory**. Studio creates `InventoryScreen` as its entry screen.
2. On the **Inventory** feature row, choose **Add Overlay Popup** and name it `ItemDetails`. The popup starts with the feature's first screen as its backdrop preview. Enable **Close on Backdrop Tap** in the inspector.
3. Select `InventoryScreen`, press `B`, and click in the upper part of the canvas to place a button. In **Hierarchy**, select the button's **Text (TMP)** child and change its text to **View Item**. The Flow card lists the GameObject name **Button**.
4. In **Flow**, choose **Feature: Inventory** in the filter. Use **Fit View** if you need to bring both cards into view. Drag from the dot next to **Button** on `InventoryScreen` to the input dot on the left side of `ItemDetails`. An amber connection represents the popup transition.
5. Choose **Test Flow** and select **Feature: Inventory** in Play. Click **View Item** and check for `Open Popup (Overlay): ItemDetails` in the log. Click the dimmed area outside the popup to close it.
6. Return to **Design → Features**, choose **Export only “Inventory”** from the feature row, and download the portable bundle. The export should contain the entry screen, popup, and transition for **Inventory**.

## Editor reference

### Layout and device scaling

The device picker sets the simulated device size. The **Advanced** Canvas settings control how those pixels map to logical uGUI units. **Fit** and the editor's zoom buttons change the view of the canvas while leaving its logical dimensions and export settings as configured.

| Canvas Scaler mode | Effect in the preview |
| --- | --- |
| **Constant Pixel Size** | Uses the configured scale factor directly. At a factor of 1, one canvas unit maps to one simulated pixel. |
| **Scale With Screen Size** | Compares device dimensions with the reference resolution. **Match Width Or Height** blends the two ratios with a slider. **Expand** chooses the smaller ratio to fit the full reference area. **Shrink** chooses the larger ratio to fill the viewport. |
| **Constant Physical Size** | Uses the device preset's DPI or the configured fallback DPI to convert physical units such as points or inches to pixels. |

With the starter's **1080 × 2160** reference resolution and **Expand**, the matching Mobile Tall preset uses a scale factor of **1**. The **1920 × 1080** landscape preset uses **0.5**, giving a logical canvas of **3840 × 2160**. This makes a useful check for a panel that should stretch horizontally while keeping its top margin. Read the resulting dimensions and scale under **CanvasScaler Runtime** in Play.

Use the **Anchor Presets** grid on a selected GameObject to switch anchor configurations. A click preserves the element's current visual rectangle, `Shift` also sets the pivot, and `Alt` snaps the element to the preset or stretches it to fit the anchored bounds. If a resize handle is unavailable on one axis, inspect the parent layout group or the element's fitter. Size driven by a parent layout can be adjusted through the group's settings or the child's `LayoutElement`.

### Component catalog

The toolbar creates common widgets with their child hierarchy. **Add Component** attaches a component to an existing GameObject.

| Group | Components available in the inspector |
| --- | --- |
| **Graphics and text** | `Image` (Simple, Sliced, Tiled, Filled), `RawImage` with a UV rectangle, `TMP_Text`, `CanvasRenderer` |
| **Interaction** | `Button`, `Toggle`, `ToggleGroup`, `Slider`, `TMP_InputField`, `TMP_Dropdown`, `ScrollRect` |
| **Clipping, groups, and sizing** | `RectMask2D`, `Mask`, `CanvasGroup`, `ContentSizeFitter` |
| **Advanced canvas and layout** | `Canvas` with override sorting, `GraphicRaycaster`, `HorizontalLayoutGroup`, `VerticalLayoutGroup`, `GridLayoutGroup`, `LayoutElement`, `AspectRatioFitter` |

For example, use the **Button** tool when you want a background image and text label already in place. Use **Add Component → Button** on an existing visual when that object should serve as the clickable control. In Flow, transitions attach to the button's GameObject in the default screen hierarchy. Use Play to review variants alongside that navigation.

### Prepare a resizable sprite

1. Import a panel or button image in **Assets → Images**. Use a sprite with visible corners and edges so the effect of slicing is easy to see.
2. On the sprite, choose **Edit 9-Slice Borders**. Set the four border widths in source pixels, either by dragging the guides or entering values. Check **Sprite Pixels Per Unit** and use the live wide-button preview to verify the corners and edges.
3. Click **Save 9-Slice Borders**. On the target GameObject, assign the sprite as the **Source Image**, choose **Sliced**, and try both a wide and a narrow size.

![9-Slice Sprite Editor showing 16-pixel borders on a source sprite and the live preview stretched into a wide button](docs/images/nine-slice-editor.png)

For a Unity sprite that already has slicing metadata, a sync reads the existing borders and pixels-per-unit values. Use the Studio preview and inspect the imported sprite in the destination project when the panel depends on precise border thickness.

## Export options

Open **Export** and choose **Entire Project** or **Selected Features**. A feature export includes its referenced templates, sprites, and fonts. Include the destination feature when a button links to a screen in another feature.

| Option | Contents and use |
| --- | --- |
| **Download Portable Bundle** (`.uistudio.zip`) | Includes `manifest.uistudio.json` and referenced sprites and fonts uploaded to Studio. Use it for handoff when the receiver also needs those local files. |
| **Download Manifest JSON** (`.uistudio.json`) | Contains the project data and asset references. Use it to review or diff layout and flow changes, or when the target project already has the files referenced by the manifest. |
| **Send Directly to Local Unity Project** | With the bridge running and a Unity project selected, writes the manifest and local assets under `Assets/UIStudioExports/<export-name>/`. Open that manifest in the Unity importer to generate the prefabs. |

Unity-synced assets carry their original GUIDs. The ZIP bundles local uploads, so keep the referenced Unity assets and their `.meta` files available in the target project.

When the export scope includes screens or popups linked to Unity prefabs, **Export** displays an impact summary listing every **Direct Prefab** (asset path, GUID, and duplicate-GUID conflict check) and every **Prefab Variant**. Exports containing one or more **Direct Prefab** overwrites require checking an explicit confirmation box before downloading or sending directly to Unity.

## Unity integration

### Install the Unity package

1. Clone this repository or download its source from the [release page](https://github.com/LeGustaVinho/unity-ui-studio/releases/latest).
2. In your **Unity 6** project, open **Window → Package Manager** and choose **+ → Install package from disk**. [Unity Package Manager guide](https://docs.unity3d.com/6000.0/Documentation/Manual/upm-ui-local.html)
3. Select [`packages/unity-package/package.json`](packages/unity-package/package.json) from the downloaded source. After Unity loads the package, open **Tools → Unity UI Studio**.

To install directly from a tagged release, choose **+ → Install package from git URL** in Package Manager and paste the URL below. The path selects the Unity package inside the monorepo and the tag pins the source version. [Unity guide to Git package dependencies](https://docs.unity3d.com/6000.0/Documentation/Manual/upm-git.html)

```text
https://github.com/LeGustaVinho/unity-ui-studio.git?path=/packages/unity-package#v1.0.0
```

The package ID is `com.cozyorchards.unity-ui-studio`. Its manifest declares uGUI 2.0 and Unity's Newtonsoft JSON package as dependencies.

### Bring assets into Studio

Unity UI Studio uses a single automatic, incremental **Sync with Unity** workflow powered by the **Unity CLI** on Windows and macOS — you do not need to open the Unity Editor manually.

1. In Studio, open **Sync**, pick your local Unity 6 project folder (or select one of the automatically detected Unity projects), and list asset folders such as `Assets` or `Assets/UI`, one per line.
2. Click **Sync with Unity**. Studio automatically handles the full pipeline and reports live progress at every step:
   - Installs the **Unity CLI** automatically if it is not yet on your machine.
   - Checks `ProjectSettings/ProjectVersion.txt` against installed Unity Editors. If the exact version is missing, Studio pauses to ask whether you want to **use an already-installed Unity 6+ version** or **confirm downloading and installing** the exact version.
   - Ensures the `com.cozyorchards.unity-ui-studio` package is installed in `Packages/manifest.json` using the copy bundled with the app.
   - Runs Unity **headless in the background** when the project is closed — or reuses your **already-open Unity Editor** automatically without conflicts.
   - Syncs **incrementally** (only added, modified, or removed sprites, 9-slice borders, SpriteAtlases, fonts, nested prefabs, prefab variants, non-browser `.psd`/`.tga`/`.tif` previews, and round-trip `unityPreservedData`). When nothing changed, Sync finishes in under a second without launching Unity.

To reuse a synced prefab as a component inside a screen, insert it from **Assets → Templates**. To edit an existing Unity screen or popup as part of a feature while retaining its GUID, use the [Direct & Variant prefab import workflow](#import-unity-prefabs-as-screens-or-popups-direct--variant). Use **Force full resync** inside the Sync modal if you ever want to rebuild the entire catalog from scratch.

### Import Unity prefabs as screens or popups (Direct & Variant)

You can import any synced Unity prefab (such as an existing screen or popup) into a feature while retaining its original `unityPrefabGuid`:

1. Click the **Import Unity Prefab** (`Link`) icon on a feature row in **Design → Features**, or click **Import as Screen / Popup** on any Unity prefab card in **Assets → Templates**.
2. Search and select the synced Unity prefab, pick the target feature, choose **Screen** or **Popup**, and select one of the two GUID-retaining link modes:

| Mode | What happens when imported into Unity | Original Unity prefab |
| --- | --- | --- |
| **Prefab Variant** *(recommended)* | Instantiates the original prefab by GUID, applies your Studio changes as clean overrides and added GameObjects, and saves a true Unity **Prefab Variant** under `<Target Assets Folder>/<Project>/Features/<Feature>/<Screen>.prefab`. | **Untouched** |
| **Direct Prefab** *(in-place update)* | Loads the original prefab by GUID (`PrefabUtility.LoadPrefabContents`), reconciles edits in-place while preserving custom scripts, `UnityEvent`s, internal FileIDs, and base variant inheritance, and saves back to the original asset path. | **Modified in-place (GUID retained)** |

#### Built-in safety warnings and confirmations

Because **Direct Prefab** mode modifies existing assets in your Unity project, Unity UI Studio surfaces warnings and confirmation gates at every stage:

- **When importing into a feature**: Direct mode displays a red impact warning showing the exact Unity asset path and GUID (plus a conflict alert if another screen already directly targets the same GUID) and disables confirmation until you check the acknowledgment box. Variant mode displays an informational notice explaining the output path and Unity's variant rules.
- **While editing**: Linked screens show `DIRECT` or `VARIANT` badges in **Features** and **Flow**, a persistent alert banner above the canvas, and a **Unity Prefab Link** card in the inspector where you can switch between **Direct** and **Variant** or **Unlink** the screen into a standalone asset. Linked screens preserve the prefab's real root `RectTransform` instead of locking it to full-screen stretch.
- **When exporting**: **Export** highlights all Direct overwrites and Prefab Variants in the selected scope, appends warnings to the export bundle, and requires explicit checkbox confirmation when Direct overwrites are present.
- **When importing in Unity**: **Tools → Unity UI Studio → Import from Web Studio** runs a fast pre-flight inspection (`Inspect`) showing `HelpBox` warnings for every affected prefab and requires confirming a **Confirm Direct Prefab Overwrite** dialog before writing any existing prefab.

> **Notes on Unity Variant & Nested Prefab rules:** Unity does not allow destroying or reparenting inherited GameObjects or removing inherited components inside a Prefab Variant or nested prefab instance. If you delete an inherited object or component in Studio, the Unity importer safely deactivates (`SetActive(false)`) or disables it and records an explicit warning in **Progress & Diagnostics**. Any **Alternatives / States** created on a linked screen are always exported as separate prefabs under `Features/<Feature>/Alternatives/` and never overwrite the original prefab.

### Import the prototype into Unity

1. In Unity, open **Tools → Unity UI Studio → Import from Web Studio**.
2. Browse to the exported `.uistudio.json` or `.uistudio.zip`. For a direct export, select the manifest inside `Assets/UIStudioExports/`. Set **Target Assets Folder** to a path under `Assets/` such as `Assets/UIStudioGenerated`.
3. Review the pre-flight impact boxes (if the export contains **Direct Prefab** overwrites or **Prefab Variants**) and click **Import UI Package Deterministically** (or **Import Package & Modify N Existing Prefab(s)**). Confirm the overwrite dialog if prompted, then review **Progress & Diagnostics** for updated paths or warnings.
4. With **Generate Playable Preview Scene** enabled, choose **Open Preview Scene** and enter Play mode. Repeat the shop, details, and confirmation journey from the browser prototype.

| Output | What Unity generates |
| --- | --- |
| **Prefabs** | Standalone uGUI/TMP prefabs for new screens, popups, and alternatives; true **Prefab Variants** for variant-linked screens; and **in-place GUID-preserving updates** for direct-linked screens. Reusable templates are built in dependency order or reused by GUID. |
| **Flow manifest** | A `*_FlowManifest.asset` ScriptableObject containing the feature entry screens, prefab references, and button transitions. |
| **Preview scene** | An optional `*_Preview.unity` scene that runs the imported flow with the package's preview runner. |

The importer creates a subfolder named for the Studio project under **Target Assets Folder**. Reimporting the same project to the same folder updates the generated prefabs and flow manifest at their existing paths (and updates direct-linked prefabs in-place at their original paths). Keep game-specific changes in your own scene or in prefabs that reference the generated output, and use a separate target folder when comparing two exports side by side.

### What carries through a round trip

The Editor sync records Unity-specific data alongside the editable layout. The importer can restore serialized custom components, persistent UnityEvents, material references, navigation, tags, layers, and non-UI child transforms when their dependencies are available in the target project. Test gameplay scripts and UnityEvent behavior in Unity Play mode.

For **Direct Prefab** updates, the importer patches the loaded prefab in-place (`PrefabUtility.LoadPrefabContents`), retaining its original asset GUID, internal FileIDs, custom `MonoBehaviour`s, serialized references, nested prefabs, and parent Prefab Variant inheritance — leaving untouched GameObjects and components with zero unintended YAML diff.

If a synced template resolves to an existing Unity prefab by GUID, Unity uses that source prefab and applies supported overrides to its instances. Use **Unpack** in Studio when you want to export an edited instance as its own hierarchy. For a cross-project handoff, bring over the referenced scripts and assets with their `.meta` files and review the import diagnostics in the destination project.

## Workspace and shortcuts

The **Features Root Folder** holds Studio's editable project data. Each project has a `project.uistudio.json` index, an `assets.json` catalog, separate screen documents under `features/`, reusable template documents under `templates/`, and uploaded files under `assets/`. Keep the full project directory together when moving or backing up work. The [export formats](#export-options) are for handoff to Unity.

| Action | Shortcut |
| --- | --- |
| Select or pan | `V` / `H` |
| Create an empty GameObject, image, text, or button | `F` / `R` / `T` / `B` |
| Duplicate or delete the selection | `Ctrl/Cmd+D` / `Delete` |
| Undo or redo | `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` |
| Save now | `Ctrl/Cmd+S` |

### Troubleshooting

| Symptom | What to check |
| --- | --- |
| Edits show **Local IDB** | Check that the desktop app or the companion bridge is running. Open the [bridge health endpoint](http://localhost:4173/api/health), reopen the editor, and save again. **Saved** confirms the bridge write. |
| A prefab or asset is missing from **Assets** | Run **Sync with Unity** and verify that the asset's folder is listed in **Asset Folders to Sync** (or enable **Force full resync**). |
| An imported sprite or font is missing | Use the ZIP for Studio uploads. For assets synced from Unity, check that the target project has the referenced assets and GUIDs, then review **Progress & Diagnostics**. |
| A button leads to a missing screen after a feature export | Include both the source and destination features in **Selected Features**, or export the entire project. |
| A linked Unity prefab's GUID is missing on import | Ensure the original `.prefab` and `.prefab.meta` exist in the target Unity project. When a GUID cannot be resolved, the importer safely falls back to generating a standalone prefab in the target folder and logs a warning. |
| A connection disappears when filtering Flow | Select **All Features** to see connections across features. The filtered view shows edges whose source and destination are both visible. |
| A button responds visually but leaves the current screen unchanged | Check the **Interaction Log** in Play and verify that the button GameObject has a connection in Flow. |

## CLI & AI Automation

Unity UI Studio ships with a full-featured, AI-first command-line interface (`uistudio`) and an official multi-agent plugin/skill suite for **OpenAI Codex**, **Claude Code**, and **Google Antigravity** (100% CLI-first, zero MCP overhead) supporting both **Bridge Live Mode** (real-time WebSocket sync into an open Desktop/Web Editor) and **Standalone Disk Mode** (offline editing of `sharded-v1` projects).

### Install the AI Agent Plugin (Codex, Claude Code & Antigravity)

- **Inside Unity UI Studio (1-Click Auto-Detect):** Click **AI Agents** in the top bar (or **File → Install AI Agent Plugins...** on Desktop). Unity UI Studio automatically detects installed **Antigravity**, **Claude Code**, and **Codex** environments and installs the plugin/skills in one click.
- **From the CLI:**
  ```bash
  uistudio plugin status     # auto-detect installed AI agents
  uistudio plugin install    # install/update for all detected agents (--target all to force all 3)
  ```
- **From GitHub Marketplaces:**
  - **Claude Code:** `/plugin marketplace add LeGustaVinho/unity-ui-studio` → `/plugin install unity-ui-studio@unity-ui-studio`
  - **OpenAI Codex:** `codex plugin marketplace add LeGustaVinho/unity-ui-studio` → `codex plugin add unity-ui-studio@unity-ui-studio`

### CLI Documentation & Invocation

- Read the complete English CLI reference in **[`CLI.md`](CLI.md)** (also bundled at the root of both the Windows installer/portable and macOS desktop distributions, and accessible via **File → Open CLI Documentation (`CLI.md`)**).
- From a packaged Windows install or portable folder, run `uistudio.cmd --json status` directly — no separate Node.js installation is required.
- From source, run `npm run cli -- --json status` or `npm link -w @unity-ui-studio/cli`.

## Development

The release workflow uses **Node.js 22** and npm workspaces. Build once before starting the development servers so the bridge can resolve the compiled schema package.

```bash
git clone https://github.com/LeGustaVinho/unity-ui-studio.git
cd unity-ui-studio
npm ci
npm run build
npm run dev
```

Open the [web editor](http://localhost:5173). The companion bridge runs at `http://localhost:4173`. Use `npm run desktop` to build and launch the Electron app locally.

| Command | Purpose |
| --- | --- |
| `npm run build` | Build the TypeScript workspaces and desktop app. |
| `npm run typecheck` | Check TypeScript types after building the workspace packages. |
| `npm test` | Run the Vitest suite. |
| `npm run test:watch` | Keep Vitest running while working on the editor, layout engine, schema, or bridge. |
| `npm run dev:bridge` / `npm run dev:web` | Start the bridge or the web editor independently for debugging. |
| `npm run dist:win` | Build the x64 Windows installer and portable executable on Windows. |
| `npm run dist:mac` | Build arm64 and x64 macOS disk images and ZIPs on macOS. |

Desktop artifacts are written to `release/`. The [desktop release workflow](.github/workflows/release.yml) builds both platforms and publishes the artifacts to GitHub Releases on `v*` tags.

The [Vitest suite](vitest.config.ts) covers schema validation, layout calculations, bridge APIs, and editor behavior such as selection and undo. The Unity package has separate [Edit Mode tests](packages/unity-package/Editor/Tests) for prefab generation and Unity round trips.

### Local configuration

| Environment variable | Effect |
| --- | --- |
| `UISTUDIO_PROJECTS_ROOT` | An absolute workspace path for the bridge. Takes precedence over the saved workspace folder when the bridge starts. Point it to a separate directory for development or demos. |
| `UNITY_PROJECT_PATH` | An absolute Unity project root containing `Assets/`. Supplies the default project path for sync and direct export. |
| `PORT` | Overrides the bridge's default port of `4173`. The development editor's [Vite proxy](packages/web-editor/vite.config.ts) and the Unity Editor package's **Bridge URL** default to `4173` and need to match a custom bridge port. |

The browser and Electron app use the same React editor. The editor stores project data through the bridge's local HTTP API and listens for workspace and Unity catalog updates over WebSocket. The [shared schema](packages/schema/src/types.ts) defines how screens, templates, transitions, and asset references travel between the editor and bridge. The Unity package reads the exported manifest and builds Unity assets through the Editor's asset database.

### Repository layout

| Package | Responsibility |
| --- | --- |
| [`web-editor`](packages/web-editor) | React editor, flow map, and prototype player. |
| [`layout-engine`](packages/layout-engine) | uGUI layout calculations, prefab overrides, and 9-slice geometry. |
| [`schema`](packages/schema) | Shared project format, validation, and starter data. |
| [`bridge-server`](packages/bridge-server) | Local project storage, Unity asset catalog, and export bundles. |
| [`cli`](packages/cli) | AI-first CLI (`uistudio`), JSON DSL builder, multi-device auditor, headless PNG renderer, and Studio ↔ Web bridge. |
| [`desktop`](packages/desktop) | Electron shell, bundled CLI launcher, and Windows/macOS packaging. |
| [`unity-package`](packages/unity-package) | Unity 6 editor integration, prefab importer, and runtime flow preview. |
