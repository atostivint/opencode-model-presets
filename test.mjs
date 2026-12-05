import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  activatePreset,
  activeInstructions,
  addPresetModel,
  allowedModels,
  defaultModelRef,
  assertModelAllowed,
  deactivatePreset,
  createPresetAt,
  definitionsFor,
  listPresetsFor,
  isExpired,
  isModelAllowed,
  isValidModelPattern,
  matchModel,
  explicitModelRef,
  fullModel,
  instructionText,
  listPresets,
  loadGlobal,
  parseModel,
  pendingCards,
  policyFor,
  PRESET_PERMISSION_ACTION,
  refusalMessage,
  togglePreset,
} from "./policy.js"

const global = {
  defaultPreset: "gratuit",
  presets: {
    gratuit: {
      default: "opencode-go/hy4-flash-free",
      allow: ["opencode-go/hy4-flash-free"],
      instructions: ["Preset gratuit uniquement."],
      denyReason: "Preset gratuit uniquement.",
    },
    pro: {
      allow: ["opencode-go/gemini-4-argon"],
      instructions: ["Preset pro."],
      denyReason: "Preset pro non actif.",
    },
  },
}

test("default active set when the project has no file", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  const policy = policyFor(dir, global)
  assert.deepEqual(policy.names, ["gratuit"])
  assert.deepEqual(allowedModels(policy), ["opencode-go/hy4-flash-free"])
})

test("several presets active at once union their models and instructions", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  activatePreset(dir, "pro", global)
  const policy = policyFor(dir, global)
  assert.deepEqual(policy.names, ["gratuit", "pro"])
  assert.deepEqual(allowedModels(policy), ["opencode-go/hy4-flash-free", "opencode-go/gemini-4-argon"])
  assert.deepEqual(activeInstructions(policy), ["Preset gratuit uniquement.", "Preset pro."])
})

test("toggle removes then re-adds a preset", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  togglePreset(dir, "pro", global)
  assert.deepEqual(policyFor(dir, global).names, ["gratuit", "pro"])
  togglePreset(dir, "pro", global)
  assert.deepEqual(policyFor(dir, global).names, ["gratuit"])
})

test("deactivate one preset keeps the others", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  activatePreset(dir, "pro", global)
  deactivatePreset(dir, "pro")
  assert.deepEqual(policyFor(dir, global).names, ["gratuit"])
})

test("deactivate all disables the policy", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  deactivatePreset(dir)
  const policy = policyFor(dir, global)
  assert.deepEqual(policy.names, [])
  assert.equal(policy.enabled, false)
  assert.match(instructionText(policy), /aucune restriction/)
})

test("legacy single preset file is still read", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  writeFileSync(join(dir, ".opencode", "model-preset.json"), JSON.stringify({ preset: "pro" }))
  assert.deepEqual(policyFor(dir, global).names, ["pro"])
})

test("unknown preset is rejected", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  assert.throws(() => activatePreset(dir, "nope", global), /Preset inconnu/)
})

test("model parsing keeps provider and multi-segment ids", () => {
  assert.deepEqual(parseModel("opencode-go/hy4-flash-free"), {
    providerID: "opencode-go",
    id: "hy4-flash-free",
  })
  assert.deepEqual(parseModel("custom/a/b"), { providerID: "custom", id: "a/b" })
  assert.equal(parseModel("hy4-flash-free"), null)
  assert.equal(fullModel({ providerID: "opencode-go", id: "hy4-flash-free" }), "opencode-go/hy4-flash-free")
})

test("refusal lists reasons of all active presets and project reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  activatePreset(dir, "pro", global)
  writeFileSync(
    join(dir, ".opencode", "model-preset.json"),
    JSON.stringify({ presets: ["gratuit", "pro"], reason: "Budget du mois épuisé." })
  )
  const msg = refusalMessage(policyFor(dir, global), "opencode/other")
  assert.match(msg, /Refusé/)
  assert.match(msg, /Preset gratuit uniquement/)
  assert.match(msg, /Preset pro non actif/)
  assert.match(msg, /Budget du mois épuisé/)
})

