/**
 * Shared pieces for server-rendered share images (next/og ImageResponse):
 * brand fonts, cover fetching, stars, the wordmark. Used by the review cards
 * (/api/share/review) and Wrapped (/api/share/wrapped).
 */
export const BG = "#0b0b12";
export const LIME = "#a3e635";
export const BLUE = "#38bdf8";
export const PURPLE = "#c084fc";
export const STAR = "#facc15";

// Brand fonts, fetched once per server instance (Google Fonts serves static
// TTFs to an old user agent — satori can't read variable fonts or woff2).
export const fontCache = new Map<string, Promise<ArrayBuffer | null>>();
export function googleFont(family: string, weight: number): Promise<ArrayBuffer | null> {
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
export async function coverDataUri(url: string | null, origin: string): Promise<string | null> {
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

export function Star({ fill, size }: { fill: number; size: number }) {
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


export function Wordmark({ size }: { size: number }) {
  return (
    <div style={{ display: "flex", fontFamily: "Logo", fontSize: size, fontWeight: 700 }}>
      <span style={{ color: LIME }}>tbr</span>
      <span style={{ color: BLUE }}>*</span>
      <span style={{ color: PURPLE }}>a</span>
    </div>
  );
}


/** The brand font set ImageResponse needs (missing fonts fall back quietly). */
export async function brandFonts() {
  const [logo, outfit, jakarta, jakartaBold] = await Promise.all([
    googleFont("Space Grotesk", 700),
    googleFont("Outfit", 700),
    googleFont("Plus Jakarta Sans", 500),
    googleFont("Plus Jakarta Sans", 700),
  ]);
  return [
    logo && { name: "Logo", data: logo, weight: 700 as const, style: "normal" as const },
    outfit && { name: "Outfit", data: outfit, weight: 700 as const, style: "normal" as const },
    jakarta && { name: "Jakarta", data: jakarta, weight: 500 as const, style: "normal" as const },
    jakartaBold && { name: "Jakarta", data: jakartaBold, weight: 700 as const, style: "normal" as const },
  ].filter(Boolean) as { name: string; data: ArrayBuffer; weight: 500 | 700; style: "normal" }[];
}
