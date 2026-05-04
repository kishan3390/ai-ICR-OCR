import { createRequire } from "node:module";
import { cloudinarySignedPdfPageImageUrls } from "./cloudinary.js";

const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse") as (b: Buffer) => Promise<{
  text?: string;
  numpages?: number;
}>;

export interface PageDimension {
  width: number;
  height: number;
}

export interface PdfExtractResult {
  text: string;
  numPages: number;
  pageDimensions: PageDimension[];
}

/**
 * Extract text and page count from a PDF buffer.
 * pageDimensions is always empty — we rely on numPages + the tiling fallback.
 */
export async function extractTextFromPdfBuffer(buffer: Buffer): Promise<PdfExtractResult> {
  const data = await pdfParse(buffer);
  const text = (data.text ?? "").trim();
  const numPages = data.numpages ?? 1;
  return { text, numPages, pageDimensions: [] };
}

/** Download PDF from Cloudinary URL and extract embedded text layer (fast, no AI). */
export async function extractTextFromPdfUrl(url: string): Promise<PdfExtractResult | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`[pdfText] fetch failed HTTP ${res.status} for ${url.slice(0, 80)}`);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    console.log(`[pdfText] downloaded ${buf.length} bytes, parsing PDF…`);
    return await extractTextFromPdfBuffer(buf);
  } catch (e) {
    console.warn(`[pdfText] extractTextFromPdfUrl error:`, e);
    return null;
  }
}

/**
 * Cloudinary: render PDF page N as an image for vision models.
 * @see https://cloudinary.com/documentation/paged_and_layered_media
 */
export function cloudinaryPdfPageImageUrls(secureUrl: string, numPages: number, maxPages = 6): string[] {
  if (!secureUrl.includes("cloudinary.com") || !secureUrl.includes("/upload/")) {
    return [secureUrl];
  }
  const n = Math.max(1, Math.min(numPages || 1, maxPages));
  const urls: string[] = [];
  for (let p = 1; p <= n; p++) {
    urls.push(secureUrl.replace("/upload/", `/upload/pg_${p}/`));
  }
  return urls;
}

/**
 * For tall PDF pages (e.g. 14,400pt scroll), generate Cloudinary crop URL strips.
 * Each strip is tileHeightPt pixels tall and covers the full page width.
 *
 * When pageDimensions is empty (pdf-parse pagerender unavailable), falls back to
 * standard pg_1..pg_N URLs using numPagesFallback.
 *
 * Example for 1047pt wide × 14400pt tall page with tileHeightPt=1400:
 *   strip 1: /upload/pg_1/c_crop,x_0,y_0,w_1047,h_1400/{public_id}
 *   strip 2: /upload/pg_1/c_crop,x_0,y_1400,w_1047,h_1400/{public_id}
 */
export function cloudinaryPdfTileUrls(
  secureUrl: string,
  pageDimensions: PageDimension[],
  tileHeightPt = 1400,
  maxTiles = 24,
  numPagesFallback = 1
): string[] {
  if (!secureUrl.includes("cloudinary.com") || !secureUrl.includes("/upload/")) {
    return [secureUrl];
  }

  // No dimension data — signed pg_N JPG URLs (naive string replace breaks strict signing / 401)
  if (pageDimensions.length === 0) {
    return cloudinarySignedPdfPageImageUrls(secureUrl, numPagesFallback, maxTiles);
  }

  const urls: string[] = [];

  for (let pageIdx = 0; pageIdx < pageDimensions.length; pageIdx++) {
    const pageNum = pageIdx + 1;
    const dim = pageDimensions[pageIdx];

    if (!dim || dim.width === 0 || dim.height === 0) {
      urls.push(secureUrl.replace("/upload/", `/upload/pg_${pageNum}/`));
      continue;
    }

    const w = dim.width;
    const h = dim.height;

    if (h <= tileHeightPt * 1.2) {
      urls.push(secureUrl.replace("/upload/", `/upload/pg_${pageNum}/`));
    } else {
      let y = 0;
      let tilesForPage = 0;
      while (y < h && urls.length < maxTiles && tilesForPage < maxTiles) {
        const tileH = Math.min(tileHeightPt, h - y);
        urls.push(
          secureUrl.replace(
            "/upload/",
            `/upload/pg_${pageNum}/c_crop,x_0,y_${y},w_${w},h_${tileH}/`
          )
        );
        y += tileHeightPt;
        tilesForPage++;
      }
    }
  }

  return urls.slice(0, maxTiles);
}

/**
 * Fetch image URLs on the server and return them as base64 data URLs.
 * Prevents external services (OpenRouter/Google) from needing to reach Cloudinary directly.
 * Falls back to the original URL string if fetch fails.
 */
export async function fetchImagesAsBase64(
  urls: string[],
  maxImages = 20
): Promise<string[]> {
  const limited = urls.slice(0, maxImages);
  const results: string[] = [];

  for (const url of limited) {
    if (url.startsWith("data:")) {
      results.push(url);
      continue;
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        console.warn(`[pdfText] fetchImagesAsBase64: HTTP ${res.status} for ${url.slice(0, 80)}`);
        // Do not pass Cloudinary HTTPS URLs through to OpenRouter/Google (they often 401).
        if (!url.includes("res.cloudinary.com")) {
          results.push(url);
        }
        continue;
      }
      const contentType = res.headers.get("content-type") ?? "image/png";
      const buf = Buffer.from(await res.arrayBuffer());
      const b64 = buf.toString("base64");
      results.push(`data:${contentType};base64,${b64}`);
    } catch (e) {
      console.warn(`[pdfText] fetchImagesAsBase64: failed ${url.slice(0, 80)}:`, e);
      if (!url.includes("res.cloudinary.com")) {
        results.push(url);
      }
    }
  }

  return results;
}
