/**
 * HACCP automatique (v0.136) : règles pures, sans base de données.
 * - Sondes : quelles mesures conserver (pas de doublon toutes les minutes, jamais d'écart perdu), sonde muette.
 * - Planning : répartition des postes de nettoyage du jour entre les personnes présentes au planning.
 * Aucun seuil réglementaire ici : les plages sont celles des équipements (à valider par un professionnel, K-060).
 */
import { createHash, randomBytes } from "node:crypto";
import { parseTemperature, TemperatureInputError } from "@/lib/haccp/rules";

/** Une sonde qui n'a rien transmis depuis ce délai est « muette » (seuil technique, pas réglementaire). */
export const SENSOR_SILENT_MINUTES = 120;

/** Jeton d'une sonde : 32 octets aléatoires en base64url, préfixe lisible. Seule l'empreinte est stockée. */
export function newSensorToken(): { token: string; hash: string; hint: string } {
  const token = `alts_${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashSensorToken(token), hint: token.slice(-4) };
}
export const hashSensorToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** Lit le jeton d'un en-tête « Authorization: Bearer … ». */
export function bearerToken(header: string | null | undefined): string | null {
  const m = /^Bearer\s+(alts_[A-Za-z0-9_-]{20,100})\s*$/.exec(header ?? "");
  return m ? m[1]! : null;
}

/**
 * Faut-il conserver cette mesure comme relevé HACCP ?
 * Toujours si hors plage, si c'est la première, si la conformité change (retour dans la plage) ;
 * sinon une seule mesure conforme par intervalle `keepEveryMinutes`.
 */
export function keepSensorReading(o: {
  conform: boolean;
  lastKept: { at: Date; conform: boolean } | null;
  at: Date;
  keepEveryMinutes: number;
}): boolean {
  if (!o.conform) return true;
  if (!o.lastKept) return true;
  if (!o.lastKept.conform) return true;
  return o.at.getTime() - o.lastKept.at.getTime() >= o.keepEveryMinutes * 60_000;
}

/** Aucune cuisine n'approche cette température : un frigo ou un congélateur à l'arrêt finit à celle de la pièce. */
const FROID_IMPOSSIBLE = 60;
/** Au-dessus de ce maximum, l'équipement n'est pas une enceinte froide (maintien au chaud, bain-marie). */
const FROID_MAX = 25;

/**
 * Mesure envoyée par une sonde, au dixième (appli HACCP, tour 185). Une sonde courante mesure au seizième de degré : « 3.4375 »
 * était refusé comme illisible, et elle passait pour muette. À l'inverse, débranchée ou qui redémarre, elle envoie 85 ou −127 °C :
 * ce n'est pas une température de frigo, rien n'entre au registre et personne n'est réveillé ; si cela dure, elle est dite muette.
 */
export function parseSensorTemperature(raw: unknown, tempMax: string | null): string {
  const s = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  const lu = /^([+\-\u2212]?\d{1,3})(?:[.,](\d{1,30}))?$/.exec(s);
  // Le dixième se décide sur le centième : couper la suite ne change pas l'arrondi.
  const t = parseTemperature(lu?.[2] ? `${lu[1]}.${lu[2].slice(0, 2)}` : s);
  if (tempMax !== null && Number(tempMax) <= FROID_MAX && Number(t) >= FROID_IMPOSSIBLE)
    throw new TemperatureInputError(
      `Mesure impossible pour cet équipement (${t} °C) : sonde débranchée ou en panne. Elle n'est pas enregistrée.`,
    );
  return t;
}

/** Sonde muette : jamais vue depuis sa création, ou dernière mesure trop ancienne. */
export function sensorSilent(
  lastSeenAt: Date | null,
  createdAt: Date,
  now: Date,
  minutes = SENSOR_SILENT_MINUTES,
): boolean {
  const ref = lastSeenAt ?? createdAt;
  return now.getTime() - ref.getTime() >= minutes * 60_000;
}

/** Date et heure d'une mesure transmise : absente = maintenant ; refusée si dans le futur (> 5 min) ou plus vieille que 24 h. */
export function sensorMeasuredAt(raw: unknown, now: Date): Date {
  if (raw === undefined || raw === null || raw === "") return now;
  if (typeof raw !== "string") throw new Error("measuredAt : date ISO 8601 attendue");
  const d = new Date(raw);
  if (Number.isNaN(d.getTime()) || !/^\d{4}-\d{2}-\d{2}T/.test(raw))
    throw new Error("measuredAt : date ISO 8601 attendue");
  if (d.getTime() > now.getTime() + 5 * 60_000) throw new Error("measuredAt : date dans le futur");
  if (now.getTime() - d.getTime() > 24 * 3_600_000) throw new Error("measuredAt : mesure de plus de 24 h");
  return d;
}

export type ShiftPerson = {
  userId: string | null;
  employeeId: string;
  name: string;
  team: string;
  start: string;
  end: string;
};
export type CleaningToAssign = { id: string; name: string; zone: string; frequency: string; dueBy: string | null };

