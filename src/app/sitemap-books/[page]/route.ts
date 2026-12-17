import { NextRequest, NextResponse } from "next/server";
import { listSitemapBooks, renderUrlset, SITEMAP_HEADERS } from "@/lib/seo/indexability";

const BASE_URL = "https://thebasedreader.app";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ page: string }> }
) {
  const { page } = await params;
  const pageNum = parseInt(page, 10);
  if (isNaN(pageNum) || pageNum < 1) {
    return new NextResponse("Invalid page", { status: 400 });
  }

  // Only the sitemap set (2026-12-16): the most-read books of the SEO core set,
  // capped at SITEMAP_BOOK_LIMIT, so it all fits on page 1. Pages 2+ were
  // submitted to Search Console on their own, so they keep answering a valid,
  // empty sitemap instead of a 404 (which Search Console reports as an error).
  const entries = pageNum === 1 ? await listSitemapBooks() : [];

  return new NextResponse(renderUrlset(BASE_URL, "/book/", entries), { headers: SITEMAP_HEADERS });
}
