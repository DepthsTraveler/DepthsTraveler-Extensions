import type { BooruPost } from "./models";
import { registerAlbum, setAlbumClearer } from "./savedData";
import { SITES } from "./sites";
import { getAlbumPosts } from "./settings";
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
  /** For an All-sites album, a placeholder: its posts come from each home site. */
  site: Site;
  sort: SortOrder;
  tags: string[];
  /** Keep only posts scoring at least this. */
  minScore?: number;
  /** Posts from every home site, one set of months. */
  allSites?: boolean;
}

/**
 * What an album has loaded so far, kept between refreshes. Paperback refuses
 * any saved value over 128 KB, so this index holds only counts, and each
 * month's posts are saved separately, split into chunks under that size.
 */
interface AlbumIndex {
  v: 3;
  /** Highest post ID loaded. */
  newest: number;
  /** Lowest post ID loaded: older posts are fetched from below it. */
  oldest: number;
  /** True once paging back reached the tag's first post. */
  done: boolean;
  /** New posts that didn't all fit in one refresh: keep paging from below `from` until `until`. */
  gap?: { from: number; until: number };
  /** Per month: posts loaded and how many saved chunks hold them. */
  months: Record<string, { count: number; chunks: number }>;
  /** The album filters in use when it was filled; a change starts it over. */
  filter?: string;
}

/**
 * A post in a saved month: [post ID, file URL, upload time in seconds, MD5].
 * The MD5 is saved only when the file name doesn't hold it (TBIB). Posts
 * saved before 2.3.0 have only the first two.
 */
export type SavedPost = [number, string, number?, string?];

/** The file's MD5, for spotting the same picture on two sites. */
export function savedMd5(post: SavedPost): string | undefined {
  return post[3] ?? post[1].match(/([0-9a-f]{32})/i)?.[1]?.toLowerCase();
}

