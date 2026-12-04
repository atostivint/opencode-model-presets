# opencode-model-presets

OpenCode V2 plugin: model presets per conversation or per project, with precepts, reasoned refusals, agent tooling and an optional Desktop panel.

## Install

```sh
opencode plugin add github:atostivint/opencode-model-presets
```

Or add `github:atostivint/opencode-model-presets` to `plugins` in your global `opencode.json(c)`.

Configure presets in `~/.config/opencode/model-presets.json`. An example is included in this README below.

## Scopes

- `/preset NOM` and `/preset off` target the **current conversation**. The override lives in `session.metadata.modelPresets`, survives compaction and does not affect other sessions.
- `/preset project NOM` and `/preset project off` target the **project** (file `[projet]/.opencode/model-preset.json`).
- `/preset inherit` removes the session override so the conversation inherits the project again.
- `/preset` lists presets: `*` = active here, `P` = active in the project.
- Without a file or override, the global `defaultPreset` applies.

Several presets can be active at once. Allowed models and precepts are the union of the active presets. An explicit `model` passed to `subagent`, `task` or `team_spawn` is refused by an `execute.before` hook before the child session or teammate is created.

Any session created without a model — for example from the Desktop UI — is switched to the active preset's `default` on `session.created`, and a session created with a model outside the preset is switched back as well. Nothing is posted into the session, so there is no synthetic-message noise across the several OpenCode processes that can load the plugin.

## Example global config

```json
{
  "defaultPreset": "gratuit",
  "presets": {
    "gratuit": {
      "default": "opencode-go/hy4-flash-free",
      "allow": ["opencode-go/hy4-flash-free", "opencode-go/deepseek-v4.1-flash"],
      "instructions": ["Do not send personal data to models used for training."],
      "denyReason": "Ask the user to activate another preset with /preset."
    },
    "pro": {
      "default": "opencode-go/gemini-4-argon",
      "allow": ["opencode-go/gemini-4-argon"],
      "instructions": ["Professional models only when the user activates this preset."]
    }
  }
}
```

## Agent and Desktop

- Agent tool: `model_select` with `presets` | `list` | `current` | `set`.
- Desktop: command palette **Model presets**, then a side panel with a Conversation/Project selector, one switch per preset, add/remove models and edit precepts. The GUI part is for OpenCode Desktop (Electron), not Rune.

## Build and tests

```sh
bun install
bunx vite build
node --test
```

The GUI bundle `dist/gui-experimental.cjs` is committed so the plugin works without a build step.

## License

MIT