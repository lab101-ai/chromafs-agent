/**
 * LRU cache for file content fetched from Chroma.
 * Prevents redundant network calls during grep/search workflows.
 */
export class ContentCache {
  private cache = new Map<string, string>();
  private accessOrder: string[] = [];

  constructor(private maxSize: number = 500) {}

  get(key: string): string | undefined {
    const value = this.cache.get(key);
    if (value !== undefined) {
      this.accessOrder = this.accessOrder.filter((k) => k !== key);
      this.accessOrder.push(key);
    }
    return value;
  }

  set(key: string, value: string): void {
    if (this.cache.has(key)) {
      this.cache.set(key, value);
      this.accessOrder = this.accessOrder.filter((k) => k !== key);
      this.accessOrder.push(key);
      return;
    }

    while (this.cache.size >= this.maxSize) {
      const oldest = this.accessOrder.shift();
      if (oldest) this.cache.delete(oldest);
    }

    this.cache.set(key, value);
    this.accessOrder.push(key);
  }

  has(key: string): boolean {
    return this.cache.has(key);
  }

  get size(): number {
    return this.cache.size;
  }
}
