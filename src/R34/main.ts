import {
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  CloudflareError,
  type Cookie,
  CookieStorageInterceptor,
  ContentRating,
  type DiscoverSection,
  type DiscoverSectionItem,
  DiscoverSectionType,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type TagSection,
  type UpdateManager,
} from "@paperback/types";
import {
  type Album,
  albumId,
  albumProgress,
  albumTitle,
  allSitesPartId,
  type AlbumMonth,
  formatMonth,
  isAlbumId,
  loadAlbumMonth,
  loadAlbumPosts,
  parseAlbumId,
  savedMd5,
  savedMonths,
  type SavedPost,
  syncAlbum,
} from "./album";
import { registerAlbum, registeredAlbums } from "./savedData";
import { previewFromFile } from "./thumbs";
import { isAllowed, parseTagList, searchAsksForExcluded } from "./filter";
import type { BooruPost, R34Metadata } from "./models";
import type pbconfig from "./pbconfig";
import { isSeen, markSeen } from "./seen";
import {
  getPool,
  isPoolId,
  MAX_POOL_POSTS,
  parsePoolId,
  type Pool,
  poolMangaId,
  poolPreview,
  poolPosts,
  POOL_SITE_NAME,
  POOL_SITES,
  type PoolSite,
  searchPools,
} from "./pools";
import { defaultSearch, passesFilters, R34SearchForm, type R34SearchMeta } from "./searchForm";
import {
  getCredentials,
  getHiddenArtistsText,
  getHiddenSeriesText,
  getHiddenTagsText,
  getHomeRows,
  getHomeSites,
  getAlbumFilters,
  getDefaultFilters,
  getAlbumNewestFirst,
  getAlbumPosts,
  getAlbumsFeed,
  getHideSeen,
  getHideVariants,
  getHomeSorts,
  getPopularWindow,
  getSharpThumbnails,
  setSiteChecker,
  R34SettingsForm,
} from "./settings";
import { R34Interceptor, setPahealAgent } from "./interceptor";
import { getSite, SITES, type Site, type SortOrder } from "./sites";

const SORT_LABELS: Record<SortOrder, string> = { new: "Newest", score: "Popular", gif: "GIFs", random: "Random" };
/** Home rows per site, in this order; "pools" only on e621 and Danbooru. */
type RowSort = SortOrder | "pools";
const HOME_ORDER: RowSort[] = ["score", "new", "gif", "random", "pools"];
const HOME_TITLES: Record<RowSort, string> = { score: "Popular", new: "Latest", gif: "GIFs", random: "Random", pools: "Pools" };
const ALL_SORTS: SortOrder[] = ["new", "score", "gif", "random"];
/** Posts in an album's Best of chapter. */
const BEST_OF = 100;
/** Pool chapters hold this many pages each. */
const POOL_CHAPTER = 100;

function hasPools(site: Site): boolean {
  return (POOL_SITES as string[]).includes(site.id);
}

/** Paperback IDs allow letters, digits and ._-@()[]%?#+=/&: only. */
function sortId(site: Site | "all", sort: RowSort): string {
  return `${site === "all" ? "all" : site.id}-${sort}`;
}

function parseSortId(id: string): [string, RowSort] {
  const [siteId, sort] = id.split("-");
  return [siteId ?? "", (sort ?? "new") as RowSort];
}

function isUsable(site: Site): boolean {
  return !site.needsKey || !!getCredentials(site.id as "rule34xxx" | "gelbooru");
}

function pretty(tag: string): string {
  return tag.replace(/_/g, " ").trim();
}

