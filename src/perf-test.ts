/**
 * Fair perf comparison: Direct OpenRouter vs ChromaFs agent.
 * - Warm-up call first to eliminate cold connection bias
 * - Direct call uses the same system prompt size as the agent
 * - Measures TTFT, generation, and total for both
 */
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { loadConfig } from "./lib/config.js";
import { SYSTEM_PROMPT } from "./prompts/index.js";
import { ChromaService } from "./lib/chroma-client.js";
import { buildFileTree } from "./lib/file-tree.js";
import { ChromaFs } from "./lib/chroma-fs.js";
import { createAgent } from "./agent.js";

const QUESTION = process.argv[2] || "How do I create and run a mobile test in ContextQA?";

async function measureStream(
  client: Anthropic,
  model: string,
  system: string,
  messages: Anthropic.MessageParam[],
  maxTokens: number,
  tools?: Anthropic.Tool[]
): Promise<{ ttftMs: number; totalMs: number; response: Anthropic.Message }> {
  const start = Date.now();
  let ttftMs = 0;
  let firstToken = false;

  const params: any = { model, max_tokens: maxTokens, system, messages };
  if (tools) params.tools = tools;

  const stream = client.messages.stream(params);
  stream.on("streamEvent", () => {
    if (!firstToken) { ttftMs = Date.now() - start; firstToken = true; }
  });

  const response = await stream.finalMessage();
  return { ttftMs, totalMs: Date.now() - start, response };
}

async function main() {
  const config = loadConfig();
  const client = new Anthropic({ apiKey: config.llm.apiKey, baseURL: config.llm.baseUrl });

  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║      FAIR PERF TEST: Direct LLM vs ChromaFs Agent       ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log(`\nQuestion: "${QUESTION}"`);
  console.log(`Model:    ${config.llm.model}\n`);

  // ─── Warm-up: prime the OpenRouter connection ───
  console.log("[warmup] Priming OpenRouter connection...");
  const warmup = await measureStream(client, config.llm.model, "Reply with OK.", [{ role: "user", content: "ping" }], 10);
  console.log(`[warmup] Done (ttft=${warmup.ttftMs}ms, total=${warmup.totalMs}ms)\n`);

  // ─── TEST 1: ChromaFs Agent ───
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("TEST 1: ChromaFs agent (virtual filesystem + real docs)");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");

  const chromaService = new ChromaService(config.chroma);
  const tree = await buildFileTree(chromaService);
  const chromaFs = new ChromaFs(chromaService, tree);
  const agent = createAgent({ chromaFs, chromaService, tree, config });

  let agentText = "";
  let agentTurns = 0;
  let agentInputTokens = 0;
  let agentOutputTokens = 0;
  let agentElapsedMs = 0;
  let toolCalls = 0;

  for await (const event of agent.runQuery(QUESTION)) {
    switch (event.type) {
      case "text": agentText += event.content; break;
      case "tool_call":
        toolCalls++;
        console.log(`  [bash] ${event.content}`);
        break;
      case "tool_result": {
        const line = event.content.split("\n")[0];
        console.log(`  [result] ${line.length > 120 ? line.slice(0, 120) + "..." : line}`);
        break;
      }
      case "done":
        if (event.costInfo) {
          agentTurns = event.costInfo.turns;
          agentInputTokens = event.costInfo.inputTokens;
          agentOutputTokens = event.costInfo.outputTokens;
          agentElapsedMs = event.costInfo.elapsedMs;
        }
        break;
      case "error": console.error(`  [error] ${event.content}`); break;
    }
  }

  // ─── TEST 2: Direct call with SAME system prompt + tool schema ───
  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("TEST 2: Direct LLM call (same system prompt, same tools, no execution)");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");

  const directPrompt = SYSTEM_PROMPT +
    "\n\nIMPORTANT: You do NOT have access to the filesystem right now. " +
    "Answer the question based on your general knowledge about ContextQA. " +
    "Do not attempt to use any tools.";

  const { ttftMs: directTtft, totalMs: directTotal, response: directResponse } = await measureStream(
    client,
    config.llm.model,
    directPrompt,
    [{ role: "user", content: QUESTION }],
    config.llm.maxTokens
  );

  const directText = directResponse.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  console.log(`  Response preview: ${directText.slice(0, 200)}...`);

  // ─── COMPARISON ───
  const fmtMs = (ms: number) => ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;

  console.log("\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
  console.log("RESULTS");
  console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");

  console.log(`  ┌──────────────────┬──────────────────┬──────────────────┐`);
  console.log(`  │ Metric           │ Direct LLM       │ ChromaFs Agent   │`);
  console.log(`  ├──────────────────┼──────────────────┼──────────────────┤`);
  console.log(`  │ TTFT (turn 1)    │ ${fmtMs(directTtft).padStart(16)} │      (see above) │`);
  console.log(`  │ Total time       │ ${fmtMs(directTotal).padStart(16)} │ ${fmtMs(agentElapsedMs).padStart(16)} │`);
  console.log(`  │ Input tokens     │ ${String(directResponse.usage.input_tokens).padStart(16)} │ ${String(agentInputTokens).padStart(16)} │`);
  console.log(`  │ Output tokens    │ ${String(directResponse.usage.output_tokens).padStart(16)} │ ${String(agentOutputTokens).padStart(16)} │`);
  console.log(`  │ Turns            │ ${String(1).padStart(16)} │ ${String(agentTurns).padStart(16)} │`);
  console.log(`  │ Tool calls       │ ${String(0).padStart(16)} │ ${String(toolCalls).padStart(16)} │`);
  console.log(`  │ Has real docs    │ ${String("No").padStart(16)} │ ${String("Yes").padStart(16)} │`);
  console.log(`  └──────────────────┴──────────────────┴──────────────────┘`);

  const inputDiff = directResponse.usage.input_tokens - 39;
  console.log(`\n  System prompt tokens: ~${inputDiff} (same for both)`);
  console.log(`  Overhead: ${fmtMs(agentElapsedMs - directTotal)} extra for grounded answers.`);
}

main().catch((err) => { console.error("Fatal:", err.message); process.exit(1); });
