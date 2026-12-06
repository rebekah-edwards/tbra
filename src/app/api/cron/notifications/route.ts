import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";
import { notifyUser } from "@/lib/push/notify";
import { getReadingStreak } from "@/lib/queries/reading-streak";
import { WRAPPED_START, WRAPPED_YEAR } from "@/lib/queries/wrapped";

/**
 * Vercel Cron, hourly at :30 UTC (2026-12-05). Scheduled notifications, each
 * at most once per reader per key (notification_sends), each behind the
 * reader's own switch in Settings → Notifications:
 *
 *  • Streak reminder — 7:30 pm in the reader's timezone, if they have a live
 *    streak (≥ 2 days) and nothing logged today. Push only (no bell row).
 *  • Wrapped is here — 1:30 pm local on WRAPPED_START (Dec 7), to readers who
 *    have a Wrapped and haven't opened it. Bell + push, opens Wrapped.
 *  • A friend finished a book — finishes logged since the last run (dated in
 *    the last 2 days, so imports of old reads never fan out), to followers.
 *
 * Push only reaches readers who registered a device (TestFlight/App Store
 * app) and only once APNS_* is configured; bell rows are written regardless.
 */
export const maxDuration = 300;

type Row = Record<string, unknown>;
const all = async (q: ReturnType<typeof sql>) => (await db.all(q)) as Row[];
const FALLBACK_TZ = "America/New_York";

function localParts(tz: string | null, now: Date): { date: string; hour: number } {
  const zone = tz || FALLBACK_TZ;
  try {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
    const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
  } catch {
    return localParts(FALLBACK_TZ, now);
  }
}

export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production") {
    const secret = process.env.CRON_SECRET;
    if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }
  const url = new URL(request.url);
  // ?now=ISO lets a supervised dry run pretend it's a given time (prod: secret-gated).
  const now = url.searchParams.get("now") ? new Date(url.searchParams.get("now")!) : new Date();
  const dryRun = url.searchParams.get("dry") === "1";
  const report = { streak: 0, wrapped: 0, friendFinished: 0, checked: 0, dryRun };

  // Readers worth checking for the time-of-day nudges: anyone with a device.
  const readers = await all(sql`
    SELECT DISTINCT u.id, u.timezone, u.display_name, u.username
    FROM push_devices d JOIN users u ON u.id = d.user_id`);

  for (const r of readers) {
    const userId = String(r.id);
    const { date, hour } = localParts(r.timezone ? String(r.timezone) : null, now);
    report.checked++;

    // ── Streak reminder: 7 pm local hour (cron fires at :30) ──
    if (hour === 19) {
      const streak = await getReadingStreak(userId).catch(() => null);
      if (streak && streak.currentStreak >= 2 && !streak.activeToday) {
        if (!dryRun) {
          await notifyUser({
            userId,
            type: "streak_reminder",
            title: `🔥 ${streak.currentStreak}-day streak on the line`,
            message: "Log a page, a note or a finish before midnight to keep it going.",
            linkUrl: "/",
            pref: "pushStreak",
            bell: false,
            once: { kind: "streak_reminder", key: date },
            collapseId: "streak-reminder",
          });
        }
        report.streak++;
      }
    }
  }

  // ── Wrapped is here: 1 pm local hour on launch day, unopened only ──
  // Not limited to readers with devices: the bell row matters on the web too.
  const wrappedCandidates = await all(sql`
    SELECT u.id, u.timezone FROM users u
    WHERE EXISTS (
      SELECT 1 FROM reading_sessions s
      WHERE s.user_id = u.id AND s.state = 'completed'
        AND s.completion_date LIKE ${`${WRAPPED_YEAR}-%`} AND s.completion_precision IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM wrapped_views v WHERE v.user_id = u.id AND v.year = ${WRAPPED_YEAR})`);
  for (const r of wrappedCandidates) {
    const { date, hour } = localParts(r.timezone ? String(r.timezone) : null, now);
    if (date !== WRAPPED_START || hour !== 13) continue;
    if (!dryRun) {
      await notifyUser({
        userId: String(r.id),
        type: "wrapped_ready",
        title: `✨ Your ${WRAPPED_YEAR} Wrapped is here`,
        message: "Your year in books, ready to watch and share.",
        linkUrl: "/wrapped",
        pref: "pushWrapped",
        once: { kind: "wrapped_ready", key: String(WRAPPED_YEAR) },
      });
    }
    report.wrapped++;
  }

  // ── Friends finishing books (finishes touched in the last 3 hours) ──
  const since = new Date(now.getTime() - 3 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
  const recentDay = new Date(now.getTime() - 2 * 86_400_000).toISOString().slice(0, 10);
  const finishes = await all(sql`
    SELECT s.id, s.user_id, s.book_id, b.title, b.slug, u.display_name, u.username
    FROM reading_sessions s
    JOIN books b ON b.id = s.book_id
    JOIN users u ON u.id = s.user_id
    WHERE s.state = 'completed' AND s.updated_at >= ${since}
      AND s.completion_date >= ${recentDay}
    LIMIT 200`);
  const perFinisher = new Map<string, number>();
  for (const f of finishes) {
    const finisher = String(f.user_id);
    const n = (perFinisher.get(finisher) ?? 0) + 1;
    perFinisher.set(finisher, n);
    if (n > 3) continue; // a burst of logging shouldn't become a burst of pings
    const followers = await all(sql`SELECT follower_id FROM user_follows WHERE followed_id = ${finisher}`);
    const who = f.display_name ? String(f.display_name) : f.username ? `@${f.username}` : "A friend";
    for (const fol of followers) {
      if (!dryRun) {
        await notifyUser({
          userId: String(fol.follower_id),
          type: "friend_finished",
          title: `📚 ${who} finished a book`,
          message: `${who} just finished ${f.title}.`,
          linkUrl: `/book/${f.slug ?? f.book_id}`,
          pref: "pushFriendFinished",
          once: { kind: "friend_finished", key: `${finisher}:${f.book_id}` },
          collapseId: `finished:${finisher}:${f.book_id}`,
        });
      }
      report.friendFinished++;
    }
  }

  return NextResponse.json({ ok: true, ...report });
}
