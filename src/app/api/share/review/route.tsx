import type { ReactElement } from "react";
import { ImageResponse } from "next/og";
import { getApiUser } from "@/lib/auth";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { stripHtml, truncate, formatRating } from "@/lib/text-utils";

/**
 * GET /api/share/review?book=<id|slug>&style=<style>
 *
 * The signed-in reader's OWN review of a book as a shareable image — shown
 * right after they post a review, web and iOS (Rebekah, 2026-11-25: "like
 * Fable"). Owner-only: it renders the caller's review, never anyone else's.
 * Spoilers stay hidden ([spoiler]), anonymous reviews show no name.
 *
 * Styles (2026-12-05, Rebekah: "lots of empty space but my review isn't there
 * in full" — she wanted several to swipe through, plus a download button):
 *   cover    4:5  cover-led card: name, book, stars, logo (no review text)
 *   backdrop 4:5  the cover as a full-bleed backdrop, same info
 *   type     4:5  typographic, no artwork
 *   review   4:5  header strip + a big text area for most of the review
 *   story    9:16 the original story card, now fitting far more of the review
 * Unknown/missing style = story, so older app builds keep working.
 */
export const runtime = "nodejs";

// Not exported: a route file may only export route fields.
const SHARE_STYLES = ["cover", "backdrop", "type", "review", "story"] as const;
type ShareStyle = (typeof SHARE_STYLES)[number];
const BG = "#0b0b12";
const LIME = "#a3e635";
const BLUE = "#38bdf8";
const PURPLE = "#c084fc";
const STAR = "#facc15";

// Brand fonts, fetched once per server instance (Google Fonts serves static
// TTFs to an old user agent — satori can't read variable fonts or woff2).
const fontCache = new Map<string, Promise<ArrayBuffer | null>>();
function googleFont(family: string, weight: number): Promise<ArrayBuffer | null> {
  const key = `${family}:${weight}`;
  if (!fontCache.has(key)) {
    fontCache.set(
      key,
      (async () => {
        try {
          const css = await (
            await fetch(`https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}`, {
              headers: { "User-Agent": "Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_8; de-at) AppleWebKit/533.21.1 (KHTML, like Gecko) Version/5.0.5 Safari/533.21.1" },
              signal: AbortSignal.timeout(5000),
            })
          ).text();
          const url = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
          if (!url) return null;
          return await (await fetch(url, { signal: AbortSignal.timeout(5000) })).arrayBuffer();
        } catch {
          fontCache.delete(key);
          return null;
        }
      })(),
    );
  }
  return fontCache.get(key)!;
}