/** Version 2 kept everything in one value, which broke on big tags. */
interface AlbumStateV2 {
  v: 2;
  newest: number;
  oldest: number;
  done: boolean;
  gap?: { from: number; until: number };
  months: Record<string, SavedPost[]>;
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

export function albumId(site: Site | "all", sort: SortOrder, tags: string[], minScore?: number): string {
  const score = minScore && minScore > 0 ? `:${minScore}` : "";
  return `${PREFIX}${site === "all" ? "all" : site.id}:${sort}:${encodeTags(tags)}${score}`;
}

/** Saved posts of one site's part of an All-sites album. */
export function allSitesPartId(mangaId: string, site: Site): string {
  return `${mangaId}@${site.id}`;
}

export function isAlbumId(mangaId: string): boolean {
  return mangaId.startsWith(PREFIX);
}

export function parseAlbumId(mangaId: string): Album {
  const [siteId, sort, encoded, score] = mangaId.slice(PREFIX.length).split(":");
  if (!siteId || !sort || encoded === undefined) throw new Error("This album link isn't valid.");
  const tags = decodeURIComponent(encoded).split(/\s+/).filter(Boolean);
  const minScore = Number(score) > 0 ? Number(score) : undefined;
  if (siteId === "all") return { site: getSite("e621"), sort: sort as SortOrder, tags, minScore, allSites: true };
  return { site: getSite(siteId), sort: sort as SortOrder, tags, minScore };
}

export function albumTitle(album: Album): string {
  const kind = album.sort === "gif" ? "GIFs" : "Album";
  const score = album.minScore ? `, ${album.minScore}+` : "";
  return `${kind}: ${album.tags.join(" ")}${score} (${album.allSites ? "All sites" : album.site.name})`;
}

function monthKey(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Largest saved chunk, well under Paperback's 128 KB limit. */
const CHUNK_BYTES = 90_000;

function indexKey(mangaId: string): string {
  return `r34_album3_${mangaId}`;
}

function chunkKey(mangaId: string, month: string, chunk: number): string {
  return `r34_album3_${mangaId}_${month}_${chunk}`;
}

/** Splits a month's posts into chunks that each stay under CHUNK_BYTES as JSON. */
function splitChunks(posts: SavedPost[]): SavedPost[][] {
  const chunks: SavedPost[][] = [];
  let current: SavedPost[] = [];
  let bytes = 2;
  for (const post of posts) {
    const size = JSON.stringify(post).length + 1;
    if (current.length && bytes + size > CHUNK_BYTES) {
      chunks.push(current);
      current = [];
      bytes = 2;
    }
    current.push(post);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/** Loads and saves one album's index and only the months a refresh touches. */
class AlbumStore {
  index: AlbumIndex | undefined;
  private loaded = new Map<string, SavedPost[]>();
  private dirty = new Set<string>();

  constructor(private mangaId: string) {
    const stored = Application.getState(indexKey(mangaId)) as AlbumIndex | null | undefined;
    if (stored?.v === 3) {
      this.index = stored;
      return;
    }
    // Carry over an album saved by 1.3.0.
    const old = Application.getState(`r34_album2_${mangaId}`) as AlbumStateV2 | null | undefined;
    if (old?.v === 2) {
      this.index = { v: 3, newest: old.newest, oldest: old.oldest, done: old.done, gap: old.gap, months: {} };
      for (const [month, posts] of Object.entries(old.months)) {
        this.index.months[month] = { count: 0, chunks: 0 };
        this.loaded.set(month, posts);
        this.dirty.add(month);
      }
      this.save();
      Application.setState(null, `r34_album2_${mangaId}`);
    }
  }

  /** Deletes the album's saved posts and index. */
  clear(): void {
    for (const [month, m] of Object.entries(this.index?.months ?? {})) {
      for (let i = 0; i < m.chunks; i++) Application.setState(null, chunkKey(this.mangaId, month, i));
    }
    Application.setState(null, indexKey(this.mangaId));
    this.index = undefined;
    this.loaded.clear();
    this.dirty.clear();
  }

  month(month: string): SavedPost[] {
    let posts = this.loaded.get(month);
    if (!posts) {
      posts = [];
      const chunks = this.index?.months[month]?.chunks ?? 0;
      for (let i = 0; i < chunks; i++) {
        const part = Application.getState(chunkKey(this.mangaId, month, i)) as SavedPost[] | null | undefined;
        if (part) posts.push(...part);
      }
      this.loaded.set(month, posts);
    }
    return posts;
  }

  add(month: string, post: SavedPost): void {
    this.month(month).push(post);
    this.dirty.add(month);
  }

  save(): void {
    if (!this.index) return;
    for (const month of this.dirty) {
      const posts = this.loaded.get(month) ?? [];
      const chunks = splitChunks(posts);
      const before = this.index.months[month]?.chunks ?? 0;
      chunks.forEach((chunk, i) => Application.setState(chunk, chunkKey(this.mangaId, month, i)));
      for (let i = chunks.length; i < before; i++) Application.setState(null, chunkKey(this.mangaId, month, i));
      this.index.months[month] = { count: posts.length, chunks: chunks.length };
    }
    this.dirty.clear();
    Application.setState(this.index, indexKey(this.mangaId));
  }
}

/**
 * Adds posts whose IDs pass `keep`. Each fetch covers a range of post IDs that
 * nothing loaded overlaps, so this check is all the de-duplicating needed and
 * no month has to be read just to add to it.
 */
function addPosts(store: AlbumStore, posts: BooruPost[], keep: (id: number) => boolean): void {
  let lastTime: number | undefined;
  for (const post of posts) {
    const id = Number(post.id);
    if (!Number.isFinite(id) || !keep(id)) continue;
    // Posts without a date (rare) go with the post before them.
    const time = post.createdAt ?? lastTime ?? Date.now();
    lastTime = time;
    const saved: SavedPost = [id, post.fileUrl, Math.round(time / 1000)];
    if (post.md5 && !post.fileUrl.toLowerCase().includes(post.md5)) saved.push(post.md5);
    store.add(monthKey(time), saved);
  }
}

/**
 * Brings the album up to date and loads more of its history, within the number
 * of requests allowed per refresh. Returns the months, oldest first.
 */
export async function syncAlbum(
  mangaId: string,
  album: Album,
  visible: (posts: BooruPost[]) => BooruPost[],
  filterKey = "",
  maxPosts = getAlbumPosts(),
): Promise<AlbumMonth[]> {
  // Each request gets as many posts as the site allows; the setting caps
  // how many posts one refresh loads.
  const batch = album.site.maxBatch;
  let budget = Math.max(1, Math.ceil(maxPosts / batch));
  let requests = 0;
  const fetch = async (beforeId?: number, counts = true) => {
    if (requests++ > 0 && album.site.requestDelay > 0) await Application.sleep(album.site.requestDelay);
    if (counts) budget--;
    return album.site.search(album.tags, 1, album.sort, beforeId, batch);
  };

  const store = new AlbumStore(mangaId);
  // Album filters changed since it was filled: start over.
  if (store.index && (store.index.filter ?? "") !== filterKey) store.clear();
  let index = store.index;
  if (!index) {
    // An All-sites album's parts are cleared with the album itself.
    if (!mangaId.includes("@")) registerAlbum(mangaId);
    const first = await fetch();
    const ids = first.posts.map((p) => Number(p.id)).filter(Number.isFinite);
    index = {
      v: 3,
      newest: ids.length ? Math.max(...ids) : (first.lastId ?? 0),
      oldest: first.lastId ?? 0,
      done: !first.hasMore || !first.lastId,
      months: {},
      filter: filterKey,
    };
    store.index = index;
    addPosts(store, visible(first.posts), () => true);
  } else if (!index.gap) {
    // New posts since the last refresh, newest first, down to what's loaded.
    // This check doesn't count toward the setting, so every refresh also
    // loads older posts.
    const top = await fetch(undefined, false);
    const previousNewest = index.newest;
    addPosts(store, visible(top.posts), (id) => id > previousNewest);
    const topIds = top.posts.map((p) => Number(p.id)).filter(Number.isFinite);
    if (topIds.length) index.newest = Math.max(index.newest, ...topIds);
    if (top.hasMore && top.lastId && top.lastId > previousNewest) {
      index.gap = { from: top.lastId, until: previousNewest };
    }
  }

  while (index.gap && budget > 0) {
    const gap = index.gap;
    const page = await fetch(gap.from);
    addPosts(store, visible(page.posts), (id) => id < gap.from && id > gap.until);
    if (!page.hasMore || !page.lastId || page.lastId <= gap.until) index.gap = undefined;
    else gap.from = page.lastId;
  }

  // Older posts, from below the oldest one loaded.
  while (!index.done && budget > 0 && index.oldest > 0) {
    const below = index.oldest;
    const page = await fetch(below);
    addPosts(store, visible(page.posts), (id) => id < below);
    if (page.lastId && page.lastId < index.oldest) index.oldest = page.lastId;
    if (!page.hasMore || !page.lastId) index.done = true;
  }

  store.save();
  return monthsOf(index);
}

export interface AlbumMonth {
  /** "2026-10" in the device's time zone. */
  month: string;
  year: number;
  monthNumber: number;
  count: number;
}

function monthsOf(index: AlbumIndex): AlbumMonth[] {
  return Object.entries(index.months)
    .filter(([, m]) => m.count > 0)
    .map(([month, m]) => {
      const [year, monthNumber] = month.split("-").map(Number);
      return { month, year: year ?? 0, monthNumber: monthNumber ?? 0, count: m.count };
    })
    .sort((a, b) => a.month.localeCompare(b.month));
}

/** Files for one month, oldest first unless newestFirst, or undefined if that month isn't loaded. */
export function loadAlbumMonth(mangaId: string, chapterId: string, newestFirst = false): string[] | undefined {
  const store = new AlbumStore(mangaId);
  // Chapters from before 1.3.0 were days ("2026-10-18"): use their month.
  const month = chapterId.slice(0, 7);
  if (!store.index?.months[month]) return undefined;
  const posts = store.month(month);
  return posts.length ? [...posts].sort((a, b) => (newestFirst ? b[0] - a[0] : a[0] - b[0])).map(([, url]) => url) : undefined;
}

/** One month's saved posts as stored, or undefined if not loaded. */
export function loadAlbumPosts(mangaId: string, month: string): SavedPost[] | undefined {
  const store = new AlbumStore(mangaId);
  if (!store.index?.months[month]) return undefined;
  return store.month(month);
}

/** An album's months from what's saved, without fetching anything. */
export function savedMonths(mangaId: string): AlbumMonth[] {
  const index = new AlbumStore(mangaId).index;
  return index ? monthsOf(index) : [];
}

export function albumProgress(mangaId: string): AlbumProgress | undefined {
  const index = new AlbumStore(mangaId).index;
  if (!index) return undefined;
  const posts = Object.values(index.months).reduce((n, m) => n + m.count, 0);
  return { posts, done: index.done && !index.gap };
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

setAlbumClearer((mangaId) => {
  new AlbumStore(mangaId).clear();
  if (mangaId.startsWith(`${PREFIX}all:`)) {
    for (const site of SITES) new AlbumStore(allSitesPartId(mangaId, site)).clear();
  }
});
