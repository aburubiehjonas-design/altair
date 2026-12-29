/**
 * Modèle de DUERP (document unique d'évaluation des risques professionnels, §15.4, v0.93) : règles pures.
 *
 * Règles (CLAUDE.md, ADR-092) :
 * - C'est un MODÈLE proposé par ALTAIR, « à valider par un professionnel » (préventeur, médecine du travail, conseil). Depuis
 *   l'audit 360° (chantier 06), le rythme de mise à jour est indiqué avec sa source : entreprendre.service-public.gouv.fr,
 *   fiche F35360 « Vérifié le 22 juillet 2026 », relue le 23/12/2026. Ni sanction, ni référence non vérifiée.
 * - Les unités de travail et familles de dangers du modèle sont des PROPOSITIONS génériques pour un restaurant : l'employeur les
 *   garde, les modifie ou les supprime. Aucune cotation n'est préremplie : gravité et probabilité sont saisies par l'établissement.
 * - Grille de cotation 1 à 4 × 1 à 4 : méthode proposée par ALTAIR (pas une méthode officielle) ; priorité = produit entier.
 */

export const DUERP_DISCLAIMER =
  "Modèle proposé par ALTAIR, à valider par un professionnel (préventeur, médecine du travail ou conseil). " +
  "Ce n'est pas un avis juridique.";

/** Rythme de mise à jour et conservation (service-public, fiche F35360, vérifiée le 22/07/2026). */
export const DUERP_UPDATE_RULE =
  "À mettre à jour à chaque changement important des conditions de travail et, à partir de 11 salariés, au moins une fois par an. Chaque version se garde 40 ans.";
/**
 * Envoi au service de santé au travail : ALTAIR n'envoie rien, il garde la date. Le code du travail (art. L4121-3-1, VI, lu le
 * 29/12/2026) le demande à tout employeur, sans seuil ; la fiche F35360 n'en parle que dans ses parties « 11 salariés et plus ».
 */
export const DUERP_SEND_RULE =
  "Chaque mise à jour s'envoie aussi à votre service de santé au travail, même pour une petite équipe.";
export const DUERP_REVIEW_DAYS = 366;

export type DuerpState = "jamais" | "a_publier" | "a_relire" | "a_jour";
/** État du document : jamais publié, modifié depuis la dernière version, plus d'un an, ou à jour. */
export function duerpState(publishedOn: string | null, changedAfter: boolean, today: string): DuerpState {
  if (!publishedOn) return "jamais";
  if (changedAfter) return "a_publier";
  return (Date.parse(today) - Date.parse(publishedOn)) / 86_400_000 > DUERP_REVIEW_DAYS ? "a_relire" : "a_jour";
}
/** Action de prévention dépassée : une échéance passée et pas encore faite. */
export const actionLate = (r: { actionStatus: string | null; actionDue: string | null }, today: string) =>
  !!r.actionStatus && r.actionStatus !== "faite" && !!r.actionDue && r.actionDue < today;

/** Familles de dangers proposées (libellés génériques de prévention, à adapter). */
export const HAZARDS = [
  { code: "chute", label: "Chutes de plain-pied ou de hauteur" },
  { code: "coupure", label: "Coupures et outils tranchants" },
  { code: "brulure", label: "Brûlures (contact, projections, vapeur)" },
  { code: "manutention", label: "Manutention, postures, gestes répétitifs" },
  { code: "chimique", label: "Produits chimiques (nettoyage, désinfection)" },
  { code: "electrique", label: "Électricité" },
  { code: "incendie", label: "Incendie, gaz, explosion" },
  { code: "thermique", label: "Ambiances thermiques (chaleur, froid, chambre froide)" },
  { code: "bruit", label: "Bruit" },
  { code: "machines", label: "Machines et équipements (trancheuse, batteur, lave-vaisselle)" },
  { code: "circulation", label: "Circulation, livraisons, déplacements" },
  { code: "psychosocial", label: "Charge de travail, horaires, stress, relations avec la clientèle" },
  { code: "agression", label: "Agressions, incivilités" },
  { code: "ecran", label: "Travail sur écran" },
  { code: "autre", label: "Autre danger" },
] as const;
export type HazardCode = (typeof HAZARDS)[number]["code"];
export const isHazard = (c: string): c is HazardCode => HAZARDS.some((h) => h.code === c);
export const hazardLabel = (c: string) => HAZARDS.find((h) => h.code === c)?.label ?? c;

/** Grille proposée par ALTAIR (à valider) : libellés des niveaux 1 à 4. */
export const GRAVITY = [
  "Faible (sans arrêt de travail)",
  "Moyenne (arrêt de travail court)",
  "Grave (arrêt long, séquelles possibles)",
  "Très grave (séquelles lourdes)",
] as const;
export const PROBABILITY = ["Rare", "Possible", "Fréquente", "Très fréquente"] as const;

