import { excludedTagList, isAllowed } from "./filter";
import { ensureYandereTags } from "./yandereTags";
import type { BooruPost } from "./models";
import {
  danbooruPost,
  type DanbooruPost,
  e621Post,
  type E621Post,
  get,
  parseJson,
  yanderePost,
  type YanderePost,
} from "./sites";

/**
 * Pools are e621's and Danbooru's multi-page comics: an ordered list of
 * posts. Only "series" pools are used (the other kind, collections, are loose
 * groupings rather than stories).
 */
export type PoolSite = "e621" | "danbooru" | "yandere";

export const POOL_SITES: PoolSite[] = ["e621", "danbooru", "yandere"];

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
  /** e621 and Danbooru; yande.re's list leaves it out and its pool page has posts instead. */
  post_ids?: number[];
  posts?: YanderePost[];
  post_count: number;
  updated_at: string;
  category?: string;
}

const BASE: Record<PoolSite, string> = {
  e621: "https://e621.net",
  danbooru: "https://danbooru.donmai.us",
  yandere: "https://yande.re",
};
export const POOL_SITE_NAME: Record<PoolSite, string> = { e621: "e621", danbooru: "Danbooru", yandere: "yande.re" };
const SITE_NAME = POOL_SITE_NAME;
export const POOLS_PER_PAGE = 20;
/** Posts read per request when loading a pool's pages. */
const BATCH: Record<PoolSite, number> = { e621: 320, danbooru: 200, yandere: 1000 };
/** Pools longer than this only load their first this-many pages. */
export const MAX_POOL_POSTS = 2000;

function toPool(site: PoolSite, json: PoolJson): Pool {
  return {
    site,
    id: json.id,
    name: json.name.replace(/_/g, " ").trim(),
    description: (json.description ?? "").replace(/\[\/?[a-z]+[^\]]*\]/gi, "").trim(),
    postIds: json.post_ids ?? json.posts?.map((p) => p.id) ?? [],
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
  if (!(POOL_SITES as string[]).includes(site ?? "") || !Number(id)) throw new Error("This pool link isn't valid.");
  return { site: site as PoolSite, id: Number(id) };
}

/** Series pools whose name contains the text, most recently updated first; all of them with no text. */
export async function searchPools(
  site: PoolSite,
  text: string,
  page: number,
  sort: string = "updated",
): Promise<{ pools: Pool[]; hasMore: boolean }> {
  if (site === "yandere") {
    // yande.re: newest-updated first, 20 a page; its pools are mostly scanned
    // art books and magazines. It can sort by name but not by page count.
    const query = text.trim() ? `&query=${encodeURIComponent(text.trim().replace(/\s+/g, "_"))}` : "";
    const order = sort === "name" ? "&order=name" : "";
    const { body } = await get(`${BASE.yandere}/pool.json?page=${page}${query}${order}`);
    const json = parseJson<PoolJson[]>(body, "yande.re") ?? [];
    const list = Array.isArray(json) ? json : [];
    return { pools: list.filter((p) => p.post_count > 0).map((p) => toPool(site, p)), hasMore: list.length >= POOLS_PER_PAGE };
  }
  const params = new URLSearchParamsLite();
  params.set("search[category]", "series");
  params.set("search[order]", sort === "pages" ? "post_count" : sort === "name" ? "name" : "updated_at");
  if (text.trim()) params.set("search[name_matches]", `*${text.trim().replace(/\s+/g, "_")}*`);
  params.set("limit", String(POOLS_PER_PAGE));
  params.set("page", String(page));
  const { body } = await get(`${BASE[site]}/pools.json?${params}`);
  const json = parseJson<PoolJson[] | { message?: string }>(body, SITE_NAME[site]);
  if (json && !Array.isArray(json)) throw new Error(`${SITE_NAME[site]}: ${json.message ?? "pool search failed"}`);
  const pools = (json ?? []).filter((p) => p.post_count > 0).map((p) => toPool(site, p));
  return { pools, hasMore: (json ?? []).length >= POOLS_PER_PAGE };
}

/** yande.re's pool page includes every post, in order; kept from getPool for poolPosts. */
const yanderePoolPosts = new Map<number, YanderePost[]>();

