---
name: uistudio-unity-handoff
description: >-
  Sync assets, sprites, fonts, atlases, and prefabs incrementally from a local Unity 6 project into
  Unity UI Studio; import Unity prefabs as Prefab Variants or Direct Prefabs; run pre-flight
  Direct Prefab overwrite impact checks; and export clean manifests (.uistudio.json), portable
  bundles (.uistudio.zip), or direct Unity exports (Assets/UIStudioExports/).
  Use when the user asks to sync with Unity 6, link/import Unity prefabs, check export impact,
  or hand off Unity UI Studio designs to a Unity project.
---

# Unity 6 Incremental Sync, Linked Prefabs & Safe Handoff

Bridge Unity UI Studio with a local Unity 6 project while strictly protecting existing Unity prefabs.

## Workflow

### 1. Check Unity Environment & Link Project
Note: `uistudio unity ...` commands require the Desktop app or Bridge Server running (`mode === "bridge"` in `uistudio status --json`).
```bash
uistudio status --json
uistudio unity env --json
uistudio unity link get --json
uistudio unity link set --unity-project "<absUnityProjectPath>" --folders "Assets,Assets/UI" --json
```

### 2. Run Incremental Unity Sync & Merge Catalog
```bash
uistudio unity sync --unity-project "<absUnityProjectPath>" --folders "Assets,Assets/UI" --wait --merge --json
```
If `job.status === "awaiting-action"`, check `uistudio unity job status --json` and follow [unity-sync-and-handoff.md](../unity-ui-studio/references/unity-sync-and-handoff.md) to resolve a missing Unity Editor version (`resolve-editor`), login (`auth-login`), or license (`license-activate`), then `unity job resume <jobId>`.

Browse synced assets/prefabs:
```bash
uistudio unity catalog list --kind prefabs --json
uistudio unity catalog prefab <id> --mode full --json
```

### 3. Import Unity Prefabs into a Feature (Variant by Default)
- **Recommended (`variant`):** Creates a true Unity Prefab Variant on export; leaves original prefab untouched.
  ```bash
  uistudio screen import-unity-prefab <prefabRef> --feature "<Feature>" --kind popup --mode variant --json
  ```
- **In-place (`direct`):** Modifies original prefab in-place retaining its GUID. **Never pass `--confirm-direct` without first showing the target asset path & GUID to the user and obtaining explicit approval.**

### 4. Mandatory Pre-Flight Audit & Impact Gate Before Export
```bash
uistudio audit --all --devices mobile-tall,iphone-se,hd-landscape --json
uistudio export impact [--features "Shop,Inventory"] --json
```
- If `duplicateDirectGuids.length > 0`: stop and resolve duplicate Direct Prefab bindings first.
- If `directScreens.length > 0`: display every Direct Prefab asset path and GUID to the user and **wait for explicit confirmation** before passing `--confirm-direct-overwrite`.

### 5. Export Handoff Artifact
Choose the target requested by the user:
```bash
# Direct write into local Unity project (Assets/UIStudioExports/<export-name>/):
uistudio export unity --unity-project "<absUnityProjectPath>" [--features "..."] [--confirm-direct-overwrite] --json

# Portable ZIP (manifest + local uploaded/rasterized sprites & fonts):
uistudio export zip --out ./handoff.uistudio.zip [--features "..."] [--confirm-direct-overwrite] --json

# Clean manifest JSON only (comments stripped):
uistudio export json --out ./handoff.uistudio.json [--features "..."] [--confirm-direct-overwrite] --json
```
Finally, tell the user to run **Tools → Unity UI Studio → Import from Web Studio** in Unity 6 to generate/update prefabs, flow manifest, and optional preview scene.