test("presets can be listed with instructions", () => {
  const list = listPresets(global)
  assert.equal(list.length, 2)
  assert.deepEqual(list[0].instructions, ["Preset gratuit uniquement."])
})

test("explicit delegation models are read as string or reference", () => {
  assert.equal(explicitModelRef({ model: "opencode-go/hy4-flash-free" }), "opencode-go/hy4-flash-free")
  assert.equal(
    explicitModelRef({ model: { providerID: "opencode-go", id: "hy4-flash-free" } }),
    "opencode-go/hy4-flash-free"
  )
  assert.equal(explicitModelRef({ agent: "worker" }), null)
})

test("explicit delegation model is refused when not allowed", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  const policy = policyFor(dir, global)
  assert.throws(
    () => assertModelAllowed(policy, "opencode-go/gemini-4-argon"),
    /Refusé par la politique des presets actifs/
  )
  assert.doesNotThrow(() => assertModelAllowed(policy, "opencode-go/hy4-flash-free"))
})

import { enforceCreatedSessionModel } from "./enforce.js"
import { withSessionOverride } from "./policy.js"

test("session metadata overrides the project preset", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  activatePreset(dir, "gratuit", global)
  const meta = { modelPresets: { presets: ["pro"], enabled: true } }
  const policy = policyFor(dir, global, meta.modelPresets)
  assert.deepEqual(policy.names, ["pro"])
  assert.equal(policy.source, "session")
  assert.deepEqual(policy.projectNames, ["gratuit"])
})

test("withSessionOverride can remove the override", () => {
  const before = { other: 1, modelPresets: { presets: ["pro"], enabled: true } }
  const after = withSessionOverride(before, null)
  assert.equal("modelPresets" in after, false)
  assert.equal(after.other, 1)
})

const enforcementPolicy = {
  enabled: true,
  names: ["gratuit"],
  presets: [
    {
      default: "opencode-go/hy4-flash-free",
      allow: ["opencode-go/hy4-flash-free", "opencode-go/deepseek-v4.1-flash"],
    },
  ],
}

function enforcementHarness({ session = { id: "ses_new", model: null }, policy = enforcementPolicy } = {}) {
  const switches = []
  const notes = []
  return {
    switches,
    notes,
    run: (payload) =>
      enforceCreatedSessionModel({
        payload,
        getSession: async () => session,
        policyForSession: async () => policy,
        switchModel: async (input) => switches.push(input),
        notify: async (input) => notes.push(input),
      }),
  }
}

test("defaultModelRef picks the first preset default inside allow", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  assert.deepEqual(defaultModelRef(policyFor(dir, global)), {
    providerID: "opencode-go",
    id: "hy4-flash-free",
  })
})

test("defaultModelRef ignores a default outside allow", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-"))
  const bad = {
    defaultPreset: "gratuit",
    presets: { gratuit: { default: "opencode-go/glm-5.4", allow: ["opencode-go/hy4-flash-free"] } },
  }
  assert.equal(defaultModelRef(policyFor(dir, bad)), null)
})

test("a session created without a model is switched to the preset default", async () => {
  const h = enforcementHarness()
  const result = await h.run({ sessionID: "ses_new" })
  assert.deepEqual(result, {
    changed: true,
    sessionID: "ses_new",
    model: "opencode-go/hy4-flash-free",
    previous: null,
  })
  assert.deepEqual(h.switches, [
    { sessionID: "ses_new", model: { providerID: "opencode-go", id: "hy4-flash-free" } },
  ])
  assert.match(h.notes[0].text, /sans modèle/)
})

