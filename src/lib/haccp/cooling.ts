/**
 * Refroidissement rapide (v0.325) : courbe mesurée, sortie de la zone de danger, conformité.
 * Fonctions pures, sans base de données. Températures en Decimal (jamais de flottant).
 *
 * Règle de référence : un plat cuisiné refroidi passe de +63 °C à moins de +10 °C en moins de 2 heures. Obligation en
 * restauration collective (arrêté du 21 décembre 2009, annexe IV) ; en restauration commerciale, repère du guide de bonnes
 * pratiques d'hygiène, sauf autre délai validé par l'analyse des dangers (HX-14, audit v0.610). L'établissement peut être plus strict (T° cible plus basse, délai plus court),
 * jamais moins : les réglages sont bornés ici et en base.
 *
 * « Explicite, pas supposée » : la sortie de la zone de danger est l'heure de la PREMIÈRE MESURE réellement prise sous la
 * T° cible. Aucune interpolation entre deux points : si personne n'a mesuré, ALTAIR ne devine pas l'heure.
 */
import { D } from "@/lib/finance/decimal";

export type CoolingMethodKind = "cellule" | "bain_glace" | "paliers" | "autre";
export const COOLING_METHODS: readonly { code: CoolingMethodKind; label: string; hint: string }[] = [
  { code: "cellule", label: "Cellule de refroidissement", hint: "Bacs peu profonds, filmés après passage" },
  { code: "bain_glace", label: "Bain glacé", hint: "Eau + glace, remuer, renouveler la glace" },
  { code: "paliers", label: "Refroidissement par paliers", hint: "Étapes successives, chacune notée" },
  { code: "autre", label: "Autre méthode", hint: "Décrite dans le nom" },
];
export const coolingMethodLabel = (c: string | null | undefined) =>
  COOLING_METHODS.find((m) => m.code === c)?.label ?? "Méthode non précisée";

/** Valeurs réglementaires maximales (les réglages d'un établissement ne peuvent pas les dépasser). */
export const COOLING_LIMIT = { startTemp: "63", targetTemp: "10", maxMinutes: 120 } as const;
/** Portée de la règle 63 → 10 °C en 2 h (HX-14) : obligation en collective, repère en commerciale. */
export const COOLING_RULE_SCOPE =
  "repère du guide de bonnes pratiques ; obligatoire en restauration collective (arrêté du 21/12/2009, annexe IV)";

export type CurvePoint = {
  at: Date;
  temp: string;
  kind: "debut" | "point" | "fin";
  note?: string | null;
  by?: string | null;
};

export type CoolingAnalysis = {
  /** Minutes depuis le départ jusqu'à la première mesure sous la cible ; null si aucune mesure sous la cible. */
  dangerMinutes: number | null;
  dangerExitAt: Date | null;
  /** Minutes écoulées jusqu'à la dernière mesure. */
  elapsedMinutes: number;
  conform: boolean;
  problems: string[];
  /** Remarques sans effet sur la conformité (départ sous 63 °C, mesures espacées…). */
  remarks: string[];
};

const minutesBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 60_000);

/**
 * C01-279 : parti chaud (63 °C ou plus) et sous la cible en moins de 2 minutes, aucun produit ne le fait, même blanchi puis
 * plongé dans la glace. Les deux mesures ont été saisies ensemble : la conformité calculée ne change pas, la durée est signalée.
 */
export const tropRapide = (startTemp: string | null | undefined, dangerMinutes: number | null) =>
  !!startTemp && dangerMinutes !== null && dangerMinutes < 2 && !new D(startTemp).lt(COOLING_LIMIT.startTemp);

/** Trie les points par heure (le départ reste premier, la fin dernière). */
export function sortCurve(points: CurvePoint[]): CurvePoint[] {
  const rank = { debut: 0, point: 1, fin: 2 } as const;
  return [...points].sort((a, b) => rank[a.kind] - rank[b.kind] || a.at.getTime() - b.at.getTime());
}

/**
 * Analyse une courbe de refroidissement. `finished` : la mesure de fin est prise (sinon on juge l'état en cours à `now`).
 * Non conforme si : fin pas sous la cible, ou sortie de zone de danger après le délai, ou (terminé) jamais sous la cible.
 */