export async function getPool(site: PoolSite, id: number): Promise<Pool | undefined> {
  if (site === "yandere") {
    await ensureYandereTags();
    const { status, body } = await get(`${BASE.yandere}/pool/show.json?id=${id}`);
    if (status === 404) return undefined;
    const json = parseJson<PoolJson>(body, "yande.re");
    if (!json?.id) return undefined;
    yanderePoolPosts.set(json.id, json.posts ?? []);
    return toPool(site, json);
  }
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

/** Saved verdicts: per site, pool ID -> [page count when checked, passed]. */
type Verdicts = { hidden: string; pools: Record<string, [number, boolean]> };
const MAX_VERDICTS = 3000;

function verdictKey(site: PoolSite): string {
  return `r34_pool_checks_${site}`;
}

/**
 * Each pool's cover and whether every page passes the built-in filter and
 * hidden tags, so lists never show a pool that refuses to open.
 * - e621: one request per pool asks e621 for any post in the pool carrying
 *   a blocked tag (an OR search), so nothing big is downloaded.
 * - Danbooru: its 2-tag limit rules that out, so the pool's pages are read
 *   (one request per 200), five pools at a time.
 * - yande.re: its pool page has every post in one request.
 * Results are saved until the pool's page count or the hidden tags change.
 */
export async function poolPreview(
  site: PoolSite,
  pools: Pool[],
  hidden: Set<string>,
): Promise<Map<number, { cover: BooruPost; ok: boolean }>> {
  const result = new Map<number, { cover: BooruPost; ok: boolean }>();
  const hiddenKey = [...hidden].sort().join(" ");
  const stored = Application.getState(verdictKey(site)) as Verdicts | undefined;
  const verdicts: Verdicts = stored && stored.hidden === hiddenKey ? stored : { hidden: hiddenKey, pools: {} };
  const known = (pool: Pool) => {
    const v = verdicts.pools[String(pool.id)];
    return v && v[0] === pool.postCount ? v[1] : undefined;
  };
  const remember = (pool: Pool, ok: boolean) => {
    verdicts.pools[String(pool.id)] = [pool.postCount, ok];
  };

  if (site === "yandere") {
    for (let i = 0; i < pools.length; i += 5) {
      await Promise.all(
        pools.slice(i, i + 5).map(async (pool) => {
          try {
            const full = await getPool("yandere", pool.id);
            const posts = full ? await poolPosts(full) : [];
            if (!posts[0]) return;
            const ok = posts.every((post) => isAllowed(post, hidden));
            remember(pool, ok);
            result.set(pool.id, { cover: posts[0], ok });
          } catch {
            // Couldn't read it: left out of the list.
          }
        }),
      );
    }
  } else {
    const covers = await postsById(site, pools.map((p) => p.postIds[0]).filter((id): id is number => !!id));
    const byId = new Map(covers.map((post) => [post.id, post]));
    const unknown: Pool[] = [];
    for (const pool of pools) {
      const cover = byId.get(String(pool.postIds[0]));
      if (!cover) continue;
      const ok = known(pool);
      if (ok === undefined) unknown.push(pool);
      else result.set(pool.id, { cover, ok: ok && isAllowed(cover, hidden) });
    }
    if (site === "e621") {
      const blocked = [...excludedTagList(), ...hidden].slice(0, 39);
      const fits = excludedTagList().length + hidden.size <= 39;
      let last = 0;
      for (const pool of unknown) {
        const cover = byId.get(String(pool.postIds[0]));
        if (!cover) continue;
        // e621 asks for at most 2 requests a second: wait only for what's left of the half second.
        const wait = 500 - (Date.now() - last);
        if (last && wait > 0) await Application.sleep(wait / 1000);
        last = Date.now();
        try {
          let ok: boolean;
          if (fits) {
            const tags = [`pool:${pool.id}`, ...blocked.map((t) => `~${t}`)].join(" ");
            const { body } = await get(`${BASE.e621}/posts.json?limit=1&tags=${encodeURIComponent(tags)}`);
            const json = parseJson<E621Post[] | { posts?: E621Post[] }>(body, "e621");
            ok = ((Array.isArray(json) ? json : json?.posts) ?? []).length === 0;
          } else {
            ok = (await poolPosts(pool)).every((post) => isAllowed(post, hidden));
          }
          remember(pool, ok);
          result.set(pool.id, { cover, ok });
        } catch {
          // Couldn't check it: left out of the list.
        }
      }
    } else {
      for (let i = 0; i < unknown.length; i += 5) {
        await Promise.all(
          unknown.slice(i, i + 5).map(async (pool) => {
            const cover = byId.get(String(pool.postIds[0]));
            if (!cover) return;
            try {
              const ok = (await poolPosts(pool)).every((post) => isAllowed(post, hidden));
              remember(pool, ok);
              result.set(pool.id, { cover, ok });
            } catch {
              // Couldn't check it: left out of the list.
            }
          }),
        );
      }
    }
  }

  const ids = Object.keys(verdicts.pools);
  if (ids.length > MAX_VERDICTS) for (const id of ids.slice(0, ids.length - MAX_VERDICTS)) delete verdicts.pools[id];
  Application.setState(verdicts, verdictKey(site));
  return result;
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
  if (pool.site === "yandere") {
    let posts = yanderePoolPosts.get(pool.id);
    if (!posts) {
      await getPool("yandere", pool.id);
      posts = yanderePoolPosts.get(pool.id) ?? [];
    }
    return posts
      .slice(0, MAX_POOL_POSTS)
      .map(yanderePost)
      .filter((p): p is BooruPost => !!p);
  }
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
