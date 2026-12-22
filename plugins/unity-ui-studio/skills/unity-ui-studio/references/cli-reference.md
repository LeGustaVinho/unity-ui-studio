# Unity UI Studio CLI Reference (`uistudio`)

All commands support `--json`, `--format <text|json|compact-json>`, `-p/--project <idOrName>`, `--root <absPath>`, `--bridge-url <url>`, `--offline`, `--dry-run`, and `-q/--quiet`.

## Exit Codes & JSON Envelope

Every `--json` / `--format compact-json` response follows:
`{ "ok": true|false, "command": "...", "data": ..., "warnings": [...], "error"?: { "code", "message", "candidates"?, "details"?, "hint"? }, "meta"?: { "elapsedMs" } }`

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | General, I/O, or network error |
| `2` | Reference not found or ambiguous (`error.candidates` lists valid matches) |
| `3` | Zod schema or input validation error (`error.details` lists exact fields) |
| `4` | Missing precondition (workspace unset, Direct Prefab confirmation missing, browser not found, or `--css-visuals strict` block) |

## Smart References & Value Shorthands

- **Feature:** ID or exact name (`"Monster Market"`).
- **Screen / Popup:** ID, exact name (`"ShopMainScreen"`), or `"Feature/Screen"`.
- **Node:** `"root"` / `"."`, exact node ID, expanded template child `"instId::srcId"`, relative path `"Card/Title"`, indexed sibling path `"List/Item[1]"`, or unique node name.
- **Asset / Template:** ID, exact name, asset path, or Unity GUID.
- **Comment:** ID or pin number (`#1`, `1`).
- **Colors:** `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgba(r,g,b,a)`, named colors, or `{ r, g, b, a }` (0..1).
- **Vec2:** `"x,y"`, `"WxH"`, `[x,y]`, or `{ x, y }`.
- **Padding / Margin:** `24`, `[h,v]`, `[l,r,t,b]`, `"l,r,t,b"`, or `{ left, right, top, bottom }`.
- **Component aliases:** `sprite` -> `spriteId`, `font` -> `fontId`, `texture` -> `textureId`, `spriteAtlas` -> `spriteAtlasId`.

## Complete Command Map (All Command Groups)

### 1. `status`, `workspace`, `project`, `backup`
```bash
uistudio status
uistudio workspace get
uistudio workspace set "<absPath>" [--no-create]

uistudio project list
uistudio project use <projectRef>
uistudio project create "<name>" [--blank] [--use]
uistudio project info                           # alias: inspect
uistudio project rename "<newName>"
uistudio project delete [projectRef] --yes
uistudio project import <file.uistudio.json>
uistudio project export-json [--out <file.json>]

uistudio backup info
uistudio backup list [-p <projectRef>]
uistudio backup create [-p <projectRef>] [--if-changed]
uistudio backup restore <snapshotId|latest> [-p <projectRef>] [--target-dir "<absPath>"] [--no-pre-restore-backup]
```

### 2. `canvas` & `device`
```bash
uistudio canvas get
uistudio canvas set --scale-mode ScaleWithScreenSize --ref-res 1080x2160 --match-mode Expand \
  [--match 0.5] [--scale-factor 1] [--ref-ppu 100] [--physical-unit Points] \
  [--fallback-dpi 96] [--default-sprite-dpi 96] [--render-mode ScreenSpaceOverlay] \
  [--sorting-order 0] [--target-display 0] [--plane-distance 100] [--pixel-perfect false]

uistudio device list
uistudio device set <presetRef>
uistudio device add "<name>" <WxH> [--id <id>] [--dpi <num>] [--category mobile|tablet|desktop|custom]
uistudio device remove <presetRef>
```

