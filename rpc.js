import { Rpc } from "@opencode/plugin/rpc"

const dirSession = {
  type: "object",
  properties: { directory: { type: "string" }, sessionID: { type: "string" } },
  required: ["directory"],
  additionalProperties: false,
}

const toggleInput = {
  type: "object",
  properties: {
    directory: { type: "string" },
    sessionID: { type: "string" },
    scope: { type: "string", enum: ["session", "project"] },
    name: { type: "string" },
  },
  required: ["directory"],
  additionalProperties: false,
}

export const Presets = Rpc.define({
  id: "elekt.model-presets",
  methods: {
    list: {
      input: dirSession,
      output: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          active: { type: "array", items: { type: "string" } },
          source: { type: "string" },
          projectActive: { type: "array", items: { type: "string" } },
          presets: { type: "array", items: { type: "object" } },
          expiresAt: { type: "number" },
        },
        required: ["enabled", "active", "source", "projectActive", "presets"],
        additionalProperties: false,
      },
    },
    activate: { input: toggleInput, output: { type: "object", additionalProperties: false } },
    deactivate: { input: toggleInput, output: { type: "object", additionalProperties: false } },
    inherit: { input: dirSession, output: { type: "object", additionalProperties: false } },
    activateTemporary: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          name: { type: "string" },
          minutes: { type: "number" },
        },
        required: ["sessionID", "name"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { expiresAt: { type: "number" } },
        additionalProperties: false,
      },
    },
    pendingRequests: {
      input: {
        type: "object",
        properties: { sessionID: { type: "string" } },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          requests: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                preset: { type: "string" },
                minutes: { type: "number" },
                requested: { type: "number" },
              },
              required: ["id", "preset", "minutes", "requested"],
              additionalProperties: false,
            },
          },
        },
        required: ["requests"],
        additionalProperties: false,
      },
    },
    replyRequest: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          requestID: { type: "string" },
          decision: { type: "string", enum: ["once", "reject"] },
        },
        required: ["sessionID", "requestID", "decision"],
        additionalProperties: false,
      },
      output: { type: "object", additionalProperties: false },
    },
    addModel: {
      input: {
        type: "object",
        properties: { name: { type: "string" }, model: { type: "string" } },
        required: ["name", "model"],
        additionalProperties: false,
      },
      output: { type: "object", additionalProperties: false },
    },
    removeModel: {
      input: {
        type: "object",
        properties: { name: { type: "string" }, model: { type: "string" } },
        required: ["name", "model"],
        additionalProperties: false,
      },
      output: { type: "object", additionalProperties: false },
    },
    createPreset: {
      input: {
        type: "object",
        properties: {
          name: { type: "string" },
          scope: { type: "string", enum: ["global", "project", "session"] },
          directory: { type: "string" },
          sessionID: { type: "string" },
          description: { type: "string" },
          default: { type: "string" },
          allow: { type: "array", items: { type: "string" } },
          instructions: { type: "array", items: { type: "string" } },
        },
        required: ["name"],
        additionalProperties: false,
      },
      output: { type: "object", additionalProperties: false },
    },
    setInstructions: {
      input: {
        type: "object",
        properties: { name: { type: "string" }, text: { type: "string" } },
        required: ["name", "text"],
        additionalProperties: false,
      },
      output: { type: "object", additionalProperties: false },
    },
  },
  events: {},
})