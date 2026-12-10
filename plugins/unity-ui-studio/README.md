# Unity UI Studio Agent Plugin

Official multi-agent plugin & skill suite for **OpenAI Codex**, **Claude Code**, and **Google Antigravity**.

Gives AI agents 100% access to **Unity UI Studio** via the deterministic, CLI-first `uistudio` toolchain — with zero MCP overhead, live WebSocket sync into an open Desktop/Web editor, offline `sharded-v1` disk editing, declarative JSON DSL, atomic batch transactions, bidirectional HTML/CSS ↔ uGUI round-trip, headless multi-device audits, pixel-perfect annotated PNG renders, and safe Unity 6 sync & export.

## Included Skills

| Skill | Purpose |
| --- | --- |
| `unity-ui-studio` | Core CLI router, self-discovery, project/node/component/template/asset/flow operations, and deep `references/` guides |
| `uistudio-design-screen` | End-to-end creation & refinement of Unity uGUI screens, popups, alternatives/states, and reusable templates |
| `uistudio-web-bridge` | Bidirectional Studio ↔ HTML/CSS workflow (`web export`, `web template`, `web check`, `web import --merge`) |
| `uistudio-audit-qa` | Multi-device layout audit, annotated PNG visual QA loop, headless flow simulation, and design comments |
| `uistudio-unity-handoff` | Unity 6 incremental asset/prefab sync, Direct vs. Prefab Variant linking, export impact check, and safe handoff |

## Installation

### From Unity UI Studio App (Recommended)
Open **Unity UI Studio**, click **AI Agents** in the top bar (or **File → Install AI Agent Plugins...** on Desktop). Unity UI Studio automatically detects installed **Antigravity**, **Claude Code**, and **Codex** environments and installs the plugin in one click.

### From CLI
```bash
uistudio plugin status
uistudio plugin install              # auto-detects and installs for Codex, Claude Code, and Antigravity
uistudio plugin install --target all # force-install for all three agents
```

### From GitHub Marketplaces
- **Claude Code:**
  ```bash
  /plugin marketplace add LeGustaVinho/unity-ui-studio
  /plugin install unity-ui-studio@unity-ui-studio
  ```
- **OpenAI Codex:**
  ```bash
  codex plugin marketplace add LeGustaVinho/unity-ui-studio
  codex plugin add unity-ui-studio@unity-ui-studio
  ```
