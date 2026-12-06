/**
 * One call for "tell this reader something": writes the in-app bell row
 * (user_notifications) and sends a push to every device they registered.
 * Never throws — a notification hiccup must not fail the action behind it.
 */
import { db } from "@/db";
import { pushDevices, userNotifications } from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { sendApns } from "./apns";

export async function notifyUser(params: {
  userId: string;
  type: string;
  title: string;
  message: string;
  /** Web path, e.g. "/book/<slug>" — the bell and the push both open it. */
  linkUrl?: string | null;
  collapseId?: string;
}): Promise<void> {
  try {
    await db.insert(userNotifications).values({
      userId: params.userId,
      type: params.type,
      title: params.title,
      message: params.message,
      linkUrl: params.linkUrl ?? null,
    });
  } catch (err) {
    console.error("[push/notify] bell insert failed", err);
  }

  try {
    const devices = await db
      .select({ token: pushDevices.token, environment: pushDevices.environment })
      .from(pushDevices)
      .where(eq(pushDevices.userId, params.userId))
      .all();
    if (devices.length === 0) return;
    const results = await sendApns(devices, {
      title: params.title,
      body: params.message,
      link: params.linkUrl ? toAppLink(params.linkUrl) : null,
      collapseId: params.collapseId,
    });
    const dead = [...results].filter(([, r]) => !r.ok && r.deadToken).map(([t]) => t);
    if (dead.length) await db.delete(pushDevices).where(inArray(pushDevices.token, dead));
  } catch (err) {
    console.error("[push/notify] push failed", err);
  }
}

/** "/book/x" → "tbra://book/x" (the app's own scheme, routed by AppShell). */
function toAppLink(path: string): string {
  return `tbra:/${path.startsWith("/") ? path : `/${path}`}`;
}
