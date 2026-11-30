import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { isIsoDay } from "@/lib/reports/closing";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);

/**
 * Paramètres du rapport de fermeture, partagés par la page et le PDF : e (un seul établissement, jamais « tous »),
 * jour (AAAA-MM-JJ, au plus aujourd'hui ; par défaut aujourd'hui, heure de Paris).
 */
export async function closingQuery(ctx: AccessContext, sp: SP, now: Date = new Date()) {
  const today = todayParis(now);
  const scope = await loadScope(ctx, sp, { allowAll: false });
  const raw = one(sp, "jour");
  const day = isIsoDay(raw) && raw <= today ? raw : today;
  const invalidDay = raw !== undefined && raw !== "" && day !== raw;
  const establishmentId = scope.selection !== "all" ? scope.selection : null;
  const qs = new URLSearchParams({ ...(establishmentId ? { e: establishmentId } : {}), jour: day }).toString();
  return { today, day, scope, establishmentId, invalidDay, qs };
}
export const spOf = (url: string): SP => Object.fromEntries(new URL(url).searchParams.entries());