test("a session created on a disallowed model is brought back under the preset", async () => {
  const h = enforcementHarness({ session: { id: "ses_new", model: { providerID: "opencode-go", id: "glm-5.4" } } })
  const result = await h.run({ sessionID: "ses_new" })
  assert.equal(result.changed, true)
  assert.equal(result.previous, "opencode-go/glm-5.4")
  assert.equal(h.switches.length, 1)
  assert.match(h.notes[0].text, /hors des presets actifs/)
})

test("an allowed model is left untouched", async () => {
  const h = enforcementHarness({
    session: { id: "ses_new", model: { providerID: "opencode-go", id: "deepseek-v4.1-flash" } },
  })
  const result = await h.run({ sessionID: "ses_new" })
  assert.deepEqual(result, {
    changed: false,
    reason: "allowed",
    sessionID: "ses_new",
    model: "opencode-go/deepseek-v4.1-flash",
  })
  assert.equal(h.switches.length, 0)
})

test("enforcement does nothing when no policy applies", async () => {
  const h = enforcementHarness({ policy: { ...enforcementPolicy, enabled: false } })
  const result = await h.run({ sessionID: "ses_new" })
  assert.equal(result.reason, "policy-disabled")
  assert.equal(h.switches.length, 0)
})

test("created-event payload is accepted from properties, data or the event itself", async () => {
  for (const payload of [
    { properties: { sessionID: "ses_new" } },
    { data: { sessionID: "ses_new" } },
    { sessionID: "ses_new" },
  ]) {
    const h = enforcementHarness()
    const result = await h.run(payload)
    assert.equal(result.sessionID, "ses_new")
    assert.equal(h.switches.length, 1)
  }
})
function presetFixture() {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-scopes-"))
  mkdirSync(join(dir, ".opencode"))
  const globalFile = join(dir, "global.json")
  writeFileSync(globalFile, JSON.stringify(global))
  return { dir, globalFile, loaded: loadGlobal(globalFile) }
}

test("project and session definitions join the global presets", () => {
  const { dir, loaded } = presetFixture()
  writeFileSync(
    join(dir, ".opencode", "model-presets.json"),
    JSON.stringify({ presets: { projet: { allow: ["bc250/projet"], instructions: ["Local au projet."] } } })
  )
  const meta = { definitions: { temporaire: { allow: ["opencode/temporaire"] } } }
  assert.deepEqual(Object.keys(definitionsFor(dir, loaded, meta)).sort(), ["gratuit", "pro", "projet", "temporaire"])
  const listed = listPresetsFor(dir, loaded, meta)
  assert.equal(listed.find((p) => p.name === "projet").scope, "project")
  assert.equal(listed.find((p) => p.name === "temporaire").scope, "session")
  writeFileSync(join(dir, ".opencode", "model-preset.json"), JSON.stringify({ presets: ["projet", "temporaire"] }))
  const policy = policyFor(dir, loaded, meta)
  assert.deepEqual(policy.names, ["projet", "temporaire"])
  assert.deepEqual(allowedModels(policy), ["bc250/projet", "opencode/temporaire"])
})

test("createPresetAt writes to the chosen scope", () => {
  const { dir, globalFile, loaded } = presetFixture()
  createPresetAt("global", "nouveau", { description: "Global" }, { global: loaded, globalFile })
  assert.ok(loadGlobal(globalFile).presets.nouveau)
  createPresetAt("project", "local", { description: "Projet" }, { directory: dir })
  const local = JSON.parse(readFileSync(join(dir, ".opencode", "model-presets.json"), "utf8"))
  assert.equal(local.presets.local.description, "Projet")
  const temporary = createPresetAt("session", "temp", {}, { sessionMeta: null })
  assert.equal(temporary.scope, "session")
  assert.ok(temporary.definitions.temp)
  assert.throws(() => createPresetAt("global", "nouveau", {}, { global: loaded, globalFile }), /déjà existant/)
})

