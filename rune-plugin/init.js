// Rune native UI for opencode-model-presets:
// a composer pill with a popover for quick switching, and a Settings page for configuration.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC_ID = "elekt.model-presets";

const TITLE = Object.freeze({ size: 13, weight: "semibold", color: "text-strong" });
const LABEL = Object.freeze({ size: 12, color: "text-weak" });
const SMALL = Object.freeze({ size: 11, color: "text-weaker" });
const NAME = Object.freeze({ size: 13, weight: "semibold", color: "text-chrome" });
const DESC = Object.freeze({ size: 12, color: "text-weak", wrap: true });
const MONO = Object.freeze({ size: 12, mono: true, color: "text-base", wrap: true });
const CARD = Object.freeze({ fill: "surface-1", border: "border-weak", radius: 6, pad: 10, gap: 6 });
const CARD_ON = Object.freeze({ fill: "surface-selected", border: "accent", radius: 6, pad: 10, gap: 6 });
const ROW = Object.freeze({ gap: 8, align: "center" });

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n");
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const Composer = ctx.GetService("Composer");
  const Layout = ctx.GetService("Layout");
  const Toast = ctx.GetService("Toast");
  const Models = ctx.GetService("Models");

  const changed = ctx.CreateSignal();
  const modelEditor = ctx.CreateEditor();
  const preceptEditor = ctx.CreateEditor();
  const newPresetName = ctx.CreateEditor();
  const newPresetDesc = ctx.CreateEditor();
  const durationEditor = ctx.CreateEditor("5");
  const state = {
    directory: "",
    sessionID: "",
    scope: "session",
    defScope: "global",
    pinned: false,
    data: null,
    loading: false,
    busy: false,
    error: "",
    selected: null,
    expiresAt: null,
    requests: [],
  };
  let editorFor = null;

  function say(key) {
    return I18n.T("mp." + key);
  }

  function formatTime(ms) {
    const date = new Date(ms);
    const two = (value) => ("0" + value).slice(-2);
    return two(date.getHours()) + ":" + two(date.getMinutes()) + ":" + two(date.getSeconds());
  }

  function version() {
    return (
      changed.Version() + ":" + state.sessionID + ":" + state.directory + ":" +
      modelEditor.Version() + ":" + preceptEditor.Version() + ":" +
      newPresetName.Version() + ":" + newPresetDesc.Version() + ":" + durationEditor.Version() +
      ":" + (state.requests || []).map((request) => request.id + ":" + request.preset).join(",")
    );
  }

  async function call(method, input) {
    const payload = input || {};
    try {
      // The plain endpoint is present on every host. Rune's RpcAsync helper
      // reports "unavailable" on some builds even when the endpoint works.
      let res = await Server.RequestAsync("POST", "/api/rpc/" + RPC_ID + "/" + method, { input: payload });
      if (!res.ok && res.error && res.error.indexOf("unavailable") >= 0 && typeof Server.RpcAsync === "function") {
        res = await Server.RpcAsync(RPC_ID, method, payload);
      }
      const json = res && res.json;
      let output = json;
      if (json !== null && typeof json === "object") {
        if (json.output !== undefined) output = json.output;
        else if (json.data !== null && typeof json.data === "object" && json.data.output !== undefined) {
          output = json.data.output;
        }
      }
      const error =
        res && res.ok ? "" : res && res.error ? res.error : output && output.message ? output.message : "";
      return { ok: !!(res && res.ok), output: output || null, error: String(error) };
    } catch (error) {
      return { ok: false, output: null, error: String((error && error.message) || error) };
    }
  }

  async function nativeRequest(method, path, body) {
    try {
      const res = await Server.RequestAsync(method, path, body);
      const json = res && res.json;
      const data = json && json.data !== undefined ? json.data : json;
      const error = res && res.ok ? "" : res && res.error ? res.error : json && json.message ? json.message : "";
      return { ok: !!(res && res.ok), data, error: String(error) };
    } catch (error) {
      return { ok: false, data: null, error: String((error && error.message) || error) };
    }
  }

  function pendingFromNative(requests) {
    return (Array.isArray(requests) ? requests : [])
      .filter((request) => request && request.action === "preset.activate")
      .map((request) => {
        const meta = request.metadata || {};
        const minutes = Number(meta.minutes);
        return {
          id: String(request.id || ""),
          preset: String(meta.preset || (Array.isArray(request.resources) ? request.resources[0] : "") || ""),
          minutes: minutes > 0 ? minutes : 5,
          requested: Number(meta.requestedAt) || 0,
        };
      })
      .filter((card) => card.id);
  }

  function ensure(props) {
    if (state.pinned) return;
    const routed = Sessions.Routed();
    const sessionID = (props && props.sessionId) || (routed && routed.id) || "";
    const directory = (props && props.directory) || (routed && routed.directory) || Composer.Directory() || "";
    if (sessionID === state.sessionID && directory === state.directory) return;
    state.sessionID = sessionID;
    state.directory = directory;
    state.data = null;
    state.selected = null;
    editorFor = null;
    changed.Fire();
    task.defer(() => task.spawn(load));
  }

  function preset(name) {
    if (!state.data || !Array.isArray(state.data.presets)) return null;
    return state.data.presets.find((row) => row.name === name) || null;
  }

  function syncEditors() {
    const row = preset(state.selected);
    if (!row) return;
    if (editorFor !== row.name) {
      const text = Array.isArray(row.instructions) ? row.instructions.join("\n") : "";
      if (preceptEditor.Text() !== text) preceptEditor.SetText(text);
      modelEditor.SetText("");
      editorFor = row.name;
    }
  }

  async function load() {
    const input = { directory: state.directory };
    if (state.sessionID) input.sessionID = state.sessionID;
    state.loading = true;
    state.error = "";
    changed.Fire();
    const result = await call("list", input);
    state.loading = false;
    if (!result.ok || !result.output) {
      state.error = result.error || say("error");
      changed.Fire();
      return;
    }
    state.data = result.output;
    state.expiresAt = typeof state.data.expiresAt === "number" ? state.data.expiresAt : null;
    const names = Array.isArray(state.data.presets) ? state.data.presets.map((row) => row.name) : [];
    if (!names.includes(state.selected)) {
      state.selected = names.length ? names[0] : null;
      editorFor = null;
    }
    syncEditors();
    changed.Fire();
    void loadPending();
  }

  async function act(method, input, successKey) {
    state.busy = true;
    changed.Fire();
    const result = await call(method, input);
    state.busy = false;
    changed.Fire();
    if (!result.ok) {
      Toast.Error(say("error"), result.error);
      return;
    }
    if (successKey) Toast.Success(say(successKey));
    await load();
  }

  function toggle(name, scope, on) {
    const input = { directory: state.directory, scope, name };
    if (scope === "session") input.sessionID = state.sessionID;
    act(on ? "activate" : "deactivate", input, null);
  }

  function activeNames() {
    if (!state.data) return [];
    return state.scope === "session" ? state.data.active || [] : state.data.projectActive || [];
  }

  function addModel(name) {
    const model = modelEditor.Text().trim();
    if (model !== "*" && model.indexOf("/") < 0) {
      Toast.Error(say("invalidModel"));
      return;
    }
    act("addModel", { name, model }, "saved").then(() => modelEditor.SetText(""));
  }

  function savePrecepts(name) {
    act("setInstructions", { name, text: preceptEditor.Text() }, "saved");
  }

  function openSettings() {
    Layout.OpenSettings("presets");
  }

  function projectOptions() {
    const dirs = [];
    for (const session of Sessions.Open()) {
      if (session.directory && dirs.indexOf(session.directory) < 0) dirs.push(session.directory);
    }
    for (const session of Sessions.List({ server: "*" })) {
      if (session.directory && dirs.indexOf(session.directory) < 0) dirs.push(session.directory);
    }
    if (state.directory && dirs.indexOf(state.directory) < 0) dirs.push(state.directory);
    return dirs.slice(0, 40).map((directory) => ({
      value: directory,
      label: directory.split(String.fromCharCode(92)).join("/").split("/").filter(Boolean).pop() || directory,
    }));
  }

  function selectProject(directory) {
    const sessions = Sessions.List({ server: "*", directory }) || [];
    state.pinned = true;
    state.directory = directory;
    state.sessionID = sessions.length ? sessions[0].id : "";
    state.data = null;
    state.selected = null;
    editorFor = null;
    changed.Fire();
    task.defer(() => task.spawn(load));
  }

  function availableModels() {
    try {
      return Models.List() || [];
    } catch {
      return [];
    }
  }

  function createPreset() {
    const name = newPresetName.Text().trim();
    if (!name) {
      Toast.Error(say("invalidName"));
      return;
    }
    act(
      "createPreset",
      {
        name,
        scope: state.defScope,
        directory: state.directory,
        sessionID: state.sessionID,
        description: newPresetDesc.Text(),
      },
      "saved"
    ).then(() => {
      newPresetName.SetText("");
      newPresetDesc.SetText("");
    });
  }

  function activateTemporary(name) {
    const minutes = Number(durationEditor.Text()) > 0 ? Number(durationEditor.Text()) : 5;
    act("activateTemporary", { name, sessionID: state.sessionID, minutes }, "temporaryActivated");
  }

  async function loadPending() {
    if (!state.sessionID) return;
    // Read the native permission queue directly: this is the same server and
    // session that shows the CLI/TUI prompt, so both UIs stay in sync.
    const result = await nativeRequest("GET", "/api/session/" + encodeURIComponent(state.sessionID) + "/permission");
    if (!result.ok) return;
    const requests = pendingFromNative(result.data);
    state.requests = requests;
    changed.Fire();
  }

  function replyRequest(requestID, decision, successKey) {
    if (!state.sessionID) return;
    const path =
      "/api/session/" + encodeURIComponent(state.sessionID) +
      "/permission/" + encodeURIComponent(requestID) + "/reply";
    nativeRequest("POST", path, { decision: decision }).then((result) => {
      if (!result.ok) Toast.Error(say("error"), result.error);
      else if (successKey) Toast.Success(say(successKey));
      loadPending();
    });
  }

  Sessions.RoutedChanged.Connect(() => {
    const routed = Sessions.Routed();
    if (routed && routed.id && routed.id !== state.sessionID) {
      ensure({ sessionId: routed.id, directory: routed.directory });
    }
  });

  if (typeof setInterval === "function") {
    const timer = setInterval(() => void loadPending(), 3000);
    if (typeof timer.unref === "function") timer.unref();
    if (typeof ctx.OnCleanup === "function") ctx.OnCleanup(() => clearInterval(timer));
  }

  ctx.AddCommand({
    id: "settings",
    title: say("command"),
    description: say("commandDescription"),
    group: say("group"),
    order: 520,
    run: () => {
      openSettings();
      return null;
    },
  });

  ctx.AddComposerPill({
    id: "presets",
    order: 500,
    show: (props) => {
      ensure(props);
      const data = state.data;
      const names = data ? (data.active && data.active.length ? data.active : data.projectActive || []) : [];
      return {
        label: data ? (names.length ? names.join(", ") : say("none")) : say("title"),
        title: say("title"),
        tone: names.length ? "accent" : undefined,
      };
    },
    renderMenu: (view, props) => {
      ensure(props);
      return view.Memo("pill", version(), () => renderPopover(view));
    },
  });

  ctx.AddSettingsPage({
    id: "presets",
    title: say("title"),
    description: say("commandDescription"),
    render: (view) => {
      ensure({});
      return view.Memo("settings", version(), () => renderSettings(view));
    },
  });

  function renderPending(view) {
    const rows = [
      ui.row(ROW, [
        ui.text(say("requestsTitle"), TITLE),
        ui.button({
          text: say("refresh"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => {
            loadPending();
            load();
          }),
        }),
      ]),
    ];
    const requests = state.requests || [];
    if (!requests.length) rows.push(ui.text(say("noRequests"), SMALL));
    else {
      for (const request of requests) {
        rows.push(
          ui.col(CARD, [
            ui.text(request.preset + " — " + request.minutes + " " + say("minutes"), NAME),
            ui.text(say("temporaryNote").replace("{preset}", request.preset), DESC),
            ui.text("#" + String(request.id).slice(0, 12), SMALL),
            ui.row(ROW, [
              ui.button({
                text: say("approve"),
                size: "small",
                variant: "primary",
                disabled: state.busy,
                onPress: view.Handler(() => replyRequest(request.id, "once", "approved")),
              }),
              ui.button({
                text: say("refuse"),
                size: "small",
                variant: "ghost",
                disabled: state.busy,
                onPress: view.Handler(() => replyRequest(request.id, "reject", "refused")),
              }),
            ]),
          ])
        );
      }
    }
    return ui.col({ w: "full", gap: 6 }, rows);
  }

  function renderPopover(view) {
    const rows = [ui.text(say("title"), TITLE), renderPending(view)];
    if (state.error) rows.push(ui.text(state.error, { size: 12, color: "status-danger", wrap: true }));
    if (!state.data) rows.push(ui.text(say("loading"), LABEL));
    else {
      for (const row of state.data.presets || []) {
        rows.push(
          ui.row({ gap: 8, align: "center" }, [
            ui.text(row.name, { grow: 1, size: 13, color: "text-chrome" }),
            ui.text(say("convShort"), SMALL),
            ui.switch({
              checked: (state.data.active || []).indexOf(row.name) >= 0,
              disabled: state.busy,
              onChange: view.Handler((event) => toggle(row.name, "session", event.checked === true)),
            }),
            ui.text(say("projectShort"), SMALL),
            ui.switch({
              checked: (state.data.projectActive || []).indexOf(row.name) >= 0,
              disabled: state.busy,
              onChange: view.Handler((event) => toggle(row.name, "project", event.checked === true)),
            }),
          ])
        );
      }
      rows.push(
        ui.button({
          text: say("openSettings"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(openSettings),
        })
      );
    }
    return ui.col({ w: "full", gap: 8, pad: 10 }, rows);
  }

  function renderSettings(view) {
    const active = activeNames();
    const summary = state.scope === "session" ? state.data && state.data.active : state.data && state.data.projectActive;
    const rows = [
      renderPending(view),
      ui.select({
        value: state.directory,
        placeholder: say("project"),
        options: projectOptions(),
        onChange: view.Handler((event) => selectProject(event.value)),
      }),
      ui.button({
        text: say("currentProject"),
        size: "small",
        variant: "ghost",
        onPress: view.Handler(() => {
          state.pinned = false;
          ensure({});
        }),
      }),
      ui.row(ROW, [
        ui.button({
          text: say("session"),
          size: "small",
          variant: state.scope === "session" ? "primary" : "ghost",
          onPress: view.Handler(() => {
            if (state.scope !== "session") {
              state.scope = "session";
              changed.Fire();
            }
          }),
        }),
        ui.button({
          text: say("project"),
          size: "small",
          variant: state.scope === "project" ? "primary" : "ghost",
          onPress: view.Handler(() => {
            if (state.scope !== "project") {
              state.scope = "project";
              changed.Fire();
            }
          }),
        }),
      ]),
      ui.text(say("active") + ": " + (summary && summary.length ? summary.join(", ") : say("none")), {
        size: 12,
        color: "text-weak",
        wrap: true,
      }),
      ui.row(ROW, [
        ui.text(say("minutes"), LABEL),
        ui.field({
          editor: durationEditor,
          placeholder: say("minutesPlaceholder"),
          size: "small",
        }),
      ]),
    ];
    if (state.expiresAt && state.expiresAt > Date.now()) {
      rows.push(
        ui.text(
          say("expiresAt") + ": " + formatTime(state.expiresAt),
          { size: 12, color: "text-interactive" }
        )
      );
    }
    if (state.data && state.data.source) rows.push(ui.text(say("source") + ": " + state.data.source, SMALL));
    if (state.error) rows.push(ui.text(state.error, { size: 12, color: "status-danger", wrap: true }));
    if (!state.data || state.loading) rows.push(ui.text(say("loading"), LABEL));

    if (state.data) {
      for (const row of state.data.presets || []) {
        const on = active.indexOf(row.name) >= 0;
        const selected = state.selected === row.name;
        const card = [
          ui.row({ gap: 8, align: "center" }, [
            ui.text(row.name, { grow: 1, size: 13, weight: "semibold", color: "text-chrome" }),
            ui.badge({
              text: (row.allow || []).length + " " + say("models") + " · " + say(row.scope || "global"),
            }),
            ui.switch({
              checked: on,
              disabled: state.busy,
              onChange: view.Handler((event) => toggle(row.name, state.scope, event.checked === true)),
            }),
          ]),
        ];
        if (row.description) card.push(ui.text(row.description, DESC));
        card.push(
          ui.row(ROW, [
            ui.button({
              text: selected ? say("close") : say("edit"),
              size: "small",
              variant: "ghost",
              onPress: view.Handler(() => {
                state.selected = selected ? null : row.name;
                editorFor = null;
                syncEditors();
                changed.Fire();
              }),
            }),
            ui.button({
              text: say("activateTemporary"),
              size: "small",
              variant: "outline",
              disabled: state.busy || !state.sessionID,
              onPress: view.Handler(() => activateTemporary(row.name)),
            }),
          ])
        );
        if (selected) {
          card.push(ui.text(say("models") + " — " + row.name, LABEL));
          card.push(ui.text(say("modelsHint"), SMALL));
          for (const model of row.allow || []) {
            card.push(
              ui.row({ gap: 8, justify: "between", align: "center" }, [
                ui.text(model, MONO),
                ui.button({
                  text: "×",
                  size: "small",
                  variant: "ghost",
                  label: say("remove") + " " + model,
                  disabled: state.busy,
                  onPress: view.Handler(() => act("removeModel", { name: row.name, model }, "saved")),
                }),
              ])
            );
          }
          card.push(
            ui.row(ROW, [
              ui.field({
                editor: modelEditor,
                placeholder: say("modelPlaceholder"),
                size: "small",
                onSubmit: view.Handler(() => addModel(row.name)),
              }),
              ui.button({ text: say("add"), size: "small", onPress: view.Handler(() => addModel(row.name)) }),
            ])
          );
          card.push(
            ui.select({
              value: "",
              placeholder: say("selectModel"),
              options: availableModels().map((model) => {
                const ref = model.providerId + "/" + model.modelId;
                return { value: ref, label: model.name || ref };
              }),
              onChange: view.Handler((event) => {
                modelEditor.SetText(event.value);
                addModel(row.name);
              }),
            })
          );
          card.push(ui.text(say("precepts") + " — " + row.name, LABEL));
          card.push(ui.field({ editor: preceptEditor, multiline: true, placeholder: say("preceptPlaceholder") }));
          card.push(
            ui.button({
              text: say("save"),
              size: "small",
              variant: "primary",
              disabled: state.busy,
              onPress: view.Handler(() => savePrecepts(row.name)),
            })
          );
        }
        rows.push(ui.col(selected ? CARD_ON : CARD, card.filter(Boolean)));
      }

      rows.push(
        ui.row(ROW, [
          ui.button({
            text: say("disableAll"),
            size: "small",
            variant: "danger",
            disabled: state.busy || !active.length,
            onPress: view.Handler(() =>
              act("deactivate", { directory: state.directory, scope: state.scope, sessionID: state.sessionID }, "saved")
            ),
          }),
          ui.button({
            text: say("inherit"),
            size: "small",
            variant: "ghost",
            disabled: state.busy || state.scope !== "session",
            onPress: view.Handler(() => act("inherit", { directory: state.directory, sessionID: state.sessionID }, "saved")),
          }),
        ])
      );
    }

    rows.push(ui.text(say("newPreset"), TITLE));
    rows.push(
      ui.row(ROW, [
        ui.button({
          text: say("global"),
          size: "small",
          variant: state.defScope === "global" ? "primary" : "ghost",
          onPress: view.Handler(() => {
            state.defScope = "global";
            changed.Fire();
          }),
        }),
        ui.button({
          text: say("project"),
          size: "small",
          variant: state.defScope === "project" ? "primary" : "ghost",
          onPress: view.Handler(() => {
            state.defScope = "project";
            changed.Fire();
          }),
        }),
        ui.button({
          text: say("session"),
          size: "small",
          variant: state.defScope === "session" ? "primary" : "ghost",
          onPress: view.Handler(() => {
            state.defScope = "session";
            changed.Fire();
          }),
        }),
      ])
    );
    rows.push(ui.field({ editor: newPresetName, placeholder: say("newPresetName"), size: "small" }));
    rows.push(ui.field({ editor: newPresetDesc, placeholder: say("newPresetDesc"), size: "small" }));
    rows.push(
      ui.button({
        text: say("createPreset"),
        size: "small",
        variant: "primary",
        disabled: state.busy,
        onPress: view.Handler(createPreset),
      })
    );

    return ui.col({ w: "full", h: "full", gap: 10, pad: 8, scrollY: true }, rows.filter(Boolean));
  }
});
