import type { ComicInfo } from "./parser";

/**
 * Comic pages read before, kept between sessions so lists don't re-open every
 * comic's page to check it. Paperback refuses saved values over 128 KB, so
 * entries are spread over a fixed set of buckets, each trimmed (oldest first)
 * to stay well under that. Opening a comic always reads its page fresh.
 */
const BUCKETS = 32;
const BUCKET_BYTES = 100_000;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

type Entry = { t: number; i: ComicInfo };

function bucketOf(path: string): number {
  let hash = 0;
  for (let i = 0; i < path.length; i++) hash = (hash * 31 + path.charCodeAt(i)) | 0;
  return Math.abs(hash) % BUCKETS;
}

function key(bucket: number): string {
  return `mp_cache2_${bucket}`;
}

export class ComicCache {
  private buckets = new Map<number, Record<string, Entry>>();
  private dirty = new Set<number>();

  private bucket(n: number): Record<string, Entry> {
    let b = this.buckets.get(n);
    if (!b) {
      b = (Application.getState(key(n)) as Record<string, Entry> | null | undefined) ?? {};
      this.buckets.set(n, b);
    }
    return b;
  }

  get(path: string): ComicInfo | undefined {
    const entry = this.bucket(bucketOf(path))[path];
    if (!entry || Date.now() - entry.t > MAX_AGE_MS) return undefined;
    return entry.i;
  }

  set(path: string, info: ComicInfo): void {
    const n = bucketOf(path);
    this.bucket(n)[path] = { t: Date.now(), i: info };
    this.dirty.add(n);
  }

  /** Saves changed buckets, dropping the oldest entries from any that grew too big. */
  flush(): void {
    for (const n of this.dirty) {
      const b = this.bucket(n);
      const entries = Object.entries(b).sort((x, y) => y[1].t - x[1].t);
      let kept: Record<string, Entry> = {};
      let bytes = 2;
      for (const [path, entry] of entries) {
        const size = JSON.stringify(entry).length + path.length + 4;
        if (bytes + size > BUCKET_BYTES) break;
        kept[path] = entry;
        bytes += size;
      }
      this.buckets.set(n, kept);
      Application.setState(kept, key(n));
    }
    this.dirty.clear();
  }
}
