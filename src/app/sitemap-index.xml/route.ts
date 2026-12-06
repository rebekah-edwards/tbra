import { NextResponse } from "next/server";
import {
  bookSitemapChunkLastmods,
  listIndexableAuthors,
  listIndexableSeries,
  newestLastmod,
  SITEMAP_HEADERS,
} from "@/lib/seo/indexability";

const BASE_URL = "https://thebasedreader.app";
const PER_PAGE = 5000;

export async function GET() {
  // Each child carries the newest REAL content date inside it (books.updated_at),
  // never the request time — a request-time lastmod teaches Google to distrust
  // every lastmod on the site. Same set + order as sitemap-books/[page].
  const [bookChunks, authors, series] = await Promise.all([
    bookSitemapChunkLastmods(PER_PAGE),
    listIndexableAuthors(),
    listIndexableSeries(),
  ]);

  const children: { loc: string; lastmod: string | null }[] = [
    { loc: `${BASE_URL}/sitemap.xml`, lastmod: null },
    { loc: `${BASE_URL}/sitemap-authors`, lastmod: newestLastmod(authors) },
    { loc: `${BASE_URL}/sitemap-series`, lastmod: newestLastmod(series) },
  ];
  const bookPages = Math.max(1, bookChunks.length);
  for (let i = 0; i < bookPages; i++) {
    children.push({ loc: `${BASE_URL}/sitemap-books/${i + 1}`, lastmod: bookChunks[i] ?? null });
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${children
  .map((c) => (c.lastmod
    ? `  <sitemap><loc>${c.loc}</loc><lastmod>${c.lastmod}</lastmod></sitemap>`
    : `  <sitemap><loc>${c.loc}</loc></sitemap>`))
  .join("\n")}
</sitemapindex>`;

  return new NextResponse(xml, { headers: SITEMAP_HEADERS });
}
