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
        },
        required: ["enabled", "active", "source", "projectActive", "presets"],
        additionalProperties: false,
      },
    },
    activate: { input: toggleInput, output: { type: "object", additionalProperties: false } },
    deactivate: { input: toggleInput, output: { type: "object", additionalProperties: false } },
    inherit: { input: dirSession, output: { type: "object", additionalProperties: false } },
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