/**
 * Lightweight perf tracker for Chroma, LLM, and tool calls.
 * Tracks duration, TTFT (time-to-first-token) for LLM, and prints a summary table.
 */

interface PerfEntry {
  label: string;
  category: "chroma" | "llm" | "tool" | "init";
  durationMs: number;
  ttftMs?: number;
  detail?: string;
}

const entries: PerfEntry[] = [];
const pending = new Map<string, { start: number; category: PerfEntry["category"]; detail?: string; ttftMs?: number }>();
let idCounter = 0;

function tag(category: PerfEntry["category"]): string {
  const tags: Record<string, string> = {
    chroma: "\x1b[36m[chroma]\x1b[0m",
    llm: "\x1b[33m[llm]\x1b[0m",
    tool: "\x1b[32m[tool]\x1b[0m",
    init: "\x1b[35m[init]\x1b[0m",
  };
  return tags[category] || `[${category}]`;
}

function formatMs(ms: number): string {
  if (ms < 1) return "<1ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export const perf = {
  start(label: string, category: PerfEntry["category"], detail?: string): string {
    const id = `${label}__${++idCounter}`;
    pending.set(id, { start: Date.now(), category, detail });
    return id;
  },

  markTTFT(id: string): void {
    const p = pending.get(id);
    if (p && p.ttftMs === undefined) {
      p.ttftMs = Date.now() - p.start;
    }
  },

  end(id: string): number {
    const p = pending.get(id);
    if (!p) return 0;
    pending.delete(id);

    const durationMs = Date.now() - p.start;
    const entry: PerfEntry = {
      label: id.replace(/__\d+$/, ""),
      category: p.category,
      durationMs,
      ttftMs: p.ttftMs,
      detail: p.detail,
    };
    entries.push(entry);

    const detailStr = p.detail ? ` (${p.detail})` : "";
    const ttftStr = p.ttftMs !== undefined ? ` ttft=${formatMs(p.ttftMs)}` : "";
    console.log(`  ${tag(p.category)} ${entry.label}${detailStr} →${ttftStr} total=${formatMs(durationMs)}`);
    return durationMs;
  },

  summary(): void {
    if (entries.length === 0) return;

    const byCategory = new Map<string, { count: number; totalMs: number }>();
    let totalMs = 0;

    for (const e of entries) {
      totalMs += e.durationMs;
      const cat = byCategory.get(e.category) || { count: 0, totalMs: 0 };
      cat.count++;
      cat.totalMs += e.durationMs;
      byCategory.set(e.category, cat);
    }

    console.log("\n  ┌─────────────────────────────────────────────┐");
    console.log("  │              PERF BREAKDOWN                  │");
    console.log("  ├─────────────┬───────┬───────────┬────────────┤");
    console.log("  │ Category    │ Calls │ Total     │ % of total │");
    console.log("  ├─────────────┼───────┼───────────┼────────────┤");

    for (const [cat, stats] of [...byCategory.entries()].sort((a, b) => b[1].totalMs - a[1].totalMs)) {
      const pct = ((stats.totalMs / totalMs) * 100).toFixed(1);
      console.log(
        `  │ ${cat.padEnd(11)} │ ${String(stats.count).padStart(5)} │ ${formatMs(stats.totalMs).padStart(9)} │ ${pct.padStart(9)}% │`
      );
    }

    console.log("  ├─────────────┼───────┼───────────┼────────────┤");
    console.log(
      `  │ ${"TOTAL".padEnd(11)} │ ${String(entries.length).padStart(5)} │ ${formatMs(totalMs).padStart(9)} │    100.0% │`
    );
    console.log("  └─────────────┴───────┴───────────┴────────────┘");

    const llmEntries = entries.filter((e) => e.category === "llm");
    if (llmEntries.length > 0) {
      console.log("\n  LLM calls:");
      console.log("    Turn         TTFT        Total      Generation");
      console.log("    ──────────── ─────────── ────────── ──────────");
      for (const e of llmEntries) {
        const ttft = e.ttftMs !== undefined ? formatMs(e.ttftMs) : "n/a";
        const gen = e.ttftMs !== undefined ? formatMs(e.durationMs - e.ttftMs) : "n/a";
        const detailStr = e.detail ? ` (${e.detail})` : "";
        console.log(
          `    ${e.label.padEnd(12)} ${ttft.padStart(9)}   ${formatMs(e.durationMs).padStart(9)}  ${gen.padStart(9)}  ${detailStr}`
        );
      }
    }

    const sorted = [...entries].filter(e => e.category !== "llm").sort((a, b) => b.durationMs - a.durationMs);
    if (sorted.length > 0) {
      console.log("\n  Slowest non-LLM calls:");
      for (const e of sorted.slice(0, 5)) {
        const detailStr = e.detail ? ` (${e.detail})` : "";
        console.log(`    ${formatMs(e.durationMs).padStart(8)}  ${tag(e.category)} ${e.label}${detailStr}`);
      }
    }
  },

  reset(): void {
    entries.length = 0;
    pending.clear();
    idCounter = 0;
  },
};
