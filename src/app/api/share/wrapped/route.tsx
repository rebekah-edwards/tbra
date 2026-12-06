import type { ReactElement } from "react";
import { ImageResponse } from "next/og";
import { getApiUser, isSuperAdmin } from "@/lib/auth";
import { getWrapped, WRAPPED_YEAR, wrappedOpen, type WrappedData, type WrappedSlide } from "@/lib/queries/wrapped";
import { BG, BLUE, LIME, PURPLE, STAR, Star, Wordmark, brandFonts, coverDataUri } from "@/lib/share/og-kit";

/**
 * GET /api/share/wrapped?slide=<key>|summary
 *
 * tbr*a Wrapped as images (2026-12-05): each story slide is 1080×1920 (9:16,
 * Instagram/TikTok stories, and the frames of the Wrapped video); `summary`
 * is a 1080×1350 (4:5) feed card. The apps show these same images in the
 * story viewer, so what a reader sees is exactly what they share.
 * Owner-only; open from WRAPPED_START, or any time for super admins.
 */
export const runtime = "nodejs";

const W = 1080;
const H = 1920;
const MUTED = "rgba(255,255,255,0.68)";

type Covers = Map<string, string | null>;

function Frame({ children, accent, d }: { children: React.ReactNode; accent: string; d: WrappedData }) {
  return (
    <div style={{ width: W, height: H, display: "flex", flexDirection: "column", backgroundColor: BG, position: "relative", fontFamily: "Jakarta", color: "white" }}>
      {/* Soft glow in the slide's accent */}
      <div style={{ position: "absolute", top: -300, right: -300, width: 900, height: 900, borderRadius: 900, display: "flex", backgroundImage: `radial-gradient(circle, ${accent}55 0%, ${accent}00 70%)` }} />
      <div style={{ position: "absolute", bottom: -350, left: -350, width: 900, height: 900, borderRadius: 900, display: "flex", backgroundImage: `radial-gradient(circle, ${PURPLE}33 0%, ${PURPLE}00 70%)` }} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "84px 88px 0" }}>
        <Wordmark size={60} />
        <div style={{ display: "flex", fontSize: 26, fontWeight: 700, letterSpacing: 5, color: MUTED }}>{`${d.year} WRAPPED`}</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flex: 1, padding: "40px 88px 60px" }}>{children}</div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 88px 80px", fontSize: 30 }}>
        <div style={{ display: "flex", fontWeight: 700 }}>{d.user.username ? `@${d.user.username}` : d.user.displayName ?? "A tbr*a reader"}</div>
        <div style={{ display: "flex", color: MUTED }}>thebasedreader.app</div>
      </div>
    </div>
  );
}

const Eyebrow = ({ text, color }: { text: string; color: string }) => (
  <div style={{ display: "flex", fontSize: 30, fontWeight: 700, letterSpacing: 6, color }}>{text.toUpperCase()}</div>
);

function CoverImg({ src, w, h, title, r = 16 }: { src: string | null | undefined; w: number; h: number; title?: string; r?: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={w} height={h} style={{ width: w, height: h, objectFit: "cover", borderRadius: r, boxShadow: "0 20px 50px rgba(0,0,0,0.55)" }} />
  ) : (
    <div style={{ width: w, height: h, borderRadius: r, display: "flex", alignItems: "center", justifyContent: "center", padding: 14, textAlign: "center", fontFamily: "Outfit", fontSize: Math.round(w / 8), backgroundImage: `linear-gradient(135deg, ${PURPLE}, ${BLUE})` }}>
      {title ?? ""}
    </div>
  );
}

function CoverWall({ urls, covers }: { urls: string[]; covers: Covers }) {
  // Only covers that actually loaded — a failed fetch would leave a blank tile.
  const list = urls.filter((u) => covers.get(u)).slice(0, 9);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 22, width: 3 * 236 + 2 * 22, justifyContent: "center" }}>
      {list.map((u, i) => (
        <div key={i} style={{ display: "flex", transform: `rotate(${[-3, 2, -1, 3, -2, 1, -3, 2, -1][i]}deg)` }}>
          <CoverImg src={covers.get(u)} w={236} h={354} />
        </div>
      ))}
    </div>
  );
}