/** Cover as a data URI (satori only embeds PNG/JPEG reliably); null = draw a placeholder. */
async function coverDataUri(url: string | null, origin: string): Promise<string | null> {
  if (!url) return null;
  try {
    const abs = url.startsWith("http") ? url : `${origin}${url.startsWith("/") ? "" : "/"}${url}`;
    const res = await fetch(abs, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!/image\/(png|jpe?g)/i.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function Star({ fill, size }: { fill: number; size: number }) {
  const path = "M12 2.5l2.9 6.2 6.8.8-5 4.7 1.3 6.7L12 17.6 6 20.9l1.3-6.7-5-4.7 6.8-.8z";
  return (
    <div style={{ position: "relative", width: size, height: size, display: "flex" }}>
      <svg width={size} height={size} viewBox="0 0 24 24" style={{ position: "absolute", top: 0, left: 0 }}>
        <path d={path} fill="rgba(255,255,255,0.18)" />
      </svg>
      {fill > 0 && (
        <div style={{ position: "absolute", top: 0, left: 0, width: size * fill, height: size, overflow: "hidden", display: "flex" }}>
          <svg width={size} height={size} viewBox="0 0 24 24">
            <path d={path} fill={STAR} />
          </svg>
        </div>
      )}
    </div>
  );
}

/** Review HTML → paragraphs of plain text (block tags become breaks, so
 *  paragraphs don't run together the way a bare stripHtml would). */
function reviewParagraphs(html: string | null): string[] {
  if (!html) return [];
  const withBreaks = html.replace(/<\/(p|div|li|h[1-6]|blockquote)>|<br\s*\/?>/gi, "\n");
  return stripHtml(withBreaks)
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Keep whole paragraphs until the budget runs out; the last one is cut on a word. */
function fitParagraphs(paras: string[], budget: number): string[] {
  const out: string[] = [];
  let left = budget;
  for (const p of paras) {
    if (left <= 40) break;
    if (p.length <= left) { out.push(p); left -= p.length + 40; continue; }
    out.push(truncate(p, left));
    break;
  }
  if (out.length < paras.length && !out[out.length - 1]?.endsWith("\u2026")) {
    out[out.length - 1] = `${out[out.length - 1]}\u2026`;
  }
  return out;
}

function Wordmark({ size }: { size: number }) {
  return (
    <div style={{ display: "flex", fontFamily: "Logo", fontSize: size, fontWeight: 700 }}>
      <span style={{ color: LIME }}>tbr</span>
      <span style={{ color: BLUE }}>*</span>
      <span style={{ color: PURPLE }}>a</span>
    </div>
  );
}

function Stars({ rating, size, gap = 10, showNumber = true }: { rating: number; size: number; gap?: number; showNumber?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap }}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Star key={i} size={size} fill={Math.max(0, Math.min(1, rating - i))} />
      ))}
      {showNumber && (
        <div style={{ display: "flex", marginLeft: Math.round(size * 0.2), fontSize: Math.round(size * 0.7), fontWeight: 700, color: "white" }}>
          {formatRating(rating)}
        </div>
      )}
    </div>
  );
}

function Cover({ src, title, w, h, radius }: { src: string | null; title: string; w: number; h: number; radius: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={w} height={h} style={{ width: w, height: h, objectFit: "cover", borderRadius: radius, boxShadow: "0 30px 80px rgba(0,0,0,0.6)" }} />
  ) : (
    <div style={{ width: w, height: h, borderRadius: radius, display: "flex", alignItems: "center", justifyContent: "center", padding: Math.round(w / 10), textAlign: "center", color: "white", fontFamily: "Outfit", fontSize: Math.round(w / 7.5), backgroundImage: `linear-gradient(135deg, ${PURPLE}, ${BLUE})` }}>
      {title}
    </div>
  );
}

type CardData = {
  title: string; by: string | null; who: string; rating: number | null;
  dnf: boolean; dnfPct: number | null; cover: string | null; paras: string[];
};

function Verdict({ d, size }: { d: CardData; size: number }) {
  if (d.rating) return <Stars rating={d.rating} size={size} />;
  if (d.dnf) {
    return (
      <div style={{ display: "flex", fontSize: Math.round(size * 0.6), color: "rgba(255,255,255,0.85)", fontWeight: 700, letterSpacing: 2 }}>
        {d.dnfPct ? `DNF AT ${Math.round(d.dnfPct)}%` : "DID NOT FINISH"}
      </div>
    );
  }
  return null;
}

function Backdrop({ cover, w, h, opacity }: { cover: string | null; w: number; h: number; opacity: number }) {
  return (
    <>
      {cover && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={cover} alt="" width={w} height={h} style={{ position: "absolute", top: 0, left: 0, width: w, height: h, objectFit: "cover", opacity }} />
      )}
      <div style={{ position: "absolute", top: 0, left: 0, width: w, height: h, display: "flex", backgroundImage: `linear-gradient(180deg, rgba(11,11,18,0.45) 0%, rgba(11,11,18,0.85) 55%, ${BG} 100%)` }} />
    </>
  );
}

