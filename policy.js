import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const GLOBAL_FILE =
  process.env.OPENCODE_MODEL_PRESETS_FILE ||
  join(homedir(), ".config", "opencode", "model-presets.json")

export const PROJECT_REL = join(".opencode", "model-preset.json")
export const PROJECT_PRESETS_REL = join(".opencode", "model-presets.json")

export function readJson(file) {
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return null
  }
}

export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8")
  return file
}

export function loadGlobal(file = GLOBAL_FILE) {
  const data = readJson(file) || {}
  const presets = data.presets && typeof data.presets === "object" ? data.presets : {}
  return {
    presets,
    defaultPreset: data.defaultPreset || Object.keys(presets)[0] || null,
  }
}

export function saveGlobal(data, file = GLOBAL_FILE) {
  return writeJson(file, data)
}

export function loadProject(directory) {
  return readJson(join(directory, PROJECT_REL)) || {}
}

export function saveProject(directory, data) {
  return writeJson(join(directory, PROJECT_REL), data)
}

export function presetInstructions(preset) {
  if (!preset) return []
  const raw = preset.instructions
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === "string") return [raw]
  return []
}

export function listPresets(global = loadGlobal()) {
  return Object.entries(global.presets).map(([name, preset]) => ({
    name,
    description: preset.description || "",
    instructions: presetInstructions(preset),
    allow: Array.isArray(preset.allow) ? preset.allow : [],
    default: preset.default || null,
    denyReason: preset.denyReason || "",
  }))
}

function unique(values) {
  return [...new Set(values.filter(Boolean))]
}

export function activeNames(project, global) {
  if (project.enabled === false) return []
  let names
  if (Array.isArray(project.presets)) {
    names = project.presets
  } else if (project.preset) {
    names = [project.preset]
  } else {
    names = global.defaultPreset ? [global.defaultPreset] : []
  }
  return unique(names).filter((name) => !!global.presets[name])
}

export function definitionsFor(directory, global = loadGlobal(), sessionMeta = null) {
  const project = readJson(join(directory, PROJECT_PRESETS_REL))
  const local = project && project.presets && typeof project.presets === "object" ? project.presets : {}
  const temporary = sessionMeta && sessionMeta.definitions && typeof sessionMeta.definitions === "object"
    ? sessionMeta.definitions
    : {}
  return { ...global.presets, ...local, ...temporary }
}

function scopedGlobal(directory, global = loadGlobal(), sessionMeta = null) {
  return { ...global, presets: definitionsFor(directory, global, sessionMeta) }
}

export function listPresetsFor(directory, global = loadGlobal(), sessionMeta = null) {
  const sourceOf = (name) =>
    sessionMeta && sessionMeta.definitions && sessionMeta.definitions[name]
      ? "session"
      : readJson(join(directory, PROJECT_PRESETS_REL))?.presets?.[name]
        ? "project"
        : "global"
  return listPresets(scopedGlobal(directory, global, sessionMeta)).map((preset) => ({
    ...preset,
    scope: sourceOf(preset.name),
  }))
}

export const PRESET_PERMISSION_ACTION = "preset.activate"

// Native OpenCode permission requests are the single source of truth for
// preset-request cards, so the CLI prompt and the Rune card cannot diverge.
export function pendingCards(requests = []) {
  return (Array.isArray(requests) ? requests : [])
    .filter((request) => request && request.action === PRESET_PERMISSION_ACTION)
    .map((request) => {
      const meta = request.metadata || {}
      const minutes = Number(meta.minutes)
      return {
        id: String(request.id || ""),
        preset: String(meta.preset || (Array.isArray(request.resources) ? request.resources[0] : "") || ""),
        minutes: minutes > 0 ? minutes : 5,
        requested: Number(meta.requestedAt) || Date.now(),
      }
    })
    .filter((card) => card.id)
}

export function isExpired(meta, now = Date.now()) {
  return !!(meta && typeof meta.expiresAt === "number" && now >= meta.expiresAt)
}