function slide(key: WrappedSlide, d: WrappedData, covers: Covers): ReactElement {
  const big = (t: string, size = 150, color = "white") => (
    <div style={{ display: "flex", fontFamily: "Outfit", fontSize: size, fontWeight: 700, lineHeight: 1.0, color }}>{t}</div>
  );

  switch (key) {
    case "intro":
      return (
        <Frame accent={LIME} d={d}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <CoverWall urls={d.covers} covers={covers} />
            <div style={{ display: "flex", marginTop: 80 }}><Eyebrow text={d.user.displayName ? `${d.user.displayName.split(" ")[0]}'s` : "Your"} color={LIME} /></div>
            <div style={{ display: "flex", marginTop: 16, fontFamily: "Outfit", fontSize: 120, fontWeight: 700, textAlign: "center", lineHeight: 1.02 }}>{`${d.year} in books`}</div>
          </div>
        </Frame>
      );

    case "numbers":
      return (
        <Frame accent={LIME} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="This year you read" color={LIME} />
            <div style={{ display: "flex", alignItems: "baseline", gap: 28, marginTop: 20 }}>
              {big(String(d.numbers.books), 300)}
              <div style={{ display: "flex", fontSize: 64, fontWeight: 700 }}>{d.numbers.books === 1 ? "book" : "books"}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 40, marginTop: 80 }}>
              {d.numbers.pages > 0 && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {big(d.numbers.pages.toLocaleString("en-US"), 110, BLUE)}
                  <div style={{ display: "flex", fontSize: 40, color: MUTED }}>pages turned</div>
                </div>
              )}
              {d.numbers.audioHours > 0 && (
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {big(`${d.numbers.audioHours.toLocaleString("en-US")} hrs`, 110, PURPLE)}
                  <div style={{ display: "flex", fontSize: 40, color: MUTED }}>listened</div>
                </div>
              )}
              {d.numbers.goalTarget && (
                <div style={{ display: "flex", fontSize: 44, fontWeight: 700, marginTop: 10 }}>
                  {d.numbers.goalPct! >= 100
                    ? `Goal crushed: ${d.numbers.books} of ${d.numbers.goalTarget} 🎉`
                    : `${d.numbers.goalPct}% of your ${d.numbers.goalTarget}-book goal`}
                </div>
              )}
            </div>
          </div>
        </Frame>
      );

    case "type":
      return (
        <Frame accent={PURPLE} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="Your reader type" color={PURPLE} />
            <div style={{ display: "flex", marginTop: 34, fontFamily: "Outfit", fontSize: 140, fontWeight: 700, lineHeight: 1.0 }}>{d.readerType.title}</div>
            <div style={{ display: "flex", marginTop: 50, fontSize: 48, lineHeight: 1.35, color: MUTED }}>{d.readerType.blurb}</div>
          </div>
        </Frame>
      );

    case "content": {
      const c = d.content!;
      return (
        <Frame accent={BLUE} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="What was inside your year" color={BLUE} />
            <div style={{ display: "flex", flexDirection: "column", gap: 46, marginTop: 50 }}>
              {c.highlights.map((h, i) => (
                <div key={i} style={{ display: "flex", fontFamily: "Outfit", fontSize: 66, fontWeight: 700, lineHeight: 1.12 }}>{h}</div>
              ))}
            </div>
            {c.mostIntense && (
              <div style={{ display: "flex", alignItems: "center", gap: 44, marginTop: 90, padding: 36, borderRadius: 36, backgroundColor: "rgba(255,255,255,0.06)", border: "2px solid rgba(255,255,255,0.12)" }}>
                <CoverImg src={covers.get(c.mostIntense.cover ?? "")} w={190} h={285} title={c.mostIntense.title} />
                <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
                  <div style={{ display: "flex", fontSize: 28, fontWeight: 700, letterSpacing: 4, color: MUTED }}>MOST INTENSE READ</div>
                  <div style={{ display: "flex", marginTop: 12, fontFamily: "Outfit", fontSize: 52, fontWeight: 700, lineHeight: 1.1 }}>{c.mostIntense.title}</div>
                  <div style={{ display: "flex", marginTop: 12, fontSize: 34, color: BLUE }}>{`Mostly ${c.mostIntense.label.toLowerCase()}`}</div>
                </div>
              </div>
            )}
          </div>
        </Frame>
      );
    }

    case "genres": {
      const g = d.genres!;
      const max = Math.max(...g.top.map((x) => x.count), 1);
      const colors = [LIME, BLUE, PURPLE];
      return (
        <Frame accent={LIME} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="Your top genres" color={LIME} />
            <div style={{ display: "flex", flexDirection: "column", gap: 54, marginTop: 60 }}>
              {g.top.map((x, i) => (
                <div key={x.genre} style={{ display: "flex", flexDirection: "column" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontFamily: "Outfit", fontSize: 70, fontWeight: 700 }}>
                    <span>{`${i + 1}. ${x.genre}`}</span>
                    <span style={{ color: MUTED, fontSize: 52 }}>{String(x.count)}</span>
                  </div>
                  <div style={{ display: "flex", marginTop: 16, height: 26, width: "100%", borderRadius: 26, backgroundColor: "rgba(255,255,255,0.08)" }}>
                    <div style={{ display: "flex", height: 26, width: `${Math.max(8, (x.count / max) * 100)}%`, borderRadius: 26, backgroundColor: colors[i] }} />
                  </div>
                </div>
              ))}
            </div>
            {g.topAuthor && (
              <div style={{ display: "flex", flexDirection: "column", marginTop: 110 }}>
                <Eyebrow text="Most-read author" color={MUTED} />
                <div style={{ display: "flex", marginTop: 16, fontFamily: "Outfit", fontSize: 76, fontWeight: 700 }}>{g.topAuthor.author}</div>
                <div style={{ display: "flex", marginTop: 8, fontSize: 40, color: MUTED }}>{`${g.topAuthor.count} books`}</div>
              </div>
            )}
          </div>
        </Frame>
      );
    }

    case "fivestar": {
      const list = d.fiveStar.slice(0, 9);
      const cols = list.length >= 5 ? 3 : list.length >= 2 ? 2 : 1;
      const cw = cols === 3 ? 270 : cols === 2 ? 380 : 520;
      return (
        <Frame accent={STAR} d={d}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <Eyebrow text="Your 5-star shelf" color={STAR} />
            <div style={{ display: "flex", gap: 10, marginTop: 24 }}>
              {[0, 1, 2, 3, 4].map((i) => <Star key={i} size={64} fill={1} />)}
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 26, marginTop: 64, width: cols * cw + (cols - 1) * 26 }}>
              {list.map((b) => <CoverImg key={b.id} src={covers.get(b.cover ?? "")} w={cw} h={Math.round(cw * 1.5)} title={b.title} />)}
            </div>
          </div>
        </Frame>
      );
    }

    case "records": {
      const r = d.records;
      const row = (label: string, value: string, sub: string | null, color: string) => (
        <div style={{ display: "flex", flexDirection: "column", paddingBottom: 34, borderBottom: "2px solid rgba(255,255,255,0.1)" }}>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 700, letterSpacing: 4, color }}>{label}</div>
          <div style={{ display: "flex", marginTop: 10, fontFamily: "Outfit", fontSize: 64, fontWeight: 700, lineHeight: 1.1 }}>{value}</div>
          {sub && <div style={{ display: "flex", marginTop: 6, fontSize: 36, color: MUTED }}>{sub}</div>}
        </div>
      );
      return (
        <Frame accent={BLUE} d={d}>
          <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
            <Eyebrow text="Your records" color={BLUE} />
            {r.longest && row("LONGEST BOOK", r.longest.title, `${r.longest.pages.toLocaleString("en-US")} pages`, LIME)}
            {r.fastest && row("FASTEST FINISH", r.fastest.title, `${r.fastest.pagesPerDay} pages a day · ${r.fastest.days} ${r.fastest.days === 1 ? "day" : "days"}`, BLUE)}
            {r.shortest && row("SHORTEST BOOK", r.shortest.title, `${r.shortest.pages} pages`, PURPLE)}
            {r.longestStreak >= 2 && row("LONGEST STREAK", `${r.longestStreak} days in a row`, null, STAR)}
          </div>
        </Frame>
      );
    }

    case "months": {
      const m = d.months;
      const max = Math.max(...m.counts, 1);
      const letters = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
      const top = m.counts.indexOf(max);
      return (
        <Frame accent={PURPLE} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="Your busiest month" color={PURPLE} />
            {big(m.busiest!.month, 150)}
            <div style={{ display: "flex", marginTop: 16, fontSize: 48, color: MUTED }}>{`${m.busiest!.count} books finished`}</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 18, height: 620, marginTop: 110 }}>
              {m.counts.map((c, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", flex: 1 }}>
                  <div style={{ display: "flex", width: "100%", height: Math.max(10, Math.round((c / max) * 540)), borderRadius: 14, backgroundColor: i === top ? PURPLE : "rgba(255,255,255,0.16)" }} />
                  <div style={{ display: "flex", marginTop: 16, fontSize: 30, color: i === top ? "white" : MUTED }}>{letters[i]}</div>
                </div>
              ))}
            </div>
          </div>
        </Frame>
      );
    }

    case "formats": {
      const f = d.formats!;
      const total = Math.max(1, f.print + f.ebook + f.audiobook);
      const item = (label: string, count: number, color: string) => (
        <div style={{ display: "flex", flexDirection: "column", padding: "40px 44px", borderRadius: 36, backgroundColor: "rgba(255,255,255,0.06)", border: `3px solid ${color}55` }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 20 }}>
            {big(`${Math.round((count / total) * 100)}%`, 120, color)}
          </div>
          <div style={{ display: "flex", marginTop: 6, fontSize: 44, fontWeight: 700 }}>{`${label} · ${count}`}</div>
        </div>
      );
      return (
        <Frame accent={BLUE} d={d}>
          <div style={{ display: "flex", flexDirection: "column", gap: 40 }}>
            <Eyebrow text="How you read" color={BLUE} />
            {item("Print", f.print, LIME)}
            {item("Ebook", f.ebook, BLUE)}
            {item("Audiobook", f.audiobook, PURPLE)}
          </div>
        </Frame>
      );
    }

    case "moods": {
      const mo = d.moods!;
      const first = mo.top[0];
      return (
        <Frame accent={LIME} d={d}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <Eyebrow text="Your reading mood" color={LIME} />
            <div style={{ display: "flex", fontSize: 260, marginTop: 30 }}>{first.emoji}</div>
            {big(first.label, 140)}
            <div style={{ display: "flex", marginTop: 14, fontSize: 44, color: MUTED }}>{`in ${first.count} of your reading notes`}</div>
            <div style={{ display: "flex", gap: 24, marginTop: 80 }}>
              {mo.top.slice(1).map((x) => (
                <div key={x.mood} style={{ display: "flex", alignItems: "center", gap: 16, padding: "20px 32px", borderRadius: 60, backgroundColor: "rgba(255,255,255,0.08)", fontSize: 40 }}>
                  <span>{x.emoji}</span><span>{`${x.label} · ${x.count}`}</span>
                </div>
              ))}
            </div>
            {mo.pace && <div style={{ display: "flex", marginTop: 70, fontSize: 48, fontWeight: 700 }}>{`Usual pace: ${mo.pace}`}</div>}
          </div>
        </Frame>
      );
    }

    case "outro":
    default:
      return (
        <Frame accent={LIME} d={d}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
            <Eyebrow text="That's a wrap" color={LIME} />
            <div style={{ display: "flex", marginTop: 30, fontFamily: "Outfit", fontSize: 130, fontWeight: 700, textAlign: "center", lineHeight: 1.0 }}>{`${d.numbers.books} books.`}</div>
            <div style={{ display: "flex", marginTop: 16, fontFamily: "Outfit", fontSize: 76, fontWeight: 700, textAlign: "center", color: PURPLE, lineHeight: 1.1 }}>{d.readerType.title}</div>
            <div style={{ display: "flex", gap: 22, marginTop: 110 }}>
              {d.covers.filter((u) => covers.get(u)).slice(0, 4).map((u, i) => <CoverImg key={i} src={covers.get(u)} w={200} h={300} />)}
            </div>
            <div style={{ display: "flex", marginTop: 110, fontSize: 46, color: MUTED, textAlign: "center" }}>Know what&apos;s in a book. Find your next read on tbr*a.</div>
          </div>
        </Frame>
      );
  }
}

