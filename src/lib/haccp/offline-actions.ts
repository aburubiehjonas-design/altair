import { correctiveTextProblem } from "@/lib/haccp/corrective-text";
import { impossibleTemperature } from "@/lib/haccp/offline-queue";

/**
 * H-12 (audit HACCP v0.429) : le nettoyage et les listes de contrôle se valident aussi sans réseau, comme les relevés de
 * température depuis v0.172. Chaque enregistrement est gardé sur l'appareil (localStorage) avec son heure réelle et un
 * identifiant créé sur l'appareil, puis envoyé au retour du réseau : jamais perdu, jamais compté deux fois.
 * Fonctions pures (stockage passé en paramètre), testées. Les photos, trop lourdes pour localStorage, attendent à part (`photos-en-attente.ts`).
 * HX-18 (v0.614) : contrôles d'huile aussi.
 */
export const OFFLINE_ACTIONS_KEY = "altair:haccp:actions-hors-ligne:v1";
export const OFFLINE_CHANGED_EVENT = "altair:haccp-hors-ligne";

export type OfflineCleaning = { kind: "nettoyage"; taskIds: string[]; comment: string };
export type OfflineChecklist = {
  kind: "liste";
  templateId: string;
  answers: { answer: "oui" | "non" | "na"; comment: string }[];
  /** Points lus à l'écran (C01-083) ; absents d'une liste gardée avant la v0.1071. */
  labels?: string[];
  comment: string;
};
/** HACCP-09 : mesure de refroidissement (point ou fin) faite sans réseau. */
export type OfflineCooling = {
  kind: "refroidissement";
  coolingId: string;
  temperature: string;
  note: string;
  finish: boolean;
  correctiveAction: string;
};
/** HX-18 (v0.614) : contrôle d'huile de friteuse fait sans réseau. */
export type OfflineOil = {
  kind: "huile";
  equipmentId: string;
  checkKind: string;
  temperature: string;
  polarPct: string;
  correctiveAction: string;
  comment: string;
};
export type OfflineAction = {
  id: string;
  establishmentId: string;
  at: string;
  label: string;
  payload: OfflineCleaning | OfflineChecklist | OfflineCooling | OfflineOil;
  /** Personne choisie sur la tablette au moment de la saisie (tour 12) ; absente sur un compte. */
  person?: string | null;
  /** Nombre de photos qui attendent sous le même identifiant (`photos-en-attente.ts`). */
  photos?: number;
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
    (x.payload.kind === "nettoyage" ||
      x.payload.kind === "liste" ||
      x.payload.kind === "refroidissement" ||
      x.payload.kind === "huile")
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
      ...(f.has("label") ? { labels: f.getAll("label").map(String) } : {}),
      comment: String(f.get("comment") ?? "").trim(),
    },
  };
}

/** Formulaire de mesure de refroidissement (id, temperature, note, intent, correctiveAction) → action gardée. */
export function coolingFromForm(
  f: FormData,
  establishmentId: string,
  productLabel: string,
  uuid: () => string,
  now: Date,
): OfflineAction | null {
  const coolingId = String(f.get("id") ?? "");
  const temperature = String(f.get("temperature") ?? "").trim();
  if (!coolingId || !temperature) return null;
  const finish = String(f.get("intent") ?? "") === "fin";
  return {
    id: uuid(),
    establishmentId,
    at: now.toISOString(),
    label: `${finish ? "Fin de refroidissement" : "Mesure de refroidissement"} : ${productLabel} ${temperature.replace(".", ",")} °C`,
    payload: {
      kind: "refroidissement",
      coolingId,
      temperature,
      note: String(f.get("note") ?? "").trim(),
      finish,
      correctiveAction: String(f.get("correctiveAction") ?? "").trim(),
    },
  };
}

/** Formulaire de contrôle d'huile (equipmentId, kind, temperature, polarPct, correctiveAction, comment) → action gardée. */
export function oilFromForm(
  f: FormData,
  establishmentId: string,
  fryerName: string,
  uuid: () => string,
  now: Date,
): OfflineAction | null {
  const equipmentId = String(f.get("equipmentId") ?? "");
  const checkKind = String(f.get("kind") ?? "");
  if (!equipmentId || !checkKind) return null;
  const temperature = String(f.get("temperature") ?? "").trim();
  const polarPct = String(f.get("polarPct") ?? "").trim();
  return {
    id: uuid(),
    establishmentId,
    at: now.toISOString(),
    label: `Huile : ${fryerName}${temperature ? ` ${temperature.replace(".", ",")} °C` : ""}${polarPct ? ` ${polarPct.replace(".", ",")} %` : ""}`,
    payload: {
      kind: "huile",
      equipmentId,
      checkKind,
      temperature,
      polarPct,
      correctiveAction: String(f.get("correctiveAction") ?? "").trim(),
      comment: String(f.get("comment") ?? "").trim(),
    },
  };
}

/**
 * Contrôle d'huile vérifié avant l'envoi ou la mise en attente (C01-088) : sans réseau, une faute n'était dite qu'au retour,
 * une fois l'équipe partie. Aide à la saisie : le serveur recalcule la conformité.
 */
export function oilProblem(f: FormData, tempMax: string, polarMax: string): string | null {
  if (String(f.get("kind") ?? "") !== "controle") return null;
  // « 175 °C » ou « 20 % » : l'unité tapée est acceptée, comme sur le serveur.
  const v = (k: string) => String(f.get(k) ?? "").trim();
  const bare = (k: string) => v(k).replace(/\s*(°\s*C?|%)$/i, "");
  const n = (x: string) => Number(x.replace(",", "."));
  const t = bare("temperature"),
    p = bare("polarPct");
  if (!t && !p) return "Contrôle : saisissez la température ou le taux de composés polaires.";
  if (t && impossibleTemperature(t)) return "Température impossible (−60 à 300 °C) : corrigez la valeur.";
  if (p && !(/^\d{1,3}([.,]\d{1,2})?$/.test(p) && n(p) <= 100)) return "Composés polaires : un taux entre 0 et 100 %.";
  if ((t && n(t) > n(tempMax)) || (p && n(p) > n(polarMax))) return correctiveTextProblem(v("correctiveAction"));
  return null;
}

export const pendingActions = (q: OfflineAction[]) => q.filter((a) => !a.error).length;
export const failedActions = (q: OfflineAction[]) => q.filter((a) => !!a.error);
