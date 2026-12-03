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

[Download](#get-started) · [Features](#features) · [Tutorial](#workflow) · [Export](#export-options) · [Unity integration](#unity-integration) · [Development](#development)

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
| **Flow map and interactive preview** | Wire buttons to screens or popups in **Flow** and test the navigation in **Play**. |
| **Unity handoff** | Export a JSON manifest or a portable ZIP. The Unity package generates uGUI prefabs, a flow manifest, and an optional preview scene. |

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
- Upload PNG, JPG, or WebP files from **Assets → Images**, or TTF and OTF files from **Assets → Fonts**. Assign a sprite to an `Image` or a font to a text component. For a resizable panel, use **Edit 9-Slice Borders** on the sprite and set the Image type to **Sliced** so its corners keep their shape as the panel grows.

## Export options

Open **Export** and choose **Entire Project** or **Selected Features**. A feature export includes its referenced templates, sprites, and fonts. Include the destination feature when a button links to a screen in another feature.

| Option | Contents and use |
| --- | --- |
| **Download Portable Bundle** (`.uistudio.zip`) | Includes `manifest.uistudio.json` and referenced sprites and fonts uploaded to Studio. Use it for handoff when the receiver also needs those local files. |
| **Download Manifest JSON** (`.uistudio.json`) | Contains the project data and asset references. Use it to review or diff layout and flow changes, or when the target project already has the files referenced by the manifest. |
| **Send Directly to Local Unity Project** | With the bridge running and a Unity project selected, writes the manifest and local assets under `Assets/UIStudioExports/<export-name>/`. Open that manifest in the Unity importer to generate the prefabs. |

Unity-synced assets carry their original GUIDs. The ZIP bundles local uploads, so keep the referenced Unity assets and their `.meta` files available in the target project.

## Unity integration

### Install the Unity package

1. Clone this repository or download its source from the [release page](https://github.com/LeGustaVinho/unity-ui-studio/releases/latest).
2. In your **Unity 6** project, open **Window → Package Manager** and choose **+ → Install package from disk**. [Unity Package Manager guide](https://docs.unity3d.com/6000.0/Documentation/Manual/upm-ui-local.html)
3. Select [`packages/unity-package/package.json`](packages/unity-package/package.json) from the downloaded source. After Unity loads the package, open **Tools → Unity UI Studio**.

### Bring assets into Studio

**Disk scan.** In Studio, open **Sync**, enter the project root that contains `Assets/`, and list asset folders such as `Assets/UI` and `Assets/Fonts`, one per line. Choose **Scan Unity Project**. The bridge can read the catalog with Unity closed, including standalone UI prefabs and sprite metadata such as GUIDs, pixels per unit, and 9-slice borders.

**Unity Editor sync.** Keep Studio or the bridge running at `http://localhost:4173`. In Unity, open **Tools → Unity UI Studio → Sync to Web Studio**, specify the asset folders, and click **Sync Resolved Prefabs, Sprites (9-Slice) & Fonts to Web Studio**. Use this path for nested prefabs and prefab variants, which Unity resolves before sending the catalog. In Studio, browse the synced items under **Assets** or refresh the catalog with **Sync → Pull Live Editor Catalog**.

To reuse a synced prefab in Design, insert it from **Templates**. To use it as the basis of a full screen or popup, use **Import as Screen / Popup into active Feature** on the template.

### Import the prototype into Unity

1. In Unity, open **Tools → Unity UI Studio → Import from Web Studio**.
2. Browse to the exported `.uistudio.json` or `.uistudio.zip`. For a direct export, select the manifest inside `Assets/UIStudioExports/`. Set **Target Assets Folder** to a path under `Assets/` such as `Assets/UIStudioGenerated`.
3. Select **Import UI Package Deterministically**. Review **Progress & Diagnostics** for missing references or other import warnings.
4. With **Generate Playable Preview Scene** enabled, choose **Open Preview Scene** and enter Play mode. Repeat the shop, details, and confirmation journey from the browser prototype.

| Output | What Unity generates |
| --- | --- |
| **Prefabs** | GameObject hierarchies for screens, popups, and alternatives, with uGUI and TextMesh Pro components. Templates are generated in dependency order or reused when their source prefab resolves by GUID. |
| **Flow manifest** | A `*_FlowManifest.asset` ScriptableObject containing the feature entry screens, prefab references, and button transitions. |
| **Preview scene** | An optional `*_Preview.unity` scene that runs the imported flow with the package's preview runner. |

### What carries through a round trip

The Editor sync records Unity-specific data alongside the editable layout. The importer can restore serialized custom components, persistent UnityEvents, material references, navigation, tags, layers, and non-UI child transforms when their dependencies are available in the target project. Test gameplay scripts and UnityEvent behavior in Unity Play mode.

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
| A nested prefab or variant is missing from **Assets** | Sync it from the Unity Editor and include the folder that contains the prefab in the sync list. |
| An imported sprite or font is missing | Use the ZIP for Studio uploads. For assets synced from Unity, check that the target project has the referenced assets and GUIDs, then review **Progress & Diagnostics**. |
| A button leads to a missing screen after a feature export | Include both the source and destination features in **Selected Features**, or export the entire project. |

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
| `npm run dist:win` | Build the x64 Windows installer and portable executable on Windows. |
| `npm run dist:mac` | Build arm64 and x64 macOS disk images and ZIPs on macOS. |

Desktop artifacts are written to `release/`. The [desktop release workflow](.github/workflows/release.yml) builds both platforms and publishes the artifacts to GitHub Releases on `v*` tags.

The [Vitest suite](vitest.config.ts) covers schema validation, layout calculations, bridge APIs, and editor behavior such as selection and undo. The Unity package has separate [Edit Mode tests](packages/unity-package/Editor/Tests) for prefab generation and Unity round trips.

### Repository layout

| Package | Responsibility |
| --- | --- |
| [`web-editor`](packages/web-editor) | React editor, flow map, and prototype player. |
| [`layout-engine`](packages/layout-engine) | uGUI layout calculations, prefab overrides, and 9-slice geometry. |
| [`schema`](packages/schema) | Shared project format, validation, and starter data. |
| [`bridge-server`](packages/bridge-server) | Local project storage, Unity asset catalog, and export bundles. |
| [`desktop`](packages/desktop) | Electron shell and Windows/macOS packaging. |
| [`unity-package`](packages/unity-package) | Unity 6 editor integration, prefab importer, and runtime flow preview. |