/** 4:5 feed card: the year on one image. */
function Summary({ d, covers }: { d: WrappedData; covers: Covers }): ReactElement {
  const stat = (v: string, l: string, color: string) => (
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", fontFamily: "Outfit", fontSize: 92, fontWeight: 700, color, lineHeight: 1 }}>{v}</div>
      <div style={{ display: "flex", marginTop: 6, fontSize: 30, color: MUTED }}>{l}</div>
    </div>
  );
  const row = d.fiveStar.length ? d.fiveStar.map((b) => b.cover ?? "") : d.covers;
  return (
    <div style={{ width: 1080, height: 1350, display: "flex", padding: 6, backgroundImage: `linear-gradient(135deg, ${LIME}, ${BLUE}, ${PURPLE})`, fontFamily: "Jakarta", color: "white" }}>
      <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", backgroundColor: BG, padding: "70px 76px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Wordmark size={56} />
          <div style={{ display: "flex", fontSize: 26, fontWeight: 700, letterSpacing: 5, color: MUTED }}>{`${d.year} WRAPPED`}</div>
        </div>
        <div style={{ display: "flex", marginTop: 60, fontFamily: "Outfit", fontSize: 84, fontWeight: 700, lineHeight: 1.02 }}>{d.readerType.title}</div>
        <div style={{ display: "flex", gap: 70, marginTop: 50 }}>
          {stat(String(d.numbers.books), "books", LIME)}
          {d.numbers.pages > 0 && stat(d.numbers.pages.toLocaleString("en-US"), "pages", BLUE)}
          {d.numbers.audioHours > 0 && stat(`${d.numbers.audioHours}`, "hours listened", PURPLE)}
        </div>
        {d.genres && (
          <div style={{ display: "flex", marginTop: 46, fontSize: 36 }}>
            <span style={{ color: MUTED }}>Top genres:&nbsp;</span>
            <span style={{ fontWeight: 700 }}>{d.genres.top.map((g) => g.genre).join(" · ")}</span>
          </div>
        )}
        <div style={{ display: "flex", gap: 20, marginTop: "auto" }}>
          {row.slice(0, 5).map((u, i) => <CoverImg key={i} src={covers.get(u)} w={168} h={252} r={12} />)}
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 44, fontSize: 30 }}>
          <div style={{ display: "flex", fontWeight: 700 }}>{d.user.username ? `@${d.user.username}` : d.user.displayName ?? ""}</div>
          <div style={{ display: "flex", color: MUTED }}>thebasedreader.app</div>
        </div>
      </div>
    </div>
  );
}

