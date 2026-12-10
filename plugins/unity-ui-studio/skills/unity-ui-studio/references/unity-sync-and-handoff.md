# Unity 6 Incremental Sync, Linked Prefabs & Safe Handoff

## 1. Environment Check & Incremental Sync (Requires Bridge Server / Desktop App)

```bash
# 1. Inspect Unity CLI, installed Editors, running Editors, and registered Unity projects
uistudio unity env --json

# 2. Configure project Unity link & asset scan folders
uistudio unity link set --unity-project "C:/Games/MyUnityProject" --folders "Assets,Assets/UI" --json

# 3. Run unified incremental sync, wait for completion, and merge synced catalog into active project
uistudio unity sync --unity-project "C:/Games/MyUnityProject" --folders "Assets,Assets/UI" --wait --merge --json
```

### Handling Paused Sync Jobs (`status === "awaiting-action"`)
When `unity sync` pauses for user action, inspect `uistudio unity job status --json`:
- **Missing exact Unity Editor version:** Ask the user whether to reuse an installed Unity 6+ Editor or install the required version, then run:
  - `uistudio unity job resolve-editor <jobId> --use-installed <version>` OR `--install`
- **Unity CLI auth / license required:** Run `uistudio unity auth-login` or `uistudio unity license-activate --mode entitlement|personal`, then `uistudio unity job resume <jobId>`.
- **Cancel stuck job:** `uistudio unity job cancel <jobId>`.

### Browsing & Merging the Synced Catalog
```bash
uistudio unity catalog list --kind all --json      # or sprites | fonts | atlases | prefabs
uistudio unity catalog prefab <id> --mode full --json
uistudio unity catalog merge --json                # safe merge: preserves local Studio assets
```

## 2. Importing Existing Unity Prefabs (Prefab Variant vs. Direct Prefab)

| Mode | Unity Import Behavior | Original Prefab | Safety |
| --- | --- | --- | --- |
| **`variant`** *(default & recommended)* | Instantiates original prefab by GUID, applies Studio edits as clean overrides/added children, saves a true **Prefab Variant** under `<TargetFolder>/<Project>/Features/<Feature>/<Screen>.prefab`. | **Untouched** | Safe |
| **`direct`** *(in-place update)* | Loads original prefab (`PrefabUtility.LoadPrefabContents`), patches in-place while retaining GUID, internal FileIDs, custom `MonoBehaviour`s, `UnityEvent`s, and parent variant inheritance. | **Overwritten in-place** | Requires explicit user confirmation (`--confirm-direct`) |

```bash
# Safe Variant import (recommended default):
uistudio screen import-unity-prefab <prefabRef> --feature "Shop" --kind popup --mode variant --json

# Direct import (ONLY after explicit user confirmation):
uistudio screen import-unity-prefab <prefabRef> --feature "Shop" --kind popup --mode direct --confirm-direct --json

# Switch mode or unlink later:
uistudio screen prefab-link <screenRef> --mode variant --json
uistudio screen prefab-unlink <screenRef> --json
```

> **Unity Variant Rule:** Unity forbids destroying/reparenting inherited GameObjects or removing inherited components in a Prefab Variant or nested prefab. Deleting an inherited item in Studio deactivates/disables it safely during Unity import. Alternatives/States are always exported as standalone prefabs under `Features/<Feature>/Alternatives/`.

## 3. Pre-Flight Impact Check & Safe Export (Mandatory Safety Gate)

**ALWAYS run `uistudio export impact` before exporting:**

```bash
uistudio export impact [--features "Shop,Inventory"] --json
```

Check `data.directScreens` and `data.duplicateDirectGuids`:
- If `duplicateDirectGuids.length > 0`: **STOP** and resolve the conflict before exporting.
- If `directScreens.length > 0`: List every affected Unity prefab asset path & GUID to the user and **ask for explicit approval** before passing `--confirm-direct-overwrite`. Never auto-confirm silently!

### Export Targets
```bash
# Clean manifest JSON (comments stripped; use when Unity project already has referenced assets)
uistudio export json --out ./handoff.uistudio.json [--features "Shop,Inventory"] [--confirm-direct-overwrite] --json

# Portable ZIP bundle (manifest + all local uploaded/rasterized sprites & fonts)
uistudio export zip --out ./handoff.uistudio.zip [--features "Shop,Inventory"] [--confirm-direct-overwrite] --json

# Send directly into a local Unity 6 project (writes under Assets/UIStudioExports/<export-name>/)
uistudio export unity --unity-project "C:/Games/MyUnityProject" [--subfolder Assets/UIStudioExports] [--features "Shop"] [--confirm-direct-overwrite] --json
```

After export, remind the user (or invoke Unity CLI if requested) to import via **Tools → Unity UI Studio → Import from Web Studio** in Unity 6.