export type Priority = "a_evaluer" | "faible" | "moyenne" | "elevee";
export const PRIORITY_LABEL: Record<Priority, string> = {
  a_evaluer: "À évaluer",
  faible: "Priorité faible",
  moyenne: "Priorité moyenne",
  elevee: "Priorité élevée",
};
export const PRIORITY_TONE: Record<Priority, "neutral" | "info" | "warning" | "danger"> = {
  a_evaluer: "neutral",
  faible: "info",
  moyenne: "warning",
  elevee: "danger",
};

/** Priorité = gravité × probabilité (entiers 1 à 4). Bornes proposées par ALTAIR : 1-3 faible, 4-8 moyenne, 9-16 élevée. */
export function riskPriority(
  gravity: number | null,
  probability: number | null,
): { score: number | null; priority: Priority } {
  if (!gravity || !probability) return { score: null, priority: "a_evaluer" };
  const score = gravity * probability;
  return { score, priority: score >= 9 ? "elevee" : score >= 4 ? "moyenne" : "faible" };
}

/** Prochain risque à évaluer, dans l'ordre de la page, sans ceux que la personne a passés (C06-184). */
export const nextToEvaluate = <T extends { id: string }>(risks: readonly T[], skipped: readonly string[]): T | null =>
  risks.find((r) => !skipped.includes(r.id)) ?? null;

export const ACTION_STATUSES = [
  { code: "a_faire", label: "À faire" },
  { code: "en_cours", label: "En cours" },
  { code: "faite", label: "Faite" },
] as const;
export const actionStatusLabel = (c: string | null) =>
  ACTION_STATUSES.find((s) => s.code === c)?.label ?? "Aucune action";

/** Modèle restaurant : unités de travail et dangers proposés (aucune cotation, aucune mesure présumée). */
export const DUERP_TEMPLATE: {
  unit: string;
  description: string;
  risks: { hazard: HazardCode; situation: string }[];
}[] = [
  {
    unit: "Cuisine",
    description: "Préparation, cuisson, dressage",
    risks: [
      { hazard: "coupure", situation: "Découpe, épluchage, trancheuse, ouverture de conditionnements" },
      { hazard: "brulure", situation: "Fours, plaques, friteuse, liquides chauds, vapeur" },
      { hazard: "chute", situation: "Sol mouillé ou gras, déplacements rapides pendant le service" },
      { hazard: "thermique", situation: "Chaleur près des fourneaux, entrées en chambre froide" },
      { hazard: "incendie", situation: "Gaz, huiles chaudes, hotte et conduits encrassés" },
      { hazard: "machines", situation: "Batteur, robot, trancheuse" },
      { hazard: "psychosocial", situation: "Coup de feu, horaires décalés, coupures" },
    ],
  },
  {
    unit: "Plonge",
    description: "Lavage de la vaisselle et des ustensiles",
    risks: [
      { hazard: "chimique", situation: "Produits de lavage et de désinfection, dosages" },
      { hazard: "chute", situation: "Sol mouillé" },
      { hazard: "manutention", situation: "Bacs, casiers, gestes répétitifs" },
      { hazard: "electrique", situation: "Lave-vaisselle et prises en zone humide" },
    ],
  },
  {
    unit: "Salle et terrasse",
    description: "Accueil, service, encaissement",
    risks: [
      { hazard: "chute", situation: "Escaliers, marches, encombrement, terrasse" },
      { hazard: "manutention", situation: "Port de plateaux, mise en place, mobilier de terrasse" },
      { hazard: "agression", situation: "Clients alcoolisés ou mécontents, encaissement" },
      { hazard: "psychosocial", situation: "Affluence, attente des clients, horaires" },
    ],
  },
  {
    unit: "Bar",
    description: "Préparation des boissons",
    risks: [
      { hazard: "coupure", situation: "Verres cassés, couteau à agrumes" },
      { hazard: "manutention", situation: "Fûts, caisses de bouteilles" },
      { hazard: "chimique", situation: "Gaz de tirage, nettoyage des lignes" },
    ],
  },
  {
    unit: "Réserve et livraisons",
    description: "Réception, rangement, stockage",
    risks: [
      { hazard: "manutention", situation: "Colis lourds, rangement en hauteur" },
      { hazard: "circulation", situation: "Livraisons sur la voie publique, chariots" },
      { hazard: "thermique", situation: "Chambre froide, congélateur" },
      { hazard: "chute", situation: "Escabeau, escaliers de cave" },
    ],
  },
  {
    unit: "Administration",
    description: "Gestion, commandes, plannings",
    risks: [
      { hazard: "ecran", situation: "Travail prolongé sur écran" },
      { hazard: "psychosocial", situation: "Charge de travail, gestion des imprévus" },
    ],
  },
];

