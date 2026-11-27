import { assertPeriod, daysInPeriod, type Period } from "@/lib/finance";

export function todayParis(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export const MAX_PERIOD_DAYS = 366 * 3;

/** Lit e/from/to depuis l'URL avec valeurs par défaut sûres (mois en cours jusqu'à aujourd'hui). */
export function parseScope(sp: Record<string, string | string[] | undefined>, establishmentIds: string[]): { selection: string; period: Period; error: string | null } {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";
  const today = todayParis();
  const def: Period = { from: `${today.slice(0, 8)}01`, to: today };
  let period: Period = { from: one("from") || def.from, to: one("to") || def.to };
  let error: string | null = null;
  try {
    assertPeriod(period);
    if (daysInPeriod(period) > MAX_PERIOD_DAYS) throw new Error("Période limitée à 3 ans.");
  } catch (e) {
    error = `Période invalide : ${(e as Error).message}. Période par défaut appliquée.`;
    period = def;
  }
  const raw = one("e");
  const fallback = establishmentIds.length > 1 ? "all" : establishmentIds[0] ?? "all";
  const selection = raw === "all" || establishmentIds.includes(raw) ? raw : fallback;
  return { selection, period, error };
}
