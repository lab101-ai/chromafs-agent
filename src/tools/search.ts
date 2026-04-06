import { defineCommand } from "just-bash";
import type { ChromaService, ChunkRecord } from "../lib/chroma-client.js";
import type { ChromaFs } from "../lib/chroma-fs.js";
import type { FileTree } from "../lib/file-tree.js";
import { slugToPath } from "../lib/paths.js";

const MAX_PREFETCH = 5;

export function createSearchCommand(
  chromaService: ChromaService,
  chromaFs: ChromaFs,
  tree: FileTree
) {
  return defineCommand("search", async (args, _ctx) => {
    if (args.length === 0) {
      return {
        stdout: "",
        stderr:
          "Usage: search <pattern> [directory]\n" +
          "Searches documentation for files containing <pattern>.\n" +
          "Results are cached — follow up with cat or grep for details.\n",
        exitCode: 1,
      };
    }

    const pattern = args[0];
    const scopeDir = args[1] || "";

    const matchingRecords = await chromaService.searchContains(pattern, 300);

    if (matchingRecords.length === 0) {
      return {
        stdout: "",
        stderr: `No results found for "${pattern}"\n`,
        exitCode: 1,
      };
    }

    const pageMatches = new Map<
      string,
      { count: number; titles: Set<string> }
    >();

    for (const record of matchingRecords) {
      const slug = record.metadata.page;
      if (scopeDir && !slug.startsWith(scopeDir.replace(/^\//, ""))) continue;

      if (!pageMatches.has(slug)) {
        pageMatches.set(slug, { count: 0, titles: new Set() });
      }
      const entry = pageMatches.get(slug)!;
      entry.count++;
      if (record.metadata.title) entry.titles.add(record.metadata.title);
    }

    if (pageMatches.size === 0) {
      return {
        stdout: "",
        stderr: `No results found for "${pattern}" in ${scopeDir || "/"}\n`,
        exitCode: 1,
      };
    }

    const topSlugs = [...pageMatches.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, MAX_PREFETCH)
      .map(([slug]) => slug);

    for (const slug of topSlugs) {
      const filePath = slugToPath(slug);
      if (!chromaFs.hasCachedContent(filePath)) {
        const chunks = await chromaService.getChunksByPage(slug);
        const content = chunks.map((c: ChunkRecord) => c.document ?? "").join("\n\n");
        chromaFs.setCachedContent(filePath, content);
      }
    }

    const lines: string[] = [];
    const sortedPages = [...pageMatches.entries()].sort((a, b) =>
      a[0].localeCompare(b[0])
    );

    for (const [slug, info] of sortedPages) {
      const filePath = slugToPath(slug);
      const sections = [...info.titles].slice(0, 3).join(", ");
      lines.push(
        `${filePath}  (${info.count} match${info.count > 1 ? "es" : ""}${sections ? `, sections: ${sections}` : ""})`
      );
    }

    lines.push("");
    lines.push(
      `Found "${pattern}" in ${pageMatches.size} file(s). Files are now cached — use cat or grep for details.`
    );

    return { stdout: lines.join("\n") + "\n", stderr: "", exitCode: 0 };
  });
}
