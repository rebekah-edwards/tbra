import { NextResponse } from "next/server";
import {
  listSitemapAuthors,
  listSitemapBooks,
  listSitemapSeries,
  newestLastmod,
  SITEMAP_HEADERS,
} from "@/lib/seo/indexability";

const BASE_URL = "https://thebasedreader.app";

export async function GET() {
  // Each child carries the newest REAL content date inside it (books.updated_at),
  // never the request time — a request-time lastmod teaches Google to distrust
  // every lastmod on the site. The book list fits one sitemap since the
  // 2026-12-16 cut (SITEMAP_BOOK_LIMIT), so only /sitemap-books/1 is listed.
  const [books, authors, series] = await Promise.all([
    listSitemapBooks(),
    listSitemapAuthors(),
    listSitemapSeries(),
  ]);

  const children: { loc: string; lastmod: string | null }[] = [
    { loc: `${BASE_URL}/sitemap.xml`, lastmod: null },
    { loc: `${BASE_URL}/sitemap-authors`, lastmod: newestLastmod(authors) },
    { loc: `${BASE_URL}/sitemap-series`, lastmod: newestLastmod(series) },
    { loc: `${BASE_URL}/sitemap-books/1`, lastmod: newestLastmod(books) },
  ];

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