export function policyFor(directory, global = loadGlobal(), sessionMeta = null) {
  const base = loadProject(directory)
  const expired = isExpired(sessionMeta)
  const override = sessionMeta && typeof sessionMeta === "object" && !expired ? sessionMeta : null
  const project = override ? { ...base, ...override } : base
  const effective = scopedGlobal(directory, global, sessionMeta)
  const names = activeNames(project, effective)
  const presets = names.map((name) => effective.presets[name])
  return {
    names,
    name: names[0] || null,
    presets,
    enabled: names.length > 0,
    project,
    directory,
    source: override ? "session" : base.preset || base.presets ? "project" : "default",
    projectNames: activeNames(base, effective),
    expiresAt: expired ? null : sessionMeta?.expiresAt ?? null,
  }
}

export function sessionOverride(session) {
  return session && session.metadata && session.metadata.modelPresets
    ? session.metadata.modelPresets
    : null
}

export function withSessionOverride(metadata, value) {
  const next = { ...(metadata || {}) }
  if (value === null) delete next.modelPresets
  else next.modelPresets = { ...(next.modelPresets || {}), ...value }
  return next
}

// `*` matches zero or more characters, `?` exactly one (same as OpenCode
// permission patterns). A pattern without a wildcard is an exact model id.
export function matchModel(pattern, model) {
  const raw = String(pattern || "").trim()
  const value = String(model || "").trim()
  if (!raw || !value) return false
  if (!/[*?]/.test(raw)) return raw === value
  const source = raw
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  return new RegExp("^" + source + "$", "i").test(value)
}

export function isValidModelPattern(text) {
  const raw = String(text || "").trim()
  if (raw === "*") return true
  const slash = raw.indexOf("/")
  return slash > 0 && slash < raw.length - 1 && !raw.slice(slash + 1).includes("/")
}

export function isModelAllowed(policy, model) {
  return allowedModels(policy).some((pattern) => matchModel(pattern, model))
}

export function allowedModels(policy) {
  return unique(policy.presets.flatMap((preset) => (Array.isArray(preset.allow) ? preset.allow : [])))
}

export function activeInstructions(policy) {
  return unique(policy.presets.flatMap((preset) => presetInstructions(preset)))
}

// First preset default that is actually in the union of allowed models.
// Used when a session arrives without a model, or with a disallowed one.
export function defaultModelRef(policy) {
  const allowed = allowedModels(policy)
  for (const preset of policy.presets) {
    if (!preset.default || !allowed.some((pattern) => matchModel(pattern, preset.default))) continue
    const ref = parseModel(preset.default)
    if (ref) return ref
  }
  return null
}

export function writeActive(directory, names, global = loadGlobal()) {
  const valid = unique(names).filter((name) => !!global.presets[name])
  const project = loadProject(directory)
  saveProject(directory, { presets: valid, enabled: true, reason: project.reason || "" })
  return policyFor(directory, global)
}

export function activatePreset(directory, name, global = loadGlobal()) {
  if (!global.presets[name]) {
    throw new Error("Preset inconnu : " + name + ". Disponibles : " + Object.keys(global.presets).join(", "))
  }
  return writeActive(directory, [...activeNames(loadProject(directory), global), name], global)
}

export function togglePreset(directory, name, global = loadGlobal()) {
  if (!global.presets[name]) {
    throw new Error("Preset inconnu : " + name + ". Disponibles : " + Object.keys(global.presets).join(", "))
  }
  const current = activeNames(loadProject(directory), global)
  const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name]
  return writeActive(directory, next, global)
}

export function deactivatePreset(directory, name, global = loadGlobal()) {
  const project = loadProject(directory)
  if (name) {
    return writeActive(
      directory,
      activeNames(project, global).filter((n) => n !== name),
      global
    )
  }
  saveProject(directory, { ...project, enabled: false })
  return policyFor(directory, global)
}

export function setProjectReason(directory, reason) {
  saveProject(directory, { ...loadProject(directory), reason: String(reason || "") })
}

export function parseModel(text) {
  const raw = String(text || "").trim()
  const slash = raw.indexOf("/")
  if (slash <= 0 || slash === raw.length - 1) return null
  return { providerID: raw.slice(0, slash), id: raw.slice(slash + 1) }
}

export function fullModel(ref) {
  return ref ? ref.providerID + "/" + ref.id : null
}

export function explicitModelRef(input) {
  if (!input || typeof input !== "object") return null
  const value = input.model
  if (typeof value === "string") {
    return parseModel(value) ? value.trim() : null
  }
  if (value && typeof value === "object") {
    const ref = fullModel({ providerID: value.providerID, id: value.id })
    return ref && parseModel(ref) ? ref : null
  }
  return null
}