// ── 4:5 · cover-led ──
function CoverCard(d: CardData) {
  const W = 1080, H = 1350;
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", alignItems: "center", backgroundColor: BG, position: "relative", fontFamily: "Jakarta" }}>
      <Backdrop cover={d.cover} w={W} h={H} opacity={0.22} />
      <div style={{ display: "flex", marginTop: 90 }}>
        <Cover src={d.cover} title={d.title} w={420} h={630} radius={22} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 48, padding: "0 90px" }}>
        <div style={{ display: "flex", fontFamily: "Outfit", fontSize: 58, fontWeight: 700, color: "white", textAlign: "center", lineHeight: 1.1 }}>{d.title}</div>
        {d.by && <div style={{ display: "flex", marginTop: 14, fontSize: 32, color: "rgba(255,255,255,0.72)" }}>{d.by}</div>}
      </div>
      <div style={{ display: "flex", marginTop: 34 }}><Verdict d={d} size={60} /></div>
      <div style={{ display: "flex", position: "absolute", bottom: 64, left: 80, right: 80, justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", fontSize: 34, fontWeight: 700, color: "white" }}>{d.who}</div>
        <Wordmark size={52} />
      </div>
    </div>
  );
}

// ── 4:5 · cover as backdrop ──
function BackdropCard(d: CardData) {
  const W = 1080, H = 1350;
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", justifyContent: "flex-end", backgroundColor: BG, position: "relative", fontFamily: "Jakarta", padding: "0 84px 80px" }}>
      {d.cover && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={d.cover} alt="" width={W} height={H} style={{ position: "absolute", top: 0, left: 0, width: W, height: H, objectFit: "cover" }} />
      )}
      <div style={{ position: "absolute", top: 0, left: 0, width: W, height: H, display: "flex", backgroundImage: `linear-gradient(180deg, rgba(11,11,18,0.05) 0%, rgba(11,11,18,0.35) 40%, rgba(11,11,18,0.94) 72%, ${BG} 100%)` }} />
      {/* Scrim so the wordmark reads over busy cover art. */}
      <div style={{ position: "absolute", top: 0, left: 0, width: W, height: 300, display: "flex", backgroundImage: "linear-gradient(180deg, rgba(11,11,18,0.9), rgba(11,11,18,0))" }} />
      <div style={{ display: "flex", position: "absolute", top: 60, left: 72, padding: "8px 24px 14px", borderRadius: 999, backgroundColor: "rgba(11,11,18,0.72)" }}><Wordmark size={52} /></div>
      <div style={{ display: "flex", fontSize: 26, fontWeight: 700, letterSpacing: 4, color: LIME }}>{d.dnf ? "DID NOT FINISH" : "JUST READ"}</div>
      <div style={{ display: "flex", marginTop: 18, fontFamily: "Outfit", fontSize: 72, fontWeight: 700, color: "white", lineHeight: 1.05 }}>{d.title}</div>
      {d.by && <div style={{ display: "flex", marginTop: 14, fontSize: 34, color: "rgba(255,255,255,0.78)" }}>{d.by}</div>}
      <div style={{ display: "flex", marginTop: 36 }}><Verdict d={d} size={62} /></div>
      <div style={{ display: "flex", marginTop: 40, paddingTop: 30, borderTop: "2px solid rgba(255,255,255,0.18)", fontSize: 32, fontWeight: 700, color: "white" }}>
        {`Reviewed by ${d.who}`}
      </div>
    </div>
  );
}

// ── 4:5 · typographic, no artwork ──
function TypeCard(d: CardData) {
  const W = 1080, H = 1350;
  return (
    <div style={{ width: W, height: H, display: "flex", padding: 6, backgroundImage: `linear-gradient(135deg, ${LIME}, ${BLUE}, ${PURPLE})`, fontFamily: "Jakarta" }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", backgroundColor: BG, padding: "84px 84px 76px" }}>
        <Wordmark size={60} />
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 700, letterSpacing: 4, color: "rgba(255,255,255,0.6)" }}>{d.dnf ? "DID NOT FINISH" : "MY RATING"}</div>
          <div style={{ display: "flex", marginTop: 26 }}><Verdict d={d} size={92} /></div>
          <div style={{ display: "flex", marginTop: 56, fontFamily: "Outfit", fontSize: 80, fontWeight: 700, color: "white", lineHeight: 1.05 }}>{d.title}</div>
          {d.by && <div style={{ display: "flex", marginTop: 18, fontSize: 38, color: "rgba(255,255,255,0.75)" }}>{d.by}</div>}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700, color: "white" }}>{d.who}</div>
          <div style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,0.55)" }}>thebasedreader.app</div>
        </div>
      </div>
    </div>
  );
}

