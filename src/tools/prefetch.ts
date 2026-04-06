import { defineCommand } from "just-bash";
import type { ChromaService } from "../lib/chroma-client.js";
import type { ChromaFs } from "../lib/chroma-fs.js";
import type { FileTree } from "../lib/file-tree.js";

export function createPrefetchCommand(
  chromaService: ChromaService,
  chromaFs: ChromaFs,
  tree: FileTree
) {
  return defineCommand("prefetch", async (args, _ctx) => {
    const dir = args[0] || "/";
    const prefix = dir.replace(/^\//, "").replace(/\/$/, "");

    const filesToFetch: Array<{ path: string; slug: string }> = [];
    for (const [filePath, fileInfo] of tree.files) {
      if (
        (prefix === "" || fileInfo.slug.startsWith(prefix)) &&
        !chromaFs.hasCachedContent(filePath)
      ) {
        filesToFetch.push({ path: filePath, slug: fileInfo.slug });
      }
    }

    if (filesToFetch.length === 0) {
      return {
        stdout: `All files in ${dir} are already cached.\n`,
        stderr: "",
        exitCode: 0,
      };
    }

    let fetched = 0;
    for (const { path, slug } of filesToFetch) {
      const chunks = await chromaService.getChunksByPage(slug);
      const content = chunks.map((c) => c.document ?? "").join("\n\n");
      chromaFs.setCachedContent(path, content);
      fetched++;
    }

    return {
      stdout: `Prefetched ${fetched} file(s) from ${dir} into cache.\n`,
      stderr: "",
      exitCode: 0,
    };
  });
}