### 3. `feature`, `screen`, `alt`
```bash
uistudio feature list
uistudio feature create "<name>" [--color #3b82f6] [--description "..."] [--no-initial-screen]
uistudio feature update <featureRef> [--name "..."] [--color "..."] [--description "..."] [--entry-screen <screenRef>]
uistudio feature reorder <featureRef1> <featureRef2> ...
uistudio feature delete <featureRef> --yes

uistudio screen list [--feature <feat>] [--kind screen|popup]
uistudio screen create "<name>" [--feature <feat>] [--kind screen|popup]
uistudio screen get <screenRef>
uistudio screen tree <screenRef> [--alt <altRef>] [--device <preset|WxH>] [--depth <n>]
uistudio screen layout <screenRef> [--alt <altRef>] [--device <preset|WxH>]
uistudio screen build --file <spec.json> [--feature <feat>] [--replace] [--dry-run]
uistudio screen rename <screenRef> "<newName>"
uistudio screen move <screenRef> --feature <targetFeature>
uistudio screen duplicate <screenRef> ["<newName>"]
uistudio screen delete <screenRef> --yes
uistudio screen popup-options <screenRef> [--backdrop-color #000000B3] [--close-on-click true|false] [--preview-backdrop <screenRef|none>] [--alt <altRef>]
uistudio screen flow-pos <screenRef> <x> <y>
uistudio screen import-unity-prefab <prefabRef> --feature <feat> [--kind screen|popup] [--mode variant|direct] [--name "<name>"] [--confirm-direct]
uistudio screen prefab-link <screenRef> --mode variant|direct [--confirm-direct]
uistudio screen prefab-unlink <screenRef>

uistudio alt list <screenRef>
uistudio alt inspect <screenRef> <altRef>
uistudio alt create <screenRef> "<name>" [--kind state|visual|standalone] [--from default|blank|<altRef>] [--description "..."]
uistudio alt rename <screenRef> <altRef> "<newName>"
uistudio alt convert <screenRef> <altRef> --to state|visual|standalone [--force]
uistudio alt set-kind <screenRef> <altRef> state|visual|standalone [--force]
uistudio alt overrides <screenRef> <altRef> [--node <nodeRef>]
uistudio alt override-set <screenRef> <altRef> <nodeRef> <propertyPath> <value>
uistudio alt revert <screenRef> <altRef> [--node <nodeRef>] [--prop <propertyPath>] [--all]
uistudio alt apply <screenRef> <altRef> [--node <nodeRef>] [--all]
uistudio alt reskin <screenRef> <altRef> [--replace-font <from=to>] [--replace-sprite <from=to>] [--replace-color <from=to>]
uistudio alt duplicate <screenRef> <altRef> ["<newName>"]
uistudio alt promote <screenRef> <altRef>
uistudio alt delete <screenRef> <altRef>
```

### 4. `node` & `comp` (all support `--alt <alt>` and `--template`)
```bash
uistudio node list <screenRef> [--alt <alt>] [--template]
uistudio node find <screenRef> [--name <q>] [--text <q>] [--component <type>] [--sprite <ref>] [--active true|false] [--alt <alt>] [--template]
uistudio node get <screenRef> <nodeRef> [--alt <alt>] [--template]
uistudio node add <screenRef> --widget <widget> [--parent <ref>] [--name "..."] [--pos x,y] [--size w,h] [--anchor <preset>] [--index <n>]
uistudio node add-tree <screenRef> [--parent <ref>] --file <nodes.json>
uistudio node drop-sprite <screenRef> <spriteRef> [--parent <ref>] [--pos x,y] [--name "..."] [--atlas <id>]
uistudio node set <screenRef> <nodeRef> [--name "..."] [--active true|false] [--locked true|false] [--pos x,y] [--size w,h] [--anchor-min x,y] [--anchor-max x,y] [--pivot x,y] [--rot deg] [--scale x,y]
uistudio node anchor <screenRef> <nodeRef> <preset> [--pivot] [--snap]
uistudio node stretch <screenRef> <nodeRef> [--left n] [--right n] [--top n] [--bottom n]
uistudio node reanchor <screenRef> <nodeRef> <minX,minY> <maxX,maxY>
uistudio node repivot <screenRef> <nodeRef> <px,py>
uistudio node reorder <screenRef> <nodeRef> <front|back|up|down|index>
uistudio node reparent <screenRef> <nodeRef> <newParentRef> [--index <n>] [--no-keep-visual]
uistudio node duplicate <screenRef> <nodeRef> ["<newName>"]
uistudio node delete <screenRef> <nodeRef1> [nodeRef2 ...]

uistudio comp list <screenRef> <nodeRef> [--alt <alt>] [--template]
uistudio comp add <screenRef> <nodeRef> <type> [--set k=v ...] [--values '<json>'] [--alt <alt>] [--template]
uistudio comp set <screenRef> <nodeRef> <type> [--set k=v ...] [--values '<json>'] [--alt <alt>] [--template]
uistudio comp toggle <screenRef> <nodeRef> <type> <on|off> [--alt <alt>] [--template]
uistudio comp remove <screenRef> <nodeRef> <type> [--alt <alt>] [--template]
```

