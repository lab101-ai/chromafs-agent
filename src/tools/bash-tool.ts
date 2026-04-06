import type Anthropic from "@anthropic-ai/sdk";

export const BASH_TOOL: Anthropic.Tool = {
  name: "bash",
  description:
    "Execute a bash command in the virtual documentation filesystem. " +
    "Use ls, cat, search, grep, find, and other UNIX commands to explore ContextQA docs. " +
    "The filesystem is read-only.",
  input_schema: {
    type: "object" as const,
    properties: {
      command: {
        type: "string",
        description: "The bash command to execute",
      },
    },
    required: ["command"],
  },
};
