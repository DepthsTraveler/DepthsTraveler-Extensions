import {
  type AdvancedSearchForm,
  type Chapter,
  type ChapterDetails,
  ContentRating,
  type DiscoverSection,
  type DiscoverSectionItem,
  DiscoverSectionType,
  type ExtensionImpl,
  type Form,
  type PagedResults,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
  type TagSection,
} from "@paperback/types";
import {
  type Album,
  albumId,
  albumProgress,
  albumTitle,
  formatMonth,
  isAlbumId,
  loadAlbumMonth,
  parseAlbumId,
  syncAlbum,
} from "./album";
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
  getHideSeen,
  getHideVariants,
  getHomeSorts,
  getPopularWindow,
  getSharpThumbnails,
  R34SettingsForm,
} from "./settings";
import { R34Interceptor } from "./interceptor";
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

  async initialise(): Promise<void> {
    this.interceptor.registerInterceptor();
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
    return [...custom, ...builtin];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: R34Metadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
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
    const all = ALL_SORTS.map((sort) => ({ id: sortId("all", sort), label: `All sites: ${SORT_LABELS[sort]}` }));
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
      const album: Album = { site, sort: sort === "gif" ? "gif" : "new", tags: searchTags };
      const changed = fixedFrom
        ?.map((t, i) => (t !== searchTags[i] ? `${pretty(t)} → ${pretty(searchTags[i] ?? "")}` : ""))
        .filter(Boolean)
        .join(", ");
      items.unshift({
        mangaId: albumId(site, album.sort, searchTags),
        imageUrl: thumb(posts[0] ?? firstVisible),
        title: albumTitle(album),
        subtitle: changed ? `Searched instead: ${changed}` : "Every post in one place",
        contentRating: ContentRating.ADULT,
      });
    }
    const corrected = searchTags !== tags ? { tags: searchTags } : {};
    return { items, metadata: next !== undefined ? { page: next, ...corrected } : undefined };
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

  private async albumDetails(mangaId: string): Promise<SourceManga> {
    const album = parseAlbumId(mangaId);
    if (searchAsksForExcluded(album.tags)) throw new Error("This album isn't available.");
    const first = this.visible((await album.site.search(album.tags, 1, album.sort)).posts)[0];
    const progress = albumProgress(mangaId);
    const loaded = !progress
      ? ""
      : progress.done
        ? ` All ${progress.posts} posts are loaded.`
        : ` ${progress.posts} posts loaded so far; older posts keep loading each time the album refreshes.`;
    return {
      mangaId,
      mangaInfo: {
        primaryTitle: albumTitle(album),
        secondaryTitles: [],
        thumbnailUrl: first ? thumb(first) : "https://rule34.xxx/favicon.ico",
        synopsis: `Posts from ${album.site.name} tagged ${album.tags.join(" ")}${album.sort === "gif" ? ", GIFs only" : ""}, one chapter per upload month. Add it to your library and library updates bring in new posts.${loaded}`,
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

  private async albumChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const album = parseAlbumId(sourceManga.mangaId);
    if (searchAsksForExcluded(album.tags)) return [];
    // "Albums use these" applies the default search filters to albums.
    const filters = getAlbumFilters() ? { ...getDefaultFilters(), poolSort: "updated" } : undefined;
    const filterKey = filters ? `${filters.minScore}|${filters.rating}` : "";
    const months = await syncAlbum(
      sourceManga.mangaId,
      album,
      (p) => this.visible(p).filter((post) => passesFilters(filters, post)),
      filterKey,
    );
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

  /** Best of needs a score sort, room for its sort tag, and isn't for GIF albums. */
  private hasBestOf(album: Album): boolean {
    return album.sort === "new" && album.site.sorts.includes("score") && album.tags.length < album.site.tagLimit;
  }

  /** The album's highest-scored posts, straight from the site. */
  private async bestOfPages(album: Album): Promise<string[]> {
    const filters = getAlbumFilters() ? { ...getDefaultFilters(), poolSort: "updated" } : undefined;
    const result = await album.site.search(album.tags, 1, "score", undefined, Math.min(BEST_OF, album.site.maxBatch));
    return this.visible(result.posts)
      .filter((post) => passesFilters(filters, post))
      .sort((a, b) => b.score - a.score)
      .slice(0, BEST_OF)
      .map((post) => post.fileUrl);
  }

  private async albumChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    if (chapter.chapterId === "best") {
      const pages = await this.bestOfPages(parseAlbumId(mangaId));
      if (!pages.length) throw new Error("No posts in this album have a score yet.");
      return { id: chapter.chapterId, mangaId, pages };
    }
    const newestFirst = getAlbumNewestFirst();
    let pages = loadAlbumMonth(mangaId, chapter.chapterId, newestFirst);
    if (!pages) {
      await this.albumChapters(chapter.sourceManga);
      pages = loadAlbumMonth(mangaId, chapter.chapterId, newestFirst);
    }
    if (!pages?.length) throw new Error("This month isn't loaded in the album yet. Refresh the album.");
    return { id: chapter.chapterId, mangaId, pages };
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
    return new R34SettingsForm();
  }
}

export const R34 = new R34Extension();
