import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { resolvePeriod } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { REPORT_INDICATORS, isReportAudience, isReportIndicator } from "@/lib/reports/custom";
import { loadScope } from "../scope-data";

type SP = Record<string, string | string[] | undefined>;
const one = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]);

const all = (sp: SP, k: string) => (Array.isArray(sp[k]) ? sp[k]! : sp[k] ? [sp[k]!] : []).flatMap((v) => v.split(","));

/**
 * Rapport personnalisé (v0.167) : « ind » (indicateurs, cases cochées ou liste « a,b,c ») et « rang_<indicateur> » (ordre
 * choisi, 1 = en premier ; sans rang : ordre du catalogue), « public » (filtre de confidentialité).
 */
export function customOf(sp: SP): { indicators: string[] | null; audience: string | null } {
  const picked = [
    ...new Set(
      all(sp, "ind")
        .map((x) => x.trim())
        .filter(isReportIndicator),
    ),
  ];
  const rank = (k: string) => {
    const n = Number(one(sp, `rang_${k}`));
    return Number.isFinite(n) && n > 0 ? n : 1000 + REPORT_INDICATORS.findIndex((i) => i.key === k);
  };
  const hasRanks = picked.some((k) => one(sp, `rang_${k}`));
  const indicators = hasRanks ? [...picked].sort((a, b) => rank(a) - rank(b)) : picked;
  const pub = one(sp, "public") ?? "";
  return { indicators: indicators.length ? indicators : null, audience: isReportAudience(pub) ? pub : null };
}

/** Paramètres partagés par la page, le PDF et les exports : e (établissement), p (préréglage), du / au (période personnalisée). */
export async function reportQuery(ctx: AccessContext, sp: SP) {
  const today = todayParis();
  const scope = await loadScope(ctx, sp, { allowAll: true });
  const { period, preset } = resolvePeriod(one(sp, "p"), one(sp, "du"), one(sp, "au"), today);
  const custom = customOf(sp);
  const customQs = {
    ...(custom.indicators ? { ind: custom.indicators.join(",") } : {}),
    ...(custom.audience ? { public: custom.audience } : {}),
  };
  const qs = new URLSearchParams({
    e: scope.selection,
    p: preset,
    ...(preset === "perso" ? { du: period.from, au: period.to } : {}),
    ...customQs,
  }).toString();
  return { today, scope, period, preset, qs, custom, customQs };
}
export const spOf = (url: string): SP => Object.fromEntries(new URL(url).searchParams.entries());