// ── 4:5 · room for the review ──
function ReviewCard(d: CardData) {
  const W = 1080, H = 1350;
  const total = d.paras.join(" ").length;
  // Size the type to the review so short ones don't float in empty space and
  // long ones still fit (budgets measured against the ~920×800 text area).
  const [size, budget] = total <= 350 ? [42, 350] : total <= 600 ? [35, 600] : total <= 900 ? [31, 900] : [28, 1150];
  const paras = fitParagraphs(d.paras, budget);
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", backgroundColor: BG, position: "relative", fontFamily: "Jakarta", padding: "70px 80px 64px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 34 }}>
        <Cover src={d.cover} title={d.title} w={150} h={225} radius={12} />
        <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <div style={{ display: "flex", fontFamily: "Outfit", fontSize: 46, fontWeight: 700, color: "white", lineHeight: 1.1 }}>{d.title}</div>
          {d.by && <div style={{ display: "flex", marginTop: 8, fontSize: 28, color: "rgba(255,255,255,0.7)" }}>{d.by}</div>}
          <div style={{ display: "flex", marginTop: 18 }}><Verdict d={d} size={40} /></div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, marginTop: 44, paddingTop: 36, borderTop: `3px solid ${LIME}` }}>
        {paras.length ? paras.map((p, i) => (
          <div key={i} style={{ display: "flex", marginTop: i ? Math.round(size * 0.7) : 0, fontSize: size, lineHeight: 1.45, color: "rgba(255,255,255,0.92)" }}>{p}</div>
        )) : (
          <div style={{ display: "flex", fontSize: 36, color: "rgba(255,255,255,0.6)" }}>No written review — just the rating.</div>
        )}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", fontSize: 32, fontWeight: 700, color: "white" }}>{d.who}</div>
        <Wordmark size={48} />
      </div>
    </div>
  );
}