export function analyseCooling(
  curve: CurvePoint[],
  opts: {
    targetTemp?: string | null;
    maxMinutes?: number | null;
    checkEveryMinutes?: number | null;
    finished: boolean;
    now?: Date;
  },
): CoolingAnalysis {
  const pts = sortCurve(curve);
  const start = pts[0];
  if (!start) throw new Error("Courbe vide");
  const target = new D(opts.targetTemp ?? COOLING_LIMIT.targetTemp);
  const max = opts.maxMinutes ?? COOLING_LIMIT.maxMinutes;
  const problems: string[] = [],
    remarks: string[] = [];
  const exit = pts.find((p) => p.kind !== "debut" && new D(p.temp).lt(target)) ?? null;
  const dangerMinutes = exit ? minutesBetween(start.at, exit.at) : null;
  // HACCP-14 : délai jugé à la seconde (2 h 00 min 29 s n'est plus arrondi à 2 h donc « conforme »).
  const over = (from: Date, to: Date) => to.getTime() - from.getTime() > max * 60_000;
  const dangerOver = exit ? over(start.at, exit.at) : false;
  // Dépassé de quelques secondes (C01-206) : « en 2 h (plus de 2 h) » se contredisait.
  const exitTooLate = (m: number) =>
    m <= max
      ? `zone de danger quittée après plus de ${formatMinutes(max)}`
      : `zone de danger quittée en ${formatMinutes(m)} (plus de ${formatMinutes(max)})`;
  const last = pts[pts.length - 1]!;
  const elapsedMinutes = minutesBetween(start.at, opts.finished ? last.at : (opts.now ?? last.at));
  const t = target.toString().replace(".", ",");

  if (new D(start.temp).lt(COOLING_LIMIT.startTemp))
    remarks.push(`départ mesuré à ${start.temp.replace(".", ",")} °C, sous 63 °C : le chrono part de cette mesure`);
  if (tropRapide(start.temp, dangerMinutes))
    remarks.push("deux mesures saisies presque en même temps : durée à vérifier");
  if (opts.finished) {
    const end = pts.find((p) => p.kind === "fin") ?? last;
    if (!new D(end.temp).lt(target)) problems.push(`pas descendu sous ${t} °C`);
    if (dangerMinutes === null) problems.push(`jamais mesuré sous ${t} °C`);
    else if (dangerOver) problems.push(exitTooLate(dangerMinutes));
  } else if (dangerMinutes === null && over(start.at, opts.now ?? last.at))
    problems.push(`délai de ${formatMinutes(max)} dépassé sans passer sous ${t} °C`);
  else if (dangerMinutes !== null && dangerOver) problems.push(exitTooLate(dangerMinutes));

  if (opts.checkEveryMinutes) {
    const until = exit ?? last;
    const within = pts.filter((p) => p.at.getTime() <= until.at.getTime());
    let gap = 0;
    for (let i = 1; i < within.length; i++) gap = Math.max(gap, minutesBetween(within[i - 1]!.at, within[i]!.at));
    if (gap > opts.checkEveryMinutes + 5)
      remarks.push(
        `${formatMinutes(gap)} entre deux mesures (une prévue toutes les ${formatMinutes(opts.checkEveryMinutes)})`,
      );
  }
  return {
    dangerMinutes,
    dangerExitAt: exit?.at ?? null,
    elapsedMinutes,
    conform: problems.length === 0,
    problems,
    remarks,
  };
}

/** Prochaine mesure conseillée (rappel) : dernière mesure + intervalle ; null sans intervalle ou une fois sous la cible. */
export function nextCheckAt(
  curve: CurvePoint[],
  checkEveryMinutes: number | null | undefined,
  targetTemp?: string | null,
): Date | null {
  if (!checkEveryMinutes) return null;
  const pts = sortCurve(curve);
  if (pts.some((p) => p.kind !== "debut" && new D(p.temp).lt(new D(targetTemp ?? COOLING_LIMIT.targetTemp))))
    return null;
  const last = pts[pts.length - 1];
  return last ? new Date(last.at.getTime() + checkEveryMinutes * 60_000) : null;
}

export function formatMinutes(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60),
    r = m % 60;
  return r ? `${h} h ${String(r).padStart(2, "0")}` : `${h} h`;
}

/** Bornes des réglages d'une méthode (cible ≤ 10 °C, délai ≤ 120 min) : messages en clair. */
export function validateCoolingSettings(
  targetTemp: string,
  maxMinutes: number,
  checkEveryMinutes: number | null,
): string | null {
  const t = new D(targetTemp);
  if (t.gt(COOLING_LIMIT.targetTemp))
    return "La température cible ne peut pas dépasser 10 °C (règle : moins de 10 °C en 2 h).";
  if (t.lt(-5)) return "Température cible trop basse (−5 °C au minimum).";
  if (!Number.isInteger(maxMinutes) || maxMinutes < 10 || maxMinutes > COOLING_LIMIT.maxMinutes)
    return "Le délai doit être entre 10 et 120 minutes (règle : 2 h au plus).";
  if (
    checkEveryMinutes !== null &&
    (!Number.isInteger(checkEveryMinutes) || checkEveryMinutes < 5 || checkEveryMinutes > 120)
  )
    return "Le rappel de mesure doit être entre 5 et 120 minutes.";
  return null;
}

/** Un refroidissement dure deux heures : resté ouvert plus d'un jour, il a été oublié. Il reste à clôturer, mais passe après la saisie du jour. */
export const COOLING_FORGOTTEN_MS = 24 * 3_600_000;
export function suivisOublies<T extends { row: { startAt: Date } }>(running: readonly T[], now: Date) {
  const oubli = (r: T) => now.getTime() - r.row.startAt.getTime() > COOLING_FORGOTTEN_MS;
  return { encours: running.filter((r) => !oubli(r)), oublies: running.filter(oubli) };
}

/**
 * Cellules proposées dans une méthode : celles en service, et celle déjà choisie même retirée depuis. Absente de la liste, elle
 * s'effaçait de la méthode sans un mot dès qu'on changeait autre chose (C01-377).
 */
export function cellulesAuChoix(
  equipment: readonly { id: string; name: string; kind: string; archivedAt: Date | null }[],
  choisie: string | null = null,
): { id: string; name: string }[] {
  return equipment
    .filter((e) => e.id === choisie || (e.kind === "cellule" && !e.archivedAt))
    .map((e) => ({ id: e.id, name: e.archivedAt ? `${e.name} (retirée)` : e.name }));
}