test("temporary activation expires for new agents but not for the running one", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-expiry-"))
  const future = Date.now() + 60000
  const active = policyFor(dir, global, { presets: ["pro"], enabled: true, expiresAt: future })
  assert.deepEqual(active.names, ["pro"])
  assert.equal(active.expiresAt, future)
  assert.ok(!isExpired({ expiresAt: future }))

  const expired = policyFor(dir, global, { presets: ["pro"], enabled: true, expiresAt: Date.now() - 1000 })
  assert.deepEqual(expired.names, ["gratuit"])
  assert.equal(expired.expiresAt, null)
  assert.ok(isExpired({ expiresAt: Date.now() - 1000 }))
  assert.throws(() => assertModelAllowed(expired, "opencode-go/gemini-4-argon"), /Refusé par la politique/)
})

test("wildcard patterns allow new models without listing them", () => {
  const dir = mkdtempSync(join(tmpdir(), "model-presets-wildcard-"))
  const wild = {
    defaultPreset: "gratuit",
    presets: {
      gratuit: {
        default: "opencode/hy4-flash-free",
        allow: ["opencode/*-free", "opencode-go/*-free"],
      },
    },
  }
  const policy = policyFor(dir, wild)
  assert.ok(matchModel("opencode/*-free", "opencode/hy4-flash-free"))
  assert.ok(matchModel("opencode/*-free", "opencode/nouveau-modele-free"))
  assert.ok(matchModel("opencode-go/?-free", "opencode-go/x-free"))
  assert.ok(!matchModel("opencode/*-free", "opencode/deepseek-v4-pro"))
  assert.ok(!matchModel("opencode/*-free", "opencode-go/hy4-flash-free"))
  assert.ok(isModelAllowed(policy, "opencode/nouveau-modele-free"))
  assert.ok(isModelAllowed(policy, "opencode-go/iceman-contributor-free"))
  assert.ok(!isModelAllowed(policy, "opencode/deepseek-v4-pro"))
  assert.deepEqual(defaultModelRef(policy), { providerID: "opencode", id: "hy4-flash-free" })
  assert.doesNotThrow(() => assertModelAllowed(policy, "opencode/nouveau-modele-free"))
  assert.throws(() => assertModelAllowed(policy, "opencode/deepseek-v4-pro"), /Refusé par la politique/)
  assert.ok(instructionText(policy).includes("jokers"))
})

test("model patterns are validated and stored", () => {
  const { globalFile, loaded } = presetFixture()
  assert.ok(isValidModelPattern("opencode/*-free"))
  assert.ok(isValidModelPattern("*"))
  assert.ok(!isValidModelPattern("opencode"))
  assert.ok(!isValidModelPattern("opencode/"))
  const allow = addPresetModel("gratuit", "opencode/*-free", loaded, globalFile)
  assert.ok(allow.includes("opencode/*-free"))
  assert.deepEqual(loadGlobal(globalFile).presets.gratuit.allow, allow)
  assert.throws(() => addPresetModel("gratuit", "sans-slash", loaded, globalFile), /invalide/)
})

test("pending preset cards come from native permission requests", () => {
  const cards = pendingCards([
    {
      id: "perm-1",
      action: PRESET_PERMISSION_ACTION,
      resources: ["pro-mistral"],
      metadata: { preset: "pro-mistral", minutes: 12, requestedAt: 1000 },
    },
    { id: "perm-2", action: "shell", resources: ["git status"] },
    { id: "perm-3", action: PRESET_PERMISSION_ACTION, resources: ["pro-opencode"] },
  ])
  assert.deepEqual(cards, [
    { id: "perm-1", preset: "pro-mistral", minutes: 12, requested: 1000 },
    { id: "perm-3", preset: "pro-opencode", minutes: 5, requested: cards[1].requested },
  ])
  assert.ok(cards[1].requested > 0)
  assert.deepEqual(pendingCards(null), [])
})
