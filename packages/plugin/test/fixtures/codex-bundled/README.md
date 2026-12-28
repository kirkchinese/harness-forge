# The Codex app's bundled browser plugins

`browser`, `chrome` and `unified-computer-use` as the Codex (ChatGPT desktop) app 26.1201.41126 installs them under
`~/.codex/plugins/cache/openai-bundled/<name>/<version>/`: their `.codex-plugin/plugin.json` and `.mcp.json`, with
the app's install path replaced by `/opt/codex-app-fixture`, the home directory by `/home/user`, the repository links
by `example.invalid`, and the long product texts, assets and the runtime's policy and tool-description variables left
out. Their `skills/` folders are empty in that version and are left out too.

`codex-home/config.toml` is the `node_repl` server the app writes into the person's `~/.codex/config.toml`, which the
`browser` and `chrome` hooks call.

Every one of them only works inside the app: the runtime checks, through `BROWSER_USE_ACCESS_*`, that a call comes
from one of the app's turns (`capabilities/detect.ts`).
