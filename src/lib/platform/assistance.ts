/**
 * Règles pures de l'assistance ALTAIR (audit admin, lot 2, v0.528) : temps restant affiché dans le bandeau (AD-13),
 * motif facultatif écrit au journal (AD-14) et historique relu depuis le journal du client (AD-12).
 */
import { uneLigne } from "@/lib/platform/texte";

/** Temps restant d'une session d'assistance, en mots : « 1 h 42 restantes », « 8 min restantes », « Terminée ». */
export function assistanceTimeLeft(
  expiresAt: Date,
  now: Date = new Date(),
): { label: string; soon: boolean; over: boolean } {
  const minutes = Math.ceil((expiresAt.getTime() - now.getTime()) / 60_000);
  if (minutes <= 0) return { label: "Terminée", soon: true, over: true };
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const label = h > 0 ? `${h} h ${String(m).padStart(2, "0")} restantes` : `${m} min restante${m > 1 ? "s" : ""}`;
  return { label, soon: minutes <= 10, over: false };
}

export const ASSISTANCE_REASON_MAX = 200;

/** Motif saisi avant de se connecter : une ligne, espaces réduits, 200 caractères au plus ; vide → null. */
export function cleanAssistanceReason(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = uneLigne(raw.replace(/[\u0000-\u001f\u007f]+/g, " "));
  return v ? v.slice(0, ASSISTANCE_REASON_MAX) : null;
}

/** Durée maximale d'une session d'assistance (2 h) et une minute de marge. */
const ASSISTANCE_MAX_MS = 2 * 3_600_000 + 60_000;

export type AssistanceLogRow = {
  action: string;
  at: Date;
  adminName: string;
  accountId: string | null;
  reason: string | null;
};

export type AssistanceVisit = {
  startedAt: Date;
  endedAt: Date | null;
  /** Durée en minutes ; null si la fin n'est pas au journal (session expirée sans « Quitter »). */
  minutes: number | null;
  adminName: string;
  accountId: string | null;
  reason: string | null;
};

/**
 * Associe chaque fin d'assistance au début ouvert le plus récent (même compte, même administrateur, moins de 2 h avant).
 * Sans fin au journal, la session a expiré : durée inconnue (au plus 2 h). Plus récent d'abord.
 */
export function pairAssistanceVisits(rows: AssistanceLogRow[]): AssistanceVisit[] {
  const sorted = [...rows].sort((a, b) => a.at.getTime() - b.at.getTime());
  const visits: AssistanceVisit[] = [];
  const open: AssistanceVisit[] = [];
  for (const r of sorted) {
    if (r.action === "platform.assistance_start") {
      const v: AssistanceVisit = {
        startedAt: r.at,
        endedAt: null,
        minutes: null,
        adminName: r.adminName,
        accountId: r.accountId,
        reason: r.reason,
      };
      visits.push(v);
      open.push(v);
    } else if (r.action === "platform.assistance_end") {
      // Début ouvert le plus récent du même compte et du même administrateur, dans les 2 h (une session ne dure pas plus).
      const i = open.findLastIndex(
        (v) =>
          v.accountId === r.accountId &&
          v.adminName === r.adminName &&
          r.at.getTime() - v.startedAt.getTime() <= ASSISTANCE_MAX_MS,
      );
      if (i < 0) continue;
      const v = open.splice(i, 1)[0]!;
      v.endedAt = r.at;
      v.minutes = Math.max(1, Math.round((r.at.getTime() - v.startedAt.getTime()) / 60_000));
    }
  }
  return visits.reverse();
}

/** Durée affichée. Sans « Quitter » au journal, une visite de moins de 2 h peut encore être ouverte : ne pas la dire fermée. */
export function assistanceDuration(v: Pick<AssistanceVisit, "startedAt" | "minutes">, now: Date = new Date()): string {
  if (v.minutes !== null) return `${v.minutes} min`;
  return now.getTime() - v.startedAt.getTime() < ASSISTANCE_MAX_MS
    ? "Pas encore quittée (2 h au plus)"
    : "Fermée au bout de 2 h (sans « Quitter »)";
}

/** SIREN (9 chiffres) ou SIRET (14 chiffres) lisible : « 123 456 789 » ou « 123 456 789 00012 » ; autre forme rendue telle quelle. */
export function formatSiret(v: string): string {
  const d = v.replace(/\D/g, "");
  if (d.length === 9) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`;
  if (d.length === 14) return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`;
  return v;
}
