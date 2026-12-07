/**
 * Posts you've opened, so rows and searches can skip them. Saved as post
 * numbers per site (about 10 bytes each) to stay far under Paperback's
 * 128 KB limit; the oldest drop off past MAX_SEEN.
 */
const KEY = "r34_seen";
const MAX_SEEN = 8000;

type Stored = { order: string[] };

let cache: Set<string> | undefined;
let order: string[] | undefined;

function load(): string[] {
  if (!order) {
    const stored = Application.getState(KEY) as Stored | undefined;
    order = Array.isArray(stored?.order) ? stored.order : [];
    cache = new Set(order);
  }
  return order;
}

export function isSeen(postKey: string): boolean {
  load();
  return cache!.has(postKey);
}

export function markSeen(postKey: string): void {
  const list = load();
  if (cache!.has(postKey)) return;
  list.push(postKey);
  cache!.add(postKey);
  while (list.length > MAX_SEEN) cache!.delete(list.shift()!);
  Application.setState({ order: list } satisfies Stored, KEY);
}

/** Called by Clear saved data. */
export function forgetSeen(): void {
  Application.setState(null, KEY);
  order = undefined;
  cache = undefined;
}