// ── 9:16 · story ──
function StoryCard(d: CardData) {
  const W = 1080, H = 1920;
  const total = d.paras.join(" ").length;
  const [size, budget] = total <= 280 ? [38, 280] : total <= 470 ? [33, 470] : [30, 620];
  const paras = fitParagraphs(d.paras, budget);
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", alignItems: "center", backgroundColor: BG, position: "relative", fontFamily: "Jakarta" }}>
      <Backdrop cover={d.cover} w={W} h={H} opacity={0.28} />
      <div style={{ display: "flex", width: W, justifyContent: "space-between", alignItems: "center", padding: "84px 88px 0" }}>
        <Wordmark size={64} />
        <div style={{ display: "flex", color: "rgba(255,255,255,0.7)", fontSize: 26, fontWeight: 700, letterSpacing: 4 }}>
          {d.dnf ? "DID NOT FINISH" : "MY REVIEW"}
        </div>
      </div>
      <div style={{ display: "flex", marginTop: 56 }}><Cover src={d.cover} title={d.title} w={340} h={510} radius={22} /></div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginTop: 44, padding: "0 90px" }}>
        <div style={{ display: "flex", fontFamily: "Outfit", fontSize: 58, fontWeight: 700, color: "white", textAlign: "center", lineHeight: 1.1 }}>{d.title}</div>
        {d.by && <div style={{ display: "flex", marginTop: 14, fontSize: 34, color: "rgba(255,255,255,0.72)" }}>{d.by}</div>}
      </div>
      <div style={{ display: "flex", marginTop: 32 }}><Verdict d={d} size={60} /></div>
      {paras.length > 0 && (
        <div style={{ display: "flex", marginTop: 44, width: W - 160, padding: 3, borderRadius: 40, backgroundImage: `linear-gradient(135deg, ${LIME}, ${BLUE}, ${PURPLE})` }}>
          <div style={{ display: "flex", flexDirection: "column", width: "100%", borderRadius: 37, backgroundColor: "rgba(16,16,26,0.96)", padding: "40px 50px" }}>
            <div style={{ display: "flex", fontFamily: "Outfit", fontSize: 84, lineHeight: 0.6, color: LIME }}>“</div>
            {paras.map((p, i) => (
              <div key={i} style={{ display: "flex", marginTop: i ? Math.round(size * 0.6) : 10, fontSize: size, lineHeight: 1.42, color: "rgba(255,255,255,0.92)" }}>{p}</div>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", position: "absolute", bottom: 78, width: W }}>
        <div style={{ display: "flex", fontSize: 38, fontWeight: 700, color: "white" }}>{d.who}</div>
        <div style={{ display: "flex", marginTop: 12, fontSize: 30, color: "rgba(255,255,255,0.65)" }}>Know what&apos;s in a book · thebasedreader.app</div>
      </div>
    </div>
  );
}

const RENDER: Record<ShareStyle, { w: number; h: number; card: (d: CardData) => ReactElement }> = {
  cover: { w: 1080, h: 1350, card: CoverCard },
  backdrop: { w: 1080, h: 1350, card: BackdropCard },
  type: { w: 1080, h: 1350, card: TypeCard },
  review: { w: 1080, h: 1350, card: ReviewCard },
  story: { w: 1080, h: 1920, card: StoryCard },
};

export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return new Response("Unauthorized", { status: 401 });

  const url = new URL(req.url);
  const bookParam = url.searchParams.get("book");
  if (!bookParam) return new Response("book required", { status: 400 });
  const styleParam = url.searchParams.get("style") ?? "story";
  const style: ShareStyle = (SHARE_STYLES as readonly string[]).includes(styleParam) ? (styleParam as ShareStyle) : "story";
  const row = (await db.all(sql`
    SELECT b.title, b.cover_image_url AS cover,
           (SELECT GROUP_CONCAT(a.name, ', ') FROM book_authors ba JOIN authors a ON a.id = ba.author_id
             WHERE ba.book_id = b.id AND ba.role = 'author') AS authors,
           r.overall_rating AS rating, r.review_text AS text, r.is_anonymous AS anon,
           r.did_not_finish AS dnf, r.dnf_percent_complete AS dnf_pct,
           u.username, u.display_name AS display_name
    FROM books b
    JOIN user_book_reviews r ON r.book_id = b.id AND r.user_id = ${user.userId}
    JOIN users u ON u.id = r.user_id
    WHERE b.id = ${bookParam} OR b.slug = ${bookParam}
    LIMIT 1
  `)) as {
    title: string; cover: string | null; authors: string | null; rating: number | null; text: string | null;
    anon: number; dnf: number; dnf_pct: number | null; username: string | null; display_name: string | null;
  }[];
  const r = row[0];
  if (!r) return new Response("No review to share", { status: 404 });

  const [logo, outfit, jakarta, jakartaBold, cover] = await Promise.all([
    googleFont("Space Grotesk", 700),
    googleFont("Outfit", 700),
    googleFont("Plus Jakarta Sans", 500),
    googleFont("Plus Jakarta Sans", 700),
    coverDataUri(r.cover, url.origin),
  ]);
  const fonts = [
    logo && { name: "Logo", data: logo, weight: 700 as const, style: "normal" as const },
    outfit && { name: "Outfit", data: outfit, weight: 700 as const, style: "normal" as const },
    jakarta && { name: "Jakarta", data: jakarta, weight: 500 as const, style: "normal" as const },
    jakartaBold && { name: "Jakarta", data: jakartaBold, weight: 700 as const, style: "normal" as const },
  ].filter(Boolean) as { name: string; data: ArrayBuffer; weight: 500 | 700; style: "normal" }[];

  const data: CardData = {
    title: truncate(r.title, 60),
    by: r.authors ? truncate(r.authors, 60) : null,
    who: r.anon ? "A tbr*a reader" : r.username ? `@${r.username}` : r.display_name || "A tbr*a reader",
    rating: r.rating && r.rating > 0 ? r.rating : null,
    dnf: !!r.dnf,
    dnfPct: r.dnf_pct,
    cover,
    paras: reviewParagraphs(r.text),
  };
  const { w, h, card } = RENDER[style];

  return new ImageResponse(card(data), {
    width: w,
    height: h,
    fonts: fonts.length ? fonts : undefined,
    headers: { "Cache-Control": "private, no-store" },
  });
}
