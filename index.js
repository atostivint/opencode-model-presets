import { Presets } from "./rpc.js"
import { enforceCreatedSessionModel } from "./enforce.js"
import {
  activeInstructions,
  addPresetModel,
  allowedModels,
  assertModelAllowed,
  createPresetAt,
  definitionsFor,
  listPresetsFor,
  explicitModelRef,
  fullModel,
  instructionText,
  listPresets,
  loadGlobal,
  loadProject,
  parseModel,
  pendingCards,
  policyFor,
  PRESET_PERMISSION_ACTION,
  refusalMessage,
  removePresetModel,
  saveProject,
  sessionOverride,
  setPresetInstructions,
  withSessionOverride,
  writeActive,
} from "./policy.js"

export default {
  id: "elekt.model-presets",

  async setup(ctx) {
    const registrations = []

    const sessionFor = async (sessionID) => {
      try {
        return await ctx.session.get({ sessionID })
      } catch {
        return null
      }
    }

    const directoryOf = (session) => session?.location?.directory || ctx.location.directory

    const policyForSession = async (sessionID) => {
      const session = await sessionFor(sessionID)
      return policyFor(directoryOf(session), loadGlobal(), sessionOverride(session))
    }

    // A session created from the UI (or any caller that omits a model) arrives
    // with model = null. The runtime then silently uses the app's current
    // model, which is how GLM-5.4 / MINIMAX-M4 got used outside every preset.
    if (ctx.event?.subscribe) {
      const controller = new AbortController()
      const handled = new Set()
      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
            if (event.type !== "session.created") continue
            const payload = event.properties ?? event.data ?? event
            const sessionID = payload?.sessionID || payload?.properties?.sessionID ||
              payload?.data?.sessionID || payload?.session?.id || payload?.id
            if (typeof sessionID !== "string" || handled.has(sessionID)) continue
            // Mark before awaiting: the same event is sometimes delivered
            // several times in a row, and a second pass would spam the session
            // with synthetic notes.
            handled.add(sessionID)
            try {
              await enforceCreatedSessionModel({
                payload,
                getSession: sessionFor,
                policyForSession,
                switchModel: (input) => ctx.session.switchModel(input),
                // No synthetic note: several OpenCode processes load this
                // plugin and each would post the same message to the session.
                notify: async () => {},
              })
            } catch (error) {
              console.error("[model-presets] session.created enforcement failed", error)
            }
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            console.error("[model-presets] event subscription failed", error)
          }
        }
      })()
      registrations.push({ dispose: () => controller.abort() })
    }

    const setSessionActive = async (sessionID, names, enabled) => {
      const session = await sessionFor(sessionID)
      const value = { presets: names, enabled }
      await ctx.session.update({
        sessionID,
        metadata: withSessionOverride(session?.metadata, value),
      })
      return policyFor(directoryOf(session), loadGlobal(), value)
    }

    const clearSessionOverride = async (sessionID) => {
      const session = await sessionFor(sessionID)
      const definitions = sessionOverride(session)?.definitions
      await ctx.session.update({
        sessionID,
        metadata: withSessionOverride(session?.metadata, definitions ? { definitions } : null),
      })
      return policyFor(directoryOf(session), loadGlobal(), null)
    }

    const setTemporary = async (sessionID, name, minutes) => {
      const session = await sessionFor(sessionID)
      const directory = directoryOf(session)
      const global = loadGlobal()
      const meta = sessionOverride(session)
      const definitions = definitionsFor(directory, global, meta)
      if (!definitions[name]) throw new Error("Preset inconnu : " + name)
      const merged = { ...global, presets: definitions }
      const current = policyFor(directory, merged, meta).names
      const duration = Number(minutes) > 0 ? Number(minutes) : 5
      const expiresAt = Date.now() + duration * 60000
      const names = [...new Set([...current, name])]
      await ctx.session.update({
        sessionID,
        metadata: withSessionOverride(session?.metadata, { presets: names, enabled: true, expiresAt }),
      })
      return expiresAt
    }

    const requestsFor = async (sessionID) => {
      if (!sessionID) return []
      const result = await ctx.permission.list({ sessionID })
      const requests = Array.isArray(result)
        ? result
        : Array.isArray(result && result.data)
          ? result.data
          : []
      return pendingCards(requests)
    }

    const replyRequest = async (sessionID, requestID, decision) => {
      if (!sessionID || !requestID) throw new Error("Demande introuvable.")
      await ctx.permission.reply({
        sessionID,
        requestID,
        decision: decision === "reject" ? "reject" : "once",
      })
    }

    const setProjectActive = (directory, names, enabled, global = loadGlobal()) => {
      if (enabled) return writeActive(directory, names, global)
      saveProject(directory, { ...loadProject(directory), enabled: false })
      return policyFor(directory, global)
    }

    const unique = (values) => [...new Set(values.filter(Boolean))]
    registrations.push(
      await ctx.rpc.register(Presets, {
        list: async (input) => {
          const session = input.sessionID ? await sessionFor(input.sessionID) : null
          const directory = input.directory || directoryOf(session)
          const global = loadGlobal()
          const merged = { ...global, presets: definitionsFor(directory, global, sessionOverride(session)) }
          const base = policyFor(directory, merged, null)
          const effective = policyFor(directory, merged, sessionOverride(session))
          const result = {
            enabled: effective.enabled,
            active: effective.names,
            source: effective.source,
            projectActive: base.names,
            presets: listPresetsFor(directory, global, sessionOverride(session)),
          }
          if (effective.expiresAt) result.expiresAt = effective.expiresAt
          return result
        },
        activateTemporary: async (input) => {
          const expiresAt = await setTemporary(input.sessionID, input.name, input.minutes)
          return { expiresAt }
        },
        pendingRequests: async (input) => ({ requests: await requestsFor(input.sessionID) }),
        replyRequest: async (input) => {
          await replyRequest(input.sessionID, input.requestID, input.decision)
          return {}
        },
        createPreset: async (input) => {
          const global = loadGlobal()
          const session = input.sessionID ? await sessionFor(input.sessionID) : null
          const directory = input.directory || directoryOf(session)
          const result = createPresetAt(input.scope || "global", input.name, input, {
            directory,
            global,
            sessionMeta: sessionOverride(session),
          })
          if (result.scope === "session") {
            await ctx.session.update({
              sessionID: input.sessionID,
              metadata: withSessionOverride(session?.metadata, { definitions: result.definitions }),
            })
          }
          return {}
        },
        activate: async (input) => {
          const global = loadGlobal()
          const scope = input.scope || (input.sessionID ? "session" : "project")
          const session = scope === "session" ? await sessionFor(input.sessionID) : null
          const directory = input.directory || directoryOf(session)
          const definitions = definitionsFor(directory, global, sessionOverride(session))
          if (!definitions[input.name]) throw new Error("Preset inconnu : " + input.name)
          const merged = { ...global, presets: definitions }
          const current = policyFor(directory, merged, sessionOverride(session)).names
          const next = unique([...current, input.name])
          if (scope === "session") await setSessionActive(input.sessionID, next, true)
          else setProjectActive(directory, next, true, merged)
          return {}
        },
        deactivate: async (input) => {
          const global = loadGlobal()
          const scope = input.scope || (input.sessionID ? "session" : "project")
          const session = scope === "session" ? await sessionFor(input.sessionID) : null
          const directory = input.directory || directoryOf(session)
          const definitions = definitionsFor(directory, global, sessionOverride(session))
          const merged = { ...global, presets: definitions }
          if (!input.name) {
            if (scope === "session") await setSessionActive(input.sessionID, [], false)
            else setProjectActive(directory, [], false, merged)
            return {}
          }
          if (!definitions[input.name]) throw new Error("Preset inconnu : " + input.name)
          const current = policyFor(directory, merged, sessionOverride(session)).names
          const next = current.filter((name) => name !== input.name)
          if (scope === "session") await setSessionActive(input.sessionID, next, next.length > 0)
          else setProjectActive(directory, next, next.length > 0, merged)
          return {}
        },
        inherit: async (input) => {
          await clearSessionOverride(input.sessionID)
          return {}
        },
        addModel: async (input) => {
          addPresetModel(input.name, input.model)
          return {}
        },
        removeModel: async (input) => {
          removePresetModel(input.name, input.model)
          return {}
        },
        setInstructions: async (input) => {
          setPresetInstructions(input.name, input.text)
          return {}
        },
      })
    )

    registrations.push(
      await ctx.tool.hook("execute.before", async (event) => {
        const tool = String(event.tool || "")
        const isDelegation =
          tool === "subagent" ||
          tool === "task" ||
          tool === "team_spawn" ||
          tool.endsWith("_team_spawn")
        if (!isDelegation) return
        const wanted = explicitModelRef(event.input)
        if (!wanted) return
        assertModelAllowed(await policyForSession(event.sessionID), wanted)
      })
    )
    registrations.push(
      await ctx.tool.transform((editor) => {
        editor.add({
          name: "model_select",
          description:
            "List model presets and their instructions, inspect the active set for this conversation, or switch " +
            "the session model. Several presets can be active at once. The user toggles presets with /preset.",
          input: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["presets", "list", "current", "set"] },
              model: { type: "string", description: "provider/model, required for action=set" },
            },
            required: ["action"],
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const policy = await policyForSession(context.sessionID)

            if (input.action === "presets") {
              const session = await sessionFor(context.sessionID)
              return {
                content: JSON.stringify({
                  active: policy.names,
                  scope: policy.source,
                  projectActive: policy.projectNames,
                  enabled: policy.enabled,
                  presets: listPresetsFor(policy.directory, loadGlobal(), sessionOverride(session)),
                }),
              }
            }

            if (input.action === "list") {
              if (!policy.enabled) {
                return { content: "Aucun preset actif pour cette conversation : aucune restriction de modèle." }
              }
              return {
                content: JSON.stringify({
                  scope: policy.source,
                  active: policy.names,
                  allowed: allowedModels(policy),
                  instructions: activeInstructions(policy),
                }),
              }
            }

            const session = await sessionFor(context.sessionID)
            const current = fullModel(session?.model)

            if (input.action === "current") {
              return {
                content: JSON.stringify({
                  scope: policy.source,
                  active: policy.names,
                  enabled: policy.enabled,
                  current,
                  allowed: policy.enabled ? allowedModels(policy) : [],
                }),
              }
            }

            if (input.action === "set") {
              const ref = parseModel(input.model)
              if (!ref) {
                throw new Error("Fournis un modèle au format provider/model, par exemple opencode-go/hy4-flash-free.")
              }
              const wanted = fullModel(ref)
              assertModelAllowed(policy, wanted)
              await ctx.session.switchModel({ sessionID: context.sessionID, model: ref })
              return { content: "Modèle changé : " + wanted + ". Presets actifs : " + policy.names.join(", ") }
            }

            throw new Error("action doit être presets, list, current ou set.")
          },
        })
      })
    )
    registrations.push(
      await ctx.tool.transform((editor) => {
        editor.add({
          name: "preset_request",
          description:
            "Ask the user for a temporary approval to activate a named model preset, like a dangerous command. " +
            "The approval applies only to the current session and expires after the requested number of minutes; " +
            "the current agent may finish, but no new agent or delegation may use the preset afterwards.",
          input: {
            type: "object",
            properties: {
              preset: { type: "string", description: "Preset à activer temporairement" },
              minutes: { type: "number", description: "Durée en minutes (5 par défaut)" },
            },
            required: ["preset"],
            additionalProperties: false,
          },
          options: { codemode: true },
          execute: async (input, context) => {
            const session = await sessionFor(context.sessionID)
            const directory = directoryOf(session)
            const definitions = definitionsFor(directory, loadGlobal(), sessionOverride(session))
            if (!definitions[input.preset]) throw new Error("Preset inconnu : " + input.preset)
            const minutes = Number(input.minutes) > 0 ? Number(input.minutes) : 5
            await ctx.permission.assert({
              sessionID: context.sessionID,
              action: PRESET_PERMISSION_ACTION,
              resources: [input.preset],
              save: [input.preset],
              source:
                context.messageID && context.id
                  ? { type: "tool", messageID: context.messageID, id: context.id }
                  : undefined,
              metadata: {
                preset: input.preset,
                minutes,
                requestedAt: Date.now(),
                reason:
                  "Approbation temporaire pour le preset " + input.preset + " (" + minutes + " min) : " +
                  "l'agent en cours peut terminer, aucun nouvel agent avec ces modeles apres expiration.",
              },
            })
            const expiresAt = await setTemporary(context.sessionID, input.preset, minutes)
            return {
              content:
                "Approbation temporaire accordée pour le preset " + input.preset + " jusqu'au " +
                new Date(expiresAt).toISOString() + ". L'agent en cours peut finir ; aucun nouvel agent " +
                "n'utilisera ce preset après expiration.",
            }
          },
        })
      })
    )
    registrations.push(
      await ctx.command.transform((editor) => {
        editor.add({
          name: "preset",
          description:
            "Conversation : /preset NOM, /preset off, /preset inherit, /preset temp NOM [minutes]. " +
            "Demandes : /preset requests, /preset approve [id], /preset refuse [id]. " +
            "Projet : /preset project NOM, /preset project off. /preset pour lister.",
          execute: async ({ sessionID, prompt }) => {
            const global = loadGlobal()
            const session = await sessionFor(sessionID)
            const directory = directoryOf(session)
            const definitions = definitionsFor(directory, global, sessionOverride(session))
            const merged = { ...global, presets: definitions }
            const words = String(prompt.text || "").trim().split(" ").filter(Boolean)

            let scope = "session"
            let rest = words
            if (words[0] === "project" || words[0] === "session") {
              scope = words[0]
              rest = words.slice(1)
            }
            const name = rest[0]
            const nl = String.fromCharCode(10)

            if (words[0] === "requests" || words[0] === "request") {
              const cards = await requestsFor(sessionID)
              const lines = cards.length
                ? cards.map((card) => card.id + "  " + card.preset + "  " + card.minutes + " min  (approbation temporaire pour ce preset)")
                : ["(aucune demande en attente)"]
              await ctx.session.synthetic({
                sessionID,
                text: "Demandes de preset en attente :" + nl + lines.join(nl) + nl +
                  "/preset approve [id] ou /preset refuse [id].",
              })
              return
            }

            if (words[0] === "approve" || words[0] === "refuse" || words[0] === "reject") {
              const cards = await requestsFor(sessionID)
              const wanted = rest[1]
              const card = wanted ? cards.find((c) => c.id === wanted || c.id.startsWith(wanted)) : cards[0]
              if (!card) throw new Error("Aucune demande en attente" + (wanted ? " pour " + wanted : "") + ".")
              await replyRequest(sessionID, card.id, words[0] === "approve" ? "once" : "reject")
              await ctx.session.synthetic({
                sessionID,
                text:
                  (words[0] === "approve"
                    ? "Approbation temporaire accordée pour le preset " + card.preset + " (" + card.minutes + " min)."
                    : "Approbation temporaire refusée pour le preset " + card.preset + "."),
              })
              return
            }

            if (words[0] === "temp") {
              const target = words[1]
              if (!target) throw new Error("Usage : /preset temp NOM [minutes]")
              const minutes = Number(words[2]) > 0 ? Number(words[2]) : 5
              const expiresAt = await setTemporary(sessionID, target, minutes)
              await ctx.session.instructions.entry.put({
                sessionID,
                key: "model-policy",
                value: instructionText(await policyForSession(sessionID)),
              })
              await ctx.session.synthetic({
                sessionID,
                text:
                  "Preset " + target + " activé jusqu'au " + new Date(expiresAt).toISOString() +
                  ". L'agent en cours peut finir ; aucun nouvel agent avec ces modèles après expiration.",
              })
              return
            }

            if (!name || name === "?" || name === "list") {
              const effective = policyFor(directory, merged, sessionOverride(session))
              const base = policyFor(directory, merged, null)
              const lines = listPresetsFor(directory, global, sessionOverride(session)).map((preset) => {
                const mark = effective.names.includes(preset.name) ? "*" : " "
                const projectMark = base.names.includes(preset.name) ? "P" : " "
                const precepts = preset.instructions.length ? " -- " + preset.instructions.join(" | ") : ""
                return mark + projectMark + " " + preset.name + " : " + (preset.description || "") + precepts
              })
              await ctx.session.synthetic({
                sessionID,
                text:
                  "Presets (etoile = actif ici, P = actif dans le projet) :" + nl +
                  lines.join(nl) + nl +
                  "Portee courante : " + effective.source + ".",
              })
              return
            }

            let policy
            let text
            if (scope === "session" && (name === "inherit" || name === "reset")) {
              policy = await clearSessionOverride(sessionID)
              text = "Override de session supprime : cette conversation herite du projet."
            } else if (name === "off" || name === "disable" || name === "none") {
              policy =
                scope === "session"
                  ? await setSessionActive(sessionID, [], false)
                  : setProjectActive(directory, [], false)
              text = "Tous les presets sont desactives (" + scope + ")."
            } else {
              if (!definitions[name]) {
                throw new Error("Preset inconnu : " + name + ". Disponibles : " + Object.keys(definitions).join(", "))
              }
              const current =
                scope === "session"
                  ? policyFor(directory, merged, sessionOverride(session)).names
                  : policyFor(directory, merged, null).names
              const next = current.includes(name)
                ? current.filter((n) => n !== name)
                : unique([...current, name])
              policy =
                scope === "session"
                  ? await setSessionActive(sessionID, next, next.length > 0)
                  : setProjectActive(directory, next, next.length > 0, merged)
              text =
                "Presets actifs (" + scope + ") : " + (policy.names.join(", ") || "(aucun)") + ". " +
                "Modeles autorises : " + (allowedModels(policy).join(", ") || "(aucun)") + "."
            }

            await ctx.session.instructions.entry.put({
              sessionID,
              key: "model-policy",
              value: instructionText(policy),
            })
            await ctx.session.synthetic({ sessionID, text })
          },
        })
      })
    )
    registrations.push(
      await ctx.session.hook("context", async (event) => {
        event.system.push({ type: "text", text: instructionText(await policyForSession(event.sessionID)) })
      })
    )

    return () => registrations.map((registration) => registration.dispose())
  },
}