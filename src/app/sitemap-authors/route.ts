import { NextResponse } from "next/server";
import { listSitemapAuthors, renderUrlset, SITEMAP_HEADERS } from "@/lib/seo/indexability";

const BASE_URL = "https://thebasedreader.app";

// Authors with at least SITEMAP_MIN_BOOKS_FOR_LIST_PAGE books in the sitemap
// set (src/lib/seo/indexability.ts). Other author pages are not noindexed,
// just not submitted.
export async function GET() {
  const entries = await listSitemapAuthors();
  return new NextResponse(renderUrlset(BASE_URL, "/author/", entries), { headers: SITEMAP_HEADERS });
}