/* ───────────── Ce qui change depuis la dernière version (C06-209) ───────────── */

interface ReviewRisk {
  hazard: string;
  situation: string;
  existingMeasures: string | null;
  gravity: number | null;
  probability: number | null;
  plannedAction: string | null;
  actionOwner: string | null;
  actionDue: string | null;
  actionStatus: string | null;
}
export interface ReviewUnit {
  name: string;
  description: string | null;
  headcount: number | null;
  risks: readonly ReviewRisk[];
}
export interface DuerpChange {
  kind: "ajout" | "modification" | "retrait";
  /** Ce qui change : une unité, ou un risque et son unité. */
  what: string;
  /** Pour une modification : les points touchés. */
  points: string[];
}
const CHANGED: [string, (r: ReviewRisk) => string][] = [
  ["mesures existantes", (r) => r.existingMeasures ?? ""],
  ["évaluation", (r) => `${r.gravity ?? ""}×${r.probability ?? ""}`],
  ["action", (r) => [r.plannedAction, r.actionOwner, r.actionDue].map((x) => x ?? "").join("|")],
  ["avancement de l'action", (r) => r.actionStatus ?? ""],
];

/** Retire d'une liste le premier élément qui convient : deux risques écrits pareil se comparent un à un. */
function take<T>(list: T[], fits: (x: T) => boolean): T | null {
  const i = list.findIndex(fits);
  return i < 0 ? null : list.splice(i, 1)[0]!;
}

/** Risques d'une même unité, avant et après. Un seul risque du même danger de chaque côté : sa situation a été réécrite. */
function riskChanges(unit: string, before: readonly ReviewRisk[], after: readonly ReviewRisk[]): DuerpChange[] {
  const label = (r: ReviewRisk) => `${unit} : ${r.situation}`;
  const same = (a: ReviewRisk, b: ReviewRisk) => CHANGED.every(([, read]) => read(a) === read(b));
  const key = (r: ReviewRisk) => (x: ReviewRisk) => x.hazard === r.hazard && x.situation === r.situation;
  const touched = (was: ReviewRisk, r: ReviewRisk) =>
    CHANGED.filter(([, read]) => read(was) !== read(r)).map(([name]) => name);
  const old = [...before];
  const out: DuerpChange[] = [];
  const left = after.filter((r) => !take(old, (x) => key(r)(x) && same(x, r)));
  const unknown = left.filter((r) => {
    const was = take(old, key(r));
    if (was)
      out.push({
        kind: "modification",
        what: label(r),
        points: touched(was, r),
      });
    return !was;
  });
  for (const r of unknown) {
    // Même situation, rangée sous un autre danger : ni un retrait ni un ajout (C06-304).
    const moved = take(old, (x) => x.situation === r.situation);
    const alike = (x: ReviewRisk) => x.hazard === r.hazard;
    const was =
      moved ?? (unknown.filter(alike).length === 1 && old.filter(alike).length === 1 ? take(old, alike) : null);
    out.push(
      was
        ? {
            kind: "modification",
            what: label(r),
            // L'évaluation ou l'action changée en même temps n'était pas dite (C06-303).
            points: [moved ? "type de danger" : "situation réécrite", ...touched(was, r)],
          }
        : { kind: "ajout", what: label(r), points: [] },
    );
  }
  return [...out, ...old.map((r) => ({ kind: "retrait" as const, what: label(r), points: [] }))];
}

/** Compare le brouillon à la dernière version publiée. Liste vide : le contenu est le même. */
export function duerpChanges(before: readonly ReviewUnit[], after: readonly ReviewUnit[]): DuerpChange[] {
  const old = [...before];
  const pairs = after.map((u) => ({ u, was: take(old, (x) => x.name === u.name) }));
  // Une unité renommée garde ses risques : ce n'est pas une unité retirée et une autre ajoutée.
  for (const p of pairs)
    if (!p.was) p.was = take(old, (x) => x.risks.some((a) => p.u.risks.some((b) => a.situation === b.situation)));
  const out: DuerpChange[] = [];
  for (const { u, was } of pairs) {
    if (!was) {
      out.push({ kind: "ajout", what: `Unité ${u.name}`, points: [] });
      out.push(...riskChanges(u.name, [], u.risks));
      continue;
    }
    const points = [
      was.name !== u.name && `renommée, avant « ${was.name} »`,
      (was.description ?? null) !== (u.description ?? null) && "description",
      (was.headcount ?? null) !== (u.headcount ?? null) && "personnes exposées",
    ].filter((x): x is string => !!x);
    if (points.length) out.push({ kind: "modification", what: `Unité ${u.name}`, points });
    out.push(...riskChanges(u.name, was.risks, u.risks));
  }
  return [...out, ...old.map((u) => ({ kind: "retrait" as const, what: `Unité ${u.name}`, points: [] }))];
}
