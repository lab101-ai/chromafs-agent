import { CloudClient } from "chromadb";
import { perf } from "./perf.js";

const BATCH_LIMIT = 300;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 1000;

export interface ChunkMetadata {
  page: string;
  chunk_index: number;
  title: string;
  wordCount: number;
}

export interface ChunkRecord {
  id: string;
  metadata: ChunkMetadata;
  document?: string;
}

export interface ChromaClientConfig {
  apiKey: string;
  tenant: string;
  database: string;
  collection: string;
}

async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      const msg = err?.message ?? String(err);
      const isRetryable =
        /rate.?limit|429|quota|too many|timeout|ECONNRESET/i.test(msg);

      if (!isRetryable || attempt === MAX_RETRIES - 1) throw err;

      const delayMs = RETRY_BASE_MS * Math.pow(2, attempt);
      console.warn(`  [chroma] ${label}: rate limited — retrying in ${delayMs}ms...`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("unreachable");
}

export class ChromaService {
  private client: CloudClient;
  private collectionName: string;
  private collection: any = null;

  constructor(config: ChromaClientConfig) {
    this.client = new CloudClient({
      apiKey: config.apiKey,
      tenant: config.tenant,
      database: config.database,
    });
    this.collectionName = config.collection;
  }

  private async getCollection() {
    if (!this.collection) {
      const id = perf.start("getCollection", "chroma", this.collectionName);
      this.collection = await withRetry(
        () => this.client.getCollection({ name: this.collectionName }),
        "getCollection"
      );
      perf.end(id);
    }
    return this.collection;
  }

  async getChunksByPage(pageSlug: string): Promise<ChunkRecord[]> {
    const col = await this.getCollection();
    const id = perf.start("getChunksByPage", "chroma", pageSlug);
    const result: any = await withRetry(
      () => col.get({ where: { page: pageSlug }, include: ["metadatas", "documents"] }),
      `getChunksByPage(${pageSlug})`
    );
    perf.end(id);

    const records: ChunkRecord[] = [];
    for (let i = 0; i < result.ids.length; i++) {
      records.push({
        id: result.ids[i],
        metadata: result.metadatas[i] as ChunkMetadata,
        document: result.documents[i] ?? undefined,
      });
    }
    return records.sort((a, b) => a.metadata.chunk_index - b.metadata.chunk_index);
  }

  async getPathTree(): Promise<Record<string, any> | null> {
    const col = await this.getCollection();
    const id = perf.start("getPathTree", "chroma", "__path_tree__");
    const result: any = await withRetry(
      () => col.get({ where: { page: "__path_tree__" }, include: ["documents"] }),
      "getPathTree"
    );
    perf.end(id);

    if (result.ids.length === 0 || !result.documents[0]) return null;
    try { return JSON.parse(result.documents[0]); } catch { return null; }
  }

  async searchContains(text: string, limit: number = 300): Promise<ChunkRecord[]> {
    const col = await this.getCollection();
    const id = perf.start("searchContains", "chroma", `"${text}"`);
    const result: any = await withRetry(
      () => col.get({
        whereDocument: { $contains: text },
        include: ["metadatas", "documents"],
        limit: Math.min(limit, BATCH_LIMIT),
      }),
      `searchContains("${text}")`
    );
    perf.end(id);

    const records: ChunkRecord[] = [];
    for (let i = 0; i < result.ids.length; i++) {
      records.push({
        id: result.ids[i],
        metadata: result.metadatas[i] as ChunkMetadata,
        document: result.documents[i] ?? undefined,
      });
    }
    return records;
  }
}
