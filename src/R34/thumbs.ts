import type { SiteId } from "./models";

/**
 * A post's small preview, rebuilt from its full-size file address, so albums
 * don't have to save a second address per post. Undefined when the address
 * doesn't have the expected shape.
 */
export function previewFromFile(site: SiteId, fileUrl: string): string | undefined {
  const u = fileUrl.replace(/^http:/, "https:");
  let m: RegExpMatchArray | null;
  switch (site) {
    case "rule34xxx":
    case "tbib":
      // .../images/1853/hash.png → .../thumbnails/1853/thumbnail_hash.jpg
      m = u.match(/^(https:\/\/[^/]+)\/(?:images|samples)\/(\d+)\/(?:sample_)?([0-9a-f]+)\.\w+/i);
      return m ? `${m[1]}/thumbnails/${m[2]}/thumbnail_${m[3]}.jpg` : undefined;
    case "gelbooru":
      m = u.match(/^(https:\/\/[^/]+)\/images\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{32})\.\w+/i);
      return m ? `${m[1]}/thumbnails/${m[2]}/${m[3]}/thumbnail_${m[4]}.jpg` : undefined;
    case "e621":
      m = u.match(/^(https:\/\/[^/]+)\/data\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{32})\.\w+/i);
      return m ? `${m[1]}/data/preview/${m[2]}/${m[3]}/${m[4]}.jpg` : undefined;
    case "danbooru":
      m = u.match(/^(https:\/\/[^/]+)\/original\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{32})\.\w+/i);
      return m ? `${m[1]}/180x180/${m[2]}/${m[3]}/${m[4]}.jpg` : undefined;
    case "yandere":
      m = u.match(/\/(?:image|jpeg|sample)\/([0-9a-f]{32})\//i);
      return m ? `https://assets.yande.re/data/preview/${m[1]!.slice(0, 2)}/${m[1]!.slice(2, 4)}/${m[1]}.jpg` : undefined;
    case "paheal":
      m = u.match(/\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{32})/i);
      return m ? `https://r34t.paheal.net/${m[1]}/${m[2]}/${m[3]}` : undefined;
  }
}
