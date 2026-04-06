import "dotenv/config";
import { loadConfig } from "./lib/config.js";
import { ChromaService } from "./lib/chroma-client.js";
import { buildFileTree } from "./lib/file-tree.js";
import { ChromaFs } from "./lib/chroma-fs.js";
import { createAgent, type AgentEvent } from "./agent.js";

const question = process.argv[2] || "How do I set up self-healing?";

async function main() {
  const config = loadConfig();
  const initStart = Date.now();

  const chromaService = new ChromaService(config.chroma);
  const tree = await buildFileTree(chromaService);
  const chromaFs = new ChromaFs(chromaService, tree);
  const agent = createAgent({ chromaFs, chromaService, tree, config });

  console.log(`[init] Ready in ${Date.now() - initStart}ms (${tree.files.size} pages)\n`);
  console.log(`Q: ${question}\n`);

  for await (const event of agent.runQuery(question)) {
    switch (event.type) {
      case "text": process.stdout.write(event.content); break;
      case "tool_call": console.log(`\n  [bash] ${event.content}`); break;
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
      case "error": console.error(`\n  [error] ${event.content}`); break;
    }
  }
}

main().catch((err) => { console.error("Fatal:", err.message); process.exit(1); });
