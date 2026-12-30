/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Copyright © 2026 Inkdex */

export interface Slice {
  id: string;
  href: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

const number = (tag: string, name: string) => Number(attribute(tag, name)) || 0;

const tags = (svg: string, name: string) =>
  [...svg.matchAll(new RegExp(`<${name}\\s[^>]*>`, "g"))].map(([tag]) => tag);

// Each slice has shifted copies that only show in the gaps between slices, so they come first.
export const parseSlices = (svg: string) => {
  const page = tags(svg, "svg")[0];
  if (!page) throw new Error("Toonkotsu sent a page that could not be read.");
  const slices: Slice[] = tags(svg, "image").map((tag) => ({
    id: attribute(tag, "id") ?? "",
    href: attribute(tag, "href") ?? attribute(tag, "xlink:href") ?? "",
    x: number(tag, "x"),
    y: number(tag, "y"),
    width: number(tag, "width"),
    height: number(tag, "height"),
  }));
  const copies = tags(svg, "use").flatMap((tag) => {
    const slice = slices.find(
      ({ id }) => `#${id}` === (attribute(tag, "href") ?? attribute(tag, "xlink:href")),
    );
    return slice ? [{ ...slice, y: slice.y + number(tag, "y") }] : [];
  });
  return {
    width: number(page, "width"),
    height: number(page, "height"),
    draws: [...copies, ...slices],
  };
};

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Toonkotsu sent a page slice that could not be read."));
    image.src = src;
    if (image.complete && image.naturalWidth > 0) resolve(image);
  });

const base64ToArrayBuffer = (value: string): ArrayBuffer => {
  const decoded = Application.base64Decode(value);
  if (typeof decoded !== "string") return decoded;
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes.buffer;
};

// Shrinking a canvas gives its pixels back now instead of whenever it is garbage collected.
const release = (canvas: HTMLCanvasElement) => {
  canvas.width = 1;
  canvas.height = 1;
};

const contextOf = (canvas: HTMLCanvasElement) => {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This version of Paperback cannot draw Toonkotsu's tall pages.");
  return context;
};

const readSlice = async ({ href, width, height }: Slice) => {
  const image = await loadImage(href);
  const canvas = new HTMLCanvasElement();
  canvas.width = width;
  canvas.height = height;
  const context = contextOf(canvas);
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  release(canvas);
  return data;
};

// The app's canvas only reliably draws a whole image at the origin, and keeps pixels bottom row
// first, so each slice is drawn alone and its rows are copied into the page by hand.
const stitch = async (svg: string): Promise<ArrayBuffer> => {
  const { width, height, draws } = parseSlices(svg);
  // When every slice spans the page, the last draw over a row decides it, so a slice and its
  // copies are drawn once together. Otherwise each draw keeps its place in the order.
  const stacked = draws.every((draw) => draw.x === 0 && draw.width >= width);
  const owner = new Int32Array(height).fill(-1);
  const groups = new Map<string, number[]>();
  draws.forEach((draw, index) => {
    owner.fill(index, Math.max(0, draw.y), Math.max(0, draw.y + draw.height));
    const key = stacked ? draw.id : String(index);
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });

  const stride = width * 4;
  const pixels = new Uint8ClampedArray(stride * height);
  for (const group of groups.values()) {
    const slice = await readSlice(draws[group[0]!]!);
    for (const index of group) {
      const draw = draws[index]!;
      const columns = Math.max(0, Math.min(draw.width, width - draw.x)) * 4;
      for (let row = 0; row < draw.height; row++) {
        const target = draw.y + row;
        if (target < 0 || target >= height || (stacked && owner[target] !== index)) continue;
        const from = (draw.height - 1 - row) * draw.width * 4;
        pixels.set(
          slice.subarray(from, from + columns),
          (height - 1 - target) * stride + draw.x * 4,
        );
      }
    }
  }

  const canvas = new HTMLCanvasElement();
  canvas.width = width;
  canvas.height = height;
  contextOf(canvas).putImageData(new ImageData(pixels, width, height), 0, 0);
  const dataUrl = canvas.toDataURL("image/jpeg");
  release(canvas);
  return base64ToArrayBuffer(dataUrl.slice(dataUrl.indexOf(",") + 1));
};

// The reader asks for several pages at once and each needs its full size in memory, so they
// are stitched one at a time.
let queue: Promise<unknown> = Promise.resolve();

export const stitchSlices = (svg: string): Promise<ArrayBuffer> => {
  const page = queue.then(() => stitch(svg));
  queue = page.catch(() => undefined);
  return page;
};
