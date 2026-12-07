import { CloudflareError, ContentRating, type Request } from "@paperback/types";
import { registerKey } from "./savedData";
import { classifyYandere, ensureYandereTags } from "./yandereTags";
import * as cheerio from "cheerio";
import { SERVER_EXCLUSIONS } from "./filter";
import type { BooruPost, PostPage, SiteId } from "./models";
import { getCredentials } from "./settings";

export const PAGE_SIZE = 30;

import { USER_AGENT } from "./interceptor";
const IMAGE_FILE = /\.(jpe?g|png|gif|webp|avif)(\?|$)/i;

export type SortOrder = "new" | "score" | "gif" | "random";

/** How far back Popular looks: "all" is all-time. */
export type PopularWindow = "day" | "week" | "month" | "year" | "all";

const WINDOW_DAYS: Record<Exclude<PopularWindow, "all">, number> = { day: 1, week: 7, month: 30, year: 365 };

export interface Site {
  id: SiteId;
  name: string;
  /** Most tags one search accepts, counting sort and exclusion tags. */
  tagLimit: number;
  sorts: SortOrder[];
  /** Credentials needed before the site can be used. */
  needsKey: boolean;
  /**
   * One batch of posts. With beforeId, newest first from just below that post
   * ID and page is ignored: page numbers stop working deep into big tags.
   */
  search(
    tags: string[],
    page: number,
    sort: SortOrder,
    beforeId?: number,
    limit?: number,
    window?: PopularWindow,
  ): Promise<PostPage>;
  /** Artist, character and series tags, for sites whose post lists don't label them. */
  tagTypes?(post: BooruPost): Promise<TagTypes | undefined>;
  /** How many posts a search has on the site, when it can say cheaply. */
  postCount?(tags: string[]): Promise<number | undefined>;
  /** The most-used tag containing `word`, for fixing searches that found nothing. */
  suggestTag?(word: string): Promise<string | undefined>;
  /** A post's variants (children), not counting the post itself. */
  variants?(post: BooruPost): Promise<BooruPost[]>;
  /** Most posts one request returns; albums fetch this many at a time. */
  maxBatch: number;
  /** Seconds to wait between album requests, for sites that ask for a rate limit. */
  requestDelay: number;
  getPost(id: string): Promise<BooruPost | undefined>;
}

export interface TagTypes {
  artists: string[];
  characters: string[];
  copyrights: string[];
}

function shuffle<T>(list: T[]): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const newestIds = new Map<string, number>();

