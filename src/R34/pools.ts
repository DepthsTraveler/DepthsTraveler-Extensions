import type { BooruPost } from "./models";
import { danbooruPost, type DanbooruPost, e621Post, type E621Post, get, parseJson } from "./sites";

/**
 * Pools are e621's and Danbooru's multi-page comics: an ordered list of
 * posts. Only "series" pools are used (the other kind, collections, are loose
 * groupings rather than stories).
 */
export type PoolSite = "e621" | "danbooru";

export const POOL_SITES: PoolSite[] = ["e621", "danbooru"];

export interface Pool {
  site: PoolSite;
  id: number;
  name: string;
  description: string;
  postIds: number[];
  postCount: number;
  updatedAt: string;
}

interface PoolJson {
  id: number;
  name: string;
  description?: string;
  post_ids: number[];
  post_count: number;
  updated_at: string;
  category?: string;
}

const BASE: Record<PoolSite, string> = { e621: "https://e621.net", danbooru: "https://danbooru.donmai.us" };
const SITE_NAME: Record<PoolSite, string> = { e621: "e621", danbooru: "Danbooru" };
export const POOLS_PER_PAGE = 20;
/** Posts read per request when loading a pool's pages. */
const BATCH: Record<PoolSite, number> = { e621: 320, danbooru: 200 };
/** Pools longer than this only load their first this-many pages. */
export const MAX_POOL_POSTS = 2000;

function toPool(site: PoolSite, json: PoolJson): Pool {
  return {
    site,
    id: json.id,
    name: json.name.replace(/_/g, " ").trim(),
    description: (json.description ?? "").replace(/\[\/?[a-z]+[^\]]*\]/gi, "").trim(),
    postIds: json.post_ids ?? [],
    postCount: json.post_count ?? json.post_ids?.length ?? 0,
    updatedAt: json.updated_at,
  };
}

export function poolMangaId(pool: Pool): string {
  return `pool:${pool.site}:${pool.id}`;
}

export function isPoolId(mangaId: string): boolean {
  return mangaId.startsWith("pool:");
}

export function parsePoolId(mangaId: string): { site: PoolSite; id: number } {
  const [, site, id] = mangaId.split(":");
  if ((site !== "e621" && site !== "danbooru") || !Number(id)) throw new Error("This pool link isn't valid.");
  return { site, id: Number(id) };
}

/** Series pools whose name contains the text, most recently updated first; all of them with no text. */
export async function searchPools(site: PoolSite, text: string, page: number): Promise<{ pools: Pool[]; hasMore: boolean }> {
  const params = new URLSearchParamsLite();
  params.set("search[category]", "series");
  params.set("search[order]", "updated_at");
  if (text.trim()) params.set("search[name_matches]", `*${text.trim().replace(/\s+/g, "_")}*`);
  params.set("limit", String(POOLS_PER_PAGE));
  params.set("page", String(page));
  const { body } = await get(`${BASE[site]}/pools.json?${params}`);
  const json = parseJson<PoolJson[] | { message?: string }>(body, SITE_NAME[site]);
  if (json && !Array.isArray(json)) throw new Error(`${SITE_NAME[site]}: ${json.message ?? "pool search failed"}`);
  const pools = (json ?? []).filter((p) => p.post_count > 0).map((p) => toPool(site, p));
  return { pools, hasMore: (json ?? []).length >= POOLS_PER_PAGE };
}

export async function getPool(site: PoolSite, id: number): Promise<Pool | undefined> {
  const { status, body } = await get(`${BASE[site]}/pools/${id}.json`);
  if (status === 404) return undefined;
  const json = parseJson<PoolJson>(body, SITE_NAME[site]);
  return json?.id ? toPool(site, json) : undefined;
}

/** Posts Paperback can show, plus every ID the site sent (videos included), for paging. */
function parsePosts(site: PoolSite, body: string): { posts: BooruPost[]; ids: number[] } {
  if (site === "e621") {
    const json = parseJson<E621Post[] | { posts?: E621Post[] }>(body, "e621");
    const list = (Array.isArray(json) ? json : json?.posts) ?? [];
    return { posts: list.map(e621Post).filter((p): p is BooruPost => !!p), ids: list.map((p) => Number(p.id)) };
  }
  const json = parseJson<DanbooruPost[]>(body, "Danbooru");
  const list = Array.isArray(json) ? json : [];
  return { posts: list.map(danbooruPost).filter((p): p is BooruPost => !!p), ids: list.map((p) => Number(p.id)) };
}

/** The posts with these IDs (any order), in one request per 100. */
export async function postsById(site: PoolSite, ids: number[]): Promise<BooruPost[]> {
  const out: BooruPost[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { body } = await get(`${BASE[site]}/posts.json?limit=${chunk.length}&tags=${encodeURIComponent(`id:${chunk.join(",")}`)}`);
    out.push(...parsePosts(site, body).posts);
  }
  return out;
}

/**
 * Every post of a pool in reading order (videos and other files Paperback
 * can't show are dropped). Also returns how many posts the pool lists, so a
 * post that failed to load can be noticed.
 */
export async function poolPosts(pool: Pool): Promise<BooruPost[]> {
  const ids = pool.postIds.slice(0, MAX_POOL_POSTS);
  const byId = new Map<string, BooruPost>();
  // Danbooru's ordpool: returns the pool in order; e621's pool: is newest
  // first, so posts are put back in the pool's order below.
  const tag = pool.site === "danbooru" ? `ordpool:${pool.id}` : `pool:${pool.id}`;
  const batch = BATCH[pool.site];
  let lastId: number | undefined;
  for (let read = 0; read * batch < ids.length + batch; read++) {
    const page = pool.site === "e621" && lastId ? `b${lastId}` : String(read + 1);
    const { body } = await get(`${BASE[pool.site]}/posts.json?limit=${batch}&page=${page}&tags=${encodeURIComponent(tag)}`);
    const { posts, ids: sent } = parsePosts(pool.site, body);
    for (const post of posts) byId.set(post.id, post);
    if (sent.length < batch) break;
    lastId = Math.min(...sent);
    if (pool.site === "e621") await Application.sleep(0.5);
  }
  return ids.map((id) => byId.get(String(id))).filter((p): p is BooruPost => !!p);
}

/** Minimal query string builder; URLSearchParams isn't available in every Paperback runtime. */
class URLSearchParamsLite {
  private parts: string[] = [];
  set(key: string, value: string): void {
    this.parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  toString(): string {
    return this.parts.join("&");
  }
}
