"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * tbr*a Wrapped story viewer (web + PWA; 2026-12-05). The slides are the
 * server-rendered images from /api/share/wrapped, so what a reader sees is
 * exactly what they download or share. Tap right/left (or arrow keys) to move,
 * slides auto-advance. Download / Share act on the slide on screen; "Feed
 * card" is the 4:5 summary; "Save video" records the slides into a short
 * clip in the browser (MP4 where the browser can, WebM otherwise).
 */
type Slide = { key: string; label: string };
type WrappedResponse = { ok: boolean; available: boolean; year: number; slides?: Slide[] };

const SLIDE_MS = 6000;
const SEEN_KEY = (year: number) => `tbra-wrapped-${year}-seen`;

export function WrappedStory({ onClose }: { onClose: () => void }) {
  const [meta, setMeta] = useState<WrappedResponse | null>(null);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [blobs, setBlobs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const startedAt = useRef(Date.now());
  const [, force] = useState(0);

  useEffect(() => {
    fetch("/api/v1/wrapped").then((r) => r.json()).then((d: WrappedResponse) => setMeta(d)).catch(() => setMeta({ ok: false, available: false, year: 0 }));
  }, []);

  // Fetch every slide image up front so swiping never waits.
  useEffect(() => {
    if (!meta?.slides) return;
    const made: string[] = [];
    let cancelled = false;
    for (const s of [...meta.slides, { key: "summary", label: "Feed card" }]) {
      fetch(`/api/share/wrapped?slide=${s.key}`)
        .then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((b) => {
          if (cancelled) return;
          const u = URL.createObjectURL(b);
          made.push(u);
          setBlobs((prev) => ({ ...prev, [s.key]: u }));
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      made.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [meta]);

  const slides = meta?.slides ?? [];
  const current = slides[index];

  const go = useCallback((delta: number) => {
    setIndex((i) => {
      const next = i + delta;
      if (next < 0) return 0;
      if (next >= slides.length) return i;
      return next;
    });
    startedAt.current = Date.now();
  }, [slides.length]);

  // Auto-advance (paused while a button flow runs or the reader holds).
  useEffect(() => {
    if (!slides.length || paused || busy) return;
    const t = setInterval(() => {
      if (!current || !blobs[current.key]) { startedAt.current = Date.now(); return; }
      if (Date.now() - startedAt.current >= SLIDE_MS) {
        if (index < slides.length - 1) go(1);
      } else force((n) => n + 1);
    }, 100);
    return () => clearInterval(t);
  }, [slides.length, paused, busy, index, go, current, blobs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  const fileFor = async (key: string) => {
    const u = blobs[key];
    if (!u) return null;
    const b = await (await fetch(u)).blob();
    return new File([b], `tbra-wrapped-${meta?.year}-${key}.png`, { type: "image/png" });
  };

  const download = async (key: string) => {
    const u = blobs[key];
    if (!u) return;
    const a = document.createElement("a");
    a.href = u;
    a.download = `tbra-wrapped-${meta?.year}-${key}.png`;
    a.click();
  };

  const share = async (key: string) => {
    const f = await fileFor(key);
    if (!f) return;
    try {
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: `My ${meta?.year} on tbr*a` });
      else await download(key);
    } catch { /* cancelled */ }
  };

  const saveVideo = async () => {
    if (!slides.every((s) => blobs[s.key])) return;
    setBusy("Making your video…");
    try {
      const imgs = await Promise.all(slides.map((s) => new Promise<HTMLImageElement>((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = blobs[s.key];
      })));
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext("2d")!;
      const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
      const stream = canvas.captureStream(30);
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<void>((r) => (rec.onstop = () => r()));
      rec.start();
      const HOLD = 2200, FADE = 400;
      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const frame = () => {
          const t = performance.now() - t0;
          const per = HOLD + FADE;
          const i = Math.min(imgs.length - 1, Math.floor(t / per));
          const local = t - i * per;
          ctx.globalAlpha = 1;
          ctx.drawImage(imgs[i], 0, 0, 1080, 1920);
          if (local > HOLD && i < imgs.length - 1) {
            ctx.globalAlpha = (local - HOLD) / FADE;
            ctx.drawImage(imgs[i + 1], 0, 0, 1080, 1920);
          }
          if (t < per * imgs.length) requestAnimationFrame(frame);
          else resolve();
        };
        requestAnimationFrame(frame);
      });
      rec.stop();
      await done;
      const ext = mime.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      const file = new File([blob], `tbra-wrapped-${meta?.year}.${ext}`, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file] }); } catch {}
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
      }
    } catch {
      /* the browser can't record — images still work */
    } finally {
      setBusy(null);
    }
  };

  if (!meta) return null;
  if (!meta.available || !slides.length) {
    return createPortal(
      <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/80 p-6" onClick={onClose}>
        <p className="text-center text-white/80">Your Wrapped isn&apos;t ready yet. Check back soon.</p>
      </div>,
      document.body,
    );
  }

  const elapsed = Math.min(1, (Date.now() - startedAt.current) / SLIDE_MS);

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black">
      <div className="relative flex h-full max-h-[100dvh] w-full max-w-[min(100vw,calc(100dvh*9/16))] flex-col">
        {/* Progress bars */}
        <div className="absolute left-3 right-3 top-3 z-20 flex gap-1">
          {slides.map((s, i) => (
            <div key={s.key} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
              <div className="h-full bg-white" style={{ width: `${i < index ? 100 : i === index ? elapsed * 100 : 0}%` }} />
            </div>
          ))}
        </div>
        <button type="button" onClick={onClose} aria-label="Close Wrapped" className="absolute right-3 top-6 z-30 flex h-9 w-9 items-center justify-center rounded-full bg-black/40 text-xl text-white">×</button>

        {/* Slide + tap zones */}
        <div
          className="relative min-h-0 flex-1 select-none"
          onPointerDown={() => setPaused(true)}
          onPointerUp={() => setPaused(false)}
          onPointerLeave={() => setPaused(false)}
        >
          {current && blobs[current.key] ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={blobs[current.key]} alt={current.label} className="h-full w-full object-contain" draggable={false} />
          ) : (
            <div className="flex h-full items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
            </div>
          )}
          <button type="button" aria-label="Previous" onClick={() => go(-1)} className="absolute inset-y-0 left-0 w-1/3" />
          <button type="button" aria-label="Next" onClick={() => go(1)} className="absolute inset-y-0 right-0 w-2/3" />
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-center gap-2 bg-black px-3 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
          {busy ? (
            <p className="py-2 text-sm text-white/80">{busy}</p>
          ) : (
            <>
              <button type="button" onClick={() => current && download(current.key)} className="btn-lime px-4 py-2 text-sm">Download</button>
              <button type="button" onClick={() => current && share(current.key)} className="btn-glass px-4 py-2 text-sm">Share</button>
              <button type="button" onClick={() => download("summary")} disabled={!blobs.summary} className="btn-glass px-4 py-2 text-sm disabled:opacity-50">Feed card</button>
              <button type="button" onClick={saveVideo} disabled={!slides.every((s) => blobs[s.key])} className="btn-glass px-4 py-2 text-sm disabled:opacity-50">Save video</button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Opens Wrapped once, automatically, the first time a signed-in reader lands
 * on Home while it's available. Remembered per browser.
 */
export function WrappedAutoOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/wrapped")
      .then((r) => r.json())
      .then((d: WrappedResponse) => {
        if (cancelled || !d.available) return;
        if (localStorage.getItem(SEEN_KEY(d.year))) return;
        localStorage.setItem(SEEN_KEY(d.year), "1");
        setOpen(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return open ? <WrappedStory onClose={() => setOpen(false)} /> : null;
}

/** A button that opens Wrapped (Stats page). Renders nothing when unavailable. */
export function WrappedButton() {
  const [year, setYear] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    fetch("/api/v1/wrapped").then((r) => r.json()).then((d: WrappedResponse) => d.available && setYear(d.year)).catch(() => {});
  }, []);
  if (!year) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="card-hairline flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <span>
          <span className="block font-heading text-lg font-bold text-foreground">Your {year} Wrapped</span>
          <span className="block text-sm text-muted">Your year in books, ready to share</span>
        </span>
        <span className="text-neon-blue text-sm font-semibold">Open →</span>
      </button>
      {open && <WrappedStory onClose={() => setOpen(false)} />}
    </>
  );
}