function tagId(value: string): string {
  return value.replace(/\s+/g, "_").replace(/[^a-zA-Z0-9._\-@()[\]%?#+=/&:]/g, "") || "tag";
}

function postTitle(post: BooruPost, siteName: string): string {
  const characters = post.characters.slice(0, 2).map(pretty);
  const series = post.copyrights[0] ? pretty(post.copyrights[0]) : "";
  const artist = post.artists[0] ? pretty(post.artists[0]) : "";
  let title = characters.join(", ");
  if (series && !title) title = series;
  else if (series) title += ` (${series})`;
  if (artist) title = title ? `${title} by ${artist}` : `by ${artist}`;
  return title || `${siteName} #${post.id}`;
}

/** Small preview, or the mid-size image when Sharper thumbnails is on. */
function thumb(post: BooruPost): string {
  return getSharpThumbnails() ? post.sampleUrl || post.previewUrl : post.previewUrl;
}

/** A filtered search reads on until it has this many posts, up to MAX_FILL_PAGES pages. */
const MIN_FILL = 12;
const MAX_FILL_PAGES = 5;

/** Paperback IDs allow only letters, digits and ._-@()[]%?#+=/&: */
function safeId(text: string): string {
  return text.replace(/[^A-Za-z0-9._\-@()[\]%?#+=/&:]/g, (c) =>
    encodeURIComponent(c).replace(/[!'*~]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`),
  );
}

const ROW_SORT_WORDS: Record<string, SortOrder> = {
  new: "new",
  newest: "new",
  latest: "new",
  score: "score",
  popular: "score",
  gif: "gif",
  gifs: "gif",
  random: "random",
};

/**
 * A custom home row as typed: "e621: dragon -feral (score)". The site is
 * optional (the first site on the home page is used) and so is the sort.
 */
function parseRow(text: string, fallback: Site): { site: Site; tags: string[]; sort: SortOrder } {
  let rest = text.trim();
  let site = fallback;
  const siteMatch = rest.match(/^([a-z0-9.]+)\s*:\s*(.*)$/i);
  if (siteMatch) {
    const name = (siteMatch[1] ?? "").toLowerCase().replace(/\./g, "");
    const found = SITES.find((s) => s.id === name || s.name.toLowerCase().replace(/\./g, "") === name || s.name.toLowerCase().replace(/\./g, "").startsWith(name));
    if (found) {
      site = found;
      rest = siteMatch[2] ?? "";
    }
  }
  let sort: SortOrder = "new";
  const sortMatch = rest.match(/^(.*?)\s*\(([a-z]+)\)\s*$/i);
  if (sortMatch && ROW_SORT_WORDS[(sortMatch[2] ?? "").toLowerCase()]) {
    sort = ROW_SORT_WORDS[(sortMatch[2] ?? "").toLowerCase()] ?? "new";
    rest = sortMatch[1] ?? "";
  }
  if (!site.sorts.includes(sort)) sort = "new";
  return { site, tags: rest.split(/\s+/).filter(Boolean), sort };
}

function encodeId(post: BooruPost): string {
  return `${post.site}:${post.id}`;
}

function decodeId(mangaId: string): { site: Site; postId: string } {
  const [siteId, postId] = mangaId.split(":");
  if (!siteId || !postId) throw new Error("This post link isn't valid.");
  return { site: getSite(siteId), postId };
}

export class R34Extension implements ExtensionImpl<typeof pbconfig> {
  private interceptor = new R34Interceptor("r34-images");
  /** Pools opened this session, with their posts in order. */
  private pools = new Map<string, { pool: Pool; posts: BooruPost[] }>();

  /** Cookies from a passed Cloudflare check (only paheal has shown one). */
  private cookies = new CookieStorageInterceptor({ storage: "stateManager" });

  async cloudflareBypassCompleted(request: Request, cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) this.cookies.setCookie(cookie);
    const agent = Object.entries(request.headers ?? {}).find(([k]) => k.toLowerCase() === "user-agent")?.[1];
    if (agent) setPahealAgent(agent);
  }

  async saveCloudflareBypassCookies(cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) this.cookies.setCookie(cookie);
  }

  async initialise(): Promise<void> {
    this.interceptor.registerInterceptor();
    this.cookies.registerInterceptor();
  }

  /** Hidden tags, artists and series together: on these sites they're all tags. */
  private hiddenTags(): Set<string> {
    return parseTagList([getHiddenTagsText(), getHiddenArtistsText(), getHiddenSeriesText()].join(" "));
  }

  /** Rows and searches: also hides variants and opened posts when those settings are on. */
  private listVisible(posts: BooruPost[]): BooruPost[] {
    const hideVariants = getHideVariants();
    const hideSeen = getHideSeen();
    return this.visible(posts).filter(
      (post) => !(hideVariants && post.parentId) && !(hideSeen && isSeen(encodeId(post))),
    );
  }

  private visible(posts: BooruPost[]): BooruPost[] {
    const hidden = this.hiddenTags();
    return posts.filter((post) => isAllowed(post, hidden));
  }

  /** A single post, or an error if it doesn't exist or isn't allowed. */
  private async loadPost(mangaId: string): Promise<{ site: Site; post: BooruPost }> {
    const { site, postId } = decodeId(mangaId);
    const post = await site.getPost(postId);
    if (!post || !isAllowed(post, this.hiddenTags())) {
      throw new Error("This post isn't available.");
    }
    return { site, post };
  }

  // Home page -----------------------------------------------------------------

  /** Pictures (by MD5) shown by rows of the current home-page load. */
  private homeShown = new Set<string>();
  /** Rows that loaded their first page in this home-page load. */
  private homeRowsLoaded = new Set<string>();

  /** Rows load separately; skip pictures an earlier row already showed. */
  private notShownYet(posts: BooruPost[]): BooruPost[] {
    return posts.filter((post) => {
      if (!post.md5) return true;
      if (this.homeShown.has(post.md5)) return false;
      this.homeShown.add(post.md5);
      return true;
    });
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    // A new home-page load: start the repeat check over.
    this.homeShown.clear();
    this.homeRowsLoaded.clear();
    const home = new Set(getHomeSites());
    const sorts = new Set(getHomeSorts());
    const sites = SITES.filter((site) => home.has(site.id) && isUsable(site));
    const fallback = sites[0] ?? SITES.find(isUsable) ?? getSite("e621");
    const custom = getHomeRows().map((text) => {
      const row = parseRow(text, fallback);
      const label = row.sort === "score" ? " · Popular" : row.sort === "gif" ? " · GIFs" : row.sort === "random" ? " · Random" : "";
      return {
        id: `row:${row.site.id}:${row.sort}:${safeId(row.tags.join(" "))}`,
        title: `${row.site.name}: ${row.tags.join(" ").replace(/_/g, " ")}${label}`,
        type: DiscoverSectionType.simpleCarousel,
      };
    });
    const builtin = sites.flatMap((site) =>
      HOME_ORDER.filter((sort) => sorts.has(sort) && (sort === "pools" ? hasPools(site) : site.sorts.includes(sort))).map((sort) => ({
        id: sortId(site, sort),
        title: `${site.name}: ${HOME_TITLES[sort]}`,
        type: DiscoverSectionType.simpleCarousel,
      })),
    );
    const feed =
      getAlbumsFeed() && registeredAlbums().some((a) => !a.id.includes("@"))
        ? [{ id: "albums-feed", title: "Your Albums: New Posts", type: DiscoverSectionType.simpleCarousel }]
        : [];
    return [...feed, ...custom, ...builtin];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: R34Metadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    if (section.id === "albums-feed") return { items: this.albumsFeed() };
    const custom = section.id.match(/^row:([a-z0-9]+):([a-z]+):(.*)$/);
    let site: Site;
    let sort: SortOrder;
    let tags: string[] = [];
    if (custom) {
      site = getSite(custom[1] ?? "");
      sort = (custom[2] ?? "new") as SortOrder;
      tags = decodeURIComponent(custom[3] ?? "").split(/\s+/).filter(Boolean);
      if (searchAsksForExcluded(tags)) return { items: [] };
    } else {
      const [siteId, sortOrder] = parseSortId(section.id);
      site = getSite(siteId);
      if (sortOrder === "pools") {
        const page = metadata?.page ?? 1;
        const { items, hasMore } = await this.poolList(site.id as PoolSite, "", page);
        return {
          items: items.map((i) => ({
            type: "simpleCarouselItem" as const,
            mangaId: i.mangaId,
            imageUrl: i.imageUrl,
            title: i.title,
            subtitle: i.subtitle,
            contentRating: i.contentRating,
          })),
          metadata: hasMore ? { page: page + 1 } : undefined,
        };
      }
      sort = sortOrder;
    }
    const page = metadata?.page ?? 1;
    // A row asking for its first page again means the home page reloaded.
    if (page === 1) {
      if (this.homeRowsLoaded.has(section.id)) {
        this.homeShown.clear();
        this.homeRowsLoaded.clear();
      }
      this.homeRowsLoaded.add(section.id);
    }
    const result = await site.search(tags, page, sort, undefined, undefined, sort === "score" ? getPopularWindow() : undefined);
    return {
      items: this.notShownYet(this.listVisible(result.posts)).map((post) => ({
        type: "simpleCarouselItem",
        mangaId: encodeId(post),
        imageUrl: thumb(post),
        title: postTitle(post, site.name),
        subtitle: `★ ${post.score}`,
        contentRating: post.rating,
      })),
      metadata: result.hasMore ? { page: page + 1 } : undefined,
    };
  }

  // Search ----------------------------------------------------------------------

  async getSortingOptions(): Promise<SortingOption[]> {
    const perSite = SITES.filter(isUsable).flatMap((site) => [
      ...site.sorts.map((sort) => ({ id: sortId(site, sort), label: `${site.name}: ${SORT_LABELS[sort]}` })),
      ...(hasPools(site) ? [{ id: sortId(site, "pools"), label: `${site.name}: Pools` }] : []),
    ]);
    const all = [
      ...ALL_SORTS.map((sort) => ({ id: sortId("all", sort), label: `All sites: ${SORT_LABELS[sort]}` })),
      { id: sortId("all", "pools"), label: "All sites: Pools" },
    ];
    return [...all, ...perSite];
  }

  async getAdvancedSearchForm(query: SearchQuery<{ search?: R34SearchMeta }>): Promise<AdvancedSearchForm> {
    return new R34SearchForm(query.metadata?.search);
  }

  async getSearchResults(
    query: SearchQuery<{ search?: R34SearchMeta } & R34Metadata>,
    metadata: R34Metadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const fallback = SITES.find(isUsable) ?? getSite("e621");
    const [siteId, rowSort] = parseSortId(sortingOption?.id || sortId(fallback, "new"));
    const tags = (query.title ?? "").trim().split(/\s+/).filter(Boolean);
    if (searchAsksForExcluded(tags)) return { items: [] };
    if (rowSort === "pools") {
      const page = metadata?.page ?? 1;
      const poolSort = (query.metadata?.search ?? defaultSearch()).poolSort ?? "updated";
      if (siteId === "all") {
        // Each pool site's page at once, grouped by site.
        const results = await Promise.all(
          POOL_SITES.map((site) =>
            this.poolList(site, tags.join(" "), page, poolSort)
              .then((r) => ({ site, ...r }))
              .catch(() => ({ site, items: [] as SearchResultItem[], hasMore: false })),
          ),
        );
        const items = results.flatMap(({ site, items }) =>
          items.map((item) => ({ ...item, subtitle: `${POOL_SITE_NAME[site]} · ${item.subtitle ?? ""}` })),
        );
        return { items, metadata: results.some((r) => r.hasMore) ? { page: page + 1 } : undefined };
      }
      const { items, hasMore } = await this.poolList(siteId as PoolSite, tags.join(" "), page, poolSort);
      return { items, metadata: hasMore ? { page: page + 1 } : undefined };
    }
    const sort = rowSort;
    if (siteId === "all") return this.allSitesSearch(tags, sort, metadata?.page ?? 1, query.metadata?.search ?? defaultSearch());
    const site = getSite(siteId);

    const filters = query.metadata?.search ?? defaultSearch();
    const page = metadata?.page ?? 1;
    // Later pages keep the tags the first page settled on.
    let searchTags = metadata?.tags ?? tags;
    let next: number | undefined;
    let posts: BooruPost[] = [];
    let firstVisible: BooruPost | undefined;
    let foundAny = false;
    // Score and rating filters can leave a page nearly empty; read on.
    const read = async () => {
      next = page;
      posts = [];
      firstVisible = undefined;
      foundAny = false;
      for (let n = 0; n < MAX_FILL_PAGES && next !== undefined; n++) {
        const result = await site.search(searchTags, next, sort);
        foundAny ||= result.posts.length > 0 || !!result.lastId;
        const visible = this.listVisible(result.posts);
        firstVisible ??= visible[0];
        posts.push(...visible.filter((post) => passesFilters(filters, post)));
        next = result.hasMore ? next + 1 : undefined;
        if (posts.length >= MIN_FILL) break;
      }
    };
    const counting = page === 1 && tags.length ? this.countFor(site, tags) : Promise.resolve(undefined);
    await read();
    // Nothing at all: a tag is probably misspelled or shortened. Swap in the
    // closest real tag and say so on the first result.
    let fixedFrom: string[] | undefined;
    if (page === 1 && !metadata?.tags && !foundAny && tags.length) {
      const fixed = await this.correctTags(site, tags);
      if (fixed) {
        fixedFrom = tags;
        searchTags = fixed;
        await read();
      }
    }
    const items: SearchResultItem[] = posts.map((post) => ({
      mangaId: encodeId(post),
      imageUrl: thumb(post),
      title: postTitle(post, site.name),
      subtitle: `★ ${post.score}`,
      contentRating: post.rating,
    }));
    // First result: the whole search as an album that can go in the library.
    if (page === 1 && searchTags.length > 0 && firstVisible) {
      const changed = fixedFrom
        ?.map((t, i) => (t !== searchTags[i] ? `${pretty(t)} → ${pretty(searchTags[i] ?? "")}` : ""))
        .filter(Boolean)
        .join(", ");
      // The count is for the typed tags; after a fix it's looked up again.
      const count = fixedFrom ? await this.countFor(site, searchTags) : await counting;
      const total = count !== undefined ? `${count.toLocaleString("en-US")} posts` : "Every post in one place";
      const cover = thumb(posts[0] ?? firstVisible);
      items.unshift(...this.albumEntries(site, sort, searchTags, filters, cover, changed ? `${total} · Searched instead: ${changed}` : total));
    }
    const corrected = searchTags !== tags ? { tags: searchTags } : {};
    return { items, metadata: next !== undefined ? { page: next, ...corrected } : undefined };
  }

  /**
   * The Album entries that lead search results: the whole search, and with a
   * Score filter set, an album that keeps only posts scoring that much.
   */
  private albumEntries(
    site: Site | "all",
    sort: SortOrder,
    tags: string[],
    filters: R34SearchMeta,
    cover: string,
    subtitle: string,
  ): SearchResultItem[] {
    const albumSort: SortOrder = sort === "gif" ? "gif" : "new";
    const placeholder = site === "all" ? getSite("e621") : site;
    const make = (minScore?: number): SearchResultItem => ({
      mangaId: albumId(site, albumSort, tags, minScore),
      imageUrl: cover,
      title: albumTitle({ site: placeholder, sort: albumSort, tags, minScore, allSites: site === "all" }),
      subtitle: minScore ? `Only posts scoring ${minScore} or more` : subtitle,
      contentRating: ContentRating.ADULT,
    });
    const min = Number(filters.minScore) || 0;
    return min > 0 ? [make(), make(min)] : [make()];
  }

  /** Fixed tags found so far, per site: "e621:miku" → "hatsune_miku". */
  private corrections = new Map<string, string>();

  /**
   * Each plain tag that finds nothing on its own is replaced with the site's
   * most-used tag containing it. Undefined when nothing changed.
   */
  private async correctTags(site: Site, tags: string[]): Promise<string[] | undefined> {
    if (!site.suggestTag) return undefined;
    let changed = false;
    const out: string[] = [];
    for (const tag of tags) {
      // Only plain tags: not exclusions, OR tags, wildcards or metatags.
      if (/^[-~]|[*:]/.test(tag)) {
        out.push(tag);
        continue;
      }
      const key = `${site.id}:${tag.toLowerCase()}`;
      let fixed = this.corrections.get(key);
      if (fixed === undefined) {
        const alone = await site.search([tag], 1, "new", undefined, 1).catch(() => undefined);
        const exists = !!alone && (alone.posts.length > 0 || !!alone.lastId);
        fixed = exists ? tag : ((await site.suggestTag(tag).catch(() => undefined)) ?? tag);
        if (searchAsksForExcluded([fixed])) fixed = tag;
        this.corrections.set(key, fixed);
      }
      if (fixed !== tag) changed = true;
      out.push(fixed);
    }
    return changed ? out : undefined;
  }

  /** Corrections already found, applied without new lookups (All sites, later pages). */
  private knownCorrections(site: Site, tags: string[]): string[] {
    return tags.map((t) => this.corrections.get(`${site.id}:${t.toLowerCase()}`) ?? t);
  }

  /**
   * The same search on every site turned on for the home page, one page from
   * each per load, grouped by site (each site scores posts differently).
   * Sites that can't take the search (too many tags, missing key) are skipped.
   */
  private async allSitesSearch(
    tags: string[],
    sort: SortOrder,
    page: number,
    filters: R34SearchMeta,
  ): Promise<PagedResults<SearchResultItem>> {
    const home = new Set(getHomeSites());
    const sites = SITES.filter((site) => home.has(site.id) && isUsable(site) && site.sorts.includes(sort));
    const results = await Promise.all(
      sites.map(async (site) => {
        try {
          let siteTags = this.knownCorrections(site, tags);
          let result = await site.search(siteTags, page, sort);
          if (page === 1 && !result.posts.length && !result.lastId && siteTags.length) {
            const fixed = await this.correctTags(site, siteTags);
            if (fixed) {
              siteTags = fixed;
              result = await site.search(siteTags, page, sort);
            }
          }
          return { site, result };
        } catch {
          return { site, result: { posts: [] as BooruPost[], hasMore: false } };
        }
      }),
    );
    // The same picture is often on several sites: keep the first copy (sites
    // in the order the menu lists them) by its MD5.
    const seen = new Set<string>();
    const items: SearchResultItem[] = results.flatMap(({ site, result }) =>
      this.listVisible(result.posts)
        .filter((post) => passesFilters(filters, post))
        .filter((post) => {
          if (!post.md5) return true;
          if (seen.has(post.md5)) return false;
          seen.add(post.md5);
          return true;
        })
        .map((post) => ({
          mangaId: encodeId(post),
          imageUrl: thumb(post),
          title: postTitle(post, site.name),
          subtitle: `${site.name} · ★ ${post.score}`,
          contentRating: post.rating,
        })),
    );
    const first = items[0];
    if (page === 1 && tags.length && first) {
      items.unshift(...this.albumEntries("all", sort, tags, filters, first.imageUrl, "Every site's posts in one place"));
    }
    return { items, metadata: results.some((r) => r.result.hasMore) ? { page: page + 1 } : undefined };
  }

  // Pools -----------------------------------------------------------------------

  /**
   * Pools as list items. Every page of every pool is checked before it's
   * listed (see poolPreview), and again when it's opened.
   */
  private async poolList(
    site: PoolSite,
    text: string,
    page: number,
    sort = "updated",
  ): Promise<{ items: SearchResultItem[]; hasMore: boolean }> {
    if (searchAsksForExcluded(text.split(/[\s_]+/))) return { items: [], hasMore: false };
    const { pools, hasMore } = await searchPools(site, text, page, sort);
    const named = pools.filter((pool) => !searchAsksForExcluded(pool.name.toLowerCase().split(/[^a-z0-9]+/)));
    const hidden = this.hiddenTags();
    const preview = await poolPreview(site, named, hidden);
    const items: SearchResultItem[] = [];
    for (const pool of named) {
      const entry = preview.get(pool.id);
      if (!entry?.ok) continue;
      const cover = entry.cover;
      items.push({
        mangaId: poolMangaId(pool),
        imageUrl: thumb(cover),
        title: pool.name,
        subtitle: `${pool.postCount} pages`,
        contentRating: ContentRating.ADULT,
      });
    }
    return { items, hasMore };
  }

  /** A pool and its posts in order; refused if any page fails the filter or hidden tags. */
  private async loadPool(mangaId: string, fresh = false): Promise<{ pool: Pool; posts: BooruPost[] }> {
    const cached = this.pools.get(mangaId);
    if (cached && !fresh) return cached;
    const { site, id } = parsePoolId(mangaId);
    const pool = await getPool(site, id);
    if (!pool || searchAsksForExcluded(pool.name.toLowerCase().split(/[^a-z0-9]+/))) throw new Error("This pool isn't available.");
    const posts = await poolPosts(pool);
    const hidden = this.hiddenTags();
    if (!posts.length || posts.some((post) => !isAllowed(post, hidden))) throw new Error("This pool isn't available.");
    const entry = { pool, posts };
    this.pools.set(mangaId, entry);
    return entry;
  }

  private async poolDetails(mangaId: string): Promise<SourceManga> {
    const { pool, posts } = await this.loadPool(mangaId, true);
    const count = (list: string[]) => {
      const c = new Map<string, number>();
      for (const t of list) c.set(t, (c.get(t) ?? 0) + 1);
      return [...c].sort((a, b) => b[1] - a[1]).map(([t]) => t);
    };
    const groups: [string, string, string[]][] = [
      ["artists", "Artists", count(posts.flatMap((p) => p.artists)).slice(0, 10)],
      ["characters", "Characters", count(posts.flatMap((p) => p.characters)).slice(0, 20)],
      ["copyrights", "Series", count(posts.flatMap((p) => p.copyrights)).slice(0, 10)],
    ];
    const truncated = pool.postIds.length > MAX_POOL_POSTS ? ` Only the first ${MAX_POOL_POSTS} pages load.` : "";
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: pool.name,
        secondaryTitles: [`${POOL_SITE_NAME[pool.site]} pool #${pool.id}`],
        thumbnailUrl: posts[0] ? thumb(posts[0]) : "https://e621.net/favicon.ico",
        synopsis: `${pool.description ? `${pool.description}\n\n` : ""}${posts.length} pages.${truncated}`,
        author: count(posts.flatMap((p) => p.artists)).slice(0, 3).map(pretty).join(", ") || undefined,
        contentRating: ContentRating.ADULT,
        status: "Ongoing",
        tagGroups: groups
          .filter(([, , tags]) => tags.length)
          .map(([id, title, tags]) => ({ id, title, tags: tags.map((t) => ({ id: tagId(t), title: pretty(t) })) })),
      },
    };
  }

  /** Chapters of up to 100 pages; the last chapter's ID includes its page count, so new pages show as a new chapter. */
  private async poolChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const { posts } = await this.loadPool(sourceManga.mangaId, true);
    const chapters: Chapter[] = [];
    for (let start = 0, n = 1; start < posts.length; start += POOL_CHAPTER, n++) {
      const size = Math.min(POOL_CHAPTER, posts.length - start);
      chapters.push({
        chapterId: `${n}@${size}`,
        sourceManga,
        title: posts.length > POOL_CHAPTER ? `Pages ${start + 1} to ${start + size}` : `${size} pages`,
        chapNum: n,
        langCode: "en",
        sortingIndex: n,
      });
    }
    return chapters;
  }

  private async poolChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const { posts } = await this.loadPool(chapter.sourceManga.mangaId);
    const n = Number(chapter.chapterId.split("@")[0]) || 1;
    const pages = posts.slice((n - 1) * POOL_CHAPTER, n * POOL_CHAPTER).map((p) => p.fileUrl);
    if (!pages.length) throw new Error("This part of the pool has no pages.");
    return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, pages };
  }

  // Albums ----------------------------------------------------------------------

  /** Album filters, a score album's minimum, and the hidden tags together. */
  private albumKeeper(album: Album): { keep: (posts: BooruPost[]) => BooruPost[]; filterKey: string } {
    const filters = getAlbumFilters() ? { ...getDefaultFilters(), poolSort: "updated" } : undefined;
    const filterKey = filters ? `${filters.minScore}|${filters.rating}` : "";
    const min = album.minScore ?? 0;
    return {
      keep: (posts) => this.visible(posts).filter((post) => passesFilters(filters, post) && post.score >= min),
      filterKey,
    };
  }

  /** The sites an All-sites album reads: home sites that can take its tags. */
  private albumSites(album: Album): Site[] {
    const home = new Set(getHomeSites());
    return SITES.filter(
      (site) =>
        home.has(site.id) && isUsable(site) && site.sorts.includes(album.sort) && album.tags.length <= site.tagLimit - 1,
    );
  }

  /** Posts on the site for an album's search, when the site can say. */
  private async countFor(site: Site, tags: string[]): Promise<number | undefined> {
    if (!site.postCount || tags.some((t) => t.includes("*"))) return undefined;
    try {
      return await site.postCount(tags);
    } catch {
      return undefined;
    }
  }

  private async albumDetails(mangaId: string): Promise<SourceManga> {
    const album = parseAlbumId(mangaId);
    if (searchAsksForExcluded(album.tags)) throw new Error("This album isn't available.");
    const coverSite = album.allSites ? (this.albumSites(album)[0] ?? album.site) : album.site;
    const [first, count] = await Promise.all([
      coverSite
        .search(album.tags, 1, album.sort)
        .then((r) => this.visible(r.posts).find((p) => p.score >= (album.minScore ?? 0)))
        .catch(() => undefined),
      album.allSites ? Promise.resolve(undefined) : this.countFor(album.site, album.tags),
    ]);
    const progress = album.allSites ? this.allSitesProgress(mangaId, album) : albumProgress(mangaId);
    const loaded = !progress
      ? ""
      : progress.done
        ? ` All ${progress.posts} posts are loaded.`
        : ` ${progress.posts} posts loaded so far; older posts keep loading each time the album refreshes.`;
    const where = album.allSites
      ? `every home site (${this.albumSites(album).map((s) => s.name).join(", ")}), with copies of the same picture kept once`
      : album.site.name;
    const score = album.minScore ? `, scoring ${album.minScore} or more` : "";
    const total = count !== undefined ? ` ${album.site.name} has ${count.toLocaleString("en-US")} posts under this search.` : "";
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: albumTitle(album),
        secondaryTitles: [],
        thumbnailUrl: first ? thumb(first) : "https://rule34.xxx/favicon.ico",
        synopsis: `Posts from ${where} tagged ${album.tags.join(" ")}${album.sort === "gif" ? ", GIFs only" : ""}${score}, one chapter per upload month. Add it to your library and library updates bring in new posts.${total}${loaded}`,
        contentRating: ContentRating.ADULT,
        status: "Ongoing",
        tagGroups: [
          {
            id: "search",
            title: "Search",
            tags: album.tags.map((t) => ({ id: tagId(t), title: pretty(t) })),
          },
        ],
      },
    };
  }

  private allSitesProgress(mangaId: string, album: Album): { posts: number; done: boolean } | undefined {
    const parts = this.albumSites(album).map((site) => albumProgress(allSitesPartId(mangaId, site)));
    if (!parts.some(Boolean)) return undefined;
    return {
      posts: parts.reduce((n, p) => n + (p?.posts ?? 0), 0),
      done: parts.every((p) => p?.done),
    };
  }

  private async albumChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const album = parseAlbumId(sourceManga.mangaId);
    if (searchAsksForExcluded(album.tags)) return [];
    registerAlbum(sourceManga.mangaId, albumTitle(album));
    const { keep, filterKey } = this.albumKeeper(album);
    let months: AlbumMonth[];
    if (album.allSites) {
      // Each site keeps its own saved part; the refresh's post allowance is
      // shared between them, and the sites load at the same time.
      const sites = this.albumSites(album);
      const share = Math.max(100, Math.ceil(getAlbumPosts() / Math.max(1, sites.length)));
      const parts = await Promise.all(
        sites.map((site) =>
          syncAlbum(allSitesPartId(sourceManga.mangaId, site), { ...album, site, allSites: false }, keep, filterKey, share).catch(
            () => savedMonths(allSitesPartId(sourceManga.mangaId, site)),
          ),
        ),
      );
      const merged = new Map<string, AlbumMonth>();
      for (const m of parts.flat()) {
        const had = merged.get(m.month);
        merged.set(m.month, had ? { ...had, count: had.count + m.count } : { ...m });
      }
      months = [...merged.values()].sort((a, b) => a.month.localeCompare(b.month));
    } else {
      months = await syncAlbum(sourceManga.mangaId, album, keep, filterKey);
    }
    // Volume = year and chapter = month, so numbers stay the same as older
    // months fill in below them.
    const chapters: Chapter[] = months.map((m) => ({
      chapterId: m.month,
      sourceManga,
      title: `${formatMonth(m)} (${m.count} post${m.count === 1 ? "" : "s"})`,
      volume: m.year,
      chapNum: m.monthNumber,
      langCode: "en",
      publishDate: new Date(m.year, m.monthNumber - 1, 1),
      sortingIndex: m.year * 12 + m.monthNumber,
    }));
    if (this.hasBestOf(album)) {
      chapters.push({
        chapterId: "best",
        sourceManga,
        title: `Best of: top ${BEST_OF} by score`,
        chapNum: 0,
        langCode: "en",
        sortingIndex: 1_000_000,
      });
    }
    return chapters;
  }

  /** Best of needs a score sort, room for its sort tag, and isn't for GIF or All-sites albums. */
  private hasBestOf(album: Album): boolean {
    return (
      !album.allSites &&
      album.sort === "new" &&
      album.site.sorts.includes("score") &&
      album.tags.length < album.site.tagLimit
    );
  }

  /** The album's highest-scored posts, straight from the site. */
  private async bestOfPages(album: Album): Promise<string[]> {
    const { keep } = this.albumKeeper(album);
    const result = await album.site.search(album.tags, 1, "score", undefined, Math.min(BEST_OF, album.site.maxBatch));
    return keep(result.posts)
      .sort((a, b) => b.score - a.score)
      .slice(0, BEST_OF)
      .map((post) => post.fileUrl);
  }

  /**
   * One month of an All-sites album: every site's posts, the same picture
   * kept once (the first site in the menu order wins), in upload order.
   */
  private allSitesMonth(mangaId: string, album: Album, month: string): string[] | undefined {
    const seen = new Set<string>();
    const posts: { time: number; url: string }[] = [];
    const monthStart = new Date(`${month}-01T00:00:00Z`).getTime() / 1000;
    let found = false;
    for (const site of this.albumSites(album)) {
      const saved = loadAlbumPosts(allSitesPartId(mangaId, site), month);
      if (!saved) continue;
      found = true;
      for (const post of saved) {
        const md5 = savedMd5(post);
        if (md5) {
          if (seen.has(md5)) continue;
          seen.add(md5);
        }
        posts.push({ time: post[2] ?? monthStart, url: post[1] });
      }
    }
    if (!found) return undefined;
    const newestFirst = getAlbumNewestFirst();
    return posts.sort((a, b) => (newestFirst ? b.time - a.time : a.time - b.time)).map((p) => p.url);
  }

  private async albumChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    const album = parseAlbumId(mangaId);
    if (chapter.chapterId === "best") {
      const pages = await this.bestOfPages(album);
      if (!pages.length) throw new Error("No posts in this album have a score yet.");
      return { id: chapter.chapterId, mangaId, pages };
    }
    const load = () =>
      album.allSites
        ? this.allSitesMonth(mangaId, album, chapter.chapterId.slice(0, 7))
        : loadAlbumMonth(mangaId, chapter.chapterId, getAlbumNewestFirst());
    let pages = load();
    if (!pages) {
      await this.albumChapters(chapter.sourceManga);
      pages = load();
    }
    if (!pages?.length) throw new Error("This month isn't loaded in the album yet. Refresh the album.");
    return { id: chapter.chapterId, mangaId, pages };
  }

  /**
   * Library updates: albums refresh together, one at a time per site (so each
   * site's rate limit holds) with different sites at once. All-sites albums
   * read several sites each, so they go after. Other titles update as usual.
   */
  async processTitlesForUpdates(updateManager: UpdateManager): Promise<void> {
    const lanes = new Map<string, SourceManga[]>();
    const allSites: SourceManga[] = [];
    for (const manga of updateManager.getQueuedItems()) {
      if (!isAlbumId(manga.mangaId)) continue;
      try {
        const album = parseAlbumId(manga.mangaId);
        if (album.allSites) allSites.push(manga);
        else lanes.set(album.site.id, [...(lanes.get(album.site.id) ?? []), manga]);
      } catch {
        // Not a valid album: leave it to the app.
      }
    }
    const update = async (manga: SourceManga) => {
      try {
        await updateManager.setNewChapters(manga.mangaId, await this.albumChapters(manga));
      } catch {
        // Left unset, the app asks for this album's chapters itself.
      }
    };
    await Promise.all(
      [...lanes.values()].map(async (lane) => {
        for (const manga of lane) await update(manga);
      }),
    );
    for (const manga of allSites) await update(manga);
  }

  /** Home row: the newest posts saved in your albums, newest first. */
  private albumsFeed(): DiscoverSectionItem[] {
    type FeedPost = { site: Site; id: number; url: string; time: number; md5?: string; from: string };
    const picked: FeedPost[] = [];
    for (const { id: mangaId } of registeredAlbums().filter((a) => !a.id.includes("@")).slice(0, 40)) {
      let album: Album;
      try {
        album = parseAlbumId(mangaId);
      } catch {
        continue;
      }
      const parts: [string, Site][] = album.allSites
        ? this.albumSites(album).map((site) => [allSitesPartId(mangaId, site), site])
        : [[mangaId, album.site]];
      const fromAlbum: FeedPost[] = [];
      for (const [partId, site] of parts) {
        // The two newest months are plenty for a "new posts" row.
        for (const m of savedMonths(partId).slice(-2)) {
          const monthStart = new Date(m.year, m.monthNumber - 1, 1).getTime() / 1000;
          for (const p of loadAlbumPosts(partId, m.month) ?? ([] as SavedPost[])) {
            fromAlbum.push({ site, id: p[0], url: p[1], time: p[2] ?? monthStart + p[0] / 1e9, md5: savedMd5(p), from: album.tags.join(" ") });
          }
        }
      }
      // At most 15 per album, so one busy tag doesn't fill the row.
      picked.push(...fromAlbum.sort((a, b) => b.time - a.time).slice(0, 15));
    }
    const hideSeen = getHideSeen();
    const seenMd5 = new Set<string>();
    return picked
      .sort((a, b) => b.time - a.time)
      .filter((p) => {
        if (hideSeen && isSeen(`${p.site.id}:${p.id}`)) return false;
        if (p.md5) {
          if (seenMd5.has(p.md5)) return false;
          seenMd5.add(p.md5);
        }
        return true;
      })
      .map((p) => ({ ...p, preview: previewFromFile(p.site.id, p.url) }))
      .filter((p) => p.preview || !/\.gif$/i.test(p.url))
      .slice(0, 60)
      .map((p) => ({
        type: "simpleCarouselItem" as const,
        mangaId: `${p.site.id}:${p.id}`,
        imageUrl: p.preview ?? p.url,
        title: `${p.site.name} #${p.id}`,
        subtitle: pretty(p.from),
        contentRating: ContentRating.ADULT,
      }));
  }

  // Posts -----------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    if (isPoolId(mangaId)) return this.poolDetails(mangaId);
    if (isAlbumId(mangaId)) return this.albumDetails(mangaId);
    const { site, post } = await this.loadPost(mangaId);
    markSeen(encodeId(post));
    // Sites whose post lists don't label tags: look the labels up.
    if (!post.artists.length && !post.characters.length && !post.copyrights.length && site.tagTypes) {
      try {
        const types = await site.tagTypes(post);
        if (types) Object.assign(post, types);
      } catch {
        // Labels are extra; the post still opens without them.
      }
    }
    const named = new Set([...post.artists, ...post.characters, ...post.copyrights]);
    const groups: [string, string, string[]][] = [
      ["artists", "Artists", post.artists],
      ["characters", "Characters", post.characters],
      ["copyrights", "Series", post.copyrights],
      ["tags", "Tags", post.tags.filter((t) => !named.has(t)).slice(0, 80)],
    ];
    const tagGroups: TagSection[] = groups
      .filter(([, , tags]) => tags.length > 0)
      .map(([id, title, tags]) => ({
        id,
        title,
        tags: tags.map((t) => ({ id: tagId(t), title: pretty(t) })),
      }));

    return {
      mangaId,
      mangaInfo: {
        primaryTitle: postTitle(post, site.name),
        secondaryTitles: [`${site.name} #${post.id}`],
        thumbnailUrl: thumb(post),
        synopsis: `${site.name} post #${post.id}. Score ${post.score}.`,
        author: post.artists.map(pretty).join(", ") || undefined,
        rating: undefined,
        contentRating: post.rating === ContentRating.EVERYONE ? ContentRating.EVERYONE : post.rating,
        status: "Completed",
        tagGroups,
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    if (isPoolId(sourceManga.mangaId)) return this.poolChapters(sourceManga);
    if (isAlbumId(sourceManga.mangaId)) return this.albumChapters(sourceManga);
    const { postId } = decodeId(sourceManga.mangaId);
    const variants = await this.variantsOf(sourceManga.mangaId);
    return [
      {
        chapterId: postId,
        sourceManga,
        title: variants.length ? `Image + ${variants.length} variant${variants.length === 1 ? "" : "s"}` : "Image",
        chapNum: 1,
        langCode: "en",
      },
    ];
  }

  /** A post's other versions that pass the filter and hidden tags (none on paheal). */
  private async variantsOf(mangaId: string): Promise<BooruPost[]> {
    const { site, post } = await this.loadPost(mangaId);
    if (!post.hasChildren || !site.variants) return [];
    try {
      return this.visible(await site.variants(post)).sort((a, b) => Number(a.id) - Number(b.id));
    } catch {
      return [];
    }
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    if (isPoolId(chapter.sourceManga.mangaId)) return this.poolChapterDetails(chapter);
    if (isAlbumId(chapter.sourceManga.mangaId)) return this.albumChapterDetails(chapter);
    const { post } = await this.loadPost(chapter.sourceManga.mangaId);
    const variants = await this.variantsOf(chapter.sourceManga.mangaId);
    return { id: chapter.chapterId, mangaId: chapter.sourceManga.mangaId, pages: [post.fileUrl, ...variants.map((v) => v.fileUrl)] };
  }

  // Settings ----------------------------------------------------------------------

  async getSettingsForm(): Promise<Form> {
    return new R34SettingsForm(checkSites);
  }
}

export const R34 = new R34Extension();

/**
 * Settings' Check sites: one small Latest request per site, with the error
 * sorted into something you can act on.
 */
const checkSites = async (): Promise<{ name: string; status: string }[]> =>
  Promise.all(
    SITES.map(async (site) => {
      if (!isUsable(site)) return { name: site.name, status: "Needs API key" };
      try {
        const timeout = Application.sleep(15).then(() => {
          throw new Error("timeout");
        });
        const result = await Promise.race([site.search([], 1, "new", undefined, 1), timeout]);
        return { name: site.name, status: result.posts.length || result.lastId ? "Working" : "No posts came back" };
      } catch (e) {
        const message = (e as Error).message ?? "";
        if (e instanceof CloudflareError) {
          return { name: site.name, status: "Cloudflare check: open one of its rows or search it once, and Paperback shows the check" };
        }
        if (/rejected the user ID or API key/i.test(message)) return { name: site.name, status: "Key rejected" };
        if (/timeout/i.test(message)) return { name: site.name, status: "Not responding" };
        return { name: site.name, status: `Error: ${message.replace(/^[^:]+:\s*/, "").slice(0, 60)}` };
      }
    }),
  );
setSiteChecker(checkSites);