/** "zelda*" or "*_(pokemon)" as a regex over tag names. */
function wildcardRegex(pattern: string): RegExp {
  const body = pattern.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${body}$`);
}

/** The highest count first, keeping only names that `keep` accepts. */
function byCount(list: { name: string; count: number }[], keep: (name: string) => boolean = () => true): string[] {
  return list
    .filter((t) => t.count > 0 && keep(t.name.toLowerCase()))
    .sort((a, b) => b.count - a.count)
    .map((t) => t.name);
}

/** Matches from rule34.xxx-style autocomplete: [{ label: "name (123)", value: "name" }]. */
async function autocompleteTags(base: string, word: string): Promise<{ name: string; count: number }[]> {
  const { body } = await get(`${base}/autocomplete.php?q=${encodeURIComponent(word)}`);
  const list = parseJson<{ label?: string; value?: string }[]>(body, base) ?? [];
  return list
    .filter((t) => t.value)
    .map((t) => ({ name: t.value!, count: Number(t.label?.match(/\((\d+)\)\s*$/)?.[1] ?? 0) }));
}

/** Tags matching a pattern on dapi sites whose tag API can't sort: read many and sort here. */
async function dapiPatternTags(base: string, pattern: string, auth = ""): Promise<{ name: string; count: number }[]> {
  const { body } = await get(
    `${base}/index.php?page=dapi&s=tag&q=index&limit=1000&name_pattern=${encodeURIComponent(pattern.replace(/\*/g, "%"))}${auth}`,
  );
  return [...body.matchAll(/<tag [^>]*>/g)].map((m) => ({
    name: m[0].match(/name="([^"]*)"/)?.[1]?.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;/g, "'") ?? "",
    count: Number(m[0].match(/count="(\d+)"/)?.[1] ?? 0),
  }));
}

const MAX_EXPANSION = 5;

/** "princes_zelda" → words ["princes", "zelda"]: each must appear, in order. */
function wordsOf(word: string): string[] {
  return word.toLowerCase().split(/[_\s]+/).filter(Boolean);
}
function wordsRegex(words: string[]): RegExp {
  return new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*"), "i");
}

/**
 * For sites that can't search wildcards or OR tags together: one search per
 * matching tag (the most-used few), merged. Paging by post ID stays exact:
 * only posts above the highest point any search stopped at are returned, and
 * the next request starts there.
 */
function withWildcards(site: Site, expand: (pattern: string) => Promise<string[]>): void {
  const plain = site.search.bind(site);
  site.search = async (tags, page, sort, beforeId, limit, window) => {
    const index = tags.findIndex((t) => t.includes("*") && !t.startsWith("-"));
    if (index < 0 || sort === "random") {
      return sort === "random" && index >= 0 ? plain(tags.filter((_, i) => i !== index), page, sort, beforeId, limit, window) : plain(tags, page, sort, beforeId, limit, window);
    }
    if (tags.some((t, i) => i !== index && t.includes("*"))) {
      throw new Error(`${site.name} can search one wildcard tag at a time.`);
    }
    const matches = (await expand(tags[index]!)).slice(0, MAX_EXPANSION);
    if (!matches.length) return { posts: [], hasMore: false };
    const pages = await Promise.all(
      matches.map((tag) => plain(tags.map((t, i) => (i === index ? tag : t)), page, sort, beforeId, limit, window)),
    );
    const seen = new Set<string>();
    const posts = pages
      .flatMap((p) => p.posts)
      .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
    const cut = Math.max(0, ...pages.filter((p) => p.hasMore && p.lastId).map((p) => p.lastId!));
    const kept = sort === "score" ? posts.sort((a, b) => b.score - a.score) : posts.filter((p) => Number(p.id) > cut).sort((a, b) => Number(b.id) - Number(a.id));
    return {
      posts: kept,
      hasMore: pages.some((p) => p.hasMore),
      lastId: cut || lowestId(pages.map((p) => p.lastId ?? 0).filter(Boolean)),
    };
  };
}

/**
 * Random posts for sites with no random sort: jump to a random spot in the
 * site's post IDs and read the posts just below it.
 */
async function randomJump(site: Site, tags: string[], limit: number): Promise<PostPage> {
  let newest = newestIds.get(site.id);
  if (!newest) {
    const top = await site.search([], 1, "new", undefined, 5);
    newest = Math.max(0, top.lastId ?? 0, ...top.posts.map((p) => Number(p.id)).filter(Number.isFinite));
    if (newest) newestIds.set(site.id, newest);
  }
  if (newest) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = Math.floor(newest * (0.02 + Math.random() * 0.98));
      const page = await site.search(tags, 1, "new", before, limit);
      if (page.posts.length) return { posts: shuffle(page.posts), hasMore: true };
    }
  }
  // Tags too narrow for a random jump to land in: shuffle the newest posts.
  const page = await site.search(tags, 1, "new", undefined, limit);
  return { posts: shuffle(page.posts), hasMore: false };
}

export async function get(url: string): Promise<{ status: number; body: string }> {
  const request: Request = { url, method: "GET", headers: { "user-agent": USER_AGENT } };
  const [response, data] = await Application.scheduleRequest(request);
  return { status: response.status, body: Application.arrayBufferToUTF8String(data) };
}

export function parseJson<T>(body: string, site: string): T | undefined {
  const text = body.trim();
  if (!text) return undefined;
  if (!text.startsWith("{") && !text.startsWith("[")) {
    throw new Error(`${site}: ${text.slice(0, 160)}`);
  }
  return JSON.parse(text) as T;
}

/** Adds exclusion tags while the site's tag limit allows. */
function withExclusions(tags: string[], extra: string[], limit: number): string[] {
  const result = [...tags, ...extra];
  for (const tag of SERVER_EXCLUSIONS) {
    if (result.length >= limit) break;
    const negated = `-${tag}`;
    if (!result.includes(negated)) result.push(negated);
  }
  return result;
}

function lowestId(ids: (number | string | undefined)[]): number | undefined {
  const numbers = ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return numbers.length ? Math.min(...numbers) : undefined;
}

function checkTagLimit(site: Site, tags: string[], extra: string[]): void {
  if (tags.length + extra.length > site.tagLimit) {
    const room = site.tagLimit - extra.length;
    throw new Error(
      `${site.name} allows ${room} search tag${room === 1 ? "" : "s"}${extra.length ? " with this sort" : ""}. Remove some tags and try again.`,
    );
  }
}

/** The MD5 in a file's name, which all these sites use. */
function md5Of(url: string | undefined, given?: string | null): string | undefined {
  return (given || url?.match(/([0-9a-f]{32})/i)?.[1] || "").toLowerCase() || undefined;
}

function idOrUndefined(value: unknown): string | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? String(n) : undefined;
}

function isImage(url: string | null | undefined): url is string {
  return !!url && IMAGE_FILE.test(url);
}

const GIF_FILE = /\.gif(\?|$)/i;

/** For the GIFs sort: keep only real GIF files, since some sites' GIF tags are loose. */
function onlyGifs(posts: BooruPost[], sort: SortOrder): BooruPost[] {
  return sort === "gif" ? posts.filter((p) => p.isGif) : posts;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Parses the dates the sites send: ISO (e621, Danbooru), "Mon Oct 19 10:47:25 +0200 2026"
 * (rule34.xxx, Gelbooru) and "2016-07-13 14:57:58.370539" in UTC (paheal).
 */
export function parseDate(text: string | null | undefined): number | undefined {
  const value = (text ?? "").trim();
  if (!value) return undefined;
  const dapi = value.match(/^\w{3} (\w{3}) (\d{1,2}) (\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d) (\d{4})$/);
  if (dapi) {
    const [, mon, day, h, m, sec, sign, oh, om, year] = dapi;
    const month = MONTHS.indexOf((mon ?? "").toLowerCase());
    if (month < 0) return undefined;
    const offset = (Number(oh) * 60 + Number(om)) * (sign === "-" ? -1 : 1);
    return Date.UTC(Number(year), month, Number(day), Number(h), Number(m), Number(sec)) - offset * 60000;
  }
  const plain = value.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)(?:\.\d+)?(Z|[+-]\d\d:?\d\d)?$/);
  if (plain) {
    const [, y, mo, d, h, m, sec, zone] = plain;
    let time = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(m), Number(sec));
    if (zone && zone !== "Z") {
      const z = zone.replace(":", "");
      const offset = (Number(z.slice(1, 3)) * 60 + Number(z.slice(3, 5))) * (z[0] === "-" ? -1 : 1);
      time -= offset * 60000;
    }
    return time;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function splitTags(text: string | null | undefined): string[] {
  return (text ?? "").split(/\s+/).filter(Boolean);
}

function ratingFromLetter(rating: string | null | undefined): ContentRating {
  switch ((rating ?? "").toLowerCase()) {
    case "g":
    case "s":
    case "safe":
    case "general":
      return ContentRating.EVERYONE;
    case "q":
    case "questionable":
    case "sensitive":
      return ContentRating.MATURE;
    default:
      return ContentRating.ADULT;
  }
}

// ---------------------------------------------------------------------------
// rule34.xxx and Gelbooru: the Gelbooru "dapi" format, API key required.

export interface DapiPost {
  id: number | string;
  file_url?: string;
  preview_url?: string;
  sample_url?: string;
  tags?: string;
  rating?: string;
  score?: number | string | null;
  created_at?: string;
  md5?: string;
  hash?: string;
  parent_id?: string | number | null;
  has_children?: string | boolean;
}

function dapiPost(site: SiteId, post: DapiPost): BooruPost | undefined {
  if (!isImage(post.file_url)) return undefined;
  return {
    site,
    id: String(post.id),
    fileUrl: post.file_url,
    previewUrl: post.preview_url || post.sample_url || post.file_url,
    sampleUrl: post.sample_url || undefined,
    tags: splitTags(post.tags),
    artists: [],
    characters: [],
    copyrights: [],
    score: Number(post.score) || 0,
    rating: ratingFromLetter(post.rating),
    isGif: GIF_FILE.test(post.file_url),
    createdAt: parseDate(post.created_at),
    md5: md5Of(post.file_url, post.md5 ?? post.hash),
    parentId: idOrUndefined(post.parent_id),
    hasChildren: post.has_children === true || post.has_children === "true",
  };
}

/** rule34.xxx's JSON leaves out the upload date, so it is read as XML. */
function dapiXmlPosts(xml: string, name: string): DapiPost[] {
  const text = xml.trim();
  if (!text) return [];
  if (text.startsWith("[") || text.startsWith("{")) {
    const json = JSON.parse(text) as DapiPost[] | { post?: DapiPost[] };
    return Array.isArray(json) ? json : (json.post ?? []);
  }
  if (!text.startsWith("<")) throw new Error(`${name}: ${text.slice(0, 160)}`);
  const $ = cheerio.load(text, { xmlMode: true });
  const failure = $("response[success='false']").attr("reason");
  if (failure) throw new Error(`${name}: ${failure}`);
  return $("post")
    .toArray()
    .map((el) => $(el).attr() as unknown as DapiPost);
}

interface DapiOptions {
  /** Most posts one request returns. */
  maxBatch: number;
  /** Read as XML when the site's JSON leaves out file links or dates. */
  xml: boolean;
  /** Set for sites that only answer with a user ID and API key. */
  keySite?: "rule34xxx" | "gelbooru";
  /** The site understands sort:random. */
  randomTag: boolean;
  /** Where artist, character and series labels come from. */
  tagSource: "tag_info" | "tag_index" | "html";
}

function dapiSite(id: SiteId, name: string, base: string, gifTags: string[], options: DapiOptions): Site {
  const orGroups = new Map<string, string>();
  const site: Site = {
    id,
    name,
    maxBatch: options.maxBatch,
    requestDelay: 0,
    tagLimit: 40,
    sorts: ["new", "score", "gif", "random"],
    needsKey: !!options.keySite,
    async search(tags, page, sort, beforeId, limit = PAGE_SIZE, window) {
      if (sort === "random" && !options.randomTag) return randomJump(site, tags, limit);
      const extra =
        sort === "score"
          ? ["sort:score:desc", "-video"]
          : sort === "gif"
            ? gifTags
            : sort === "random"
              ? ["sort:random", "-video"]
              : [];
      if (beforeId) extra.push(`id:<${beforeId}`);
      // No date search on these sites, but post IDs grow with time: limit
      // Popular to posts newer than the first post of the window.
      if (sort === "score" && window && window !== "all") {
        const since = await firstIdSince(Date.now() - WINDOW_DAYS[window] * 86_400_000);
        if (since) extra.push(`id:>${since}`);
      }
      // rule34.xxx's own wildcards only work at the end of a tag: others
      // become an OR group of the most-used matching tags.
      if (id === "rule34xxx") tags = await Promise.all(tags.map((t) => orGroup(t)));
      // Each tag inside an OR group counts toward the site's limit; the
      // server-side exclusions give up that room (the filter still applies here).
      const grouped = tags.reduce((n, t) => n + (t.startsWith("( ") ? t.split(" ~ ").length - 1 : 0), 0);
      checkTagLimit(site, tags, extra);
      const query = withExclusions(tags, extra, site.tagLimit - grouped);
      // Random: every load is a new draw, so the page number doesn't matter.
      const pid = beforeId || sort === "random" ? 0 : page - 1;
      const posts = await dapiRequest(`limit=${limit}&pid=${pid}&tags=${encodeURIComponent(query.join(" "))}`);
      return {
        posts: onlyGifs(
          posts.map((p) => dapiPost(id, p)).filter((p): p is BooruPost => !!p),
          sort,
        ),
        hasMore: sort === "random" ? posts.length > 0 : posts.length >= limit,
        lastId: lowestId(posts.map((p) => p.id)),
      };
    },
    async postCount(tags) {
      // limit=0 returns just the count in the XML header.
      const { body } = await get(
        `${base}/index.php?page=dapi&s=post&q=index&limit=0&tags=${encodeURIComponent(tags.join(" "))}${authParams()}`,
      );
      const count = body.match(/<posts[^>]*\bcount="(\d+)"/)?.[1];
      return count === undefined ? undefined : Number(count);
    },
    async suggestTag(word) {
      if (id === "gelbooru") {
        const { body } = await get(`${base}/index.php?page=autocomplete2&type=tag_query&limit=20&term=${encodeURIComponent(wordsOf(word)[0] ?? word)}`);
        const list = parseJson<{ value?: string; post_count?: string }[]>(body, name) ?? [];
        const regex = wordsRegex(wordsOf(word));
        return byCount(list.map((t) => ({ name: t.value ?? "", count: Number(t.post_count) || 0 })), (n) => regex.test(n))[0];
      }
      // Prefix matches for the whole text and its first word, plus any tag
      // holding every word in order; the most-used one wins.
      const words = wordsOf(word);
      const regex = wordsRegex(words);
      const lists = await Promise.all([
        autocompleteTags(base, word).catch(() => []),
        words.length > 1 ? autocompleteTags(base, words[0]!).catch(() => []) : Promise.resolve([]),
        dapiPatternTags(base, `*${words.join("*")}*`, authParams()).catch(() => []),
      ]);
      return byCount(lists.flat(), (name) => regex.test(name))[0];
    },
    async tagTypes(post) {
      return options.tagSource === "tag_info"
        ? tagInfoTypes(post)
        : options.tagSource === "tag_index"
          ? tagIndexTypes(post)
          : htmlTagTypes(post);
    },
    async getPost(postId) {
      const posts = await dapiRequest(`id=${encodeURIComponent(postId)}`);
      return posts[0] ? dapiPost(id, posts[0]) : undefined;
    },
    async variants(post) {
      const posts = await dapiRequest(`limit=100&pid=0&tags=${encodeURIComponent(`parent:${post.id}`)}`);
      return posts.map((p) => dapiPost(id, p)).filter((p): p is BooruPost => !!p && p.id !== post.id);
    },
  };

  /**
   * The ID of a post uploaded around `time`. Post IDs grow with time, so this
   * keeps one post known to be older than `time` and one known to be newer,
   * and narrows the gap between them. It only ever returns the older one, so
   * Popular can reach a little further back but never comes up empty. Saved
   * for the day.
   */
  async function firstIdSince(time: number): Promise<number | undefined> {
    const day = new Date(time).toISOString().slice(0, 10);
    const key = `r34_since2_${id}_${day}`;
    const saved = Number(Application.getState(key));
    if (saved > 0) return saved;
    type Point = { id: number; t: number };
    // The newest post below `below` (or the newest post of all).
    const probe = async (below?: number): Promise<Point | undefined> => {
      const tags = below ? `&tags=${encodeURIComponent(`id:<${below}`)}` : "";
      const post = (await dapiRequest(`limit=1&pid=0${tags}`))[0];
      const t = parseDate(post?.created_at);
      return post && t ? { id: Number(post.id), t } : undefined;
    };
    let newer = await probe();
    if (!newer) return undefined;
    if (newer.t <= time) return newer.id;
    // Step back, doubling each time, until a post is old enough.
    let older: Point | undefined;
    let step = Math.max(1000, Math.floor(newer.id * 0.005));
    for (let i = 0; i < 14 && !older; i++) {
      const p = await probe(Math.max(1, newer.id - step));
      if (!p) break;
      if (p.t <= time) older = p;
      else newer = p;
      step *= 2;
    }
    if (!older) return undefined;
    // Narrow the gap to within six hours, guessing from the upload rate.
    for (let i = 0; i < 12 && newer.t - older.t > 6 * 3_600_000 && newer.id - older.id > 1; i++) {
      const share = (time - older.t) / (newer.t - older.t);
      const guess = Math.min(newer.id - 1, Math.max(older.id + 1, Math.round(older.id + (newer.id - older.id) * share)));
      const p = await probe(guess + 1);
      if (!p || p.id === older.id || p.id === newer.id) break;
      if (p.t <= time) older = p;
      else newer = p;
    }
    Application.setState(older.id, key);
    registerKey(key);
    return older.id;
  }

  async function orGroup(tag: string): Promise<string> {
    if (!tag.includes("*") || tag.startsWith("-") || /^[^*]+\*$/.test(tag)) return tag;
    let group = orGroups.get(tag);
    if (!group) {
      const regex = wildcardRegex(tag);
      const names = byCount(await dapiPatternTags(base, tag, authParams()), (n) => regex.test(n)).slice(0, 10);
      group = names.length > 1 ? `( ${names.join(" ~ ")} )` : (names[0] ?? tag);
      orGroups.set(tag, group);
    }
    return group;
  }

  /** rule34.xxx: its JSON lists each tag's type when asked for tag_info. */
  async function tagInfoTypes(post: BooruPost): Promise<TagTypes | undefined> {
    const { body } = await get(`${base}/index.php?page=dapi&s=post&q=index&json=1&fields=tag_info&id=${post.id}${authParams()}`);
    const json = parseJson<{ tag_info?: { tag: string; type: string }[] }[]>(body, name);
    const info = json?.[0]?.tag_info;
    if (!info) return undefined;
    const of = (type: string) => info.filter((t) => t.type === type).map((t) => t.tag);
    return { artists: of("artist"), characters: of("character"), copyrights: of("copyright") };
  }

  /** Gelbooru: the tag API takes a post's tags and returns their types (1 artist, 3 series, 4 character). */
  async function tagIndexTypes(post: BooruPost): Promise<TagTypes | undefined> {
    const names = post.tags.slice(0, 100).join(" ");
    const { body } = await get(
      `${base}/index.php?page=dapi&s=tag&q=index&json=1&limit=100&names=${encodeURIComponent(names)}${authParams()}`,
    );
    const json = parseJson<{ tag?: { name: string; type: number | string }[] } | { name: string; type: number | string }[]>(body, name);
    const list = (Array.isArray(json) ? json : json?.tag) ?? [];
    if (!list.length) return undefined;
    const of = (type: number) => list.filter((t) => Number(t.type) === type).map((t) => t.name);
    return { artists: of(1), characters: of(4), copyrights: of(3) };
  }

  /** TBIB: its API has no tag types, but the post page labels each tag. */
  async function htmlTagTypes(post: BooruPost): Promise<TagTypes | undefined> {
    const { body } = await get(`${base.replace("api.", "")}/index.php?page=post&s=view&id=${post.id}`);
    const $ = cheerio.load(body);
    const of = (type: string) =>
      $(`li.tag-type-${type} > a`)
        .toArray()
        .map((el) => $(el).text().trim().replace(/\s+/g, "_"))
        .filter((t) => t && t !== "?");
    const result = { artists: of("artist"), characters: of("character"), copyrights: of("copyright") };
    return result.artists.length || result.characters.length || result.copyrights.length ? result : undefined;
  }

  function authParams(): string {
    if (!options.keySite) return "";
    const credentials = getCredentials(options.keySite);
    if (!credentials) throw new Error(`${name} needs your user ID and API key. Add them in the R34 extension settings.`);
    return `&user_id=${encodeURIComponent(credentials.userId)}&api_key=${encodeURIComponent(credentials.apiKey)}`;
  }

  async function dapiRequest(params: string): Promise<DapiPost[]> {
    let auth = "";
    if (options.keySite) {
      const credentials = getCredentials(options.keySite);
      if (!credentials) {
        throw new Error(`${name} needs your user ID and API key. Add them in the R34 extension settings.`);
      }
      auth = `&user_id=${encodeURIComponent(credentials.userId)}&api_key=${encodeURIComponent(credentials.apiKey)}`;
    }
    const json1 = options.xml ? "" : "json=1&";
    const { status, body } = await get(`${base}/index.php?page=dapi&s=post&q=index&${json1}${params}${auth}`);
    // rule34.xxx answers a wrong or missing key with a 200 and an <error>.
    if (status === 401 || status === 403 || /<error>[^<]*authentication/i.test(body)) {
      throw new Error(`${name} rejected the user ID or API key. Check them in the R34 extension settings.`);
    }
    const siteError = body.match(/^\s*(?:<\?xml[^>]*>)?\s*<error>([^<]*)<\/error>/i)?.[1];
    if (siteError) throw new Error(`${name}: ${siteError}`);
    if (options.xml) return dapiXmlPosts(body, name);
    const json = parseJson<DapiPost[] | { post?: DapiPost[] }>(body, name);
    if (!json) return [];
    return Array.isArray(json) ? json : (json.post ?? []);
  }

  return site;
}

// ---------------------------------------------------------------------------
// e621

/**
 * e621 changed its API in late 2026: results come as a plain list, files under
 * files.original / files.preview.jpg, the score under stats, and tags as one
 * flat list. Both the old and new shapes are read.
 */
export interface E621Post {
  id: number;
  file?: { url: string | null };
  preview?: { url: string | null };
  sample?: { url: string | null };
  files?: {
    original?: { url?: string | null };
    preview?: { jpg?: string | null; webp?: string | null };
    sample?: { jpg?: string | null; webp?: string | null };
  };
  tags: Record<string, string[]> | string[];
  score?: { total: number };
  stats?: { score?: { total?: number } };
  rating: string;
  created_at?: string;
  relationships?: { parent_id?: number | null; children?: number[]; has_children?: boolean };
}

export function e621Post(post: E621Post): BooruPost | undefined {
  const fileUrl = post.files?.original?.url ?? post.file?.url;
  if (!isImage(fileUrl)) return undefined;
  const grouped = Array.isArray(post.tags) ? {} : (post.tags ?? {});
  const allTags = Array.isArray(post.tags) ? post.tags : Object.values(grouped).flat();
  return {
    site: "e621",
    id: String(post.id),
    fileUrl,
    previewUrl: post.files?.preview?.jpg || post.files?.sample?.jpg || post.preview?.url || post.sample?.url || fileUrl,
    sampleUrl: post.files?.sample?.jpg || post.sample?.url || undefined,
    tags: allTags,
    artists: (grouped.artist ?? []).filter((a) => !["conditional_dnp", "sound_warning", "unknown_artist"].includes(a)),
    characters: grouped.character ?? [],
    copyrights: grouped.copyright ?? [],
    score: post.stats?.score?.total ?? post.score?.total ?? 0,
    rating: ratingFromLetter(post.rating),
    isGif: GIF_FILE.test(fileUrl),
    createdAt: parseDate(post.created_at),
    md5: md5Of(fileUrl),
    parentId: idOrUndefined(post.relationships?.parent_id),
    hasChildren: !!post.relationships?.children?.length || !!post.relationships?.has_children,
    childIds: post.relationships?.children?.map(String),
  };
}

const e621: Site = {
  id: "e621",
  name: "e621",
  maxBatch: 320,
  // e621 asks for at most 2 requests a second.
  requestDelay: 0.5,
  tagLimit: 40,
  sorts: ["new", "score", "gif", "random"],
  needsKey: false,
  async search(tags, page, sort, beforeId, limit = PAGE_SIZE, window) {
    // Top-scored posts are mostly videos, which Paperback can't show, so
    // videos are left out on e621's side. Popular covers the given window;
    // with no window and no tags it's this week.
    const span = window ?? (tags.length === 0 ? "week" : "all");
    const extra =
      sort === "score"
        ? ["order:score", ...(span !== "all" ? [`date:${span}`] : [])]
        : sort === "gif"
          ? ["type:gif"]
          : sort === "random"
            ? ["order:random"]
            : [];
    if (sort === "random") page = 1;
    checkTagLimit(e621, tags, extra);
    const query = withExclusions(tags, [...extra, "-type:webm", "-type:mp4", "-type:swf"], e621.tagLimit);
    const { body } = await get(
      `https://e621.net/posts.json?limit=${limit}&page=${beforeId ? `b${beforeId}` : page}&tags=${encodeURIComponent(query.join(" "))}`,
    );
    const json = parseJson<E621Post[] | { posts?: E621Post[]; message?: string; success?: boolean }>(body, "e621");
    if (json && !Array.isArray(json) && json.success === false) throw new Error(`e621: ${json.message ?? "search failed"}`);
    const posts = (Array.isArray(json) ? json : json?.posts) ?? [];
    return {
      posts: onlyGifs(posts.map(e621Post).filter((p): p is BooruPost => !!p), sort),
      hasMore: posts.length >= limit,
      lastId: lowestId(posts.map((p) => p.id)),
    };
  },
  async postCount(tags) {
    // e621 has no post count for searches; one plain tag's count is on the tag.
    if (tags.length !== 1 || /^[-~]|[*:]/.test(tags[0]!)) return undefined;
    const { body } = await get(`https://e621.net/tags.json?search%5Bname%5D=${encodeURIComponent(tags[0]!)}`);
    const list = parseJson<{ post_count: number }[] | object>(body, "e621");
    return Array.isArray(list) ? list[0]?.post_count : undefined;
  },
  async suggestTag(word) {
    const { body } = await get(
      `https://e621.net/tags.json?limit=5&search%5Border%5D=count&search%5Bname_matches%5D=${encodeURIComponent(`*${wordsOf(word).join("*")}*`)}`,
    );
    const list = parseJson<{ name: string; post_count: number }[] | object>(body, "e621");
    return Array.isArray(list) ? byCount(list.map((t) => ({ name: t.name, count: t.post_count })))[0] : undefined;
  },
  async tagTypes(post) {
    // e621's newer post format lists tags without categories: look them up
    // (1 artist, 3 series, 4 character).
    const names = post.tags.slice(0, 300).join(",");
    const { body } = await get(`https://e621.net/tags.json?limit=320&search%5Bname%5D=${encodeURIComponent(names)}`);
    const list = parseJson<{ name: string; category: number }[] | { tags?: unknown }>(body, "e621");
    if (!Array.isArray(list) || !list.length) return undefined;
    const of = (category: number) => list.filter((t) => t.category === category).map((t) => t.name);
    return {
      artists: of(1).filter((a) => !["conditional_dnp", "sound_warning", "unknown_artist"].includes(a)),
      characters: of(4),
      copyrights: of(3),
    };
  },
  async getPost(id) {
    const { status, body } = await get(`https://e621.net/posts/${encodeURIComponent(id)}.json`);
    if (status === 404) return undefined;
    const json = parseJson<E621Post | { post?: E621Post }>(body, "e621");
    const post = json && "post" in json ? json.post : (json as E621Post | undefined);
    return post?.id ? e621Post(post) : undefined;
  },
  async variants(post) {
    const ids = post.childIds ?? [];
    if (!ids.length) return [];
    const { body } = await get(`https://e621.net/posts.json?limit=100&tags=${encodeURIComponent(`id:${ids.slice(0, 100).join(",")}`)}`);
    const json = parseJson<E621Post[] | { posts?: E621Post[] }>(body, "e621");
    return ((Array.isArray(json) ? json : json?.posts) ?? []).map(e621Post).filter((p): p is BooruPost => !!p);
  },
};

