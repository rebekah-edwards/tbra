"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * "Share your review" — shown right after a reader posts a review (web twin
 * of the iOS sheet). /api/share/review renders the review in several designs;
 * the reader swipes between them, then downloads or shares the one on screen
 * (Rebekah, 2026-12-05: a download button, and several options to pick from).
 */
const STYLES = [
  { key: "cover", label: "Cover", ratio: "4 / 5" },
  { key: "backdrop", label: "Backdrop", ratio: "4 / 5" },
  { key: "type", label: "Minimal", ratio: "4 / 5" },
  { key: "review", label: "Full review", ratio: "4 / 5" },
  { key: "story", label: "Story", ratio: "9 / 16" },
] as const;
type StyleKey = (typeof STYLES)[number]["key"];

type Loaded = { blob: Blob; url: string };

export function ReviewShareSheet({ bookId, bookTitle, onClose }: { bookId: string; bookTitle?: string; onClose: () => void }) {
  const [images, setImages] = useState<Partial<Record<StyleKey, Loaded>>>({});
  const [failed, setFailed] = useState<Partial<Record<StyleKey, boolean>>>({});
  const [active, setActive] = useState<StyleKey>("cover");
  const [canShareFiles, setCanShareFiles] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  // Render every design at once so swiping never waits.
  useEffect(() => {
    let cancelled = false;
    const made: string[] = [];
    const stamp = Date.now();
    for (const s of STYLES) {
      fetch(`/api/share/review?book=${encodeURIComponent(bookId)}&style=${s.key}&t=${stamp}`)
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((blob) => {
          if (cancelled) return;
          const url = URL.createObjectURL(blob);
          made.push(url);
          setImages((prev) => ({ ...prev, [s.key]: { blob, url } }));
          if (s.key === "cover") {
            try {
              const file = new File([blob], "my-tbra-review.png", { type: "image/png" });
              setCanShareFiles(!!navigator.canShare?.({ files: [file] }));
            } catch {}
          }
        })
        .catch(() => !cancelled && setFailed((prev) => ({ ...prev, [s.key]: true })));
    }
    return () => {
      cancelled = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [bookId]);

  // Track which slide is centred as the reader swipes.
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    const s = STYLES[Math.max(0, Math.min(STYLES.length - 1, i))];
    if (s && s.key !== active) setActive(s.key);
  };

  const goTo = (key: StyleKey) => {
    const i = STYLES.findIndex((s) => s.key === key);
    scroller.current?.scrollTo({ left: i * (scroller.current?.clientWidth ?? 0), behavior: "smooth" });
    setActive(key);
  };

  const current = images[active];
  const filename = `my-tbra-review-${active}.png`;

  const share = async () => {
    if (!current) return;
    const file = new File([current.blob], filename, { type: "image/png" });
    try {
      await navigator.share({ files: [file], title: bookTitle ? `My review of ${bookTitle}` : "My review" });
    } catch {
      /* cancelled */
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={onClose}>
      <div className="card-hairline w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Share your review">
        <p className="eyebrow">Review posted</p>
        <h2 className="mt-1 font-heading text-lg font-bold text-foreground">Share your review</h2>

        <div
          ref={scroller}
          onScroll={onScroll}
          className="no-scrollbar mt-4 flex snap-x snap-mandatory overflow-x-auto"
        >
          {STYLES.map((s) => {
            const img = images[s.key];
            return (
              <div key={s.key} className="flex h-[48vh] max-h-[430px] w-full shrink-0 snap-center items-center justify-center px-2">
                {img ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={img.url} alt={`Your review as a ${s.label.toLowerCase()} image`} className="max-h-full max-w-full rounded-2xl shadow-xl" style={{ aspectRatio: s.ratio }} />
                ) : failed[s.key] ? (
                  <p className="text-sm text-muted">Couldn&apos;t make this one right now.</p>
                ) : (
                  <div className="flex h-full max-w-full items-center justify-center rounded-2xl border border-foreground/10 bg-surface/60" style={{ aspectRatio: s.ratio }}>
                    <div className="h-6 w-6 animate-spin rounded-full border-2 border-muted/30 border-t-foreground" />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Style chips double as the page indicator. */}
        <div className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto">
          {STYLES.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => goTo(s.key)}
              className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                active === s.key ? "bg-accent text-black" : "bg-surface-alt text-muted hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-center gap-2">
          {current ? (
            <a href={current.url} download={filename} className="btn-lime px-5 py-2 text-sm">
              Download
            </a>
          ) : (
            <span className="btn-lime px-5 py-2 text-sm opacity-50">Download</span>
          )}
          {canShareFiles && (
            <button type="button" onClick={share} disabled={!current} className="btn-glass px-5 py-2 text-sm disabled:opacity-50">
              Share
            </button>
          )}
          <button type="button" onClick={onClose} className="btn-glass px-5 py-2 text-sm">
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
