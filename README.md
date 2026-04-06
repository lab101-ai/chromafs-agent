# ChromaFs Agent

A virtual filesystem over Chroma that lets a Claude agent explore documentation using standard UNIX commands (`ls`, `cat`, `grep`, `find`, `search`). Inspired by [Mintlify's ChromaFs architecture](https://www.mintlify.com/blog/how-we-built-a-virtual-filesystem-for-our-assistant).

Instead of giving the AI agent a real filesystem (slow, expensive), we fake one — the agent gets the full power of filesystem exploration without the cost or latency of real infrastructure.

## Features

- **29ms startup** from local cache (zero Chroma calls), ~2s cold boot (1 Chroma call)
- **Virtual UNIX shell** powered by [just-bash](https://github.com/vercel-labs/just-bash) with 70+ commands
- **`search` command** uses Chroma's `$contains` for instant full-text search across all docs
- **Chunk reassembly** — `cat` fetches chunks by page slug, sorts by index, joins into full pages
- **LRU content cache** — files read once are cached in-memory for the session
- **Smart prefetch** — `search` pre-loads top 5 matching files into cache automatically
- **Read-only filesystem** — all write operations throw EROFS, stateless and safe
- **RBAC support** — `__path_tree__` includes `isPublic` and `groups` fields per page
- **Retry with backoff** — Chroma calls auto-retry on rate limits (free tier friendly)
- **Perf instrumentation** — every Chroma call, LLM call (with TTFT), and tool execution is timed
- **Scalable** — startup, `ls`, `cat`, `search` all run in constant time regardless of collection size
- **OpenRouter support** — works with OpenRouter as the LLM provider (or direct Anthropic API)

## How It Works

```
User Question
    |
    v
Anthropic SDK (OpenRouter) --- tool calls ---> just-bash Shell
    |                                              |
    |                                    +---------+---------+
    |                                    |                   |
    |                              ls/cd/find           cat/readFile
    |                                    |                   |
    |                              In-Memory            ChromaFs
    |                              File Tree        (fetches chunks)
    |                                    |                   |
    |                                    +--------+----------+
    |                                             |
    v                                             v
  Answer                                   Chroma Cloud DB
```

1. **Startup**: Reads `__path_tree__` from Chroma (or local cache) — a single JSON document with all page slugs
2. **`ls`, `cd`, `find`, `stat`**: Resolved from the in-memory tree with zero network calls
3. **`cat /path/file.mdx`**: Fetches chunks from Chroma by page slug, reassembles, caches
4. **`search "pattern"`**: Single Chroma `$contains` query, pre-fetches top matches into cache
5. **`grep "pattern" file`**: Runs against cached content in-memory via just-bash's regex engine

## Setup

```bash
npm install
cp .env.template .env
# Fill in your credentials in .env
```

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `CHROMA_API_KEY` | Yes | Chroma Cloud API key |
| `CHROMA_TENANT` | Yes | Chroma tenant ID |
| `CHROMA_DATABASE` | Yes | Chroma database name |
| `CHROMA_COLLECTION` | Yes | Chroma collection name (must contain a `__path_tree__` document) |
| `ANTHROPIC_API_KEY` | Yes | Anthropic or OpenRouter API key |
| `OPENROUTER_BASE_URL` | No | Defaults to `https://openrouter.ai/api` |
| `MODEL` | No | Defaults to `anthropic/claude-sonnet-4.6` |
| `MAX_TOKENS` | No | Max output tokens per LLM call. Defaults to `4096` |
| `MAX_TURNS` | No | Max agent turns per query. Defaults to `25` |

## Usage

### Interactive CLI

```bash
npm start
```

Ask questions and watch the agent explore docs with `search`, `cat`, `grep`, etc.

### One-Shot Query (for testing / CI)

```bash
npx tsx src/test-query.ts "How do I set up self-healing?"
```

### Perf Comparison (Direct LLM vs ChromaFs Agent)

```bash
npx tsx src/perf-test.ts "How do I create a mobile test?"
```

Runs a warm-up call, then the agent, then a direct LLM call with the same system prompt — prints a side-by-side comparison table with TTFT, total time, tokens, and turns.

## Project Structure

```
src/
  index.ts                    Entry point — interactive CLI
  agent.ts                    Agent loop (streaming LLM + tool execution)
  test-query.ts               One-shot query runner
  perf-test.ts                Direct LLM vs agent perf comparison

  prompts/
    index.ts                  Barrel export
    system.ts                 System prompt for the doc assistant

  tools/
    index.ts                  Barrel export
    bash-tool.ts              Anthropic tool schema definition
    search.ts                 Chroma $contains full-text search command
    prefetch.ts               Batch cache loader command

  lib/
    config.ts                 Env validation + typed AppConfig
    chroma-client.ts          Chroma Cloud wrapper with retry + perf logging
    chroma-fs.ts              IFileSystem implementation (core)
    file-tree.ts              Path tree builder + local cache
    cache.ts                  LRU content cache
    errors.ts                 POSIX filesystem errors (EROFS, ENOENT, etc.)
    paths.ts                  Shared path utilities (slugToPath, normalizePath)
    perf.ts                   Perf tracker with TTFT + summary tables
```

## Performance

Measured with `anthropic/claude-sonnet-4.6` via OpenRouter:

| Metric | Direct LLM | ChromaFs Agent |
|--------|-----------|----------------|
| TTFT (turn 1) | 2.2s | 2.4s |
| Total time | 16.9s | 47.5s |
| Input tokens | 484 | 16,819 |
| Output tokens | 840 | 1,737 |
| Turns | 1 | 5 |
| Grounded in docs | No | Yes |

The ChromaFs layer adds ~200ms to TTFT (system prompt + tool schema overhead). The remaining time is the agent exploring documentation across multiple turns. The virtual filesystem itself (init + Chroma + bash execution) accounts for ~10% of total time.

### Startup

| Scenario | Time | Chroma Calls |
|----------|------|-------------|
| Cached (normal) | ~29ms | 0 |
| Cold boot (no cache) | ~2s | 1 |

### Scalability

| Collection Size | Startup (cached) | `ls` / `find` | `cat` | `search` |
|----------------|-------------------|---------------|-------|----------|
| 135 pages | 29ms | 0ms | 1 call | 1 call + 5 prefetch |
| 1,000 pages | ~35ms | 0ms | 1 call | 1 call + 5 prefetch |
| 10,000 pages | ~50ms | 0ms | 1 call | 1 call + 5 prefetch |

Nothing scales with collection size. Startup reads a local JSON file, `search` is a single Chroma query, `cat` is always 1 call per file.

## Chroma Collection Requirements

Your Chroma collection must contain:

1. **A `__path_tree__` document** — a single chunk with `page: "__path_tree__"` metadata, whose document content is a JSON object mapping page slugs to access control metadata:

```json
{
  "getting-started/quickstart-guide": { "isPublic": true, "groups": [] },
  "admin/billing": { "isPublic": false, "groups": ["admin"] }
}
```

2. **Chunked documentation pages** — each chunk must have metadata fields:
   - `page` (string) — the page slug, e.g. `"getting-started/quickstart-guide"`
   - `chunk_index` (number) — ordering index for reassembly
   - `title` (string) — section title
   - `wordCount` (number) — word count of the chunk
