import type { BooruPost } from "./models";
import { getAlbumBatches } from "./settings";
import { getSite, type Site, type SortOrder } from "./sites";

/**
 * An album is a saved search: its manga ID holds the site, sort and tags, so
 * Paperback can add it to the library like a series. It holds every post the
 * search has ever had, one chapter per upload month. The first load gets the
 * newest posts; each later refresh adds any new posts, then keeps paging back
 * through older ones until it reaches the start of the tag. Big tags fill in
 * over several refreshes, so no single refresh runs long enough to time out.
 */
export interface Album {
  site: Site;
  sort: SortOrder;
  tags: string[];
}

export interface AlbumMonth {
  /** "2026-10" in the device's time zone. */
  month: string;
  year: number;
  monthNumber: number;
  /** Full-size files, oldest first. */
  pages: string[];
}

/** What an album has loaded so far; kept between refreshes. */
interface AlbumState {
  v: 2;
  /** Highest post ID loaded. */
  newest: number;
  /** Lowest post ID loaded: older posts are fetched from below it. */
  oldest: number;
  /** True once paging back reached the tag's first post. */
  done: boolean;
  /** New posts that didn't all fit in one refresh: keep paging from below `from` until `until`. */
  gap?: { from: number; until: number };
  /** Posts by month: [post ID, file URL]. */
  months: Record<string, [number, string][]>;
}

export interface AlbumProgress {
  posts: number;
  done: boolean;
}

const PREFIX = "album:";

/** Paperback IDs allow only letters, digits and ._-@()[]%?#+=/&: */
function encodeTags(tags: string[]): string {
  return encodeURIComponent(tags.join(" ")).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function albumId(site: Site, sort: SortOrder, tags: string[]): string {
  return `${PREFIX}${site.id}:${sort}:${encodeTags(tags)}`;
}

export function isAlbumId(mangaId: string): boolean {
  return mangaId.startsWith(PREFIX);
}

export function parseAlbumId(mangaId: string): Album {
  const [siteId, sort, encoded] = mangaId.slice(PREFIX.length).split(":");
  if (!siteId || !sort || encoded === undefined) throw new Error("This album link isn't valid.");
  const tags = decodeURIComponent(encoded).split(/\s+/).filter(Boolean);
  return { site: getSite(siteId), sort: sort as SortOrder, tags };
}

export function albumTitle(album: Album): string {
  const kind = album.sort === "gif" ? "GIFs" : "Album";
  return `${kind}: ${album.tags.join(" ")} (${album.site.name})`;
}

function monthKey(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function stateKey(mangaId: string): string {
  return `r34_album2_${mangaId}`;
}

function loadState(mangaId: string): AlbumState | undefined {
  const stored = Application.getState(stateKey(mangaId)) as AlbumState | undefined;
  return stored?.v === 2 ? stored : undefined;
}

function saveState(mangaId: string, state: AlbumState): void {
  Application.setState(state, stateKey(mangaId));
}

/** Adds posts to the state, skipping any already there. */
function addPosts(state: AlbumState, posts: BooruPost[], known: Set<number>): void {
  let lastTime: number | undefined;
  for (const post of posts) {
    const id = Number(post.id);
    if (!Number.isFinite(id) || known.has(id)) continue;
    known.add(id);
    // Posts without a date (rare) go with the post before them.
    const time = post.createdAt ?? lastTime ?? Date.now();
    lastTime = time;
    const key = monthKey(time);
    (state.months[key] ??= []).push([id, post.fileUrl]);
  }
}

function knownIds(state: AlbumState): Set<number> {
  const ids = new Set<number>();
  for (const list of Object.values(state.months)) for (const [id] of list) ids.add(id);
  return ids;
}

/**
 * Brings the album up to date and loads more of its history, within the number
 * of requests allowed per refresh. Returns the months, oldest first.
 */
export async function syncAlbum(
  mangaId: string,
  album: Album,
  visible: (posts: BooruPost[]) => BooruPost[],
): Promise<AlbumMonth[]> {
  let budget = getAlbumBatches();
  let requests = 0;
  const fetch = async (beforeId?: number) => {
    // e621 asks for at most 2 requests a second; the others are fine with this too.
    if (requests++ > 0) await Application.sleep(0.6);
    budget--;
    return album.site.search(album.tags, 1, album.sort, beforeId);
  };

  let state = loadState(mangaId);
  const known = state ? knownIds(state) : new Set<number>();
  if (!state) {
    const first = await fetch();
    const ids = first.posts.map((p) => Number(p.id)).filter(Number.isFinite);
    state = {
      v: 2,
      newest: ids.length ? Math.max(...ids) : (first.lastId ?? 0),
      oldest: first.lastId ?? 0,
      done: !first.hasMore || !first.lastId,
      months: {},
    };
    addPosts(state, visible(first.posts), known);
  } else if (!state.gap) {
    // New posts since the last refresh, newest first, down to what's loaded.
    const top = await fetch();
    addPosts(state, visible(top.posts), known);
    const topIds = top.posts.map((p) => Number(p.id)).filter(Number.isFinite);
    const previousNewest = state.newest;
    if (topIds.length) state.newest = Math.max(state.newest, ...topIds);
    if (top.hasMore && top.lastId && top.lastId > previousNewest) {
      state.gap = { from: top.lastId, until: previousNewest };
    }
  }

  while (state.gap && budget > 0) {
    const page = await fetch(state.gap.from);
    addPosts(state, visible(page.posts), known);
    if (!page.hasMore || !page.lastId || page.lastId <= state.gap.until) state.gap = undefined;
    else state.gap.from = page.lastId;
  }

  // Older posts, from below the oldest one loaded.
  while (!state.done && budget > 0 && state.oldest > 0) {
    const page = await fetch(state.oldest);
    addPosts(state, visible(page.posts), known);
    if (page.lastId && page.lastId < state.oldest) state.oldest = page.lastId;
    if (!page.hasMore || !page.lastId) state.done = true;
  }

  saveState(mangaId, state);
  return monthsOf(state);
}

function monthsOf(state: AlbumState): AlbumMonth[] {
  return Object.entries(state.months)
    .filter(([, list]) => list.length > 0)
    .map(([month, list]) => {
      const [year, monthNumber] = month.split("-").map(Number);
      return {
        month,
        year: year ?? 0,
        monthNumber: monthNumber ?? 0,
        pages: [...list].sort((a, b) => a[0] - b[0]).map(([, url]) => url),
      };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** Files for one month, or undefined if that month isn't loaded. */
export function loadAlbumMonth(mangaId: string, chapterId: string): string[] | undefined {
  const state = loadState(mangaId);
  if (!state) return undefined;
  // Chapters from before this version were days ("2026-10-18"): use their month.
  const list = state.months[chapterId.slice(0, 7)];
  return list?.length ? [...list].sort((a, b) => a[0] - b[0]).map(([, url]) => url) : undefined;
}

export function albumProgress(mangaId: string): AlbumProgress | undefined {
  const state = loadState(mangaId);
  if (!state) return undefined;
  const posts = Object.values(state.months).reduce((n, list) => n + list.length, 0);
  return { posts, done: state.done && !state.gap };
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatMonth(month: AlbumMonth): string {
  return `${MONTH_NAMES[month.monthNumber - 1] ?? "?"} ${month.year}`;
}
