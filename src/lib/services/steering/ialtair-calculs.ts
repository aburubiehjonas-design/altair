/** Réponses d'IA.LTAIR aux questions qui demandent un calcul sur les ventes ou les achats, et non leur total. Lecture seule. */
import { type Calcul } from "@/lib/ialtair/calculs";
import { desSalaires, toutesLesCharges } from "@/lib/ialtair/mesures";
import { type Bloc } from "@/lib/ialtair/reponse";
import { unitesEnPlus } from "@/lib/services/steering/ialtair-produits";
import { type Demande } from "@/lib/services/steering/ialtair-commun";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import {
  moisA,
  achatsA,
  serviceA,
  servicePalmares,
  prixCarte,
  sansFiche,
  points,
  ticketDuService,
  coutDuPlanning,
  ventesDuMoment,
  ventesDuJour,
} from "@/lib/services/steering/ialtair-seuils";
import {
  ventesEntreHeures,
  serieDeJours,
  parCouvert,
  prixAchat,
  autonomie,
  produitsAchetes,
  tenirSiBaisse,
  chargePasse,
} from "@/lib/services/steering/ialtair-mesures";
import { fermer, joursFeries } from "@/lib/services/steering/ialtair-fermetures";
import { ventesHors, rythmeDeVente } from "@/lib/services/steering/ialtair-precision";
import { type De } from "@/lib/services/steering/ialtair-calculs-commun";
import {
  battre,
  rythmeVise,
  postes,
  sauf,
  mediane,
  duree,
  familles,
  manque,
  gain,
  resteSur,
  achatsParMois,
} from "@/lib/services/steering/ialtair-calculs-rythme";
import {
  couvrir,
  partJours,
  jourHabituel,
  pourGagner,
  financer,
  ticketPour,
  couvertsA,
  caPourPart,
  plafond,
} from "@/lib/services/steering/ialtair-calculs-objectifs";
import { palmares, tickets, limite } from "@/lib/services/steering/ialtair-calculs-palmares";
import { semaines, mois, trimestres, annees } from "@/lib/services/steering/ialtair-calculs-periodes";

type SujetDuCalcul =
  | "ca"
  | "caisse"
  | "couverts"
  | "achats"
  | "resultat"
  | "personnel"
  | "matiere"
  | "marge"
  | "seuil"
  | "plats"
  | "ventes_detail"
  | "tresorerie"
  | "charges"
  | "meilleures_ventes";

/** Les calculs qui répondent toujours au même sujet. */
const SUJET_FIXE: Partial<Record<Calcul["genre"], SujetDuCalcul>> = {
  gagner: "seuil",
  financer: "seuil",
  couvrir: "seuil",
  ticket_pour: "couverts",
  couverts_a: "couverts",
  gain: "resultat",
  reste_sur: "resultat",
  achats_par_mois: "achats",
  produits_achetes: "achats",
  tickets: "caisse",
  achats_a: "achats",
  sans_fiche: "plats",
  ticket_service: "couverts",
  cout_planning: "personnel",
  ventes_du_jour: "meilleures_ventes",
  ventes_du_service: "meilleures_ventes",
  heures: "ventes_detail",
  par_couvert: "couverts",
  charge_passe: "charges",
  autonomie: "tresorerie",
  tenir_baisse: "tresorerie",
  fermer: "resultat",
};

export const sujetDuCalcul = (c: Calcul): SujetDuCalcul => {
  if (c.genre === "limite") return c.mesure === "ca" ? "ca" : "couverts";
  if (c.genre === "semaines") return c.mesure === "ticket" ? "couverts" : c.mesure;
  if (c.genre === "service_a") return c.mesure;
  if (c.genre === "prix_achat")
    return desSalaires(c.quoi) ? "personnel" : toutesLesCharges(c.quoi) || chargeDite(c.quoi) ? "charges" : "achats";
  if (
    c.genre === "postes" ||
    c.genre === "plafond" ||
    c.genre === "ca_pour_part" ||
    c.genre === "mois_a" ||
    c.genre === "points"
  )
    return c.sujet;
  return SUJET_FIXE[c.genre] ?? "ca";
};

/** La fonction qui répond à chaque genre de calcul : un genre oublié ne compile pas. */
const CALCULS: { [G in Calcul["genre"]]: (d: Demande, c: De<G>) => Promise<Bloc> } = {
  mois_a: moisA,
  achats_a: achatsA,
  service_a: serviceA,
  service_palmares: servicePalmares,
  prix_carte: prixCarte,
  sans_fiche: sansFiche,
  points: points,
  ticket_service: ticketDuService,
  cout_planning: coutDuPlanning,
  ventes_du_service: ventesDuMoment,
  ventes_du_jour: ventesDuJour,
  heures: ventesEntreHeures,
  serie: serieDeJours,
  par_couvert: parCouvert,
  prix_achat: prixAchat,
  autonomie: autonomie,
  produits_achetes: produitsAchetes,
  tenir_baisse: tenirSiBaisse,
  fermer: fermer,
  feries: joursFeries,
  battre: battre,
  charge_passe: chargePasse,
  rythme_vise: rythmeVise,
  hors: (d, c) => ventesHors(d, c.quoi),
  rythme: (d, c) => rythmeDeVente(d, c.quoi, c.par),
  couvrir: couvrir,
  palmares: palmares,
  tickets: tickets,
  limite: limite,
  semaines: semaines,
  mois: mois,
  postes: postes,
  trimestres: trimestres,
  annees: annees,
  part_jours: partJours,
  jour_habituel: jourHabituel,
  gagner: pourGagner,
  financer: financer,
  ticket_pour: ticketPour,
  couverts_a: couvertsA,
  ca_pour_part: caPourPart,
  plafond: plafond,
  sauf: sauf,
  mediane: mediane,
  duree: duree,
  familles: familles,
  manque: manque,
  unites: unitesEnPlus,
  gain: gain,
  reste_sur: resteSur,
  achats_par_mois: achatsParMois,
};

export const calculer = (d: Demande, c: Calcul) => (CALCULS[c.genre] as (d: Demande, c: Calcul) => Promise<Bloc>)(d, c);
