import { PaperbackInterceptor, type Request, type Response } from "@paperback/types";

/** Requests to the site and its images carry the site as the referer. */
export class MultpornInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    if (!/^https?:\/\/([^/]+\.)?multporn\.net\//i.test(request.url)) return request;
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      if (key.toLowerCase() !== "referer") headers[key] = value;
    }
    return { ...request, headers: { ...headers, referer: "https://multporn.net/" } };
  }

  override async interceptResponse(_request: Request, _response: Response, data: ArrayBuffer): Promise<ArrayBuffer> {
    return data;
  }
}
