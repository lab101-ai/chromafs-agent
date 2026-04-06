import type {
  IFileSystem, FsStat, MkdirOptions, RmOptions, CpOptions, FileContent, BufferEncoding,
} from "just-bash";
import type { ChromaService } from "./chroma-client.js";
import type { FileTree } from "./file-tree.js";
import { ContentCache } from "./cache.js";
import { normalizePath } from "./paths.js";
import { erofs, enoent, enotdir, eisdir } from "./errors.js";

const EPOCH = new Date("2025-01-01T00:00:00Z");

export class ChromaFs implements IFileSystem {
  private cache = new ContentCache(500);

  constructor(
    private chromaService: ChromaService,
    private tree: FileTree
  ) {}

  getCachedContent(path: string): string | undefined {
    return this.cache.get(normalizePath(path));
  }

  setCachedContent(path: string, content: string): void {
    this.cache.set(normalizePath(path), content);
  }

  hasCachedContent(path: string): boolean {
    return this.cache.has(normalizePath(path));
  }

  async readFile(
    path: string,
    _options?: { encoding?: BufferEncoding | null } | BufferEncoding
  ): Promise<string> {
    const normalized = normalizePath(path);
    if (this.tree.dirs.has(normalized)) throw eisdir(normalized);
    if (!this.tree.files.has(normalized)) throw enoent(normalized);

    const cached = this.cache.get(normalized);
    if (cached !== undefined) return cached;

    const slug = this.tree.pathToSlug.get(normalized);
    if (!slug) throw enoent(normalized);

    const chunks = await this.chromaService.getChunksByPage(slug);
    const content = chunks.map((c) => c.document ?? "").join("\n\n");
    this.cache.set(normalized, content);
    return content;
  }

  async readFileBuffer(path: string): Promise<Uint8Array> {
    return new TextEncoder().encode(await this.readFile(path));
  }

  async exists(path: string): Promise<boolean> {
    const n = normalizePath(path);
    return this.tree.files.has(n) || this.tree.dirs.has(n);
  }

  async stat(path: string): Promise<FsStat> {
    const n = normalizePath(path);
    if (this.tree.dirs.has(n)) {
      return { isFile: false, isDirectory: true, isSymbolicLink: false, mode: 0o755, size: 0, mtime: EPOCH };
    }
    if (this.tree.files.has(n)) {
      return { isFile: true, isDirectory: false, isSymbolicLink: false, mode: 0o444, size: 0, mtime: EPOCH };
    }
    throw enoent(n);
  }

  async readdir(path: string): Promise<string[]> {
    const n = normalizePath(path);
    const children = this.tree.dirs.get(n);
    if (children) return [...children];
    if (this.tree.files.has(n)) throw enotdir(n);
    throw enoent(n);
  }

  async readdirWithFileTypes(path: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean; isSymbolicLink: boolean }>> {
    const n = normalizePath(path);
    const children = this.tree.dirs.get(n);
    if (!children) {
      if (this.tree.files.has(n)) throw enotdir(n);
      throw enoent(n);
    }
    const prefix = n === "/" ? "/" : n + "/";
    return children.map((name) => {
      const isDir = this.tree.dirs.has(prefix + name);
      return { name, isFile: !isDir, isDirectory: isDir, isSymbolicLink: false };
    });
  }

  getAllPaths(): string[] { return this.tree.allPaths; }

  resolvePath(base: string, path: string): string {
    return path.startsWith("/") ? normalizePath(path) : normalizePath(base + "/" + path);
  }

  async lstat(path: string): Promise<FsStat> { return this.stat(path); }

  async realpath(path: string): Promise<string> {
    const n = normalizePath(path);
    if (!(this.tree.files.has(n) || this.tree.dirs.has(n))) throw enoent(n);
    return n;
  }

  // All write operations throw EROFS
  async writeFile(_p: string, _c: FileContent, _o?: { encoding?: BufferEncoding } | BufferEncoding): Promise<void> { throw erofs(); }
  async appendFile(_p: string, _c: FileContent, _o?: { encoding?: BufferEncoding } | BufferEncoding): Promise<void> { throw erofs(); }
  async mkdir(_p: string, _o?: MkdirOptions): Promise<void> { throw erofs(); }
  async rm(_p: string, _o?: RmOptions): Promise<void> { throw erofs(); }
  async cp(_s: string, _d: string, _o?: CpOptions): Promise<void> { throw erofs(); }
  async mv(_s: string, _d: string): Promise<void> { throw erofs(); }
  async chmod(_p: string, _m: number): Promise<void> { throw erofs(); }
  async symlink(_t: string, _l: string): Promise<void> { throw erofs(); }
  async link(_e: string, _n: string): Promise<void> { throw erofs(); }
  async readlink(path: string): Promise<string> { throw new Error(`EINVAL: not a symlink, '${path}'`); }
  async utimes(_p: string, _a: Date, _m: Date): Promise<void> { throw erofs(); }
}