// ---------------------------------------------------------------------------
// Danbooru: 2 tags per search without an account, so exclusions are checked
// on each post instead of sent with the search.

export interface DanbooruPost {
  id: number;
  file_url?: string;
  large_file_url?: string;
  preview_file_url?: string;
  tag_string?: string;
  tag_string_artist?: string;
  tag_string_character?: string;
  tag_string_copyright?: string;
  score?: number;
  rating?: string;
  created_at?: string;
  md5?: string;
  parent_id?: number | null;
  has_children?: boolean;
}

export function danbooruPost(post: DanbooruPost): BooruPost | undefined {
  if (!isImage(post.file_url)) return undefined;
  return {
    site: "danbooru",
    id: String(post.id),
    fileUrl: post.file_url,
    previewUrl: post.preview_file_url || post.large_file_url || post.file_url,
    sampleUrl: post.large_file_url || undefined,
    tags: splitTags(post.tag_string),
    artists: splitTags(post.tag_string_artist),
    characters: splitTags(post.tag_string_character),
    copyrights: splitTags(post.tag_string_copyright),
    score: post.score ?? 0,
    rating: ratingFromLetter(post.rating),
    isGif: GIF_FILE.test(post.file_url),
    createdAt: parseDate(post.created_at),
    md5: md5Of(post.file_url, post.md5),
    parentId: idOrUndefined(post.parent_id),
    hasChildren: !!post.has_children,
  };
}

