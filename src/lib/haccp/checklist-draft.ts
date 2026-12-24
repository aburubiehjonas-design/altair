/**
 * Brouillon d'une liste de contrôle (appli HACCP, tour 11) : une ouverture ou une fermeture se coche en marchant dans la
 * cuisine ; un appel, le bouton retour ou une page rechargée effaçaient toutes les réponses. Gardé 3 heures sur l'appareil,
 * sans les photos. L'identifiant d'envoi est gardé aussi : une liste déjà reçue par le serveur n'est pas comptée deux fois.
 */
export type ChecklistDraft = {
  at: number;
  ref: string;
  answers: string[];
  notes: string[];
  comment: string;
  /** Le responsable a modifié la liste depuis : seules les réponses aux points restés identiques sont reprises. */
  modifiee?: true;
};
export const CHECKLIST_DRAFT_MAX_AGE_MS = 3 * 3_600_000;
export const CHECKLIST_DRAFT_PREFIX = "altair-haccp-liste:";
export const checklistDraftKey = (establishmentId: string, templateId: string) =>
  `${CHECKLIST_DRAFT_PREFIX}${establishmentId}:${templateId}`;

/** Refus du serveur quand les points ne sont plus ceux que la personne a lus. */
export const LISTE_MODIFIEE =
  "La liste de contrôle a changé pendant la saisie. Vos réponses sont reprises : complétez-la, puis enregistrez.";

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

/**
 * Place de chaque point actuel dans la liste d'avant, d'après son texte ; -1 s'il est nouveau ou renommé. Un texte présent
 * plusieurs fois n'est repris que s'il l'est autant de fois qu'avant : une réponse n'est jamais donnée à la mauvaise question.
 */
export function placesDAvant(avant: readonly string[], items: readonly string[]): number[] {
  const rangs = (l: readonly string[]) => {
    const m = new Map<string, number[]>();
    l.forEach((t, i) => m.set(t.trim(), [...(m.get(t.trim()) ?? []), i]));
    return m;
  };
  const [a, b] = [rangs(avant), rangs(items)];
  return items.map((t, i) => {
    const [vieux, neufs] = [a.get(t.trim()) ?? [], b.get(t.trim())!];
    return vieux.length === neufs.length ? vieux[neufs.indexOf(i)]! : -1;
  });
}

/** Null si trop vieux ou abîmé, ou si aucune réponse ne correspond encore à un point de la liste. */
export function readChecklistDraft(raw: string | null, now: number, items: readonly string[]): ChecklistDraft | null {
  if (!raw) return null;
  try {
    const x = JSON.parse(raw) as Partial<ChecklistDraft> & { v?: number; items?: unknown };
    if (x.v !== VERSION || typeof x.at !== "number" || typeof x.ref !== "string" || !x.ref) return null;
    if (now - x.at > CHECKLIST_DRAFT_MAX_AGE_MS || x.at - now > 60_000) return null;
    if (!Array.isArray(x.items) || typeof x.comment !== "string") return null;
    const nb = x.items.length;
    const texts = (l: unknown): l is string[] =>
      Array.isArray(l) && l.length === nb && l.every((t) => typeof t === "string");
    const { items: avant, answers, notes } = x;
    if (!texts(avant) || !texts(answers) || !texts(notes) || !answers.every((a) => ANSWERS.has(a))) return null;
    const garde = { at: x.at, ref: x.ref, comment: x.comment };
    if (JSON.stringify(avant) === JSON.stringify(items)) return { ...garde, answers, notes };
    // Tour 24 : un point ajouté par le responsable faisait perdre les vingt réponses déjà données.
    const places = placesDAvant(avant, items);
    const repris = places.map((p) => answers[p] ?? "");
    if (!repris.some(Boolean) && !x.comment.trim()) return null;
    return { ...garde, answers: repris, notes: places.map((p) => notes[p] ?? ""), modifiee: true };
  } catch {
    return null;
  }
}
