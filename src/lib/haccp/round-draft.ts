/**
 * Brouillon d'une tournée de relevés (appli HACCP, tour 6 du 23/12) : faire le tour de vingt frigos prend dix minutes, et un
 * appel, le bouton retour ou l'appareil qui vide sa mémoire effaçaient tout ce qui était tapé. Gardé 30 minutes seulement :
 * l'heure du relevé est celle de l'envoi, une température plus ancienne serait mal datée.
 */
export type RoundDraft = Record<string, { t: string; a: string; c: string }>;
export const ROUND_DRAFT_MAX_AGE_MS = 30 * 60_000;
export const ROUND_DRAFT_PREFIX = "altair-haccp-tournee:";
export const roundDraftKey = (establishmentId: string) => `${ROUND_DRAFT_PREFIX}${establishmentId}`;

const VERSION = 1;

/** Saisie de la tournée ; null quand aucune température n'est tapée (un signe « − » seul ne compte pas). */
export function roundDraftFromForm(f: FormData, startedAt: number): string | null {
  const d: RoundDraft = {};
  for (const id of f.getAll("equipmentId").map(String)) {
    const v = (k: string) => String(f.get(`${k}:${id}`) ?? "");
    if (/\d/.test(v("t"))) d[id] = { t: v("t"), a: v("a"), c: v("c") };
  }
  return Object.keys(d).length ? JSON.stringify({ v: VERSION, at: startedAt, d }) : null;
}

/** `at` : heure de la première température tapée. Null si trop vieux, abîmé, ou si aucun équipement n'est encore suivi. */
export function readRoundDraft(
  raw: string | null,
  now: number,
  equipmentIds: readonly string[],
): { at: number; draft: RoundDraft } | null {
  if (!raw) return null;
  try {
    const x = JSON.parse(raw) as { v?: number; at?: number; d?: Record<string, unknown> };
    if (x.v !== VERSION || typeof x.at !== "number" || !x.d) return null;
    if (now - x.at > ROUND_DRAFT_MAX_AGE_MS || x.at - now > 60_000) return null;
    const draft: RoundDraft = {};
    for (const id of equipmentIds) {
      const e = x.d[id] as RoundDraft[string] | undefined;
      if (e && [e.t, e.a, e.c].every((v) => typeof v === "string") && /^[-−]?\d/.test(e.t)) draft[id] = e;
    }
    return Object.keys(draft).length ? { at: x.at, draft } : null;
  } catch {
    return null;
  }
}
