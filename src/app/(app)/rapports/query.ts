import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { resolvePeriod } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../scope-data";

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);

/** Paramètres partagés par la page, le PDF et les exports : e (établissement), p (préréglage), du / au (période personnalisée). */
export async function reportQuery(ctx: AccessContext, sp: SP) {
  const today = todayParis();
  const scope = await loadScope(ctx, sp, { allowAll: true });
  const { period, preset } = resolvePeriod(one(sp, "p"), one(sp, "du"), one(sp, "au"), today);
  const qs = new URLSearchParams({ e: scope.selection, p: preset, ...(preset === "perso" ? { du: period.from, au: period.to } : {}) }).toString();
  return { today, scope, period, preset, qs };
}
export const spOf = (url: string): SP => Object.fromEntries(new URL(url).searchParams.entries());
