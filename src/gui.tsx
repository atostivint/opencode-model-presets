import { Command, Panel, Plugin } from "@opencode/plugin/gui"
import { createSignal, For, onMount } from "solid-js"
import { Presets } from "../rpc.js"

export default Plugin.define({
  i18n: {
    en: { "cmd.open": "Model presets", "panel.title": "Presets", "panel.none": "None" },
    fr: { "cmd.open": "Presets de modèles", "panel.title": "Presets", "panel.none": "Aucun" },
  },

  setup(ctx) {
    ctx.add(Command, () => ({
      id: "open",
      title: ctx.t("cmd.open"),
      section: "model",
      run: () => {
        const session = ctx.sessions.current()
        if (session) ctx.layout.toggle(ctx.id + ":presets", session)
      },
    }))

    const tab = {
      id: "presets",
      get title() {
        return ctx.t("panel.title")
      },
      closable: "compact",
      fallback: true,
    }

    ctx.add(Panel, {
      id: "presets",
      region: "side",
      width: "narrow",
      list: (input) => (input.open.includes("presets") ? [tab] : []),
      render: (props) => <PresetsView ctx={ctx} directory={props.session.directory} sessionID={props.session.id} />,
    })
  },
})

function PresetsView(props) {
  const [scope, setScope] = createSignal("session")
  const [state, setState] = createSignal({ enabled: false, active: [], source: "default", projectActive: [], presets: [] })
  const [model, setModel] = createSignal("")
  const [draft, setDraft] = createSignal({})
  const rpc = () => props.ctx.client.rpc(Presets)

  const refresh = async () => {
    try {
      const input = { directory: props.directory }
      if (scope() === "session") input.sessionID = props.sessionID
      setState(await rpc().list(input))
    } catch {
      // server not ready yet
    }
  }

  onMount(refresh)

  const isActive = (name) => state().active.includes(name)
  const switchScope = async (value) => {
    setScope(value)
    await refresh()
  }
  const toggle = async (name) => {
    const input = { directory: props.directory, scope: scope(), name }
    if (scope() === "session") input.sessionID = props.sessionID
    if (isActive(name)) await rpc().deactivate(input)
    else await rpc().activate(input)
    await refresh()
  }
  const deactivateAll = async () => {
    const input = { directory: props.directory, scope: scope() }
    if (scope() === "session") input.sessionID = props.sessionID
    await rpc().deactivate(input)
    await refresh()
  }
  const inherit = async () => {
    await rpc().inherit({ directory: props.directory, sessionID: props.sessionID })
    await refresh()
  }
  const addModel = async (name) => {
    const value = model().trim()
    if (!value) return
    await rpc().addModel({ name, model: value })
    setModel("")
    await refresh()
  }
  const removeModel = async (name, value) => {
    await rpc().removeModel({ name, model: value })
    await refresh()
  }
  const saveInstructions = async (name) => {
    await rpc().setInstructions({ name, text: draft()[name] ?? "" })
    await refresh()
  }

  return (
    <div class="model-presets">
      <div>
        <strong>Portee : </strong>
        <button disabled={scope() === "session"} onClick={() => switchScope("session")}>Conversation</button>
        <button disabled={scope() === "project"} onClick={() => switchScope("project")}>Projet</button>
      </div>
      <div>
        <strong>Presets actifs : {state().active.length ? state().active.join(", ") : props.ctx.t("panel.none")}</strong>
        <button disabled={!state().active.length} onClick={deactivateAll}>Tout desactiver</button>
        <button disabled={scope() !== "session"} onClick={inherit}>Heriter du projet</button>
      </div>
      <small>Source effective : {state().source} ; projet : {state().projectActive.join(", ") || "aucun"}</small>
      <For each={state().presets}>
        {(preset) => (
          <section>
            <h3>{preset.name}</h3>
            <p>{preset.description}</p>
            <button onClick={() => toggle(preset.name)}>{isActive(preset.name) ? "Desactiver" : "Activer"}</button>
            <ul>
              <For each={preset.instructions}>{(line) => <li>{line}</li>}</For>
            </ul>
            <div>
              <For each={preset.allow}>
                {(value) => (
                  <span>
                    {value}{" "}
                    <button onClick={() => removeModel(preset.name, value)} title="Retirer">x</button>
                  </span>
                )}
              </For>
            </div>
            <div>
              <input
                placeholder="provider/model"
                value={model()}
                onInput={(event) => setModel(event.currentTarget.value)}
              />
              <button onClick={() => addModel(preset.name)}>Ajouter</button>
            </div>
            <textarea
              placeholder="Preceptes, un par ligne"
              value={draft()[preset.name] ?? preset.instructions.join(String.fromCharCode(10))}
              onInput={(event) => setDraft({ ...draft(), [preset.name]: event.currentTarget.value })}
            />
            <button onClick={() => saveInstructions(preset.name)}>Enregistrer les preceptes</button>
          </section>
        )}
      </For>
    </div>
  )
}