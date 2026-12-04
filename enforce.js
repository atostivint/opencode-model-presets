import {
  allowedModels,
  defaultModelRef,
  fullModel,
  refusalMessage,
} from "./policy.js"

function sessionIDFrom(payload) {
  if (!payload || typeof payload !== "object") return null
  const value =
    payload.sessionID ||
    payload.properties?.sessionID ||
    payload.data?.sessionID ||
    payload.session?.id ||
    payload.id
  return typeof value === "string" && value ? value : null
}

/**
 * Applied to a freshly created session. A session without a model lets the
 * runtime pick whatever is selected in the app (GLM-5.4 / MINIMAX-M4 were
 * picked that way), so put it back under the active preset policy.
 *
 * Pure enough to test without a running OpenCode server.
 */
export async function enforceCreatedSessionModel({
  payload,
  getSession,
  policyForSession,
  switchModel,
  notify = async () => {},
}) {
  const sessionID = sessionIDFrom(payload)
  if (!sessionID) return { changed: false, reason: "no-session-id" }

  const session = await getSession(sessionID)
  if (!session) return { changed: false, reason: "session-not-found", sessionID }

  const policy = await policyForSession(sessionID)
  if (!policy.enabled) return { changed: false, reason: "policy-disabled", sessionID }

  const ref = defaultModelRef(policy)
  if (!ref) return { changed: false, reason: "no-allowed-default", sessionID }

  const previous = fullModel(session.model)
  if (previous && allowedModels(policy).includes(previous)) {
    return { changed: false, reason: "allowed", sessionID, model: previous }
  }

  const model = fullModel(ref)
  await switchModel({ sessionID, model: ref })
  const text = previous
    ? "Modèle " + previous + " hors des presets actifs (" + policy.names.join(", ") +
      ") : session placée sur " + model + ". " + refusalMessage(policy, previous)
    : "Session créée sans modèle : " + model + " appliqué par les presets actifs (" +
      policy.names.join(", ") + ")."
  await notify({ sessionID, text })
  return { changed: true, sessionID, model, previous }
}