const danbooru: Site = {
  id: "danbooru",
  name: "Danbooru",
  maxBatch: 200,
  requestDelay: 0,
  tagLimit: 2,
  sorts: ["new", "score", "gif", "random"],
  needsKey: false,
  async search(tags, page, sort, beforeId, limit = PAGE_SIZE, window) {
    // order:rank is Danbooru's "popular right now"; order:score across the
    // whole site times out, but within an age window it's fast. The window
    // takes both free search tags, so it only applies with no other tags.
    const age = { day: "1d", week: "1w", month: "1mo", year: "1y" } as Record<string, string>;
    const windowed = sort === "score" && window && window !== "all" && tags.length === 0;
    const extra = windowed
      ? ["order:score", `age:<${age[window ?? "week"]}`]
      : sort === "score"
        ? ["order:rank"]
        : sort === "gif"
          ? ["filetype:gif"]
          : [];
    // order:random times out on Danbooru; its random option doesn't, and
    // doesn't use up a search tag.
    const random = sort === "random" ? "&random=true" : "";
    if (sort === "random") page = 1;
    checkTagLimit(danbooru, tags, extra);
    const query = [...tags, ...extra];
    const { body } = await get(
      `https://danbooru.donmai.us/posts.json?limit=${limit}&page=${beforeId ? `b${beforeId}` : page}${random}&tags=${encodeURIComponent(query.join(" "))}`,
    );
    const json = parseJson<DanbooruPost[] | { message?: string }>(body, "Danbooru");
    if (json && !Array.isArray(json)) throw new Error(`Danbooru: ${json.message ?? "search failed"}`);
    const posts = json ?? [];
    return {
      posts: onlyGifs(posts.map(danbooruPost).filter((p): p is BooruPost => !!p), sort),
      hasMore: posts.length >= limit,
      lastId: lowestId(posts.map((p) => p.id)),
    };
  },
  async postCount(tags) {
    const { body } = await get(`https://danbooru.donmai.us/counts/posts.json?tags=${encodeURIComponent(tags.join(" "))}`);
    const count = parseJson<{ counts?: { posts?: number } }>(body, "Danbooru")?.counts?.posts;
    return typeof count === "number" ? count : undefined;
  },
  async suggestTag(word) {
    const { body } = await get(
      `https://danbooru.donmai.us/tags.json?limit=5&search%5Border%5D=count&search%5Bname_matches%5D=${encodeURIComponent(`*${wordsOf(word).join("*")}*`)}`,
    );
    const list = parseJson<{ name: string; post_count: number }[] | object>(body, "Danbooru");
    return Array.isArray(list) ? byCount(list.map((t) => ({ name: t.name, count: t.post_count })))[0] : undefined;
  },
  async getPost(id) {
    const { status, body } = await get(`https://danbooru.donmai.us/posts/${encodeURIComponent(id)}.json`);
    if (status === 404) return undefined;
    const post = parseJson<DanbooruPost>(body, "Danbooru");
    return post ? danbooruPost(post) : undefined;
  },
  async variants(post) {
    const { body } = await get(`https://danbooru.donmai.us/posts.json?limit=100&tags=${encodeURIComponent(`parent:${post.id}`)}`);
    const json = parseJson<DanbooruPost[]>(body, "Danbooru");
    return (Array.isArray(json) ? json : []).map(danbooruPost).filter((p): p is BooruPost => !!p && p.id !== post.id);
  },
};

