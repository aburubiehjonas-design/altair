import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { isIsoDay } from "@/lib/reports/closing";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../scope-data";

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);

/** Paramètres des pages Flash : e (un établissement), jour (AAAA-MM-JJ, au plus aujourd'hui ; par défaut aujourd'hui à Paris). */
export async function flashQuery(ctx: AccessContext, sp: SP, now: Date = new Date()) {
  const today = todayParis(now);
  const scope = await loadScope(ctx, sp, { allowAll: false });
  const raw = one(sp, "jour");
  const day = isIsoDay(raw) && raw <= today ? raw : today;
  const establishmentId = scope.selection !== "all" ? scope.selection : null;
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams({ ...(establishmentId ? { e: establishmentId } : {}), jour: day, ...extra }).toString();
  return { today, day, scope, establishmentId, qs };
}