### 5. `template` & `asset`
```bash
uistudio template list
uistudio template get <templateRef>
uistudio template tree <templateRef>
uistudio template create "<name>" [--category Templates] --file <rootNodeSpec.json>
uistudio template update <templateRef> [--name "<newName>"] [--category "<cat>"]
uistudio template group <screenRef> <nodeRef> [--name "<templateName>"] [--category Templates]
uistudio template instantiate <templateRef> --screen <screenRef> [--parent <ref>] [--pos x,y] [--name "..."] [--alt <alt>]
uistudio template unpack <screenRef> <instanceNodeRef>
uistudio template delete <templateRef>
uistudio template override list|set|revert|apply <screenRef> <instanceNodeRef> [...]

uistudio asset sprite list|add|nine-slice|update|delete ...
uistudio asset font list|add|delete ...
uistudio asset atlas list|create|update|delete ...
uistudio asset favorites
uistudio asset favorite <template|sprite|atlas|font> <ref>
```

### 6. `flow` & `comment`
```bash
uistudio flow list [--feature <feat>]
uistudio flow connect <screenRef> <buttonNodeRef> --action <openScreen|openPopup|closePopup|goBack> [--target <screenRef>] [--label "..."]
uistudio flow disconnect <transitionId>
uistudio flow validate
uistudio flow simulate "<featureRef>" --click "<button1>" --click "<button2>"

uistudio comment list <screenRef> [--open] [--resolved]
uistudio comment add <screenRef> --body "..." [--category note|spec|fix|question] [--node <ref>] [--pos 0.5,0.5] [--author "AI"] [--alt <alt>]
uistudio comment update|reply|reply-update|reply-delete|resolve|reopen|delete <screenRef> <commentRef> ...
```

### 7. `unity`, `export`, `render`, `web`, `batch`, `audit`
```bash
uistudio unity env
uistudio unity link get|set ...
uistudio unity sync --unity-project "<path>" --folders "Assets,Assets/UI" --wait --merge
uistudio unity job status|resolve-editor|resume|cancel ...
uistudio unity auth-login
uistudio unity license-activate [--mode entitlement|personal]
uistudio unity catalog list|prefab|merge ...

uistudio export impact [--features "..."]
uistudio export json|zip|unity ... [--confirm-direct-overwrite]

uistudio render screen <screenRef> --out <file> [--annotate] [--layout-out <file.json>] [--device <preset|WxH>] [--alt <alt>] [--scale 2] [--transparent] [--no-backdrop]
uistudio render template <templateRef> --out <file> [--annotate] [--layout-out <file.json>]
uistudio render all --out-dir <dir> [--include-alternatives] [--include-templates] [--layout-out]

uistudio web export <screenRef> --out-dir <dir> | --single-file <file.html>
uistudio web template --kind screen|popup [--name "..."] [--out <file.html>]
uistudio web check <htmlFile> [--css-visuals rasterize|strict|approximate]
uistudio web import <htmlFile> [--screen <ref> --merge | --feature <f> --name <n> --kind screen|popup | --as-alternative <alt> --alt-kind state|visual|standalone] [--css-visuals rasterize|strict|approximate] [--infer-anchors]

uistudio batch --file <ops.json> [--dry-run]
uistudio audit [screenRef] [--all] [--devices mobile-tall,iphone-se,hd-landscape]
```

### 8. `schema`, `guide`, `skill`, `plugin`
```bash
uistudio schema commands [group] --json
uistudio schema components --json
uistudio schema component <Type> --json
uistudio schema enums|dsl|batch|widgets|anchors|web-contract --json
uistudio guide
uistudio skill print
uistudio skill install [--target auto|all|antigravity|claude|codex] [--scope user|project]
uistudio plugin status
uistudio plugin install [--target auto|all|antigravity|claude|codex] [--mode auto|plugin|skills] [--scope user|project]
uistudio plugin uninstall [--target all|antigravity|claude|codex] [--mode auto|plugin|skills] [--scope user|project]
```