/** Which cover URLs a slide draws (fetched as data URIs before rendering). */
function coversFor(key: string, d: WrappedData): string[] {
  switch (key) {
    case "intro": return d.covers.slice(0, 12);
    case "outro": return d.covers.slice(0, 8);
    case "fivestar": return d.fiveStar.slice(0, 9).map((b) => b.cover ?? "");
    case "content": return d.content?.mostIntense?.cover ? [d.content.mostIntense.cover] : [];
    case "summary": return (d.fiveStar.length ? d.fiveStar.map((b) => b.cover ?? "") : d.covers).slice(0, 5);
    default: return [];
  }
}

export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return new Response("Unauthorized", { status: 401 });
  if (!wrappedOpen() && !isSuperAdmin(user)) return new Response("Not yet", { status: 404 });

  const url = new URL(req.url);
  const key = url.searchParams.get("slide") ?? "intro";
  const d = await getWrapped(user.userId, WRAPPED_YEAR);
  if (key !== "summary" && !d.slides.includes(key as WrappedSlide)) return new Response("No such slide", { status: 404 });

  const wanted = coversFor(key, d).filter(Boolean);
  const [fonts, ...uris] = await Promise.all([brandFonts(), ...wanted.map((u) => coverDataUri(u, url.origin))]);
  const covers: Covers = new Map(wanted.map((u, i) => [u, uris[i] as string | null]));

  const isSummary = key === "summary";
  return new ImageResponse(isSummary ? <Summary d={d} covers={covers} /> : slide(key as WrappedSlide, d, covers), {
    width: isSummary ? 1080 : W,
    height: isSummary ? 1350 : H,
    fonts: fonts.length ? fonts : undefined,
    emoji: "twemoji",
    headers: { "Cache-Control": "private, no-store" },
  });
}