// ---------------------------------------------------------------------------
// rule34.paheal.net: Danbooru-style XML API, 3 tags per search.

/**
 * Paheal answers with a web page instead of XML when it's showing a
 * Cloudflare check or an error: say which, so the error is useful.
 */
function checkPaheal(status: number, body: string): void {
  const text = body.trim();
  if (text.startsWith("<posts") || text.startsWith("<?xml") || text.startsWith("{") || text.startsWith("[")) return;
  if (/challenges\.cloudflare\.com|just a moment|cf-chl|cf_chl|attention required/i.test(text.slice(0, 6000))) {
    throw new CloudflareError(
      { url: "https://rule34.paheal.net/", method: "GET" },
      "rule34.paheal.net is showing a Cloudflare check. Complete it, then try again.",
    );
  }
  const title = text.match(/<title[^>]*>([^<]*)/i)?.[1]?.replace(/\s+/g, " ").trim();
  const shown = title || text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "an empty reply";
  throw new Error(`rule34.paheal.net sent a page instead of results (status ${status}): ${shown}`);
}

function pahealPosts(xml: string): BooruPost[] {
  if (!xml.trim().startsWith("<posts") && !xml.trim().startsWith("<?xml")) {
    throw new Error("rule34.paheal.net sent something other than search results.");
  }
  const $ = cheerio.load(xml, { xmlMode: true });
  return $("post")
    .toArray()
    .map((el): BooruPost | undefined => {
      const a = $(el).attr();
      // Paheal's file links have no extension; the type is in file_name.
      if (!a?.file_url || !IMAGE_FILE.test(a.file_name ?? "")) return undefined;
      return {
        site: "paheal",
        id: a.id ?? "",
        fileUrl: a.file_url,
        previewUrl: a.preview_url || a.file_url,
        tags: splitTags(a.tags),
        artists: [],
        characters: [],
        copyrights: [],
        score: Number(a.score) || 0,
        rating: ContentRating.ADULT,
        isGif: GIF_FILE.test(a.file_name ?? ""),
        // Paheal's dates have no time zone; they are UTC.
        createdAt: parseDate(a.date ? `${a.date}Z` : undefined),
        md5: md5Of(a.file_url, a.md5),
      };
    })
    .filter((p): p is BooruPost => !!p && !!p.id);
}

