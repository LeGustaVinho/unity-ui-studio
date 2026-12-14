# Unity UI Studio Guardrails

When working with Unity UI Studio projects:

- **Always use the `uistudio` CLI (never hand-edit `sharded-v2` / `sharded-v1` JSON files).** Hand-editing `project.uistudio.json`, `assets/*.json`, `preserved/*.json`, `features/*.json`, or `templates/*.json` bypasses Zod validation, sparse codec hydration, content-addressed `preserved/` hashes, and breaks Bridge Live Mode real-time sync with the open Desktop/Web editor. Use `uistudio project migrate` to upgrade legacy `monolithic` or `sharded-v1` projects to compact Git-friendly `sharded-v2`.
- **Protect existing Unity prefabs (Direct Prefab safety gate).** Always run `uistudio export impact --json` before exporting. Never pass `--confirm-direct-overwrite` or `--confirm-direct` unless the user explicitly approves overwriting the listed Unity prefab asset paths/GUIDs.
- **Respect Unity uGUI invariants:**
  - Coordinate space is **Y-up** (`+Y` moves up, `-Y` moves down); pivot `(0,0)` is bottom-left and `(1,1)` is top-right.
  - Unity allows at most **one `MaskableGraphic`** (`Image`, `RawImage`, or `TMP_Text`) per GameObject. Place text labels on a child node of an `Image` or `Button`.
- **Discover before guessing.** Use `--json` (or `--format compact-json`) and run `uistudio schema component <Type> --json` whenever setting unfamiliar component fields or enums.
- **Verify every visual/layout edit.** After creating or modifying screens, popups, or templates, run `uistudio audit` across target devices and inspect an annotated PNG via `uistudio render screen ... --annotate --layout-out ...`.
