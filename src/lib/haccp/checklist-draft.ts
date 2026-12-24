/**
 * Brouillon d'une liste de contrôle (appli HACCP, tour 11) : une ouverture ou une fermeture se coche en marchant dans la
 * cuisine ; un appel, le bouton retour ou une page rechargée effaçaient toutes les réponses. Gardé 3 heures sur l'appareil,
 * sans les photos. L'identifiant d'envoi est gardé aussi : une liste déjà reçue par le serveur n'est pas comptée deux fois.
 */
export type ChecklistDraft = { at: number; ref: string; answers: string[]; notes: string[]; comment: string };
export const CHECKLIST_DRAFT_MAX_AGE_MS = 3 * 3_600_000;
export const CHECKLIST_DRAFT_PREFIX = "altair-haccp-liste:";
export const checklistDraftKey = (establishmentId: string, templateId: string) =>
  `${CHECKLIST_DRAFT_PREFIX}${establishmentId}:${templateId}`;

const VERSION = 1;
const ANSWERS = new Set(["", "oui", "non", "na"]);

/** Réponses en cours ; null tant qu'aucun point n'est coché et qu'aucun commentaire n'est écrit. */
export function checklistDraftFromForm(f: FormData, items: readonly string[], startedAt: number): string | null {
  const v = (k: string) => String(f.get(k) ?? "");
  const answers = items.map((_, i) => v(`r:${i}`));
  const comment = v("comment");
  if (!answers.some(Boolean) && !comment.trim()) return null;
  const notes = items.map((_, i) => v(`c:${i}`));
  return JSON.stringify({ v: VERSION, at: startedAt, items, ref: v("clientRef"), answers, notes, comment });
}

/** Null si trop vieux, abîmé, ou si les points de la liste ont changé depuis (une réponse irait à la mauvaise question). */
export function readChecklistDraft(raw: string | null, now: number, items: readonly string[]): ChecklistDraft | null {
  if (!raw) return null;
  try {
    const x = JSON.parse(raw) as Partial<ChecklistDraft> & { v?: number; items?: unknown };
    if (x.v !== VERSION || typeof x.at !== "number" || typeof x.ref !== "string" || !x.ref) return null;
    if (now - x.at > CHECKLIST_DRAFT_MAX_AGE_MS || x.at - now > 60_000) return null;
    if (JSON.stringify(x.items) !== JSON.stringify(items) || typeof x.comment !== "string") return null;
    const texts = (l: unknown): l is string[] =>
      Array.isArray(l) && l.length === items.length && l.every((t) => typeof t === "string");
    if (!texts(x.answers) || !texts(x.notes) || !x.answers.every((a) => ANSWERS.has(a))) return null;
    return { at: x.at, ref: x.ref, answers: x.answers, notes: x.notes, comment: x.comment };
  } catch {
    return null;
  }
}
