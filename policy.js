import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const GLOBAL_FILE =
  process.env.OPENCODE_MODEL_PRESETS_FILE ||
  join(homedir(), ".config", "opencode", "model-presets.json")

export const PROJECT_REL = join(".opencode", "model-preset.json")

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

export function policyFor(directory, global = loadGlobal(), sessionMeta = null) {
  const base = loadProject(directory)
  const override = sessionMeta && typeof sessionMeta === "object" ? sessionMeta : null
  const project = override ? { ...base, ...override } : base
  const names = activeNames(project, global)
  const presets = names.map((name) => global.presets[name])
  return {
    names,
    name: names[0] || null,
    presets,
    enabled: names.length > 0,
    project,
    directory,
    source: override ? "session" : base.preset || base.presets ? "project" : "default",
    projectNames: activeNames(base, global),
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
  else next.modelPresets = value
  return next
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
    if (!preset.default || !allowed.includes(preset.default)) continue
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
  if (!allowedModels(policy).includes(model)) {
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

export function addPresetModel(name, model, global = loadGlobal()) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  if (!parseModel(model)) throw new Error("Modèle invalide, attendu provider/model : " + model)
  preset.allow = Array.isArray(preset.allow) ? preset.allow : []
  if (!preset.allow.includes(model)) preset.allow.push(model)
  saveGlobal(global)
  return preset.allow
}

export function removePresetModel(name, model, global = loadGlobal()) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  preset.allow = Array.isArray(preset.allow) ? preset.allow.filter((m) => m !== model) : []
  saveGlobal(global)
  return preset.allow
}

export function setPresetInstructions(name, text, global = loadGlobal()) {
  const preset = global.presets[name]
  if (!preset) throw new Error("Preset inconnu : " + name)
  preset.instructions = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
  saveGlobal(global)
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
  lines.push("Utilise l'outil model_select pour lister les presets ou changer de modèle.")
  if (policy.project?.reason) lines.push("Note : " + policy.project.reason)
  return lines.join("\n")
}