/**
 * Échéances des documents déposés (v0.897, audit 360° chantier 05) : étape d'un rappel, documents encore en cours et
 * ordre d'urgence. Fonctions pures, partagées par la page Documents, la vue d'ensemble et les notifications.
 */
import { dueState, noticeState, noticeToSignal } from "@/lib/business-docs/rules";
import { baseCode } from "@/lib/business-docs/checklist";

export interface DatedDoc {
  title: string;
  party: string | null;
  checklistCode: string | null;
  expiresOn: string | null;
  noticeOn: string | null;
  reminderDays: number;
}

/**
 * Retire un document dont la suite est déjà déposée à côté : même pièce, même intitulé, même prestataire, échéance plus
 * lointaine. L'ancien rapport d'extincteurs ne rend plus la pièce « expirée » quand le nouveau est là. Un document sans
 * échéance ou hors des pièces n'est jamais retiré.
 */
export function stillCurrent<T extends DatedDoc>(docs: readonly T[]): T[] {
  return docs.filter(
    (d) =>
      !d.expiresOn ||
      !d.checklistCode ||
      !docs.some(
        (o) =>
          o !== d &&
          baseCode(o.checklistCode) === baseCode(d.checklistCode) &&
          o.title === d.title &&
          (o.party ?? "") === (d.party ?? "") &&
          !!o.expiresOn &&
          o.expiresOn > d.expiresOn!,
      ),
  );
}

/**
 * Renouvellement déposé en avance : fichiers encore valables dont l'échéance est avant la nouvelle. En remplacer un
 * laisserait au contrôleur un papier qui ne vaut peut-être pas encore (C05-105).
 */
export const stillValid = <T extends { until?: string }>(docs: readonly T[], expiresOn: string): T[] =>
  docs.filter((d) => d.until && d.until < expiresOn);

/**
 * Papier déjà là avec les mêmes dates (photo refaite, PDF téléchargé à nouveau), ou plus récent que celui qu'on dépose : le
 * remplacer par défaut laissait l'ancien à la place du bon (C05-167). Une date absente d'un côté ne prouve rien.
 */
export function alreadyFiled<T extends { issued?: string; expires?: string }>(
  docs: readonly T[],
  dates: { issuedOn: string; expiresOn: string },
): { same: T[]; newer: T[] } {
  const compare = (d: T) => {
    const pairs = [
      [d.expires, dates.expiresOn],
      [d.issued, dates.issuedOn],
    ].filter((p): p is [string, string] => !!p[0] && !!p[1]);
    const other = pairs.find(([a, b]) => a !== b);
    return !pairs.length ? "" : !other ? "same" : other[0] > other[1] ? "newer" : "";
  };
  return { same: docs.filter((d) => compare(d) === "same"), newer: docs.filter((d) => compare(d) === "newer") };
}

export type ReminderStage = "rappel" | "j30" | "j7" | "passe";
const stageOf = (days: number, reminderDays: number): ReminderStage | null =>
  days < 0 ? "passe" : days > reminderDays ? null : days <= 7 ? "j7" : days <= 30 ? "j30" : "rappel";

/** Le premier rappel mensuel laisse au moins deux semaines après celui de la date passée. */
const AGAIN_AFTER_DAYS = 14;

export interface Reminder {
  kind: "echeance" | "preavis";
  stage: ReminderStage;
  /** Date visée : une date corrigée relance les rappels. */
  on: string;
  days: number;
  /**
   * Papier expiré et toujours pas remplacé : mois en cours. Un rappel au début de chaque mois au lieu d'un seul, le même
   * jour pour tous les papiers (C05-146).
   */
  again?: string;
}

/** Rappels dus aujourd'hui pour un document (l'échéance, et le préavis tant qu'il a un sens). */
export function remindersOf(d: Pick<DatedDoc, "expiresOn" | "noticeOn" | "reminderDays">, today: string): Reminder[] {
  const out: Reminder[] = [];
  const due = dueState(d.expiresOn, d.reminderDays, today),
    notice = noticeState(d.noticeOn, d.reminderDays, today);
  if (due.days !== null) {
    const stage = stageOf(due.days, d.reminderDays);
    const month = today.slice(0, 7);
    const again = dueState(d.expiresOn, 0, `${month}-01`).days! <= -AGAIN_AFTER_DAYS ? month : null;
    if (stage) out.push({ kind: "echeance", stage, on: d.expiresOn!, days: due.days, ...(again ? { again } : {}) });
  }
  if (notice.days !== null && noticeToSignal(notice.state, d.expiresOn, today)) {
    const stage = stageOf(notice.days, d.reminderDays);
    if (stage) out.push({ kind: "preavis", stage, on: d.noticeOn!, days: notice.days });
  }
  return out;
}

export const reminderKey = (r: Pick<Reminder, "kind" | "stage" | "on" | "again">) =>
  `${r.kind}:${r.stage}:${r.on}${r.again ? `:${r.again}` : ""}`;

const fr = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
/** « expire le 12/01/2027 », « expiré depuis le… », « préavis à envoyer avant le… ». */
export function reminderText(r: Pick<Reminder, "kind" | "days" | "on">): string {
  if (r.kind === "preavis")
    return r.days < 0 ? `date de préavis passée le ${fr(r.on)}` : `préavis à envoyer au plus tard le ${fr(r.on)}`;
  return r.days < 0 ? `expiré depuis le ${fr(r.on)}` : r.days === 0 ? "expire aujourd'hui" : `expire le ${fr(r.on)}`;
}

/** Le geste à faire. Un préavis n'est pas un papier à redéposer : l'ancien texte le demandait quand même (C05-145). */
export function reminderAdvice(r: Pick<Reminder, "kind" | "days">): string {
  if (r.kind === "echeance") return "Déposez le nouveau document, ou corrigez sa date.";
  return r.days < 0
    ? "Relisez le contrat : il a pu se reconduire. Corrigez la date si besoin."
    : "Pour arrêter ce contrat, envoyez votre préavis avant cette date.";
}