/** Paheal's autocomplete: tags starting with `word`, with counts. */
async function pahealTags(word: string): Promise<{ name: string; count: number }[]> {
  const { status, body } = await get(`https://rule34.paheal.net/api/internal/autocomplete?s=${encodeURIComponent(word)}`);

  checkPaheal(status, body);
  const json = parseJson<Record<string, { count?: number } | number>>(body, "rule34.paheal.net") ?? {};
  return Object.entries(json).map(([name, v]) => ({ name, count: typeof v === "number" ? v : Number(v?.count) || 0 }));
}

const paheal: Site = {
  id: "paheal",
  name: "rule34.paheal.net",
  maxBatch: 100,
  requestDelay: 0,
  tagLimit: 3,
  sorts: ["new", "gif", "random"],
  needsKey: false,
  async search(tags, page, sort, beforeId, limit = PAGE_SIZE) {
    if (sort === "random") return randomJump(paheal, tags, limit);
    const extra = sort === "gif" ? ["gif"] : [];
    // Deep page numbers send paheal back to the newest posts, so albums page
    // with an id< tag, which counts toward the 3-tag limit.
    if (beforeId) extra.push(`id<${beforeId}`);
    checkTagLimit(paheal, tags, extra);
    const query = withExclusions(tags, extra, paheal.tagLimit);
    const { status, body } = await get(
      `https://rule34.paheal.net/api/danbooru/find_posts?limit=${limit}&page=${beforeId ? 1 : page}&tags=${encodeURIComponent(query.join(" "))}`,
    );

    checkPaheal(status, body);
    const raw = [...body.matchAll(/<post [^>]*?\bid=['"](\d+)['"]/g)].map((m) => m[1]);
    const posts = onlyGifs(pahealPosts(body), sort);
    const count = Number(body.match(/<posts[^>]*count='(\d+)'/)?.[1] ?? 0);
    const hasMore = beforeId ? raw.length >= limit : page * limit < count;
    return { posts, hasMore, lastId: lowestId(raw) };
  },
  async postCount(tags) {
    const { status, body } = await get(
      `https://rule34.paheal.net/api/danbooru/find_posts?limit=1&tags=${encodeURIComponent(tags.join(" "))}`,
    );

    checkPaheal(status, body);
    const count = body.match(/<posts[^>]*count='(\d+)'/)?.[1];
    return count === undefined ? undefined : Number(count);
  },
  async suggestTag(word) {
    const words = wordsOf(word);
    const regex = wordsRegex(words);
    const lists = await Promise.all([pahealTags(word), words.length > 1 ? pahealTags(words[0]!) : Promise.resolve([])]);
    return byCount(lists.flat(), (name) => regex.test(name))[0];
  },
  async getPost(id) {
    const { status, body } = await get(`https://rule34.paheal.net/api/danbooru/find_posts?id=${encodeURIComponent(id)}`);

    checkPaheal(status, body);
    return pahealPosts(body)[0];
  },
};

/**
 * yande.re (Moebooru): high-resolution anime art and scans. Posts carry
 * dates, scores and sample images; tag types come from the site's tag
 * summary. It hosts almost no GIFs, so it has no GIFs sort.
 */
export interface YanderePost {
  id: number;
  tags: string;
  created_at?: number;
  score?: number;
  rating?: string;
  file_url?: string;
  sample_url?: string;
  preview_url?: string;
  jpeg_url?: string;
  md5?: string;
  parent_id?: number | null;
  has_children?: boolean;
}

export function yanderePost(post: YanderePost): BooruPost | undefined {
  const fileUrl = post.file_url;
  if (!isImage(fileUrl)) return undefined;
  const tags = splitTags(post.tags);
  return {
    site: "yandere",
    id: String(post.id),
    fileUrl,
    previewUrl: post.preview_url || post.sample_url || fileUrl,
    sampleUrl: post.sample_url || post.jpeg_url || undefined,
    tags,
    // Tag types come from the site's tag summary (see yandereTags.ts).
    ...classifyYandere(tags),
    score: post.score ?? 0,
    rating: ratingFromLetter(post.rating),
    isGif: GIF_FILE.test(fileUrl),
    createdAt: post.created_at ? post.created_at * 1000 : undefined,
    md5: md5Of(fileUrl, post.md5),
    parentId: idOrUndefined(post.parent_id),
    hasChildren: !!post.has_children,
  };
}

async function yandereRequest(tags: string[], page: number, limit: number): Promise<YanderePost[]> {
  await ensureYandereTags();
  const { status, body } = await get(
    `https://yande.re/post.json?limit=${limit}&page=${page}&tags=${encodeURIComponent(tags.join(" "))}`,
  );
  if (status >= 400) throw new Error(`yande.re returned an error (status ${status}).`);
  const json = parseJson<YanderePost[] | { reason?: string; message?: string }>(body, "yande.re");
  if (json && !Array.isArray(json)) throw new Error(`yande.re: ${json.reason ?? json.message ?? "search failed"}`);
  return json ?? [];
}

const yandere: Site = {
  id: "yandere",
  name: "yande.re",
  maxBatch: 1000,
  requestDelay: 0,
  tagLimit: 6,
  sorts: ["new", "score", "random"],
  needsKey: false,
  async search(tags, page, sort, beforeId, limit = PAGE_SIZE, window) {
    const extra: string[] = [];
    if (sort === "random") {
      extra.push("order:random");
      page = 1;
    }
    if (sort === "score") {
      extra.push("order:score");
      if (window && window !== "all") {
        const since = new Date(Date.now() - WINDOW_DAYS[window] * 86_400_000).toISOString().slice(0, 10);
        extra.push(`date:>=${since}`);
      }
    }
    if (beforeId) extra.push(`id:<${beforeId}`);
    checkTagLimit(yandere, tags, extra);
    const posts = await yandereRequest([...tags, ...extra], beforeId ? 1 : page, limit);
    return {
      posts: posts.map(yanderePost).filter((p): p is BooruPost => !!p),
      hasMore: posts.length >= limit,
      lastId: lowestId(posts.map((p) => p.id)),
    };
  },
  async postCount(tags) {
    const { body } = await get(`https://yande.re/post.xml?limit=1&tags=${encodeURIComponent(tags.join(" "))}`);
    const count = body.match(/<posts[^>]*\bcount="(\d+)"/)?.[1];
    return count === undefined ? undefined : Number(count);
  },
  async suggestTag(word) {
    const { body } = await get(`https://yande.re/tag.json?limit=5&order=count&name=${encodeURIComponent(`*${wordsOf(word).join("*")}*`)}`);
    const list = parseJson<{ name: string; count: number }[]>(body, "yande.re") ?? [];
    return byCount(list)[0];
  },
  async getPost(id) {
    const posts = await yandereRequest([`id:${id}`], 1, 1);
    return posts[0] ? yanderePost(posts[0]) : undefined;
  },
  async variants(post) {
    const posts = await yandereRequest([`parent:${post.id}`], 1, 100);
    return posts.map(yanderePost).filter((p): p is BooruPost => !!p && p.id !== post.id);
  },
};

export const SITES: Site[] = [
  dapiSite("rule34xxx", "rule34.xxx", "https://api.rule34.xxx", ["gif", "-video"], {
    maxBatch: 1000,
    xml: true,
    keySite: "rule34xxx",
    randomTag: true,
    tagSource: "tag_info",
  }),
  e621,
  danbooru,
  dapiSite("gelbooru", "Gelbooru", "https://gelbooru.com", ["animated_gif", "-video"], {
    maxBatch: 100,
    xml: false,
    keySite: "gelbooru",
    randomTag: true,
    tagSource: "tag_index",
  }),
  paheal,
  // TBIB needs no key; its JSON leaves out file links and dates, so it's read as XML.
  dapiSite("tbib", "TBIB", "https://tbib.org", ["gif", "-video"], {
    maxBatch: 1000,
    xml: true,
    randomTag: false,
    tagSource: "html",
  }),
  yandere,
];

// TBIB and paheal ignore wildcards and can't OR tags: expand them here.
withWildcards(getSite("tbib"), async (pattern) => {
  const regex = wildcardRegex(pattern);
  const prefix = pattern.match(/^([^*]+)\*$/)?.[1];
  const list = prefix ? await autocompleteTags("https://tbib.org", prefix) : await dapiPatternTags("https://tbib.org", pattern);
  return byCount(list, (name) => regex.test(name));
});
withWildcards(getSite("paheal"), async (pattern) => {
  const prefix = pattern.match(/^([^*]+)\*$/)?.[1];
  if (!prefix) throw new Error("rule34.paheal.net can only match the end of a tag, like zelda*.");
  const regex = wildcardRegex(pattern);
  return byCount(await pahealTags(prefix), (name) => regex.test(name));
});

export function getSite(id: string): Site {
  const site = SITES.find((s) => s.id === id);
  if (!site) throw new Error(`Unknown site: ${id}`);
  return site;
}
