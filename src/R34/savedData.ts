/**
 * Keeps track of saved-data keys whose names can't be known in advance
 * (albums, daily Popular markers), so Clear saved data can find them.
 * Paperback has no way to list an extension's saved keys.
 */
import { forgetSeen } from "./seen";

const REGISTRY_KEY = "r34_saved_registry";
const FIXED_KEYS = ["r34_pool_checks_e621", "r34_pool_checks_danbooru", "r34_pool_checks_yandere"];
const MAX_ENTRIES = 2000;

type Registry = { keys: string[]; albums: string[]; titles?: Record<string, string> };

function load(): Registry {
  const stored = Application.getState(REGISTRY_KEY) as Registry | undefined;
  return { keys: stored?.keys ?? [], albums: stored?.albums ?? [], titles: stored?.titles ?? {} };
}

/** Remembers a key to clear later (e.g. a day's Popular marker). */
export function registerKey(key: string): void {
  const r = load();
  if (r.keys.includes(key)) return;
  r.keys = [...r.keys, key].slice(-MAX_ENTRIES);
  Application.setState(r, REGISTRY_KEY);
}

/** Remembers an album so its saved posts can be cleared later. */
export function registerAlbum(mangaId: string, title?: string): void {
  const r = load();
  const known = r.albums.includes(mangaId);
  if (known && (!title || r.titles?.[mangaId] === title)) return;
  if (!known) r.albums = [...r.albums, mangaId].slice(-MAX_ENTRIES);
  if (title) r.titles = { ...r.titles, [mangaId]: title };
  Application.setState(r, REGISTRY_KEY);
}

/** Albums opened so far, newest first, with titles when known. */
export function registeredAlbums(): { id: string; title: string }[] {
  const r = load();
  return [...r.albums].reverse().map((id) => ({ id, title: r.titles?.[id] ?? id }));
}

/** Deletes one album's saved posts; it reloads from the start on its next refresh. */
export function clearOneAlbum(mangaId: string): void {
  clearAlbum?.(mangaId);
}

/** Album clearing lives in album.ts; it registers itself here to avoid an import loop. */
let clearAlbum: ((mangaId: string) => void) | undefined;
export function setAlbumClearer(fn: (mangaId: string) => void): void {
  clearAlbum = fn;
}

export function clearSavedData(): void {
  const r = load();
  for (const key of [...FIXED_KEYS, ...r.keys]) Application.setState(null, key);
  for (const id of r.albums) clearAlbum?.(id);
  // yande.re's tag list: its meta says how many chunks there are.
  const meta = Application.getState("r34_yandere_tags_meta") as { chunks?: number } | undefined;
  for (let i = 0; i < (meta?.chunks ?? 0); i++) Application.setState(null, `r34_yandere_tags_${i}`);
  Application.setState(null, "r34_yandere_tags_meta");
  Application.setState({ keys: [], albums: [] }, REGISTRY_KEY);
  forgetSeen();
}
