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

Entries in `allow` can be wildcards: `*` matches zero or more characters, `?` exactly one. `opencode/*-free` and `opencode-go/*-free` therefore cover every current and future free model (all free ids end in `-free`) without listing them one by one. `*` alone matches every model, so use it deliberately.

Any session created without a model — for example from the Desktop UI — is switched to the active preset's `default` on `session.created`, and a session created with a model outside the preset is switched back as well. Nothing is posted into the session, so there is no synthetic-message noise across the several OpenCode processes that can load the plugin.

## Example global config

```json
{
  "defaultPreset": "gratuit",
  "presets": {
    "gratuit": {
      "default": "opencode-go/hy4-flash-free",
      "allow": ["opencode/*-free", "opencode-go/*-free"],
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

- Agent tools: `model_select` with `presets` | `list` | `current` | `set`, and `preset_request` to ask the user to approve a temporary preset activation (OpenCode permission prompt, like a dangerous command).
- Desktop: command palette **Model presets**, then a side panel with a Conversation/Project selector, one switch per preset, add/remove models and edit precepts. This Electron panel is separate from the Rune UI below.

## Interface native dans Rune

Le dossier `rune-plugin/` contient un plugin Rune natif (Psychoscript CommonJS, primitives `@opencode/ui`). Copie son contenu dans `%APPDATA%\rune-opencode\plugins\model-presets\` (ou `<data>/plugins/model-presets/` ailleurs), puis redémarre Rune et accepte l'activation du plugin au premier lancement.

L'interface se compose de deux endroits :
- une **pilule au-dessus du composeur** qui affiche les presets actifs ; un clic ouvre un **popover** avec un interrupteur Conversation et Projet par preset ;
- une **page Réglages › Plugins › Model presets** pour la configuration : modèles autorisés, préceptes, héritage du projet et désactivation. La commande de palette **Presets de modèles** ouvre cette page.

La page propose un sélecteur des **projets ouverts** : choisir un autre projet permet d'activer ses presets et d'y travailler. Les presets peuvent être définis à trois niveaux : **global** (`~/.config/opencode/model-presets.json`), **projet** (`<projet>/.opencode/model-presets.json`) et **conversation** (définitions temporaires dans les métadonnées de la session). Le formulaire « Nouveau preset » crée le preset dans la portée choisie ; les définitions locales et temporaires s'ajoutent aux presets globaux, avec priorité à la plus spécifique.

Le plugin appelle directement le RPC `elekt.model-presets` du plugin serveur (`POST /api/rpc/elekt.model-presets/<méthode>`) : aucun serveur web ni navigateur.

Les presets livrés : `gratuit` (modèles free), `opencode` (défaut : HY4 Flash et DeepSeek 4.1 Flash payants sur OpenCodeGo), `local` (BC-250), `mistral` (quatre modèles ACP : DeepSeek 4.1 Flash, Mistral Large, GLM 5.3 et GLM 5.3 Flash), `pro-opencode` (deepseek-v4-pro, kimi-k3.1-pro, mimo-v2.6-pro, glm-5.3-flash) et `pro-mistral` (mistral-large-4-0 et zai-glm-5-3 via ACP).

Les presets Pro s'activent temporairement avec une durée en minutes (5 par défaut) depuis la page de réglages, avec `/preset temp NOM [minutes]`, ou via l'outil agent `preset_request` qui crée une demande d'approbation native (action `preset.activate`). À l'expiration, l'agent déjà lancé peut terminer ; aucun nouvel agent ni délégation ne peut utiliser ces modèles.

Chaque demande porte explicitement le nom du preset concerné et la mention « approbation temporaire » : l'accord ne vaut que pour la session courante et expire après la durée choisie.

La carte de demande utilise la même file de permissions natives pour tous les clients :
- en ligne de commande, l'invite de permission d'OpenCode s'affiche ; `/preset requests` liste les demandes, `/preset approve [id]` accepte et `/preset refuse [id]` refuse (premier id ou préfixe correspondant si aucun id n'est donné) ;
- dans Rune, une carte « Demandes en attente » avec les boutons Approuver / Refuser apparaît dans le popover de la pilule et dans la page de réglages ; elle se rafraîchit automatiquement.

## Build and tests

```sh
bun install
bunx vite build
node --test
```

The GUI bundle `dist/gui-experimental.cjs` is committed so the plugin works without a build step.

## License

MIT