import * as fs from "node:fs";
import * as path from "node:path";
import { ChromaService } from "./chroma-client.js";
import { perf } from "./perf.js";

const CACHE_DIR = path.join(process.cwd(), ".cache");
const CACHE_FILE = path.join(CACHE_DIR, "file-tree.json");

export interface FileInfo {
  slug: string;
  isPublic: boolean;
  groups: string[];
}

export interface FileTree {
  files: Map<string, FileInfo>;
  dirs: Map<string, string[]>;
  pathToSlug: Map<string, string>;
  allPaths: string[];
}

export async function buildFileTree(chromaService: ChromaService): Promise<FileTree> {
  const cacheId = perf.start("loadFromCache", "init", "file-tree.json");
  const cached = loadFromCache();
  perf.end(cacheId);
  if (cached) {
    console.log(`[file-tree] Instant boot from local cache (${cached.files.size} pages)`);
    return cached;
  }

  console.log("[file-tree] Fetching __path_tree__ from Chroma...");
  const pathTree = await chromaService.getPathTree();
  if (!pathTree) throw new Error("No __path_tree__ document found in Chroma collection.");

  const slugs = Object.keys(pathTree).filter((s) => s !== "__path_tree__");
  console.log(`[file-tree] Got ${slugs.length} pages from __path_tree__`);

  const tree = buildTreeFromSlugs(slugs, pathTree);
  saveToCache(slugs, pathTree);
  return tree;
}

export function invalidateCache(): void {
  try {
    if (fs.existsSync(CACHE_FILE)) { fs.unlinkSync(CACHE_FILE); console.log("[file-tree] Cache invalidated."); }
  } catch { /* ignore */ }
}

function buildTreeFromSlugs(slugs: string[], entries: Record<string, any>): FileTree {
  const files = new Map<string, FileInfo>();
  const dirs = new Map<string, string[]>();
  const pathToSlug = new Map<string, string>();
  dirs.set("/", []);

  for (const slug of slugs) {
    const entry = entries[slug] ?? {};
    const effectiveSlug = slug.endsWith("/") || slug === "" ? slug + "index" : slug;
    const filePath = "/" + effectiveSlug + ".mdx";

    files.set(filePath, { slug, isPublic: entry.isPublic ?? true, groups: entry.groups ?? [] });
    pathToSlug.set(filePath, slug);
    registerDirs(effectiveSlug, dirs);
  }

  for (const [, children] of dirs) children.sort();
  console.log(`[file-tree] Built tree: ${files.size} files, ${dirs.size} directories`);
  return { files, dirs, pathToSlug, allPaths: [...files.keys(), ...dirs.keys()] };
}

function loadFromCache(): FileTree | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
    if (data.version !== 2) return null;
    return buildTreeFromSlugs(Object.keys(data.entries), data.entries);
  } catch { return null; }
}

function saveToCache(slugs: string[], entries: Record<string, any>): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    const filtered: Record<string, any> = {};
    for (const slug of slugs) filtered[slug] = entries[slug] ?? { isPublic: true, groups: [] };
    fs.writeFileSync(CACHE_FILE, JSON.stringify({ version: 2, builtAt: new Date().toISOString(), entries: filtered }), "utf-8");
    console.log("[file-tree] Cached locally for instant next boot.");
  } catch { /* ignore */ }
}

function registerDirs(effectiveSlug: string, dirs: Map<string, string[]>): void {
  const parts = effectiveSlug.split("/");
  for (let depth = 0; depth < parts.length; depth++) {
    const dirPath = depth === 0 ? "/" : "/" + parts.slice(0, depth).join("/");
    const childName = depth === parts.length - 1 ? parts[depth] + ".mdx" : parts[depth];
    if (!dirs.has(dirPath)) dirs.set(dirPath, []);
    const children = dirs.get(dirPath)!;
    if (!children.includes(childName)) children.push(childName);
    if (depth > 0) {
      const mid = "/" + parts.slice(0, depth).join("/");
      if (!dirs.has(mid)) dirs.set(mid, []);
    }
  }
  if (parts.length > 1) {
    const parent = "/" + parts.slice(0, -1).join("/");
    if (!dirs.has(parent)) dirs.set(parent, []);
  }
}
