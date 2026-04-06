export interface AppConfig {
  chroma: {
    apiKey: string;
    tenant: string;
    database: string;
    collection: string;
  };
  llm: {
    apiKey: string;
    baseUrl: string;
    model: string;
    maxTokens: number;
    maxTurns: number;
  };
}

export function loadConfig(): AppConfig {
  const required = [
    "CHROMA_API_KEY",
    "CHROMA_TENANT",
    "CHROMA_DATABASE",
    "CHROMA_COLLECTION",
    "ANTHROPIC_API_KEY",
  ];

  const missing = required.filter((v) => !process.env[v]);
  if (missing.length > 0) {
    console.error(`Missing environment variables: ${missing.join(", ")}`);
    console.error("Please set them in .env");
    process.exit(1);
  }

  return {
    chroma: {
      apiKey: process.env.CHROMA_API_KEY!,
      tenant: process.env.CHROMA_TENANT!,
      database: process.env.CHROMA_DATABASE!,
      collection: process.env.CHROMA_COLLECTION!,
    },
    llm: {
      apiKey: process.env.ANTHROPIC_API_KEY!,
      baseUrl: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api",
      model: process.env.MODEL || "anthropic/claude-sonnet-4.6",
      maxTokens: parseInt(process.env.MAX_TOKENS || "4096", 10),
      maxTurns: parseInt(process.env.MAX_TURNS || "25", 10),
    },
  };
}
