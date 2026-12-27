/** Incidents du site ALTAIR (audit 360° chantier 14, C14-025) : règles pures du relevé fait à chaque passe du planificateur. */
export type Seen = {
  code: string;
  label: string;
  status: string;
  detail: string;
  /** Ce qui est en défaut, nommé dans `detail`, quand un contrôle en regroupe plusieurs : un défaut de plus resonne (C14-138). */
  parts?: readonly string[];
};
export type Open = { id: string; code: string; status: string; detail: string };

/** Réglage à faire une fois, pas un incident : reste affiché dans « Santé du site ». Le planificateur est relevé à part. */
const NOT_INCIDENT = new Set(["exterieur", "planificateur"]);
/** « À surveiller » qui mérite une alerte : laissé ainsi, le site finit par s'arrêter, ou un rappel de produit manque. Les autres se lisent dans l'historique. */
const ALERT_ON_ATTENTION = new Set([
  "disque",
  "memoire",
  "garde_base",
  "taille_base",
  "sources_publiques",
  "interrupteurs",
  "sauvegarde",
]);
/** Même contrôle déjà signalé depuis moins de 24 h : l'historique le garde, la cloche ne resonne pas. */
export const INCIDENT_QUIET_HOURS = 24;
export const INCIDENT_KEEP_DAYS = 365;

/** Préfixe des tâches faites une seule fois par jour, relevées une par une (C12-028). */
const QUOTIDIEN = "quotidien:";
/** Préfixe des tâches faites à chaque passe : un incident par tâche (C14-063). */
const TACHE = "tache:";
/** Ancien incident commun à toutes les tâches, encore ouvert le jour du changement. */
const TACHES_COMMUN = "taches";

const bad = (s: string): s is "attention" | "panne" => s === "attention" || s === "panne";
export const mustAlert = (c: Pick<Seen, "code" | "status">) =>
  c.status === "panne" ||
  (c.status === "attention" &&
    (ALERT_ON_ATTENTION.has(c.code) || c.code.startsWith(QUOTIDIEN) || c.code.startsWith(TACHE)));

/** Message d'erreur sans donnée d'un restaurant : une requête refusée cite ses valeurs, une adresse peut s'y trouver. */
export const safeTaskError = (e: string) =>
  /failed query|params:|@/i.test(e) ? "détail dans le journal du serveur" : e.replace(/\s+/g, " ").slice(0, 160);

/** Étapes en échec d'une passe, pour « Santé du site » : masquées comme dans les incidents (C14-139). */
export const passFailure = (failed: readonly { name: string; error: string }[]) =>
  `Étape(s) en échec : ${failed.map((f) => `${f.name} (${safeTaskError(f.error)})`).join(" ; ")}`;

/** Une tâche peut échouer une fois (service extérieur qui ne répond pas) : la cloche attend la deuxième passe de suite. */
export const waitsSecondPass = (code: string) => code.startsWith(TACHE);

/**
 * Étapes du planificateur en échec : un incident chacune. Rangées ensemble, une tâche en panne durable (un service extérieur
 * fermé) cachait les suivantes : l'incident était déjà ouvert et la cloche ne sonnait plus (C14-063). `open` : codes des
 * incidents en cours ; ceux dont la tâche n'est plus en échec se ferment.
 */
export const taskChecks = (failed: readonly { name: string; error: string }[], open: readonly string[]): Seen[] => {
  const ko = failed.map((f) => ({
    code: `${TACHE}${f.name}`,
    label: `Tâche automatique : ${f.name}`,
    status: "attention",
    detail: safeTaskError(f.error),
  }));
  const back = open.filter(
    (code) => code === TACHES_COMMUN || (code.startsWith(TACHE) && !ko.some((k) => k.code === code)),
  );
  return [...ko, ...back.map((code) => ({ code, label: code, status: "ok", detail: "" }))];
};

/**
 * Tâche faite une seule fois par jour (journal, durées de conservation, taux légaux) : la passe suivante ne la refait pas, donc
 * un échec ne se répéterait jamais et la cloche, qui attend deux échecs de suite, ne sonnerait pas. Ici elle sonne tout de
 * suite, et l'incident reste ouvert jusqu'à la prochaine fois où la tâche a vraiment tourné sans erreur.
 */
export const dailyChecks = (failed: readonly { name: string; error: string }[], done: readonly string[]): Seen[] => [
  ...failed.map((f) => ({
    code: `${QUOTIDIEN}${f.name}`,
    label: `Tâche du jour : ${f.name}`,
    status: "attention",
    detail: safeTaskError(f.error),
  })),
  ...done.map((name) => ({ code: `${QUOTIDIEN}${name}`, label: name, status: "ok", detail: "" })),
];

/**
 * Compare les contrôles aux incidents en cours. Un contrôle « non mesuré » ne change rien : on ne sait pas. L'incident garde
 * le plus grave atteint ; son détail suit le dernier relevé.
 */
export function planIncidents(checks: readonly Seen[], open: readonly Open[]) {
  const start: Seen[] = [];
  const update: (Seen & { id: string; escalated: boolean })[] = [];
  const end: string[] = [];
  for (const c of checks) {
    if (NOT_INCIDENT.has(c.code)) continue;
    const o = open.find((x) => x.code === c.code);
    if (bad(c.status)) {
      if (!o) start.push(c);
      else {
        const status = o.status === "panne" ? "panne" : c.status;
        const added = (c.parts ?? []).some((p) => !o.detail.includes(p));
        if (status !== o.status || c.detail !== o.detail)
          update.push({ ...c, status, id: o.id, escalated: status !== o.status || added });
      }
    } else if (o && c.status === "ok") end.push(o.id);
  }
  return { start, update, end };
}

/** Durée lisible : « moins de 15 min » (une seule passe), « 45 min », « 3 h », « 2 jours ». */
export function incidentDuration(start: Date, end: Date): string {
  const min = Math.max(0, Math.round((end.getTime() - start.getTime()) / 60_000));
  if (min < 15) return "moins de 15 min";
  if (min < 90) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} h`;
  return `${Math.round(h / 24)} jours`;
}

/** Ligne de `context_sources` qui garde l'heure de la dernière passe : l'état en mémoire disparaît avec le serveur. */
export const SCHEDULER_SOURCE = "planificateur";
