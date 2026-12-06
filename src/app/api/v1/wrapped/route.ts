import { getApiUser, isSuperAdmin } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/api/http";
import { getWrapped, SLIDE_LABELS, WRAPPED_YEAR, wrappedOpen } from "@/lib/queries/wrapped";

/**
 * GET /api/v1/wrapped — the reader's Wrapped for the current Wrapped year.
 * { ok, available, year, slides: [{key,label}], data }.
 * available = inside the launch window (WRAPPED_START..END) or a super admin
 * previewing; the apps auto-open it once when available. Readers with fewer
 * than 1 finished book this year get available:false (nothing to wrap).
 */
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return jsonError("Unauthorized.", 401);

  const preview = isSuperAdmin(user);
  if (!wrappedOpen() && !preview) return jsonOk({ available: false, year: WRAPPED_YEAR });

  const data = await getWrapped(user.userId, WRAPPED_YEAR);
  if (data.numbers.books < 1) return jsonOk({ available: false, year: WRAPPED_YEAR });

  return jsonOk({
    available: true,
    year: WRAPPED_YEAR,
    slides: data.slides.map((key) => ({ key, label: SLIDE_LABELS[key] })),
    data,
  });
}
