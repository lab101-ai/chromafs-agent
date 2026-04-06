import "dotenv/config";
import * as readline from "node:readline";
import { loadConfig } from "./lib/config.js";
import { ChromaService } from "./lib/chroma-client.js";
import { buildFileTree } from "./lib/file-tree.js";
import { ChromaFs } from "./lib/chroma-fs.js";
import { createAgent, type AgentEvent } from "./agent.js";

async function main() {
  const config = loadConfig();

  console.log("\n╔══════════════════════════════════════════════╗");
  console.log("║   ChromaFs Agent — Virtual Docs Filesystem   ║");
  console.log("╚══════════════════════════════════════════════╝\n");

  const initStart = Date.now();

  const chromaService = new ChromaService(config.chroma);
  const tree = await buildFileTree(chromaService);
  const chromaFs = new ChromaFs(chromaService, tree);
  const agent = createAgent({ chromaFs, chromaService, tree, config });

  console.log(`[init] Ready in ${Date.now() - initStart}ms (${tree.files.size} pages, model: ${config.llm.model})`);
  console.log('Type your question below. Type "exit" to quit.\n');

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const prompt = () => {
    rl.question("You: ", async (input) => {
      const trimmed = input.trim();
      if (!trimmed) { prompt(); return; }
      if (trimmed.toLowerCase() === "exit" || trimmed.toLowerCase() === "quit") {
        console.log("\nGoodbye!");
        rl.close();
        process.exit(0);
      }

      try {
        for await (const event of agent.runQuery(trimmed)) handleEvent(event);
      } catch (err: any) {
        console.error(`\n[error] ${err.message}`);
      }

      console.log("\n");
      prompt();
    });
  };

  rl.on("close", () => { console.log("\nGoodbye!"); process.exit(0); });
  prompt();
}

function handleEvent(event: AgentEvent) {
  switch (event.type) {
    case "text":
      process.stdout.write(event.content);
      break;
    case "tool_call":
      console.log(`\n  [bash] ${event.content}`);
      break;
    case "tool_result": {
      const preview = event.content.length > 300 ? event.content.slice(0, 300) + "..." : event.content;
      console.log(`  [result] ${preview.split("\n").join("\n           ")}`);
      break;
    }
    case "done":
      if (event.costInfo) {
        const secs = (event.costInfo.elapsedMs / 1000).toFixed(1);
        console.log(`\n  [${secs}s, ${event.costInfo.turns} turns, ${event.costInfo.inputTokens} in / ${event.costInfo.outputTokens} out]`);
      }
      break;
    case "error":
      console.error(`\n  [error] ${event.content}`);
      break;
  }
}

main().catch((err) => { console.error("Fatal error:", err); process.exit(1); });