/** Équipe qui fait le nettoyage en priorité : la cuisine, puis la plonge ; à défaut, toute personne présente. */
const CLEANING_TEAMS = ["cuisine", "plonge"];
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Répartit les postes de nettoyage dus entre les personnes présentes au planning du jour (tour de rôle, ordre stable).
 * Un poste avec une heure limite va à une personne présente à cette heure si possible.
 * Aucune personne au planning : rien n'est attribué (chaque poste reste « à faire par l'équipe »).
 */
export function assignCleaning(
  tasks: readonly CleaningToAssign[],
  people: readonly ShiftPerson[],
): Map<string, ShiftPerson | null> {
  const out = new Map<string, ShiftPerson | null>();
  const kitchen = people.filter((p) => CLEANING_TEAMS.some((t) => norm(p.team).includes(t)));
  const pool = [...(kitchen.length ? kitchen : people)].sort(
    (a, b) =>
      a.start.localeCompare(b.start) || a.name.localeCompare(b.name, "fr") || a.employeeId.localeCompare(b.employeeId),
  );
  if (!pool.length) {
    for (const t of tasks) out.set(t.id, null);
    return out;
  }
  const load = new Map(pool.map((p) => [p.employeeId, 0]));
  const sorted = [...tasks].sort(
    (a, b) =>
      (a.dueBy ?? "99:99").localeCompare(b.dueBy ?? "99:99") ||
      a.zone.localeCompare(b.zone, "fr") ||
      a.name.localeCompare(b.name, "fr") ||
      a.id.localeCompare(b.id),
  );
  for (const t of sorted) {
    const present = t.dueBy ? pool.filter((p) => onShiftAt(p, t.dueBy!)) : [];
    const candidates = present.length ? present : pool;
    const pick = candidates.reduce(
      (best, p) => (load.get(p.employeeId)! < load.get(best.employeeId)! ? p : best),
      candidates[0]!,
    );
    load.set(pick.employeeId, load.get(pick.employeeId)! + 1);
    out.set(t.id, pick);
  }
  return out;
}

/** Présent à l'heure HH:MM (service de nuit : fin avant le début = passe minuit). */
export function onShiftAt(p: { start: string; end: string }, hhmm: string): boolean {
  return p.start <= p.end ? hhmm >= p.start && hhmm <= p.end : hhmm >= p.start || hhmm <= p.end;
}

export const CORRECTIVE_SOURCES = [
  { code: "sonde_hors_plage", label: "Sonde : température hors plage" },
  { code: "sonde_muette", label: "Sonde muette" },
  { code: "releves_manquants", label: "Relevés de température non faits" },
  { code: "nettoyage_manquant", label: "Nettoyage non fait" },
  { code: "date_limite", label: "Date limite dépassée en stock" },
  { code: "manuel", label: "Signalée par l'équipe" },
  { code: "releve_hors_plage", label: "Relevé de température hors plage" },
  { code: "rappel_produit", label: "Rappel de produit (RappelConso)" },
  { code: "nuisibles", label: "Nuisibles constatés" },
  { code: "thermometre", label: "Thermomètre non fiable (eau glacée)" },
  { code: "reception", label: "Livraison non conforme" },
  { code: "laboratoire", label: "Analyse du laboratoire non conforme" },
  { code: "rappel_fournisseur", label: "Rappel ou retrait demandé par un fournisseur" },
  { code: "tiac", label: "Suspicion d'intoxication alimentaire (TIAC)" },
  { code: "huile", label: "Huile de friture non conforme" },
  { code: "temperature_produit", label: "Température produit non conforme" },
  { code: "refroidissement", label: "Refroidissement rapide non conforme" },
  { code: "liste_controle", label: "Point non conforme d'une liste de contrôle" },
] as const;
export type CorrectiveSource = (typeof CORRECTIVE_SOURCES)[number]["code"];
export const correctiveSourceLabel = (c: string) => CORRECTIVE_SOURCES.find((s) => s.code === c)?.label ?? c;

/** Jour précédent (AAAA-MM-JJ). */
export const previousDay = (day: string) =>
  new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Page de l'enregistrement à l'origine d'un écart, quand il en a une à lui (contre-audit CA01-02). */
export function correctiveSourceHref(source: string, sourceId: string | null): string | null {
  if (!sourceId) return null;
  if (source === "liste_controle") return `/haccp/checklists/resultats/${sourceId}`;
  if (source === "refroidissement") return `/haccp/refroidissement/${sourceId}`;
  return null;
}

const REFUS_MAX = 700;
/** Points refusés d'une liste, sans jamais couper au milieu : au-delà, le nombre restant est annoncé. */
export function refusedPointsText(points: readonly { label: string; comment?: string | null }[]): string {
  if (points.length === 1) return points[0]!.comment ?? "";
  let text = "";
  for (const [i, p] of points.entries()) {
    const next = `${text ? `${text} ; ` : ""}${p.label} : ${p.comment ?? "—"}`;
    if (i > 0 && next.length > REFUS_MAX) {
      const left = points.length - i;
      return `${text} ; et ${left} ${left > 1 ? "autres points" : "autre point"} dans la liste`;
    }
    text = next;
  }
  return text;
}
