import { get, parseJson } from "./sites";

/**
 * yande.re posts don't say which tags are artists, characters or series, but
 * the site publishes a summary of every tag's type (what its own search box
 * uses). It's downloaded once (about 2.3 MB), trimmed to artist, character,
 * series and circle tags (about 1.8 MB), and saved in chunks under
 * Paperback's 128 KB limit. Each session asks the site whether its version
 * changed, which is a tiny request, and only re-downloads when it has.
 */
type Kind = "artist" | "character" | "copyright";

const TYPE_KIND: Record<string, Kind> = { "1": "artist", "5": "artist", "4": "character", "3": "copyright" };
const META_KEY = "r34_yandere_tags_meta";
const CHUNK = 90_000;

let types: Map<string, Kind> | undefined;
let checkedThisSession = false;
let loading: Promise<void> | undefined;

function chunkKey(i: number): string {
  return `r34_yandere_tags_${i}`;
}

/** "1`artist_name 4`character_name ..." from the summary, minus general tags and aliases. */
function trim(data: string): string {
  const out: string[] = [];
  for (const entry of data.split(" ")) {
    const tick = entry.indexOf("`");
    if (tick < 0) continue;
    const type = entry.slice(0, tick);
    if (!TYPE_KIND[type]) continue;
    const name = entry.slice(tick + 1).split("`")[0];
    if (name) out.push(`${type}\`${name}`);
  }
  return out.join(" ");
}

function build(compact: string): Map<string, Kind> {
  const map = new Map<string, Kind>();
  for (const entry of compact.split(" ")) {
    const tick = entry.indexOf("`");
    const kind = TYPE_KIND[entry.slice(0, tick)];
    if (kind) map.set(entry.slice(tick + 1), kind);
  }
  return map;
}

function loadSaved(): { version: number; compact: string } | undefined {
  const meta = Application.getState(META_KEY) as { version: number; chunks: number } | undefined;
  if (!meta?.chunks) return undefined;
  const parts: string[] = [];
  for (let i = 0; i < meta.chunks; i++) {
    const part = Application.getState(chunkKey(i)) as string | undefined;
    if (typeof part !== "string") return undefined;
    parts.push(part);
  }
  return { version: meta.version, compact: parts.join("") };
}

function save(version: number, compact: string): void {
  const old = (Application.getState(META_KEY) as { chunks?: number } | undefined)?.chunks ?? 0;
  let chunks = 0;
  for (let at = 0; at < compact.length; at += CHUNK, chunks++) {
    Application.setState(compact.slice(at, at + CHUNK), chunkKey(chunks));
  }
  for (let i = chunks; i < old; i++) Application.setState(null, chunkKey(i));
  Application.setState({ version, chunks }, META_KEY);
}

async function refresh(): Promise<void> {
  const saved = loadSaved();
  try {
    const url = `https://yande.re/tag/summary.json${saved ? `?version=${saved.version}` : ""}`;
    const { body } = await get(url);
    const json = parseJson<{ version: number; data?: string; unchanged?: boolean }>(body, "yande.re");
    if (json?.unchanged && saved) {
      types = build(saved.compact);
    } else if (json?.data) {
      const compact = trim(json.data);
      save(json.version, compact);
      types = build(compact);
    } else if (saved) {
      types = build(saved.compact);
    }
  } catch {
    // Offline or the site failed: use what's saved, or go without types.
    if (saved) types = build(saved.compact);
  }
  checkedThisSession = true;
}

/** Makes sure tag types are loaded; quick after the first call in a session. */
export async function ensureYandereTags(): Promise<void> {
  if (checkedThisSession && types) return;
  loading ??= refresh().finally(() => {
    loading = undefined;
  });
  await loading;
}

/** Sorts a post's tags into artists, characters and series, using the loaded types. */
export function classifyYandere(tags: string[]): { artists: string[]; characters: string[]; copyrights: string[] } {
  const result = { artists: [] as string[], characters: [] as string[], copyrights: [] as string[] };
  if (!types) return result;
  for (const tag of tags) {
    const kind = types.get(tag);
    if (kind === "artist") result.artists.push(tag);
    else if (kind === "character") result.characters.push(tag);
    else if (kind === "copyright") result.copyrights.push(tag);
  }
  return result;
}