export function assertModelAllowed(policy, model) {
  if (!model || !policy.enabled) return
  if (!isModelAllowed(policy, model)) {
    throw new Error(refusalMessage(policy, model))
  }
}

export function refusalMessage(policy, model) {
  const reasons = unique(policy.presets.map((preset) => preset.denyReason).filter(Boolean))
  const reason = reasons.length ? reasons.join(" | ") : "les presets actifs n'autorisent pas ce modèle."
  const extra = policy.project?.reason ? " " + policy.project.reason : ""
  return (
    "Refusé par la politique des presets actifs (" + policy.names.join(", ") + ") : " +
    model + " n'est pas autorisé. " + reason + extra
  )
}

export function addPresetModel(name, model, global = loadGlobal(), file = GLOBAL_FILE) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  if (!isValidModelPattern(model)) throw new Error("Modèle ou motif invalide, attendu provider/model ou * : " + model)
  preset.allow = Array.isArray(preset.allow) ? preset.allow : []
  if (!preset.allow.includes(model)) preset.allow.push(model)
  saveGlobal(global, file)
  return preset.allow
}

export function removePresetModel(name, model, global = loadGlobal(), file = GLOBAL_FILE) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  preset.allow = Array.isArray(preset.allow) ? preset.allow.filter((m) => m !== model) : []
  saveGlobal(global, file)
  return preset.allow
}

export function setPresetInstructions(name, text, global = loadGlobal(), file = GLOBAL_FILE) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  preset.instructions = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  saveGlobal(global, file)
  return preset.instructions
}

export function instructionText(policy) {
  if (!policy.enabled) {
    return "Aucun preset de modèles actif pour cette conversation : aucune restriction."
  }
  const lines = [
    "Politique de modèles (plugin opencode-model-presets, portée " + policy.source + ").",
    "Presets actifs : " + policy.names.join(", ") + ".",
  ]
  const precepts = activeInstructions(policy)
  if (precepts.length) {
    lines.push("Préceptes des presets actifs :")
    for (const precept of precepts) lines.push("- " + precept)
  }
  const models = allowedModels(policy)
  lines.push("Modèles autorisés : " + (models.length ? models.join(", ") : "(aucun)") + ".")
  if (models.some((model) => /[*?]/.test(model))) {
    lines.push("Les motifs avec * ou ? sont des jokers : tous les modèles correspondants sont autorisés, y compris les nouveaux.")
  }
  if (policy.expiresAt) {
    lines.push(
      "Activation temporaire jusqu'au " + new Date(policy.expiresAt).toISOString() +
      " : l'agent en cours peut finir, aucun nouvel agent avec ces modèles après expiration."
    )
  }
  lines.push("Utilise l'outil model_select pour lister les presets ou changer de modèle.")
  if (policy.project?.reason) lines.push("Note : " + policy.project.reason)
  return lines.join("\n")
}
export function createPresetAt(scope, name, options = {}, context = {}) {
  const key = String(name || "").trim()
  if (!key) throw new Error("Nom de preset invalide.")
  const preset = {
    description: String(options.description || ""),
    default: String(options.default || ""),
    allow: Array.isArray(options.allow) ? unique(options.allow) : [],
    instructions: Array.isArray(options.instructions) ? options.instructions.map(String) : [],
  }
  if (scope === "global") {
    const global = context.global || loadGlobal()
    if (global.presets[key]) throw new Error("Preset déjà existant : " + key)
    global.presets[key] = preset
    saveGlobal(global, context.globalFile || GLOBAL_FILE)
    return { scope, name: key }
  }
  if (scope === "project") {
    const file = join(context.directory, PROJECT_PRESETS_REL)
    const data = readJson(file) || {}
    const presets = data.presets && typeof data.presets === "object" ? data.presets : {}
    if (presets[key]) throw new Error("Preset déjà existant dans ce projet : " + key)
    presets[key] = preset
    writeJson(file, { ...data, presets })
    return { scope, name: key }
  }
  if (scope === "session") {
    const definitions = { ...(context.sessionMeta && context.sessionMeta.definitions ? context.sessionMeta.definitions : {}) }
    if (definitions[key]) throw new Error("Preset déjà existant dans cette conversation : " + key)
    definitions[key] = preset
    return { scope, name: key, definitions }
  }
  throw new Error("Portée inconnue : " + scope)
}
