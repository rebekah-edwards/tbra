import { NextResponse } from "next/server";
import { listSitemapSeries, renderUrlset, SITEMAP_HEADERS } from "@/lib/seo/indexability";

const BASE_URL = "https://thebasedreader.app";

// Series with at least SITEMAP_MIN_BOOKS_FOR_LIST_PAGE books in the sitemap
// set (src/lib/seo/indexability.ts). Other series pages are not noindexed,
// just not submitted.
export async function GET() {
  const entries = await listSitemapSeries();
  return new NextResponse(renderUrlset(BASE_URL, "/series/", entries), { headers: SITEMAP_HEADERS });
}
