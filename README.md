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

[Download](#get-started) · [Features](#features) · [Workflow](#workflow) · [Unity integration](#unity-integration) · [Development](#development)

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

1. **Design** — select a screen or popup under **Features**. Add elements from the toolbar, organize them in **Hierarchy**, and edit their layout and components in the inspector.
2. **Connect** — switch to **Flow** and drag from a button's output to the destination screen or popup. Use **Test Flow** to open **Play** and click through the prototype.
3. **Export** — choose **Export** and select the full project or specific features. Download a `.uistudio.zip` to include referenced local sprites and fonts, or a `.uistudio.json` for the manifest. Assets synced from Unity retain their GUIDs for reuse in the target project.

![Flow mode showing the two Monster Market screens, the confirmation popup, and their button transitions](docs/images/flow-map.png)

## Unity integration

### Install the Unity package

1. Clone this repository or download its source from the [release page](https://github.com/LeGustaVinho/unity-ui-studio/releases/latest).
2. In your **Unity 6** project, open **Window → Package Manager** and choose **+ → Install package from disk**. [Unity Package Manager guide](https://docs.unity3d.com/6000.0/Documentation/Manual/upm-ui-local.html)
3. Select [`packages/unity-package/package.json`](packages/unity-package/package.json) from the downloaded source. After Unity loads the package, open **Tools → Unity UI Studio**.

### Bring assets into Studio

| Method | When to use it |
| --- | --- |
| **Sync → Scan Unity Project** in Studio | Select the Unity project root and list asset folders such as `Assets/UI`. The disk scan reads sprites and their `.meta` data, fonts, and standalone UI prefabs, even with Unity closed. |
| **Tools → Unity UI Studio → Sync to Web Studio** in Unity | Use the Editor to resolve nested prefabs and prefab variants. Keep Studio or its bridge running at `http://localhost:4173`, enter your asset folders, and start the sync. |

### Import the prototype into Unity

1. In Unity, open **Tools → Unity UI Studio → Import from Web Studio**.
2. Browse to the exported `.uistudio.json` or `.uistudio.zip`. Choose a target under `Assets/` such as `Assets/UIStudioGenerated`.
3. Select **Import UI Package Deterministically**. To try the navigation in Unity, leave **Generate Playable Preview Scene** enabled, open the generated scene, and enter Play mode.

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

### Repository layout

| Package | Responsibility |
| --- | --- |
| [`web-editor`](packages/web-editor) | React editor, flow map, and prototype player. |
| [`layout-engine`](packages/layout-engine) | uGUI layout calculations, prefab overrides, and 9-slice geometry. |
| [`schema`](packages/schema) | Shared project format, validation, and starter data. |
| [`bridge-server`](packages/bridge-server) | Local project storage, Unity asset catalog, and export bundles. |
| [`desktop`](packages/desktop) | Electron shell and Windows/macOS packaging. |
| [`unity-package`](packages/unity-package) | Unity 6 editor integration, prefab importer, and runtime flow preview. |
