# Declarative JSON DSL & Transactional Batch Operations

## 1. Declarative JSON DSL (`screen build` & `node add-tree`)

Author an entire Screen or Popup in one schema-validated JSON file (or stdin via `--stdin` / `--file -`). Always validate with `--dry-run --json` first — `--dry-run` also runs a built-in layout audit!

```json
{
  "name": "RewardPopup",
  "feature": "Monster Market",
  "kind": "popup",
  "popupOptions": {
    "backdropColor": "#000000B3",
    "closeOnBackdropClick": true,
    "previewBackdropScreen": "ShopMainScreen"
  },
  "children": [
    {
      "ref": "card",
      "name": "Card",
      "anchor": "middle-center",
      "size": [860, 560],
      "components": [
        { "type": "Image", "color": "#1E293B" },
        {
          "type": "VerticalLayoutGroup",
          "padding": [48, 48, 48, 48],
          "spacing": 28,
          "childAlignment": "MiddleCenter",
          "childControlWidth": true,
          "childForceExpandWidth": true
        }
      ],
      "children": [
        {
          "name": "Title",
          "components": [
            { "type": "TMP_Text", "text": "<b>Reward Unlocked!</b>", "fontSize": 56, "color": "#FACC15", "horizontalAlignment": "Center" },
            { "type": "LayoutElement", "preferredHeight": 76 }
          ]
        },
        {
          "ref": "claimBtn",
          "widget": "Button",
          "name": "ClaimButton",
          "size": [480, 100],
          "components": [
            { "type": "LayoutElement", "preferredHeight": 100 }
          ],
          "overrides": {
            "color": "#22C55E",
            "label": "Claim 500 Tokens",
            "labelFontSize": 36
          },
          "transition": { "action": "closePopup" }
        }
      ]
    }
  ]
}
```

### DSL Power Features
- **`ref` + `@ref` bindings:** Give any node `"ref": "viewport"` and reference it as `"viewportNodeId": "@viewport"` inside any component (`ScrollRect`, `Slider`, `Toggle`, `Button.targetGraphicNodeId`, `TMP_InputField`, `TMP_Dropdown`).
- **Template instantiation:** `"template": "PrimaryActionButton"` with `"overrides": { "label": "Buy", "color": "#2563EB" }`.
- **Inline transitions:** Attach `"transition": { "action": "openScreen" | "openPopup" | "closePopup" | "goBack", "target"?: "TargetScreenName", "label"?: "..." }` directly on a Button node.
- **Overwrite cleanly:** Pass `--replace` to `uistudio screen build` when updating a screen you created via DSL (preserves existing screen ID and feature slot).
- **Subtree insertion:** Use `uistudio node add-tree "<screen>" --parent "<nodeRef>" --file items.json` to insert a DSL node or array of nodes into an existing hierarchy.

## 2. Transactional Batch Execution (`uistudio batch`)

Execute heterogeneous operations atomically — if **any** step fails reference resolution or Zod validation, **all** previous steps roll back cleanly:

```json
{
  "operations": [
    { "op": "screen.create", "feature": "Monster Market", "name": "PromoScreen", "kind": "screen" },
    { "op": "node.add", "screen": "PromoScreen", "widget": "Button", "name": "CloseBtn", "anchor": "top-right", "pos": [-64, -64], "size": [96, 96] },
    { "op": "comp.set", "screen": "PromoScreen", "node": "CloseBtn/Text (TMP)", "type": "TMP_Text", "values": { "text": "X", "fontSize": 42 } },
    { "op": "flow.connect", "screen": "PromoScreen", "button": "CloseBtn", "action": "goBack" }
  ]
}
```

```bash
uistudio batch --file ops.json --dry-run --json
uistudio batch --file ops.json --json
```

### Supported Batch Operations (`uistudio schema batch --json`)
- **Canvas & Feature:** `canvas.set`, `feature.create`, `feature.delete`
- **Screens & Alternatives:** `screen.create`, `screen.build` (supports declarative `alternatives[]`), `screen.rename`, `screen.duplicate`, `screen.delete`, `screen.popupOptions`, `alt.create`, `alt.rename`, `alt.duplicate`, `alt.convert`, `alt.promote`, `alt.override.set`, `alt.override.revert`, `alt.apply`, `alt.reskin`, `alt.delete`
- **Nodes:** `node.add`, `node.addTree`, `node.dropSprite`, `node.set`, `node.anchor`, `node.stretch`, `node.reanchor`, `node.repivot`, `node.reparent`, `node.reorder`, `node.duplicate`, `node.delete`
- **Components:** `comp.add`, `comp.set`, `comp.remove`
- **Templates:** `template.group`, `template.instantiate`, `template.swap` (Visual Option reskin), `template.override`, `template.apply`, `template.unpack`
- **Assets, Flows & Comments:** `asset.sprite.nineSlice`, `flow.connect`, `flow.disconnect`, `comment.add`, `comment.reply`, `comment.resolve`, `comment.delete`

Node, component, and template steps accept either `"screen"` (+ optional `"alternative"`) OR `"template"`.
