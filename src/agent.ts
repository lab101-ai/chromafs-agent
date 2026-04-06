import Anthropic from "@anthropic-ai/sdk";
import { Bash, type BashExecResult } from "just-bash";
import type { ChromaFs } from "./lib/chroma-fs.js";
import type { FileTree } from "./lib/file-tree.js";
import type { ChromaService } from "./lib/chroma-client.js";
import type { AppConfig } from "./lib/config.js";
import { perf } from "./lib/perf.js";
import { SYSTEM_PROMPT } from "./prompts/index.js";
import { BASH_TOOL, createSearchCommand, createPrefetchCommand } from "./tools/index.js";

export interface AgentDeps {
  chromaFs: ChromaFs;
  chromaService: ChromaService;
  tree: FileTree;
  config: AppConfig;
}

export interface AgentEvent {
  type: "text" | "tool_call" | "tool_result" | "done" | "error";
  content: string;
  toolName?: string;
  costInfo?: {
    inputTokens: number;
    outputTokens: number;
    turns: number;
    elapsedMs: number;
  };
}

export function createAgent(deps: AgentDeps) {
  const { chromaFs, chromaService, tree, config } = deps;
  const { apiKey, baseUrl, model, maxTokens, maxTurns } = config.llm;

  const bash = new Bash({
    fs: chromaFs,
    cwd: "/",
    customCommands: [
      createSearchCommand(chromaService, chromaFs, tree),
      createPrefetchCommand(chromaService, chromaFs, tree),
    ],
  });

  const client = new Anthropic({ apiKey, baseURL: baseUrl });

  async function executeBashCommand(command: string): Promise<string> {
    const id = perf.start("bash.exec", "tool", command);
    let result: BashExecResult;
    try {
      result = await bash.exec(command);
    } catch (err: any) {
      perf.end(id);
      return `Error: ${err.message}`;
    }
    perf.end(id);

    const output = [result.stdout, result.stderr].filter(Boolean).join("\n");
    if (result.exitCode !== 0 && !output) {
      return `Command exited with code ${result.exitCode}`;
    }
    return output || "(no output)";
  }

  async function* runQuery(userPrompt: string): AsyncGenerator<AgentEvent> {
    perf.reset();
    const startTime = Date.now();
    const messages: Anthropic.MessageParam[] = [
      { role: "user", content: userPrompt },
    ];

    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let turns = 0;

    while (turns < maxTurns) {
      turns++;

      const llmId = perf.start(`llm.turn_${turns}`, "llm", `${totalInputTokens} tokens ctx`);

      let response: Anthropic.Message;
      try {
        const stream = client.messages.stream({
          model,
          max_tokens: maxTokens,
          system: SYSTEM_PROMPT,
          tools: [BASH_TOOL],
          messages,
        });

        stream.on("streamEvent", () => perf.markTTFT(llmId));
        response = await stream.finalMessage();
      } catch (err: any) {
        perf.end(llmId);
        yield { type: "error", content: `API error: ${err.message}` };
        return;
      }
      perf.end(llmId);

      totalInputTokens += response.usage.input_tokens;
      totalOutputTokens += response.usage.output_tokens;

      const toolUseBlocks: Anthropic.ToolUseBlock[] = [];
      for (const block of response.content) {
        if (block.type === "text") yield { type: "text", content: block.text };
        else if (block.type === "tool_use") toolUseBlocks.push(block);
      }

      if (response.stop_reason === "end_turn" || toolUseBlocks.length === 0) {
        yield {
          type: "done",
          content: "",
          costInfo: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens, turns, elapsedMs: Date.now() - startTime },
        };
        perf.summary();
        return;
      }

      messages.push({ role: "assistant", content: response.content });
      const toolResults: Anthropic.ToolResultBlockParam[] = [];

      for (const toolBlock of toolUseBlocks) {
        const input = toolBlock.input as { command: string };
        yield { type: "tool_call", content: input.command, toolName: toolBlock.name };

        const output = await executeBashCommand(input.command);
        yield { type: "tool_result", content: output, toolName: toolBlock.name };

        toolResults.push({ type: "tool_result", tool_use_id: toolBlock.id, content: output });
      }

      messages.push({ role: "user", content: toolResults });
    }

    yield { type: "error", content: `Reached maximum turns (${maxTurns})` };
  }

  return { runQuery, bash };
}
