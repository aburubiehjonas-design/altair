/**
 * H-12 (audit HACCP v0.429) : le nettoyage et les listes de contrôle se valident aussi sans réseau, comme les relevés de
 * température depuis v0.172. Chaque enregistrement est gardé sur l'appareil (localStorage) avec son heure réelle et un
 * identifiant créé sur l'appareil, puis envoyé au retour du réseau : jamais perdu, jamais compté deux fois.
 * Fonctions pures (stockage passé en paramètre), testées. Les photos ne sont pas gardées hors ligne (trop lourdes).
 */
export const OFFLINE_ACTIONS_KEY = "altair:haccp:actions-hors-ligne:v1";
export const OFFLINE_CHANGED_EVENT = "altair:haccp-hors-ligne";

export type OfflineCleaning = { kind: "nettoyage"; taskIds: string[]; comment: string };
export type OfflineChecklist = {
  kind: "liste";
  templateId: string;
  answers: { answer: "oui" | "non" | "na"; comment: string }[];
  comment: string;
};
export type OfflineAction = {
  id: string;
  establishmentId: string;
  at: string;
  label: string;
  payload: OfflineCleaning | OfflineChecklist;
  error?: string | null;
};
type Store = Pick<Storage, "getItem" | "setItem">;

const valid = (a: unknown): a is OfflineAction => {
  if (!a || typeof a !== "object") return false;
  const x = a as OfflineAction;
  return (
    typeof x.id === "string" &&
    typeof x.at === "string" &&
    !!x.payload &&
    (x.payload.kind === "nettoyage" || x.payload.kind === "liste")
  );
};

export function readActions(store: Store | null | undefined): OfflineAction[] {
  try {
    const raw = store?.getItem(OFFLINE_ACTIONS_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter(valid) : [];
  } catch {
    return [];
  }
}

export function writeActions(store: Store | null | undefined, q: OfflineAction[]): boolean {
  try {
    store?.setItem(OFFLINE_ACTIONS_KEY, JSON.stringify(q));
    return !!store;
  } catch {
    return false;
  }
}

/** Formulaire de nettoyage (champs establishmentId, taskId…, comment) → action gardée ; null sans poste coché. */
export function cleaningFromForm(f: FormData, uuid: () => string, now: Date): OfflineAction | null {
  const taskIds = [...new Set(f.getAll("taskId").map(String).filter(Boolean))];
  if (!taskIds.length) return null;
  return {
    id: uuid(),
    establishmentId: String(f.get("establishmentId") ?? ""),
    at: now.toISOString(),
    label: taskIds.length > 1 ? `${taskIds.length} postes de nettoyage` : "Nettoyage",
    payload: { kind: "nettoyage", taskIds, comment: String(f.get("comment") ?? "").trim() },
  };
}

/** Formulaire de liste de contrôle (templateId, count, r:i, c:i, comment) → action gardée ; null s'il manque une réponse. */
export function checklistFromForm(
  f: FormData,
  establishmentId: string,
  label: string,
  uuid: () => string,
  now: Date,
): OfflineAction | null {
  const n = Math.min(Number(f.get("count") ?? 0) || 0, 100);
  const answers = Array.from({ length: n }, (_, i) => ({
    answer: String(f.get(`r:${i}`) ?? "") as "oui",
    comment: String(f.get(`c:${i}`) ?? "").trim(),
  }));
  if (!n || answers.some((a) => !["oui", "non", "na"].includes(a.answer))) return null;
  return {
    id: uuid(),
    establishmentId,
    at: now.toISOString(),
    label,
    payload: {
      kind: "liste",
      templateId: String(f.get("templateId") ?? ""),
      answers,
      comment: String(f.get("comment") ?? "").trim(),
    },
  };
}

export const pendingActions = (q: OfflineAction[]) => q.filter((a) => !a.error).length;
export const failedActions = (q: OfflineAction[]) => q.filter((a) => !!a.error);
