/**
 * IA.LTAIR, l'assistant de direction (v0.907). Pas de service d'IA : la question est lue par des règles
 * (`src/lib/ialtair`), la réponse vient des calculs déjà faits par ALTAIR, avec leurs sources. Coût par question : zéro.
 *
 * - Lecture seule : aucune donnée du restaurant n'est modifiée ; une demande d'action ouvre la page où la personne confirme.
 * - Droits : chaque sujet exige ses droits et son module ouvert, revérifiés par les services et à la relecture de l'historique.
 * - Historique : `ai_conversations` et `ai_messages`, visible par son auteur seul, effacé après 12 mois sans question.
 */
import { calculette } from "@/lib/ialtair/calculette";
import { direPaiement, signalerOublis } from "@/lib/ialtair/mots-oublies";
import { direRang } from "@/lib/ialtair/rang";
import { direTendance } from "@/lib/ialtair/tendance";
import { and, asc, desc, eq, exists, gte, inArray, lt, notExists, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import {
  canAccessEstablishment,
  hasPermission,
  PermissionDeniedError,
  type AccessContext,
  type Permission,
} from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { publicHolidays } from "@/lib/forecast/calendar";
import { avecDates, SITES_MAX, TROP_BEAU } from "@/lib/services/steering/ialtair-commun";
import { DomainError, NotFoundError, isMalformedId } from "@/lib/errors";
import { demandePluieEtVentes, INTENTION, INTENTIONS, lireQuestion, type IntentionId } from "@/lib/ialtair/intentions";
import { controlesDemandes } from "@/lib/ialtair/controles";
import {
  lirePeriode,
  nomJour,
  rangJour,
  periodeTexte,
  nbJours,
  periodeImpossible,
  periodeParDefaut,
  completerDates,
  periodeRelative,
  comparaisons,
  seulementPeriode,
  type PeriodeLue,
} from "@/lib/ialtair/periode";
import { achatDemande, chezQui, produitDeSuite, stockDemande } from "@/lib/ialtair/filtres";
import { peutDemander } from "@/lib/ialtair/droits";
import {
  demandeDlc,
  demandeEcheancesRh,
  demandeEffectif,
  demandeAnciennete,
  demandeNouveaux,
  avisDemandes,
  joursHabituels,
  demandeRecord,
  moisAClasser,
  priseDemandee,
  produitsQuiBougentDans,
  demandeParDate,
  demandeDeparts,
  demandeFinContrat,
  demandeRappels,
  demandeControleOfficiel,
  demandeNettoyage,
  demandeTemperatures,
  platDemande,
  demandeCoutHoraire,
  demandeCoutRecette,
  demandeContratDe,
  demandeFactures,
  demandeHeures,
  demandeHeuresSup,
  demandeJoursDeCouverts,
  demandeCouvertsParJour,
  demandeHuile,
  motifAbsence,
  compteDeCaisse,
  motDansAvis,
  demandeCongesEnAttente,
  demandeProductivite,
  demandeAlertesPlanning,
  conditionFournisseur,
  demandePertes,
  demandePlanningFait,
  demandePointages,
  motsPropres,
  nomDeProduit,
  prixDeRevientDemande,
  prixDeVenteDemande,
  demandePrixCarte,
  demandeSignatures,
  demandeRepos,
  demandeReposDe,
  demandeRemplacant,
  demandePointageDe,
  demandeBaisses,
  demandeListeFournisseurs,
  demandeTvaAchats,
  demandeBudgetAchats,
  demandeCoutMoyen,
  simulationDemandee,
  demandeSoldeConges,
  documentDemande,
  canalDemande,
  donneePersonnelle,
  heuresDUnePersonne,
  lieuDemande,
  motDePasseDemande,
  jourNonSepare,
  limiteIgnoree,
  nonCompris,
  nonPrisEnCompte,
  paiementDemande,
  produitVendu,
  produitsVendus,
  quantiteVendue,
  salaireDUnePersonne,
  serviceDemande,
  ventesParServeur,
} from "@/lib/ialtair/precision";
import { listEmployees } from "@/lib/services/team/team-lecture";
import {
  calculer,
  definir,
  vacancesScolaires,
  demandeSmic,
  jourFerie,
  regleDuTravail,
  heuresDuSmic,
  memeCalcul,
  smicDuJour,
  type Definition,
  tauxTva,
} from "@/lib/ialtair/savoir";
import { DEJA_FAIT } from "@/lib/ialtair/deja-fait";
import { temperatureConseillee } from "@/lib/ialtair/froid";
import { deuxProduits } from "@/lib/ialtair/familles";
import { toDecimal } from "@/lib/finance";
import { demandeUnCompte, gardeSonChiffre, gesteDemande, guidesPour } from "@/lib/ialtair/gestes";
import type { HelpGuide } from "@/lib/help";
import { embaucheDemandee } from "@/lib/ialtair/embauche";
import { calendrierDemande } from "@/lib/ialtair/calendrier";
import { blessureDite, FILET_URGENCE, urgenceDemandee } from "@/lib/ialtair/urgences";
import { usageDemande } from "@/lib/ialtair/usages";
import { phraseLue, remplacer } from "@/lib/ialtair/noms";
import { QUESTION_MAX, majuscule, normaliser } from "@/lib/ialtair/texte";
import { calculNomme, relance, relire, type Relance } from "@/lib/ialtair/relance";
import {
  minuscule,
  enTexte,
  relireReponse,
  type Bloc,
  type Contexte,
  type Lien,
  type Reponse,
} from "@/lib/ialtair/reponse";
import { relireSuite, type Avant } from "@/lib/ialtair/suites";
import { classerSites } from "@/lib/ialtair/classement-sites";
import { pathHidden, viewOf, type ModuleView } from "@/lib/modules/packs";
import { loadAccessContext } from "@/lib/services/core/access";
import { addMonths } from "@/lib/ops/rules";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { listEstablishments } from "@/lib/services/account/structure";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { CONVERSATION_DAYS } from "@/lib/privacy/retention";
import { todayParis } from "@/lib/web/scope";
import { AI_DELETE_ACTION } from "@/lib/services/steering/ai-budget";
import * as finance from "@/lib/services/steering/ialtair-finance";
import { documentsQuiParlent, prixDeVente, ventesDe, ventesDuService } from "@/lib/services/steering/ialtair-precision";
import * as terrain from "@/lib/services/steering/ialtair-terrain";
import { moisClasses } from "@/lib/services/steering/ialtair-mois";
import * as calculs from "@/lib/services/steering/ialtair-calculs";
import {
  calculDemande,
  phraseDuCalcul,
  relireEcart,
  relireRaccourci,
  sansMotsDuCalcul,
  suiteDuCalcul,
} from "@/lib/ialtair/calculs";
import { lastSalesDays } from "@/lib/services/finance/sales";
import * as achats from "@/lib/services/steering/ialtair-achats";
import * as rh from "@/lib/services/steering/ialtair-rh";
import { caisse } from "@/lib/services/steering/ialtair-caisse";
import * as liaisons from "@/lib/services/steering/ialtair-liaisons";
import * as hygiene from "@/lib/services/steering/ialtair-hygiene";
import { produitsQuiBougent, tauxDePrise } from "@/lib/services/steering/ialtair-produits";
import * as dehors from "@/lib/services/steering/ialtair-dehors";
import { coutEmbauche } from "@/lib/services/steering/ialtair-embauche";
import * as suivi from "@/lib/services/steering/ialtair-suivi";
import * as presence from "@/lib/services/steering/ialtair-presence";
import * as personne from "@/lib/services/steering/ialtair-personne";
import * as projets from "@/lib/services/steering/ialtair-projets";
import {
  anomalies,
  compteRendu,
  rentabilite,
  sujetOuvert,
  type DemandeVue,
} from "@/lib/services/steering/ialtair-synthese";
import { connu } from "@/lib/format/dictionnaire";

export class IaltairError extends DomainError {}
/** Modèle inscrit dans l'historique : des règles, pas une IA. */
export const MODELE = "regles";
export const PAR_MINUTE = 20;
export const PAR_JOUR = 300;
const C = schema.aiConversations,
  M = schema.aiMessages;

/** « Le café hier » : un produit et une période, sans autre mot. */
function venduSeul(texte: string): string | null {
  const [, nom, reste] = /^(?:et )?(?:le |la |les |l )?([a-z]{3,}) (.+)$/.exec(texte) ?? [];
  return nom && reste && seulementPeriode(reste) ? nomDeProduit(nom) : null;
}
/** « Prochaine dératisation » : le registre des nuisibles, ou à défaut le document qui porte ce nom. */
async function nuisiblesOuDocument(d: DemandeVue): Promise<Bloc | Bloc[]> {
  const registre = await hygiene.nuisibles(d);
  const mot = /(?<= |^)(?:deratisation|desinsectisation)(?= |$)/.exec(d.ecrit)?.[0];
  return registre.certitude === "absente" && mot && hasPermission(d.ctx, "compliance.view")
    ? terrain.documents({ ...d, texte: `prochaine ${mot}` })
    : registre;
}
const REPONSEURS: Partial<Record<IntentionId, (d: DemandeVue) => Promise<Bloc | Bloc[]>>> = {
  ca: finance.ca,
  // « Combien de personnes demain midi ? » : les tables réservées, et non des ventes qui n'existent pas encore.
  couverts: (d) =>
    d.periode &&
    (d.periode.period.from > d.today ||
      (d.periode.period.from === d.today && /(?<= |^)combien de tables?(?= |$)/.test(d.texte)))
      ? sujetOuvert(d, "reservations")
        ? presence.reservations(d)
        : finance.prevision(d)
      : finance.couverts(d),
  ventes_detail: finance.ventesDetail,
  meilleures_ventes: finance.meilleuresVentes,
  tva: finance.tva,
  paiements: finance.paiements,
  personnel: (d) =>
    demandeProductivite(d.texte)
      ? personne.productivite(d)
      : demandeCoutHoraire(d.texte)
        ? presence.coutHoraire(d)
        : demandeCoutMoyen(d.texte)
          ? personne.coutMoyen(d)
          : demandeHeuresSup(d.texte, d.periode !== null || presence.supDe(d.texte))
            ? presence.heuresSup(d)
            : demandeHeures(d.texte)
              ? presence.heuresTravail(d)
              : finance.personnel(d),
  matiere: finance.matiere,
  prime_cost: finance.primeCost,
  // « Marge sur le café gourmand » : la fiche du plat, et non la marge de tout le restaurant.
  marge: (d) => (platDemande(d.texte) && sujetOuvert(d, "plats") ? terrain.plats(d) : finance.marge(d)),
  resultat: finance.resultat,
  charges: finance.charges,
  tresorerie: finance.tresorerie,
  a_payer: finance.aPayer,
  // « L'année sera meilleure ? » : ce qui est déjà vendu compte aussi.
  prevision_ca: async (d) => (await projets.finDePeriode(d)) ?? finance.prevision(d),
  objectif: finance.objectif,
  seuil: finance.seuil,
  achats: (d) =>
    conditionFournisseur(d.texte)
      ? achats.conditions(d)
      : demandeTvaAchats(d.texte)
        ? achats.tvaAchats(d)
        : demandeBudgetAchats(d.texte)
          ? projets.budgetAchats(d)
          : demandeListeFournisseurs(d.texte)
            ? achats.fournisseurs(d)
            : demandeFactures(d.texte)
              ? achats.factures(d)
              : terrain.achats(d),
  hausses: (d) =>
    demandeBaisses(d.texte) && !terrain.produitEnHausse(d.texte) ? achats.baisses(d) : terrain.hausses(d),
  // « Combien rapporte le café ? », « le café hier » : la carte, et non un prix d'achat.
  prix_produit: (d) => {
    if (platDemande(d.texte) && sujetOuvert(d, "plats")) return terrain.plats(d);
    const vendu = d.periode && !terrain.produitDemande(d.texte) ? venduSeul(d.texte) : null;
    return vendu && sujetOuvert(d, "ca") ? ventesDe(d, vendu, "article") : terrain.prixProduits(d);
  },
  livraisons: terrain.livraisons,
  avoirs: terrain.avoirs,
  stock: (d) =>
    demandePertes(d.texte) ? achats.pertes(d) : demandeDlc(d.texte) ? achats.datesLimites(d) : terrain.stock(d),
  allergenes: achats.allergenes,
  plats: (d) =>
    demandePrixCarte(d.texte)
      ? achats.prixCarte(d)
      : demandeCoutRecette(d.texte)
        ? achats.coutRecette(d)
        : terrain.plats(d),
  equipe_jour: async (d) =>
    demandeAlertesPlanning(d.texte)
      ? personne.alertesPlanning(d)
      : demandeDeparts(d.texte)
        ? rh.departs(d)
        : demandeRemplacant(d.texte)
          ? personne.remplacant(d)
          : demandeFinContrat(d.texte)
            ? rh.finsDeContrat(d)
            : demandeAnciennete(d.texte) || demandeNouveaux(d.texte)
              ? rh.anciennete(d)
              : demandePlanningFait(d.texte)
                ? presence.planningFait(d)
                : demandeSignatures(d.texte)
                  ? presence.signaturesPlanning(d)
                  : demandeRepos(d.texte)
                    ? presence.repos(d)
                    : demandeEffectif(d.texte)
                      ? rh.effectif(d)
                      : ((await presence.horairesDe(d)) ?? terrain.equipeJour(d)),
  absences: async (d) =>
    (demandeReposDe(d.texte) ? await personne.reposDe(d) : null) ??
    (demandeRepos(d.texte) ? presence.repos(d) : demandeSoldeConges(d.texte) ? rh.soldeConges(d) : terrain.absences(d)),
  retards: async (d) =>
    (demandePointageDe(d.texte) ? await personne.pointagesDe(d) : null) ??
    (demandePointages(d.texte) ? presence.pointagesManquants(d) : presence.retards(d)),
  pannes: suivi.pannes,
  clients: suivi.clients,
  reservations: presence.reservations,
  planning_propose: terrain.planningPropose,
  haccp: (d) =>
    demandeControleOfficiel(d.texte)
      ? dehors.controleOfficiel(d)
      : demandeRappels(d.texte)
        ? hygiene.rappels(d)
        : demandeHuile(d.texte)
          ? hygiene.huiles(d)
          : /(?<= |^)nuisibles(?= |$)/.test(d.texte)
            ? nuisiblesOuDocument(d)
            : demandeNettoyage(d.texte)
              ? hygiene.dernierNettoyage(d)
              : demandeTemperatures(d.texte)
                ? hygiene.temperatures(d)
                : terrain.haccp(d),
  caisse,
  connexions: liaisons.connexions,
  acomptes: liaisons.acomptes,
  meteo: (d) => (demandePluieEtVentes(d.texte) && sujetOuvert(d, "ca") ? dehors.pluieEtVentes(d) : dehors.meteo(d)),
  quartier: dehors.quartier,
  echeances: dehors.echeances,
  avis: terrain.avis,
  documents: async (d) => {
    // Une période écrite (« en janvier ») ou une personne : les dates des contrats, et non les seules échéances proches.
    if (d.periode && demandeFinContrat(d.texte) && hasPermission(d.ctx, "team.view")) return rh.finsDeContrat(d);
    // « Qui n'a pas de contrat ? » : les fiches ouvertes sans contrat enregistré.
    if (
      /(?<= |^)(?:pas|sans|aucun) (?:de |leur |son )?contrats?(?= |$)/.test(d.texte) &&
      hasPermission(d.ctx, "team.view")
    )
      return rh.sansContrat(d);
    // « Quel est le contrat de Yanis ? » : le contrat lui-même, et non la liste des documents à compléter.
    const contrat = demandeContratDe(d.texte) && hasPermission(d.ctx, "team.view") ? await rh.contratDe(d) : null;
    if (contrat) return demandeFinContrat(d.texte) ? rh.finsDeContrat(d) : contrat;
    // « Quand finit l'essai de Lina ? » : la date de cette personne, et non la liste des échéances.
    const essai = /(?<= |^)periodes? d essai(?= |$)/.test(d.texte) ? await rh.essaiDe(d) : null;
    if (essai) return essai;
    // « Quels papiers manquent pour Yanis ? » : sa fiche, et non les documents de l'établissement.
    const siens = /(?<= |^)(?:papiers?|documents?|pieces?)(?= |$)/.test(d.texte) ? await rh.papiersDe(d) : null;
    if (siens) return siens;
    const equipe = demandeEcheancesRh(d.texte) ? await rh.echeancesRh(d) : null;
    // Un titre de séjour n'est que dans les fiches de l'équipe ; un contrat peut aussi être un bail ou une assurance.
    if (equipe && (!/contrats?/.test(d.texte) || /sign/.test(d.texte))) return equipe;
    const papiers = await terrain.documents(equipe ? { ...d, texte: `${d.texte} echeance` } : d);
    return equipe ? [equipe, papiers] : papiers;
  },
  a_faire: terrain.aFaire,
  anomalies,
  rentabilite,
  compte_rendu: compteRendu,
};

/** Question suivante la plus naturelle après un sujet. */
const SUITES: Partial<Record<IntentionId, readonly string[]>> = {
  ca: [
    "Et la semaine dernière ?",
    "Quel est mon ticket moyen ?",
    "Quels sont les produits les plus vendus ?",
    "Et le mois dernier ?",
  ],
  couverts: ["Et le mois dernier ?", "Quelle est la part du midi et du soir ?"],
  ventes_detail: ["Quel est mon meilleur jour de la semaine ?", "Quels sont les produits les plus vendus ?"],
  meilleures_ventes: ["Quels plats rapportent le plus ?", "Et le mois dernier ?"],
  personnel: ["Quel est mon prime cost ?", "Propose un planning pour la semaine prochaine"],
  matiere: ["Quels prix fournisseurs ont augmenté ?", "Quels plats rapportent le plus ?"],
  prime_cost: ["Comment améliorer ma rentabilité ?", "Et le mois dernier ?"],
  marge: ["Quels plats rapportent le plus ?", "Quel est mon résultat estimé ?"],
  resultat: ["Quelles sont mes plus grosses charges ?", "Quel est mon seuil de rentabilité ?"],
  charges: ["Quel est mon résultat estimé ?", "Quelles factures dois-je payer ?"],
  tresorerie: ["Quelles factures dois-je payer ?", "Quel CA est prévu la semaine prochaine ?"],
  a_payer: ["Combien d'argent va sortir ?", "Combien ai-je en banque ?"],
  tva: ["Quel est mon CA du mois ?", "Et le mois dernier ?"],
  paiements: ["Quel est mon ticket moyen ?", "Et la semaine dernière ?"],
  prevision_ca: ["Propose un planning pour la semaine prochaine", "Où en est mon objectif du mois ?"],
  objectif: ["Quel CA est prévu cette semaine ?", "Comment améliorer ma rentabilité ?"],
  seuil: ["Quelles sont mes plus grosses charges ?", "Quel est mon résultat estimé ?"],
  achats: ["Quels prix fournisseurs ont augmenté ?", "Quelles livraisons sont attendues ?"],
  hausses: ["Comment améliorer ma rentabilité ?", "Combien ai-je acheté ce mois-ci ?"],
  livraisons: ["Quels avoirs sont en attente ?", "Quels produits sont en rupture ?"],
  avoirs: ["Combien ai-je acheté ce mois-ci ?"],
  stock: ["Quelles livraisons sont attendues ?"],
  prix_produit: ["Quels prix fournisseurs ont augmenté ?"],
  plats: ["Quels sont les produits les plus vendus ?", "Quel est mon coût matière ?"],
  equipe_jour: ["Qui travaille demain ?", "Qui est absent ce mois-ci ?"],
  absences: ["Qui travaille demain ?"],
  retards: ["Qui travaille demain ?", "Et le mois dernier ?"],
  pannes: ["Quelles sont mes plus grosses charges ?"],
  clients: ["Combien de réservations ce week-end ?", "Quels avis attendent une réponse ?"],
  caisse: ["Quel est mon ticket moyen ?", "Et la semaine dernière ?"],
  connexions: ["Combien ai-je en banque ?", "Combien avons-nous fait hier ?"],
  acomptes: ["Combien coûte le personnel ce mois-ci ?", "Qui est absent cette semaine ?"],
  meteo: ["Quel CA est prévu cette semaine ?", "Y a-t-il un événement dans le quartier ce week-end ?"],
  quartier: ["Quel temps fera-t-il samedi ?", "Quel CA est prévu cette semaine ?"],
  echeances: ["Quelles factures dois-je payer ?", "Combien ai-je en banque ?"],
  allergenes: ["Que reste-t-il à faire en HACCP aujourd'hui ?"],
  reservations: ["Et demain ?", "Qui travaille demain ?"],
  planning_propose: ["Quel CA est prévu la semaine prochaine ?", "Analyse ma masse salariale du mois"],
  haccp: ["Et la semaine dernière ?", "Quels documents administratifs sont à renouveler ?"],
  avis: ["Quels sont les produits les plus vendus ?"],
  documents: ["Que reste-t-il à faire en HACCP aujourd'hui ?"],
  a_faire: ["Y a-t-il des anomalies dans mes chiffres ?"],
  anomalies: ["Comment améliorer ma rentabilité ?", "Fais-moi le compte rendu du mois"],
  rentabilite: ["Quels plats rapportent le plus ?", "Y a-t-il des anomalies dans mes chiffres ?"],
  compte_rendu: ["Y a-t-il des anomalies dans mes chiffres ?", "Comment améliorer ma rentabilité ?"],
};

export interface Vue {
  view: ModuleView;
  isDemo: boolean;
  /** Pages du menu de ce compte qui parlent du sujet (calculées par l'écran, qui connaît le menu). */
  chercherPages?: (q: string) => Lien[];
  /** Guides de l'Aide que ce compte peut suivre (calculés par l'écran, qui connaît ses droits et son appareil). */
  guides?: () => Promise<readonly HelpGuide[]>;
}

/** Ce que cette personne peut demander : droits tenus et module ouvert. */
export const sujetPermis = (ctx: AccessContext, view: ModuleView, id: IntentionId): "oui" | "droit" | "module" => {
  const i = INTENTION[id];
  if (i.page && pathHidden(i.page, view)) return "module";
  return i.droits.every((p) => hasPermission(ctx, p)) ? "oui" : "droit";
};

/** Questions proposées à l'écran : une par sujet permis, dans l'ordre d'utilité pour la direction. */
const ORDRE_EXEMPLES: readonly IntentionId[] = [
  "ca",
  "compte_rendu",
  "anomalies",
  "personnel",
  "rentabilite",
  "prevision_ca",
  "equipe_jour",
  "a_faire",
  "a_payer",
  "plats",
  "livraisons",
  "stock",
  "haccp",
  "hausses",
  "documents",
  "avis",
  "achats",
  "tresorerie",
  "objectif",
  "resultat",
  "planning_propose",
  "absences",
];
/** Dans une application des stores, les exemples de son module passent devant les autres. */
const EXEMPLES_APPLI: Partial<Record<string, readonly IntentionId[]>> = {
  haccp: ["haccp", "a_faire", "documents"],
  planning: ["equipe_jour", "personnel", "absences", "planning_propose"],
  pointeuse: ["equipe_jour", "absences", "personnel"],
  commande: ["livraisons", "stock", "hausses", "achats"],
  marketing: ["avis", "a_faire"],
};
export function exemples(
  ctx: AccessContext,
  view: ModuleView,
  n = 8,
  appli = "",
): { sujet: string; question: string }[] {
  return [...new Set([...(EXEMPLES_APPLI[appli] ?? []), ...ORDRE_EXEMPLES])]
    .filter((id) => sujetPermis(ctx, view, id) === "oui")
    .slice(0, n)
    .map((id) => ({ sujet: INTENTION[id].label, question: INTENTION[id].exemples[0]! }));
}

const bloc = (b: Partial<Bloc> & Pick<Bloc, "sujet" | "titre" | "texte">): Bloc => ({
  portee: null,
  certitude: "absente",
  ...b,
});
const ECRIRE: Lien = { href: "/idees?depuis=/ialtair", label: "Écrire à l'équipe ALTAIR" };

function blocDefinition(def: Definition, view: ModuleView): Bloc {
  return bloc({
    sujet: "definition",
    titre: def.titre,
    texte: def.texte,
    certitude: def.certitude ?? "sure",
    ...(def.formule ? { points: [`Calcul : ${def.formule}.`] } : {}),
    ...(def.source ? { sources: [def.source.label] } : {}),
    liens: [
      ...(def.source ? [{ href: def.source.url, label: "Lire la source officielle" }] : []),
      ...(def.page && !pathHidden(def.page.href, view) ? [def.page] : []),
    ],
  });
}

/** Les étapes d'un guide de l'Aide, telles qu'elles y sont écrites. */
const blocGuide = (guides: readonly HelpGuide[], sur: boolean): Bloc => {
  const [g, autre] = guides;
  return bloc({
    sujet: "page",
    titre: g!.title,
    texte: sur
      ? "Voici comment faire dans ALTAIR."
      : "Je ne suis pas certain d'avoir bien compris. Voici le guide de l'Aide le plus proche.",
    points: g!.steps.map((etape, i) => `${i + 1}. ${etape}`),
    certitude: sur ? "sure" : "partielle",
    ...(g!.tip ? { aSavoir: [g!.tip] } : {}),
    liens: [
      { href: g!.href, label: g!.open },
      { href: `/aide/${g!.slug}`, label: "Voir ce guide" },
      ...(autre ? [{ href: `/aide/${autre.slug}`, label: autre.title }] : []),
    ],
  });
};

const capacites = (ctx: AccessContext, view: ModuleView): Bloc => {
  const sujets = INTENTIONS.filter(
    (i) => i.exemples.length && i.id !== "capacites" && sujetPermis(ctx, view, i.id) === "oui",
  );
  return bloc({
    sujet: "capacites",
    titre: "Ce que je sais faire",
    texte:
      "Je lis les données que vous voyez déjà dans ALTAIR et je vous réponds avec le calcul et sa source. Je fonctionne avec des règles et des calculs, sans service d'intelligence artificielle : si je ne comprends pas, je le dis.",
    certitude: "sure",
    tableau: { colonnes: ["Sujet", "Exemple de question"], lignes: sujets.map((i) => [i.label, i.exemples[0]!]) },
    aSavoir: ["Je ne modifie rien et je n'envoie rien : vous confirmez toujours vous-même, dans la page concernée."],
  });
};

/** Un appareil de cuisine n'est pas un prénom : « nettoyer la hotte ». */
const MATERIEL =
  /^(?:hottes?|fours?|friteuses?|planchas?|filtres?|conduits?|plonge|trancheuses?|cafetieres?|percolateurs?|vitrines?|congelateurs?)$/;

/** Ce qu'ALTAIR ne sait pas répondre ici : le dire, plutôt qu'un chiffre voisin marqué « sûr ». */
const LIMITES: readonly { mots: RegExp; titre: string; texte: string; lien?: { href: string; label: string } }[] = [
  {
    mots: /^(?:qu est ce que |qu est ce qu |quoi )?(?:j ai|on a|nous avons) (?:commande|passe comme commandes?)(?: quoi| combien)?(?= |$)(?!.* (?:chez|de|du|des) )|^(?:mes |les )?commandes? (?:passees?|envoyees?)(?= |$)/,
    titre: "Commandes passées",
    texte:
      "Je ne liste pas ici ce que vous avez commandé. La page Commandes le montre, commande par commande, avec la date et le fournisseur.",
    lien: { href: "/achats/commandes", label: "Ouvrir les commandes" },
  },
  {
    mots: /(?<= |^)clients? (?:\w+ ){0,3}(?:reclame|demande|veut|voudrait|souhaite) (?:une |sa |la )(?:facture|note)(?= |$)|^(?:comment )?(?:faire (?:une )?facture (?:a |pour )(?:un |une |mon )?client|facturer (?:un |une |mon )?client)(?= |$)/,
    titre: "Facture pour un client",
    texte:
      "La note ou la facture d'un repas se fait sur votre caisse, qui garde les données fiscales : ALTAIR ne la crée pas. Les factures à régler par vos clients sont dans la page Factures client, lue dans Pennylane.",
  },
  {
    mots: /^(?:est ce que )?(?:mes |les )?salaires? (?:vont|va|devraient)(?: t)?(?: ils| il)? (?:augmenter|baisser|monter|diminuer|changer)(?= |$)/,
    titre: "Salaires à venir",
    texte:
      "Je ne prévois pas l'évolution de vos salaires : elle dépend du planning, des contrats et du SMIC. Demandez « Masse salariale du mois », ou « Masse salariale le mois prochain » une fois le planning rempli.",
  },
  {
    mots: /(?<= |^)ecarts? (?:d |de l |des )?inventaires?(?= |$)/,
    titre: "Écart d'inventaire",
    texte:
      "Je ne donne pas ce calcul ici. La page Théorique / réel compare, entre deux inventaires, ce qui a été consommé et ce qui aurait dû l'être.",
    lien: { href: "/stocks/ecarts", label: "Voir les écarts" },
  },
  {
    mots: /^(?:mais )?(?:non )?(?:c est|ton chiffre est|ta reponse est|le chiffre est|tu dis) (?:faux|pas (?:ca|juste|vrai|bon)|n importe quoi|errone)(?: (?:ton|ta|ce|le|ces) \w+)?$|^(?:t es|tu es|c est) (?:trop |vraiment )?(?:nul(?:le)?|bete|mauvaise?)$|^(?:tu te trompes?|(?:j ai |je n ai )?(?:rien|pas) compris(?: (?:a )?(?:ta|la|votre|cette) reponse)?|(?:explique|expliquez)(?: moi)? (?:ta|la|votre|cette) reponse|je (?:n ai |ne )?comprends? (?:rien|pas))$/,
    titre: "Vérifier une réponse",
    texte:
      "Chaque réponse dit d'où vient le chiffre, la période lue et ce qui manque : lisez « À savoir » sous la réponse. Reposez la question avec d'autres mots, par exemple « CA de novembre ». Si le chiffre reste faux, écrivez-le à l'équipe ALTAIR.",
    lien: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
  },
  {
    mots: /(?<= |^)(?:quel age|date de naissance|ne en quelle annee|anniversaires? d)(?= |$)/,
    titre: "Âge d'une personne",
    texte:
      "Je ne donne pas l'âge d'une personne : c'est une donnée personnelle. Sa date de naissance est dans sa fiche, ouverte aux comptes qui en ont le droit.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)affichages? (?:obligatoires?|legal|legaux|reglementaires?)(?= |$)|(?<= |^)(?:dois|doit|faut)(?: (?:je|on|il|t il))? (?:obligatoirement )?afficher(?= |$)|(?<= |^)(?:quoi|qu est ce qu(?: il|on| on)?) (?:\w+ ){0,3}afficher(?= |$)|(?<= |^)obligatoires? (?:a |d )afficher(?= |$)/,
    titre: "Affichage obligatoire",
    texte:
      "La liste de vos affichages obligatoires est dans la page Affichage. Je ne vérifie pas ici ce qui est affiché au mur. Cette page prépare chaque panneau avec les informations de votre restaurant, prêt à imprimer.",
    lien: { href: "/administratif/affichage", label: "Voir l'affichage" },
  },
  {
    mots: /^(?:les |mes )?(?:fiches|bulletins) de (?:paie|paye|salaire)(?: (?:de|du|en|d)(?: \w+){1,3})?$|(?<= |^)(?:(?:qui|quel(?:le)?s? \w+|combien de \w+) (?:\w+ ){0,5}(?:fiches?|bulletins?) de (?:paie|paye|salaire)|(?:fiches?|bulletins?) de (?:paie|paye|salaire) (?:\w+ ){0,2}(?:manquante?s?|en retard|envoyee?s?|distribuee?s?))(?= |$)/,
    titre: "Fiches de paie",
    texte:
      "Je ne sais pas qui a reçu sa fiche de paie : ALTAIR ne suit pas leur remise. Les documents déposés pour chaque personne sont dans sa fiche.",
    lien: { href: "/equipe", label: "Voir l'équipe" },
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:\w+ ){0,3}heures? d ouverture(?= |$)/,
    titre: "Coût d'une heure d'ouverture",
    texte:
      "Je ne calcule pas ce coût : il faudrait répartir toutes vos charges sur vos heures d'ouverture. Demandez « Quelles sont mes charges fixes par jour ? » pour vous en approcher.",
  },
  {
    mots: /(?<= |^)registre (?:unique )?(?:du |de )?(?:personnel|l equipe|salaries)(?= |$)/,
    titre: "Registre du personnel",
    texte: "Le registre unique du personnel se télécharge depuis la page Équipe, avec une ligne par embauche.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:peux tu |tu peux )?(?:ecri(?:s|re|vez)|redige[rz]?|prepare[rz]?)(?: moi| nous)? (?:un |une |le |la |des )?(?:\w+ )?(?:messages?|mails?|emails?|sms|lettres?|annonces?|courriers?|posts?|textes?)(?= |$)/,
    titre: "Écrire un texte",
    texte:
      "Je n'écris pas de message ni d'annonce : je réponds à partir des chiffres et des plannings d'ALTAIR. Je peux vous donner de quoi l'écrire, par exemple « résume-moi la semaine » ou « qui travaille samedi ? ».",
  },
  {
    mots: /(?<= |^)(?:qui|quel(?:le)?s? (?:serveu\w*|salarie\w*|employe\w*)) (?:\w+ ){0,4}(?:remises?|offerts|reductions?|ristournes?)(?= |$)|(?<= |^)(?:remises?|offerts|reductions?|ristournes?) (?:\w+ ){0,2}par (?:serveu\w*|salarie\w*|employe\w*|personne)(?= |$)/,
    titre: "Remises par personne",
    texte:
      "Je ne sais pas qui a fait chaque remise : je n'ai que le total. Demandez « Combien de remises ce mois-ci ? », et regardez le détail par serveur dans votre caisse.",
  },
  {
    mots: /(?<= |^)mutuelles?(?= |$)/,
    titre: "Mutuelle",
    texte:
      "Je ne donne pas la mutuelle ici. L'organisme, l'affiliation ou la dispense de chaque personne sont dans sa fiche, avec les parts payées.",
    lien: { href: "/equipe", label: "Voir l'équipe" },
  },
  {
    mots: /^(?:un |j ai (?:un )?)?groupe (?:de |d )(?:\w+ )?(?:personnes?|couverts?|clients?)(?: (?:demain|samedi|dimanche|vendredi|ce soir|ce midi).*)?$/,
    titre: "Place pour un groupe",
    texte:
      "Je ne calcule pas s'il reste la place pour un groupe. Je peux vous dire combien de couverts sont déjà réservés ce jour-là : « réservations de samedi soir ».",
    lien: { href: "/reservations-google", label: "Voir les réservations" },
  },
  {
    mots: /(?<= |^)depuis (?:que |qu )(?:j ai |on a |nous avons |je |on |le |la |les )/,
    titre: "Depuis quelle date ?",
    texte:
      "Je ne connais pas la date de cet événement. Écrivez-la dans la question, par exemple « mon CA depuis le 3 novembre ».",
  },
  {
    mots: /(?<= |^)(?:factures?|paiements?|virements?) (?:\w+ ){0,3}(?:en double|doublons?|deux fois)(?= |$)|(?<= |^)doublons? (?:\w+ ){0,2}factures?(?= |$)/,
    titre: "Factures en double",
    texte:
      "Je ne cherche pas les factures en double ici. Triez vos factures par fournisseur : deux lignes avec le même numéro ou le même montant à quelques jours d'écart sont à vérifier.",
    lien: { href: "/achats", label: "Voir les achats" },
  },
  {
    mots: /(?<= |^)(?:dois je|je dois|faut il|on doit|vaut il mieux|je (?:peux|devrais)|vaut (?:le coup|la peine) d|(?:interessant|rentable) d) (?:\w+ ){0,2}(?:ouvrir|fermer) (?:le \d+|demain|noel|(?:a|pour) noel|le (?:1er|jour))/,
    titre: "Ouvrir ou fermer ce jour-là",
    texte:
      "Cette décision est la vôtre. Pour vous aider, demandez-moi les ventes du même jour l'an dernier, les réservations de ce jour et le coût de l'équipe prévue.",
  },
  {
    mots: /(?<= |^)(?:faire|fais|editer|creer|sortir|generer) (?:\w+ ){0,3}(?:fiches?|bulletins?) de (?:paie|paye|salaire)(?= |$)/,
    titre: "Fiches de paie",
    texte:
      "Je ne fais pas de fiche de paie : c'est le travail de votre cabinet de paie. ALTAIR prépare les heures et les absences à lui donner.",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /^(?:c est quoi un ratio|comment (?:on |je |est ce qu on )?(?:calcule\w*|calculer) (?:un |des |le |les |mes )?ratios?)$/,
    titre: "Calculer un ratio",
    texte:
      "Un ratio est la part d'un coût dans vos ventes : le coût divisé par le CA HT, multiplié par 100. Exemple : 3 000 € de personnel pour 10 000 € de ventes HT font 30 %.",
  },
  {
    mots: /(?<= |^)(?:ventes?|ca|chiffre|addition|ticket|depense|montant)(?: moyenne?)? (?:\w+ ){0,2}(?:par|d une|de chaque) tables?(?= |$)/,
    titre: "Vente par table",
    texte:
      "Je ne calcule pas de moyenne par table : la caisse n'envoie pas toujours la table. Demandez « Quel est mon ticket moyen ? » : c'est ce que dépense un client.",
    lien: { href: "/ventes", label: "Voir les ventes" },
  },
  {
    mots: /^(?:c est )?qui (?:me |nous )?coute le (?:plus|moins)(?: cher)?(?= |$)(?! d | en heures? )|^(?:c est )?(?:qui|quel (?:salarie|employe)) (?:a|gagne|touche|est) (?:le |la |les )?(?:(?:plus|moins)(?: (?:gros|grosse|haut|bas|petit|eleve|bien))?|meilleure?) (?:salaires?|payee?s?|paies?)$/,
    titre: "Qui coûte le plus",
    texte:
      "Je ne classe pas les personnes par salaire : c'est une donnée personnelle. Demandez « Quel est mon plus gros fournisseur ? » ou « Quelle est ma plus grosse charge ? ».",
  },
  {
    mots: /^(?:c est )?qui (?:a )?(?:fait|fais|font|ferme|ouvre|fermait|ouvrait)(?: \w+){0,2} (?:le )?(?:plus|moins)(?: souvent| d| de)?(?: (?:ouvertures?|fermetures?))?(?= |$)(?<=souvent|ouvertures?|fermetures?)|^combien (?:de |d )(?:ouvertures?|fermetures?) (?:a |ont )?(?:fait|faites|fais|font)(?= |$)/,
    titre: "Ouvertures et fermetures par personne",
    texte:
      "Je ne compte pas encore les ouvertures et les fermetures de chaque personne. Les heures de début et de fin de chacun sont dans le planning, semaine par semaine. Demandez « Qui finit en dernier ce soir ? » pour un jour précis.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:sign\w*|garder|conserver)(?= |$))(?:.* )?(?:documents?|pieces?|papiers?|dossiers?) (?:\w+ ){0,4}(?:salaries?|employes?|personnel|equipe)(?: (?:incomplete?s?|manquante?s?|complete?s?|a jour|en regle|sont \w+))?$/,
    titre: "Dossiers des salariés",
    texte:
      "Je ne liste pas ici les pièces qui manquent à chaque salarié. La page Contrôle de RH montre, pour chacun, ce qui est prêt et ce qui manque.",
    lien: { href: "/rh/controle", label: "Ouvrir le contrôle RH" },
  },
  {
    mots: /(?<= |^)fours? (?:\w+ ){0,3}(?:a )?\d{2,3} ?(?:°c?|degres?)(?= |$)|(?<= |^)(?:temperature|degres?|regler|thermostat) (?:\w+ ){0,4}fours?(?= |$)/,
    titre: "Réglage du four",
    texte:
      "Je ne sais pas à combien régler un four : cela dépend de la recette et de l'appareil. Notez la température et la durée dans la fiche technique du plat, pour que toute l'équipe fasse pareil.",
    lien: { href: "/menus", label: "Voir les fiches" },
  },
  {
    mots: /(?<= |^)(?:paie|paye|payons|achete) (?:\w+ )?trop cher (?:mon |ma |mes |chez |le |la |les )?(?:boucher|boulanger|poissonnier|primeur|fournisseurs?|brasseur|grossiste|maraicher|caviste)s?(?= |$)/,
    titre: "Comparer un fournisseur",
    texte:
      "Je ne connais pas les prix du marché : je ne peux pas dire si ce fournisseur est trop cher. Je sais suivre ses prix : demandez « Quels prix ont augmenté ? ».",
  },
  {
    mots: /(?<= |^)(?:cui(?:t|re|s|sent|sson)|cuite?s?)(?= ).*(?<= )(?:a combien|temperatures?|degres?)(?= |$)|(?<= |^)temperatures? (?:\w+ ){0,3}(?:de cuisson|a coeur|(?:pour )?cuire|(?:je |on )?cui[st])(?= |$)/,
    titre: "Température de cuisson",
    texte:
      "Je ne donne pas de température de cuisson : votre plan de maîtrise sanitaire et le guide de bonnes pratiques du restaurateur font foi. ALTAIR suit les relevés de froid, de maintien au chaud et de refroidissement.",
    lien: { href: "/haccp/temperatures", label: "Voir les températures" },
  },
  {
    mots: /^(?:(?:peux tu|tu peux|pourrais tu) )?(?:rappell?e|rappeler|fais)(?: moi| me)? (?:de |d |penser a |que je dois )(?=\w+)|^(?:mets|ajoute|cree|programme)(?: moi)? un (?:rappel|pense bete)(?= |$)/,
    titre: "Je ne crée pas de rappel",
    texte:
      "Je lis et je calcule, mais je ne programme aucun rappel. ALTAIR affiche déjà ce qui est à payer et à faire : demandez « Qu'est-ce que j'ai à faire ? » ou « Quelles sont mes prochaines échéances ? ».",
  },
  {
    mots: /(?<= |^)combien de temps (?:\w+ ){0,4}(?:garder|conserver|gardes?|conserves?|tient|se garde\w*|se conserve\w*)(?= |$)|(?<= |^)(?:garder|conserver|stocker) (?:\w+ ){0,4}(?:combien de temps|a quelle temperature|(?:jusqu a|pour) (?:demain|apres demain|ce soir|lundi))(?= |$)|(?<= |^)(?:a )?(?:quelle temperature|combien) (?:on |je |nous |il faut |faut il )?(?:garde\w*|conserve\w*|stocke\w*) (?:le |la |les |l |mes |nos |un |une )|(?<= |^)temperature (?:max\w*|min\w*|ideale|legale|reglementaire|obligatoire)(?= |$)|(?<= |^)quelle temperature (?:pour|faut il pour) (?:le |la |les |l |du |de la |des )/,
    titre: "Conserver un produit",
    texte:
      "Je ne donne pas de durée ni de température de conservation : l'étiquette du fabricant et votre plan de maîtrise sanitaire font foi. Les étiquettes d'ALTAIR suivent vos produits ouverts et leur date limite.",
    lien: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
  },
  {
    mots: /(?<= |^)(?:coute(?:nt)?|cout|prix) (?:d |de |du )?(?:un |une |les |l |mes |des )?(?:arrets?(?: de travail| maladie)?|absences?|accidents? du travail)(?= |$)/,
    titre: "Coût d'une absence",
    texte:
      "Je ne calcule pas le coût d'un arrêt ou d'une absence : il dépend de l'ancienneté, du contrat et de la prise en charge. Votre cabinet de paie peut vous le donner. Je sais compter les jours d'absence.",
  },
  {
    mots: /(?<= |^)(?:metres? carres?|m2|rotation des tables|(?:ca|chiffre|ventes) par (?:places?|chaises?|sieges?)(?: assises?)?|temps (?:\w+ ){0,3}(?:un |les |mes )?clients? (?:\w+ )?restent?|duree (?:moyenne )?(?:d un repas|des repas))(?= |$)/,
    titre: "Surface et durée des repas",
    texte:
      "Je n'ai ni la surface, ni la durée des repas : je ne peux pas faire ce calcul. Je sais donner les couverts, le ticket moyen et l'heure la plus chargée.",
  },
  {
    mots: /^(?:est ce que )?(?:j ai|on a|ai je|a t on|y a t il|il y a) un controle (?:de prevu |sanitaire )?(?:bientot|prevu|demain|cette semaine|ce mois)(?= |$)|^(?:c est )?quand (?:est )?(?:le |mon )?(?:prochain )?controle (?:d )?(?:hygiene|sanitaire)$|^(?:le |mon )?(?:prochain )?controle (?:d )?(?:hygiene|sanitaire) (?:c est |est )?quand$|(?<= |^)quand (?:\w+ ){0,3}(?:l inspecteur|l inspectrice|l inspection|les services veterinaires|la ddpp)(?= |$)(?! derniere)/,
    titre: "Contrôle officiel",
    texte:
      "Un contrôle officiel n'est en général pas annoncé : je ne peux pas donner de date. Demandez-moi « Quels contrôles restent à faire ? » pour être prêt.",
    lien: { href: "/haccp/controle-officiel", label: "Préparer un contrôle" },
  },
  {
    mots: /(?<= |^)(?:clients?|couverts?|tables?) (?:par|pour (?:un|une|chaque)) (?:serveu(?:r|se)s?|personne en salle)(?= |$)/,
    titre: "Clients par serveur",
    texte:
      "Je ne sais pas qui a servi quelle table. Je peux donner les ventes par personne et par heure de travail : demandez « Quelle est ma productivité ? ».",
  },
  {
    mots: /(?<= |^)(?:que|a|aux|contre) (?:ceux des |celui des |celle des |les |des )?autres (?:restaurants?|restos?|brasseries?|bistrots?|cafes?)(?: (?:du quartier|de paris|autour|en france|a cote))?$|(?<= |^)(?:le |les |mon |mes |du |des )?(?:restaurants?|restos?|brasseries?|bistrots?|voisins?|concurrents?) (?:d |du |de )?(?:a cote|en face|du coin|du quartier|voisine?s?)(?= |$)/,
    titre: "Comparer aux autres restaurants",
    texte:
      "Je n'ai pas les chiffres des restaurants qui ne sont pas à vous. Je compare vos ventes à votre passé, et vos coûts à des repères du métier : demandez « Comment être plus rentable ? ».",
  },
  {
    mots: /^(?:est ce que )?(?:la |ma |notre )?(?:compta|comptabilite) (?:est|sont) (?:bien )?(?:a jour|faite|ok|terminee|finie)$|^(?:est ce que )?(?:mon |le |notre )?(?:expert comptable|comptable|cabinet) a (?:bien )?(?:tout|tous (?:les|mes) (?:papiers|documents)|toutes (?:les|mes) factures)(?: recue?s?| ce qu il (?:lui )?faut)?$/,
    titre: "Comptabilité à jour",
    texte:
      "Je ne peux pas le vérifier : votre comptabilité officielle est dans Pennylane. Je peux dire si des achats manquent sans doute dans mes calculs : demandez « Y a-t-il des anomalies ? ».",
  },
  {
    mots: /^(?:quand|a quel moment)(?: est ce que| est ce qu)? (?:.* )?(?:faire|compter|refaire) (?:l |mon |un |le )?(?:inventaire|stock)$/,
    titre: "Quand faire l'inventaire",
    texte:
      "Le plus simple est le dernier soir du mois, après le service : le coût matière du mois est alors juste. Je ne tiens pas de calendrier d'inventaire.",
    lien: { href: "/stocks", label: "Voir le stock" },
  },
  {
    mots: /(?<= |^)si (?:j |je |on |nous )?(?:ouvre|ouvrais|ouvrait|ouvrons|ferme|fermais|reste ouvert)(?: \w+){0,2} (?:une|deux|1|2) heures? (?:de plus|plus (?:tot|tard)|en plus)(?= |$)/,
    titre: "Changer vos horaires",
    texte:
      "Je ne peux pas deviner les ventes d'une heure où vous étiez fermé. Demandez « Ventes par heure » : si votre première ou dernière heure est déjà forte, une heure de plus peut valoir l'essai. Comparez ensuite avec le coût du personnel de cette heure.",
  },
  {
    mots: /(?<= |^)quand (?:est ce que )?(?:je |on )?(?:peux|peut|puis|pourrais|dois|doit) (?:je |on )?(?:\w+ )?(?:prendre|poser|partir|fermer)(?: \w+){0,3} (?:vacances|conges?|fermeture)(?= |$)|(?<= |^)partir en vacances(?= |$)/,
    titre: "Choisir vos dates de vacances",
    texte:
      "Je ne choisis pas vos dates. Pour repérer une période calme, demandez-moi « Quel mois est le plus faible ? » ou « Quel jour est le plus calme ? ».",
  },
  {
    mots: /(?<= |^)(?:cotisations? (?:sociales?|patronales?|salariales?)|charges? (?:sociales?|patronales?))(?= |$)/,
    titre: "Cotisations sociales",
    texte:
      "Je compte les salaires et les cotisations ensemble : je ne donne pas les cotisations seules. La page Masse salariale montre le total, vos bulletins de paie le détail.",
    lien: { href: "/finance/masse-salariale", label: "Voir la masse salariale" },
  },
  {
    mots: /(?<= |^)si (?:je|on) (?:le|la|les) (?:vends?|vendais|vendait|met|mets|supprime|retire|enleve)(?= |$)/,
    titre: "Simulation sur un seul plat",
    texte:
      "Je ne simule pas un changement sur un seul plat. Je sais calculer une hausse ou une baisse de toute la carte, par exemple « si j'augmente mes prix de 5 % ». Pour un plat, ouvrez sa fiche technique : la marge y suit le prix que vous écrivez.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:m2|metres? carres?|au metre|au m)(?= |$)/,
    titre: "Chiffre d'affaires au mètre carré",
    texte:
      "ALTAIR ne connaît pas la surface de votre salle : je ne peux pas calculer un chiffre au mètre carré. Demandez votre CA, puis divisez-le par la surface.",
  },
  {
    mots: /^(?!.*(?<= |^)(?:combien|fournisseurs?|avoirs?|total|montant)(?= |$)).*(?<= |^)client(?:e?s?) .*(?<= )rembours\w+(?= |$)|^(?:comment )?rembourser (?:un|le|la|une) clients?e?(?= |$)/,
    titre: "Rembourser un client",
    texte:
      "Un remboursement se fait sur votre caisse, avec le même moyen de paiement que la note : ALTAIR ne touche jamais aux données de la caisse. Le montant sortira ensuite de vos ventes.",
  },
  {
    mots: /(?<= |^)augmenter (?:tout le monde|toute l equipe|l equipe|mes salaries|tous (?:mes|les) \w+|les salaires)(?= |$).*\d/,
    titre: "Augmenter toute l'équipe",
    texte:
      "Je ne calcule pas les cotisations, qui s'ajoutent au brut : votre cabinet de paie vous donne le coût complet. Avec ce coût par personne et par mois, demandez-moi « est-ce que je peux dépenser … € de plus par mois ? » : je dirai combien de ventes il faut en face.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:taux d |mon |d )?endettement(?= |$)/,
    titre: "Endettement",
    texte:
      "Je ne calcule pas de taux d'endettement : il demande vos fonds propres et tous vos emprunts, tenus par votre comptable. Vos emprunts connus sont dans « Chiffres du comptable ».",
    lien: { href: "/finance/comptable", label: "Chiffres du comptable" },
  },
  {
    mots: /(?<= |^)accidents? (?:(?:d[eu]|au) travail|graves?|benins?)(?= |$)/,
    titre: "Accidents du travail",
    texte:
      "Je ne compte pas les accidents ici. Les accidents bénins se lisent dans le registre de sécurité, les arrêts dans les absences de l'équipe.",
    lien: { href: "/administratif/securite", label: "Ouvrir le registre de sécurité" },
  },
  {
    mots: /(?<= |^)(?:retraite|retraites)(?= |$)/,
    titre: "Départs à la retraite",
    texte:
      "Je ne calcule pas qui approche de la retraite : cela dépend de l'âge et de la carrière de chacun, des données personnelles. Voyez-le avec la personne ou votre gestionnaire de paie.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:salaries?|employes?|serveu(?:r|se)s?|cuisiniers?|personnes?|qui) (?:est |sont )?(?:le |la |les )(?:plus|moins|mieux|mal) (?:chere?s?|payee?s?)(?= |$)(?! (?:pour|sur) )|(?<= |^)qui (?:me )?(?:coute|gagne|touche) le (?:plus|moins)(?: d argent)?$/,
    titre: "Salaires par personne",
    texte:
      "Je ne classe pas les salaires : ce sont des données personnelles. Chacun est dans sa fiche, ouverte aux comptes qui en ont le droit. Pour le total, demandez « Quelle est ma masse salariale ? ».",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:il (?:me |nous )?faut )?combien (?:il (?:me |nous )?faut |faut il )?(?:de |d )(?:serveu(?:r|se)s?|cuisiniers?|personnes?|salaries?|employes?|gens|extras?) (?:\w+ ){0,4}pour (?:servir )?\d+ (?:couverts?|clients?|personnes?|reservations?)/,
    titre: "Nombre de personnes pour un service",
    texte:
      "Je ne donne pas un nombre de personnes par couvert : il dépend de votre salle et de votre carte. Je peux proposer un planning à partir des ventes prévues : demandez « Propose-moi un planning pour la semaine prochaine ».",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:un|une|le|mes|les) (?:journee|dimanches?|jours?)(?= |$)(?! (?:ferie|d ouverture|(?:en|de) (?:personnel|salaires?|equipe|masse)))/,
    titre: "Coût d'une journée",
    texte:
      "Je ne donne pas le coût d'une seule journée ici. La page Bénéfice montre, jour par jour, les ventes, les achats, le personnel et les charges.",
    lien: { href: "/finance/benefice", label: "Voir le bénéfice par jour" },
  },
  {
    mots: /(?<= |^)(?:especes?|liquide|cash) (?:\w+ ){0,2}(?:deposer|remettre)(?= |$)|(?<= |^)(?:deposer|remise|remettre) (?:\w+ ){0,3}(?:especes?|liquide|cash)(?= |$)/,
    titre: "Espèces à déposer",
    texte:
      "Je ne sais pas combien d'espèces attendent dans votre coffre. Je peux donner les ventes payées en espèces : demandez « Combien en espèces cette semaine ? ».",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)(?:quand|combien de temps|quel jour) (?:\w+ ){0,8}(?:credite\w*|verse\w*|recois|arrivent?) (?:\w+ ){0,4}(?:cb|cartes?|carte bancaire|tpe|combien)(?= |$)/,
    titre: "Versement des cartes bancaires",
    texte:
      "Le délai dépend du contrat signé avec votre banque : je ne le connais pas. Les versements reçus se voient dans Opérations.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /(?<= |^)(?:tracabilite|tracer|provenance|origine) (?:\w+ ){0,2}lots?(?= |$)|(?<= |^)lots? (?:n |numero )?\w*\d\w*(?= |$)/,
    titre: "Traçabilité d'un lot",
    texte:
      "Je ne cherche pas un lot ni l'origine d'un produit ici. La page Traçabilité retrouve un produit, sa réception et ses photos.",
    lien: { href: "/haccp/tracabilite", label: "Ouvrir la traçabilité" },
  },
  {
    mots: /^(?:la )?(?:tracabilite|provenance|origine) (?:du|de la|de l|des|de) \w+(?: \w+){0,2}$/,
    titre: "Traçabilité d'un produit",
    texte:
      "Je ne cherche pas un lot ni l'origine d'un produit ici. La page Traçabilité retrouve un produit, sa réception et ses photos.",
    lien: { href: "/haccp/tracabilite", label: "Ouvrir la traçabilité" },
  },
  {
    mots: /(?<= |^)(?:vues|clics|appels|itineraires|visites) (?:\w+ ){0,3}(?:fiche|google|maps)(?= |$)/,
    titre: "Fiche Google",
    texte: "Je ne lis pas les vues de votre fiche Google ici. Ce qui est connu est dans Référencement.",
    lien: { href: "/referencement", label: "Ouvrir Référencement" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:cout\w*|revien\w*|prix)(?= |$))(?:\w+ ){0,3}recette (?:du |de la |des |de l |de |d )(?!(?:jour|midi|soir|semaine|mois|annee|hier|samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi|week|restaurant|service|caisse|\d)\w*(?= |$))[a-z]{3,}|(?<= |^)comment (?:on |je |tu )?(?:faire|fait|fais|prepare\w*|cuisine\w*) (?:un |une |le |la |les |des |du )(?:tiramisu|tarte|sauce|burger|dessert|plat|recette)\w*(?= |$)/,
    titre: "Recette d'un plat",
    texte:
      "Je n'écris pas les recettes ici. Les ingrédients et les quantités de vos plats sont dans leur fiche technique.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:licencier|virer|renvoyer|preavis|licenciement|ruptures? (?:conventionnelles?|de contrat|anticipee))(?= |$)(?!.*(?<= )(?:argent|virement|euros?|compte|banque)(?= |$))/,
    titre: "Fin de contrat",
    texte:
      "Je ne conseille pas sur un licenciement ou un préavis : cela dépend du contrat, de l'ancienneté et du motif, et une erreur coûte cher. Demandez à votre comptable ou à un avocat avant d'agir.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?!.*(?<= |^)(?:ventes?|vendre|(?:de|mon) ca|chiffre|financer|embauch\w*|recrut\w*|prends|prendre|marge|smic|facture\w*)(?= |$)).*(?<= |^)\d{3,5}(?: ?(?:€|euros?))? (?:net|brut)(?= |$).*(?<= )(?:combien|net|brut|patron|employeur|charge)(?= |$)/,
    titre: "Net, brut et coût total",
    texte:
      "Je ne convertis pas un salaire entre net, brut et coût pour l'entreprise : cela dépend des cotisations, des repas et des réductions du mois. Le simulateur officiel de l'Urssaf le fait, sur mon-entreprise.urssaf.fr.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /^(?:est ce que )?(?:le |les )?prix (?:du |de la |de l |des |de ).+ (?:va|vont) (?:encore )?(?:augmenter|monter|baisser|descendre|flamber)/,
    titre: "Les prix à venir",
    texte:
      "Je ne peux pas prévoir les prix de demain. Je lis ceux que vous avez payés : demandez « Quels prix ont augmenté ? » ou « Prix du beurre » pour voir l'évolution de vos factures.",
    lien: { href: "/achats/prix/hausses", label: "Voir les hausses de prix" },
  },
  {
    mots: /(?<= |^)combien (?:de |d )(?:portions?|assiettes?) (?:\w+ ){0,5}(?:avec|dans|pour|a partir) (?:\w+ ){0,2}\d/,
    titre: "Nombre de portions",
    texte:
      "Je ne fais pas ce calcul ici : il dépend de la quantité par assiette et des pertes, écrites dans la fiche technique du plat.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:vegetarien\w*|vegan\w*|vegetalien\w*|halal|casher)(?= |$)/,
    titre: "Plats végétariens, vegan, halal",
    texte:
      "Je ne sais pas quels plats conviennent à un régime : rien ne le garantit dans les fiches. Vérifiez les ingrédients de chaque fiche avant de répondre à un client.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:heures?|travail\w*|majorations?) (?:\w+ )?(?:de |la |en )?nuits?(?= |$)/,
    titre: "Heures de nuit",
    texte:
      "Je ne compte pas les heures de nuit à part. Je sais donner les heures travaillées de l'équipe ou d'une personne : demandez par exemple « Combien d'heures ce mois-ci ? ».",
    lien: { href: "/planning?vue=heures", label: "Ouvrir les heures" },
  },
  {
    mots: /(?<= |^)fonds? de caisse(?= |$)/,
    titre: "Fond de caisse",
    texte:
      "ALTAIR ne gère pas de fond de caisse. Je sais donner les espèces encaissées : demandez « Combien d'espèces hier ? ».",
  },
  {
    mots: /(?<= |^)(?:calori\w*|kcal|nutri ?score|valeurs? nutritionnelles?|glucides|lipides|proteines)(?= |$)/,
    titre: "Calories",
    texte:
      "Je ne donne pas les valeurs nutritionnelles ici. Elles se lisent dans la fiche technique du plat, quand ses ingrédients sont renseignés.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:ebitda|ebe|excedent brut d exploitation|capacite d autofinancement|caf)(?= |$)/,
    titre: "EBE, EBITDA et autofinancement",
    texte:
      "Je ne calcule ni l'EBE, ni l'EBITDA, ni la capacité d'autofinancement : ils se lisent dans les comptes de votre expert-comptable. Le plus proche ici est le résultat estimé, avant impôt. Demandez « Quel est mon résultat estimé ? ».",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /(?<= |^)combien (?:\w+ ){1,5}(?:consomme|consommons|utilise|utilisons)(?:nt)? (?:\w+ ){0,2}par (?:jour|semaine|mois)(?= |$)/,
    titre: "Consommation d'un produit",
    texte:
      "Je ne mesure pas ce que la cuisine consomme. Je sais donner ce que vous achetez : demandez par exemple « Combien j'ai acheté de beurre ce mois-ci ? ».",
  },
  {
    mots: /(?<= |^)(?:age moyen|moyenne d age)(?= |$)/,
    titre: "Âge de l'équipe",
    texte: "Je n'utilise pas l'âge des personnes ici : c'est une donnée personnelle, elle reste dans leur fiche.",
  },
  {
    mots: /(?<= |^)delais? moyens? (?:\w+ ){0,2}(?:paiement|reglement)(?= |$)|(?<= |^)(?:paye|payer|regle|regler) (?:\w+ ){0,3}fournisseurs? en combien de (?:temps|jours)(?= |$)/,
    titre: "Délai de paiement des fournisseurs",
    texte:
      "Je ne calcule pas votre délai moyen de paiement. Je sais donner les factures à payer et celles en retard : demandez « Quelles factures dois-je payer ? ».",
  },
  {
    mots: /(?<= |^)coute(?:rait|ra)? (?:un |une )(?:\w+ ){1,3}(?:a |paye |payee )?\d{4} ?(?:€|euros?|net|brut)/,
    titre: "Coût d'un salaire",
    texte:
      "Je ne calcule pas les cotisations ici : elles dépendent du salaire, du contrat et des réductions du moment. La page Simulations part du coût complet, et votre cabinet de paie peut vous le donner.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /(?<= |^)(?:taux d )?absenteisme(?= |$)/,
    titre: "Taux d'absentéisme",
    texte:
      "Le taux du mois (arrêts maladie et accidents) est calculé sur la page RH. Ici, demandez « Combien de jours d'arrêt maladie ce mois-ci ? ».",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /(?<= |^)greves?(?= |$)(?! du personnel)/,
    titre: "Grèves",
    texte:
      "Je ne connais pas les grèves ni les perturbations des transports : je lis vos données, la météo et les événements du quartier.",
  },
  {
    mots: /^(?!.*(?<= |^)(?:tva|urssaf|impots?|cotisations?|cfe|dsn)(?= |$))(?:c est )?(?:quel jour|quand|a quelle date) (?:est |sont |est ce qu |est ce que )?(?:\w+ ){0,3}(?:preleve\w*|debite\w*)(?= |$)/,
    titre: "Date d'un prélèvement",
    texte:
      "Je ne connais pas la date des prélèvements. Les opérations déjà passées sont dans la banque : cherchez-y le loyer, l'assurance ou le fournisseur.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^qui (?:a |ont )?(?:passe|valide|envoye|fait) (?:la |les |ma |mes |cette |une )?(?:dernieres? )?commandes?(?= |$)/,
    titre: "Qui a passé la commande",
    texte: "Je ne dis pas ici qui a passé ou validé une commande. Le détail de chaque commande est dans Achats.",
    lien: { href: "/achats/commandes", label: "Voir les commandes" },
  },
  {
    mots: /^qui (?:a |ont )?(?:\w+ )?(?:offert|annule(?! (?:sa |leur |ma )?(?:reservations?|tables?))|rembourse|fait (?:une |des |la |les )?(?:remises?|annulations?))(?= |$)/,
    titre: "Qui a fait l'opération",
    texte:
      "Je ne sais pas quel membre de l'équipe a fait une remise, un offert ou une annulation. Cette information est dans votre caisse. Demandez « Combien de remises ce mois-ci ? » pour le montant.",
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|quels jours|combien d heures?|a quelle heure|mes heures) (?:\w+ ){0,3}(?:je|me|j) (?:travaille|bosse|commence|finis|termine|reste)(?= |$)(?! (?:a perte|plus|dans|de l|pour))|(?<= |^)combien de (?:jours|heures) (?:est ce que )?(?:j ai|je|ai je) (?:travaille|bosse|fait)(?= |$)|(?<= |^)mes (?:prochains? )?(?:shifts?|horaires?)(?= |$)(?! d ouverture)|(?<= |^)mon (?:conge|absence|arret) (?:\w+ ){0,3}(?:accepte\w*|valide\w*|refuse\w*)(?= |$)/,
    titre: "Mon planning",
    texte: "Vos propres horaires, vos heures et la réponse à vos demandes sont dans « Mon planning ».",
    lien: { href: "/mon-planning", label: "Ouvrir Mon planning" },
  },
  {
    mots: /(?<= |^)anniversaires? (?:de |des )?(?:mes |les )?clients?(?= |$)/,
    titre: "Anniversaires des clients",
    texte: "Je n'écris pas les dates de naissance ici : ce sont des données personnelles.",
    lien: { href: "/clients", label: "Ouvrir les clients" },
  },
  {
    mots: /(?<= |^)caisse (?:\w+ )?(?:est (?:elle |bien )?|a ete )?(?:juste|bonne|exacte|equilibree?|comptee?)(?= |$)|(?<= |^)(?:ecarts?|erreurs?|manque\w*|trou) (?:\w+ ){0,3}(?:de |dans la |en )caisse(?= |$)/,
    titre: "Compte de la caisse",
    texte:
      "Je ne sais pas si l'argent compté correspond à la caisse : je lis les ventes, pas le tiroir. Les clôtures reçues de Cashpad sont dans la page Caisse.",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)factures? (?:\w+ ){0,3}(?:pas (?:encore )?|non |a )(?:valide\w*|valider|verifie\w*|verifier)(?= |$)/,
    titre: "Factures à valider",
    texte:
      "Une facture d'achat enregistrée compte tout de suite dans vos chiffres : je ne sais pas lesquelles vous avez relues.",
    lien: { href: "/achats/factures", label: "Relire les factures" },
  },
  {
    mots: /^qui (?:a |s est )?(?:\w+ )?(?:fait|note|saisi|pris|valide|signe|occupe|nettoye|controle) (?:\w+ ){0,4}(?:releves?|temperatures?|controles?|nettoyages?|frigos?|hotte|haccp)(?= |$)/,
    titre: "Qui a fait le contrôle",
    texte:
      "Je n'écris pas qui a fait chaque contrôle ici. Le nom est noté à côté de la ligne, dans l'historique HACCP.",
    lien: { href: "/haccp/historique", label: "Ouvrir l'historique HACCP" },
  },
  {
    mots: /^(?:est ce que )?(?:mes|nos) (?:fournisseurs|achats) (?:sont|est) trop chere?s?$/,
    titre: "Prix du marché",
    texte:
      "Je ne connais pas les prix du marché, je ne peux donc pas dire si vous payez trop cher. Je sais dire si vos prix ont monté : demandez « Quels prix fournisseurs ont augmenté ? » ou le prix d'un produit.",
    lien: { href: "/achats", label: "Voir les achats" },
  },
  {
    mots: /^combien (?:j ai|on a|nous avons) (?:depose|remis|verse|mis) (?:\w+ ){0,2}(?:a |en )(?:la )?banque(?= |$)|(?<= |^)(?:remises?|depots?) (?:d especes|en banque|a la banque)(?= |$)/,
    titre: "Dépôts d'espèces",
    texte:
      "Je ne compte pas les dépôts d'espèces à la banque. Vos relevés les montrent, dans Trésorerie. Je peux donner les ventes payées en espèces : demandez « Combien en espèces ce mois-ci ? ».",
    lien: { href: "/banque", label: "Ouvrir la trésorerie" },
  },
  {
    mots: /(?<= |^)(?:numeros?|tel|telephone|contacts?|coordonnees|appeler|joindre) (?:\w+ ){0,3}(?:plombier|electricien|frigoriste|serrurier|depanneur|technicien|proprietaire|comptable|assureur|assurance|banque|medecine du travail)(?= |$)/,
    titre: "Coordonnées utiles",
    texte:
      "Je ne lis pas les numéros de téléphone. Ils sont dans l'annuaire du module Administratif, si vous les y avez notés.",
    lien: { href: "/administratif/annuaire", label: "Ouvrir l'annuaire" },
  },
  {
    mots: /^(?:et )?si (?:je |on |nous )(?:perds?|perd|perdons) (?:un |une |mon |ma )[a-z]+$/,
    titre: "Simuler un départ",
    texte:
      "Je ne calcule pas l'effet d'un départ. Demandez « Combien a coûté le personnel le mois dernier ? », « Combien d'heures a fait Alex ce mois-ci ? » ou une proposition de planning. La page Simulations permet de changer les heures.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /(?<= |^)rtt(?= |$)/,
    titre: "RTT",
    texte:
      "ALTAIR suit les congés, pas les RTT. S'il y en a dans vos contrats, votre cabinet de paie en tient le compte.",
    lien: { href: "/equipe/conges", label: "Voir les congés" },
  },
  {
    mots: /^(?:est ce que |est ce qu )?(?:une |la |ma )?(?:tables?|places?) (?:pour|de) \d{1,2}(?: personnes?| couverts?)? (?:est |c est |serait )?(?:(?:elle |encore )?(?:possible|disponible|libre))(?= |$)/,
    titre: "Table disponible",
    texte:
      "Je ne sais pas s'il reste une table : cela dépend de votre plan de salle. L'agenda des réservations montre les tables prises. Je peux compter les couverts réservés : demandez « Combien de réservations samedi soir ? ».",
    lien: { href: "/reservations-google", label: "Ouvrir les réservations" },
  },
  {
    mots: /(?<= |^)(?:coute|prix|tarif|abonnement|paye|paie) (?:\w+ ){0,3}altair(?= |$)|(?<= |^)altair (?:\w+ ){0,2}(?:coute|est payant|gratuit)(?= |$)/,
    titre: "Votre abonnement ALTAIR",
    texte: "Je ne connais pas les conditions de votre abonnement ALTAIR. Posez la question à l'équipe ALTAIR.",
    lien: { href: "/idees", label: "Écrire à l'équipe ALTAIR" },
  },
  {
    mots: /(?<= |^)concurren(?:ts?|ce|tes?)(?= |$)/,
    titre: "Concurrents",
    texte: "Je ne connais pas les chiffres ni les prix de vos concurrents : je lis seulement vos données.",
  },
  {
    mots: /(?<= |^)(?:me |m )(?:verser|payer|faire|sortir|prendre) (?:un |mon |une )?(?:salaire|remuneration|dividendes?)(?= |$)|(?<= |^)dividendes?(?= |$)|(?<= |^)(?:je me|on se) (?:verse|paye|paie)(?= |$)/,
    titre: "Votre rémunération",
    texte:
      "Cela dépend de votre statut et de vos cotisations : voyez-le avec votre expert-comptable. Je peux vous donner la base : demandez « Quel est mon résultat estimé ? » et « Combien ai-je en banque ? ».",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /^(?:et )?a (?:temps (?:partiel|plein)|mi temps)$|(?<= |^)si (?:\w+ ){0,2}(?:embauche\w*|recrute\w*)(?= |$)(?!.* \d{3,5} ?(?:€|euros?))|^combien (?:de |d )(?:ca|chiffre|chiffre d affaires|ventes?) (?:il faut |faut il )?pour (?:embaucher|recruter)(?! .*\d)|(?<= |^)coute(?:rait|ra)? (?:un |une )\w+(?: \w+)? au smic(?= |$)|^combien (?:me |ca )?coute(?:rait)? (?:un |une )(?:apprenti\w*|alternante?|stagiaire)$|(?<= |^)coute(?:rait|ra)? (?:un |une )(?:serveu\w*|cuisinier\w*|commis|plongeur|barman|runner|manager|salarie|employe|chef)(?: \w+)? (?:a |en )?(?:temps plein|plein temps|temps partiel|cdi|cdd|35 ?h\w*|39 ?h\w*)(?= |$)/,
    titre: "Simuler une embauche",
    texte:
      "Il me faut le salaire. Demandez par exemple « Combien de ventes pour payer un salarié à 2 000 € ? ». La page Simulations fait le calcul complet, avec les heures.",
    lien: { href: "/finance/simulations", label: "Ouvrir Simulations" },
  },
  {
    mots: /(?<= |^)si (?:\w+ ){0,2}(?:augmente|baisse|monte|diminue)\w* (?:\w+ ){1,5}(?:de )?\d+(?:,\d+)? ?(?:€|euros?|centimes?|cts?)(?= |$)(?<!moyen(?: \w+){0,4} \d+(?:,\d+)? ?(?:€|euros?))/,
    titre: "Changer un seul prix",
    texte:
      "Je sais simuler toute la carte, pas un seul plat : demandez par exemple « Si j'augmente mes prix de 5 % ? ». La marge de chaque plat est dans Fiches techniques.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:anniversaires?|dates? de naissance)(?= |$)/,
    titre: "Anniversaires",
    texte:
      "Je n'écris pas les dates de naissance ici : ce sont des données personnelles. Elles sont dans la fiche de chacun.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:numeros?|tel|telephone|mails?|emails?|adresses?|contacts?|coordonnees|joindre|appeler) (?:\w+ ){0,4}fournisseurs?(?= |$)/,
    titre: "Coordonnées d'un fournisseur",
    texte: "Le téléphone et l'adresse e-mail de chaque fournisseur sont dans sa fiche.",
    lien: { href: "/fournisseurs", label: "Voir mes fournisseurs" },
  },
  {
    mots: /(?<= |^)(?:(?:y a t il|il y a|y a|quels?|quand|prochains?) (?:\w+ ){0,4}matchs?|matchs? (?:de foot|ce soir|demain|ce week end))(?= |$)/,
    titre: "Matchs",
    texte:
      "Je ne connais pas le calendrier des matchs. Je peux vous dire les événements culturels du quartier à Paris : demandez « Y a-t-il un événement dans le quartier ce week-end ? ».",
  },
  {
    mots: /(?<= |^)(?:dpae|declaration (?:prealable|d embauche|a l embauche)|declare (?:\w+ ){0,2}(?:tout le monde|tous (?:mes|les) salaries|(?:mes|les) salaries|(?:mes|les) employes))(?= |$)(?! (?:manqu|pas|non|en retard))/,
    titre: "DPAE",
    texte:
      "La déclaration d'embauche se fait depuis la fiche du salarié, au plus tôt 8 jours avant son arrivée et toujours avant sa première heure de travail. Je ne l'envoie pas d'ici.",
    lien: { href: "/equipe", label: "Ouvrir l'équipe" },
  },
  {
    mots: /(?<= |^)(?:documents?|papiers?|pieces?|demarches?|formalites?|faire|faut il) (?:\w+ ){0,3}(?:pour |avant d |a )(?:embaucher|recruter|l embauche|une embauche)(?= |$)|(?<= |^)(?:embauch\w*|recrut\w*) .*(?:par (?:quoi|ou)|comment|quoi) (?:je |on |il faut )?(?:commence\w*|debut\w*|faire|m y prendre)(?= |$)/,
    titre: "Embaucher quelqu'un",
    texte:
      "Il faut une pièce d'identité (et un titre de travail pour une personne étrangère hors Union européenne), le numéro de sécurité sociale, un contrat signé et la déclaration d'embauche (DPAE) avant la première heure de travail. La fiche du nouveau salarié vous guide.",
    lien: { href: "/equipe/nouveau", label: "Ajouter un salarié" },
  },
  {
    mots: /(?<= |^)repas (?:du |des |de l |(?:\w+ ){0,3}(?:a l |au |aux |pour l |pour le |pour les ))?(?:personnel|equipe|employes?|salaries?)(?= |$)/,
    titre: "Repas du personnel",
    texte: "Je ne compte pas les repas du personnel ici. Ils sont dans leur page, avec leur coût.",
    lien: { href: "/menus/repas-personnel", label: "Repas du personnel" },
  },
  {
    mots: /(?<= |^)(?:produits?|plats?|articles?) (?:\w+ ){0,5}(?:pas|jamais|aucun\w*) (?:\w+ )?(?:vendus?|ventes?)(?= |$)/,
    titre: "Produits non vendus",
    texte: "Votre caisse ne m'envoie que ce qui a été vendu : je ne peux pas dire ce qui ne l'a pas été.",
    lien: { href: "/ventes/analyse", label: "Voir les ventes par produit" },
  },
  {
    mots: /(?<= |^)(?:cout\w*|commissions?|prend|prennent|frais)(?= |$).*(?<= |^)(?:uber|deliveroo|just eat)(?= |$)|(?<= |^)(?:uber|deliveroo|just eat)(?= |$).*(?<= |^)(?:cout\w*|commissions?|prend|prennent|frais)(?= |$)/,
    titre: "Commission des plateformes",
    texte:
      "Je ne donne pas le coût d'une seule plateforme ici. Notez le taux de votre contrat dans Commissions : ALTAIR le retire alors de votre résultat.",
    lien: { href: "/finance/commissions", label: "Ouvrir Commissions" },
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|quelle date|avant quand) (?:\w+ ){0,8}(?:salaires?|payes?|paies?|virements? des salaires)(?= |$)(?! la| le| les| l| mes)/,
    titre: "Date des salaires",
    texte:
      "ALTAIR ne connaît pas la date de vos virements de salaires : c'est vous qui la choisissez, au moins une fois par mois.",
    lien: { href: "/rh", label: "Ouvrir RH" },
  },
  {
    mots: /(?<= |^)(?<!combien de jours (?:\w+ ){0,3})(?:horaires? (?:d ouverture|de fermeture)|quelle heure (?:\w+ ){0,2}(?:ferme|ouvre)(?: t)? (?:on|nous|le restaurant|le resto)|quelle heure (?:on|nous) (?:ferme|ouvre|fermons|ouvrons)|(?:suis je|je suis|on est|sommes nous|est on|restaurant est(?: il)?) (?:ouverts?|fermes?)|(?:ouverts?|fermes) (?:demain|aujourd|le|ce))(?= |$)/,
    titre: "Ouvert ou fermé",
    texte: "Je ne lis pas vos jours et heures d'ouverture ici : je ne peux pas vous dire si vous êtes ouvert.",
  },
  {
    mots: /(?<= |^)(?:combien de|nombre de|faut il des|obligatoire\w* (?:\w+ ){0,2}) ?(?:toilettes?|wc|sanitaires)(?= |$)|(?<= |^)(?:toilettes?|wc) (?:\w+ ){0,3}(?:obligatoires?|clients?|handicapes?|pmr)(?= |$)/,
    titre: "Toilettes du restaurant",
    texte:
      "Je n'ai pas cette règle : elle dépend de votre commune, de votre capacité et de votre bâtiment. Votre mairie, service hygiène ou urbanisme, vous la donne.",
  },
  {
    mots: /(?<= |^)(?:ouvr\w*|lance\w*|cree\w*|achet\w*|repren\w*) (?:un |mon |le )(?:deuxieme|second|2e|2eme|nouveau|autre|troisieme) (?:restaurants?|restos?|etablissements?|local|bar|cafe)(?= |$)/,
    titre: "Ouvrir un autre restaurant",
    texte:
      "Je ne peux pas dire si c'est le bon moment. Regardez d'abord si le premier tient sans vous : demandez « Combien j'ai gagné ce trimestre ? » et « Combien de mois je tiens avec ma trésorerie ? ». Puis chiffrez le projet avec votre comptable. Dans ALTAIR, un nouvel établissement s'ajoute dans Établissements.",
    lien: { href: "/administration", label: "Ouvrir Établissements" },
  },
  {
    mots: /(?<= |^)(?:fermer|ouvrir|commencer|finir|arreter)(?: le service| le restaurant)? (?:a |des )?\d{1,2} ?h(?:eures?)?(?: ?\d{2})? (?:au lieu|plutot|et non)(?= |$)|(?<= |^)(?:fermer|ouvrir) (?:une heure |une demi heure |\d+ (?:h|heures?|minutes?) )?plus (?:tot|tard)(?= |$)/,
    titre: "Changer d'horaires",
    texte:
      "Je ne décide pas de vos horaires. Regardez ce que rapporte l'heure en question : demandez « Mes ventes par heure ce mois-ci ? », puis « Combien coûte une heure de travail ? » pour savoir si elle paie l'équipe présente.",
  },
  {
    mots: /(?<= |^)(?:quelle quantite|combien) (?:de |d )(?:viande|poisson|poulet|legumes?|riz|pates|frites|pain|fromage|vin)s? (?:\w+ ){0,3}par (?:personne|client|couvert|assiette|portion)(?= |$)/,
    titre: "Quantité par portion",
    texte:
      "Je n'ai pas de grammage type. Pesez la portion que vous servez et écrivez-la dans la fiche technique du plat : ALTAIR calcule alors son coût et sa marge.",
    lien: { href: "/menus", label: "Ouvrir les fiches techniques" },
  },
  {
    mots: /(?<= |^)(?:quels? fournisseurs?|qui) (?:\w+ ){0,2}livre\w* (?:le plus souvent|le plus|le moins|souvent|toujours en retard)(?= |$)/,
    titre: "Livraisons par fournisseur",
    texte:
      "Je ne compte pas les livraisons de chaque fournisseur. Je sais dire chez qui vous achetez le plus : demandez « Quel est mon plus gros fournisseur ? ».",
    lien: { href: "/achats/receptions", label: "Voir les réceptions" },
  },
  {
    mots: /(?<= |^)(?:quand|combien de (?:temps|jours)) .*(?:argent|paiements?|encaissements?|virements?) (?:\w+ ){0,3}(?:cb|cartes?|tpe|uber|deliveroo)(?= |$)|(?<= |^)(?:cb|cartes? bancaires?|tpe) (?:\w+ ){0,4}(?:sur mon compte|en banque|verse\w*)(?= |$)/,
    titre: "Arrivée des paiements par carte",
    texte:
      "La date exacte dépend de votre contrat avec la banque : souvent le lendemain ouvré, plus tard après un week-end. Pour la prévision, je compte les cartes encaissées le lendemain. La page Banque montre les versements déjà reçus.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^(?:combien (?:coute|vaut)|(?:quel est )?(?:le )?prix) (?:d )?(?:un|une) (?:nouve\w+ )?(?:chambre froide|frigos?|refrigerateur|congelateur|four|friteuse|lave vaisselle|hotte|plancha|machine a cafe|trancheuse|caisse enregistreuse)(?: neu\w+)?(?= |$)/,
    titre: "Prix d'un appareil",
    texte:
      "Je n'ai pas les prix du matériel. Demandez deux ou trois devis, puis demandez-moi « Combien de ventes pour payer 3 000 € ? » avec le montant pour savoir s'il se rembourse vite.",
  },
  {
    mots: /(?<= |^)(?:contester|litige|reclamer sur|refuser de payer) (?:\w+ ){0,3}(?:factures?|livraisons?)(?= |$)/,
    titre: "Contester une facture",
    texte:
      "Je ne donne pas de délai légal : il est dans les conditions de vente du fournisseur. Écrivez-lui le plus tôt possible, avec la photo du bon de livraison et la ligne en cause, et demandez un avoir.",
    lien: { href: "/achats/factures", label: "Voir les factures reçues" },
  },
  {
    mots: /(?<= |^)combien d especes (?:\w+ ){0,4}(?:en|dans la|dans ma) caisse(?= |$)|(?<= |^)combien (?:\w+ ){0,4}(?:avoir|rester|y a) (?:\w+ ){0,3}(?:dans (?:la|ma) caisse|dans le tiroir)(?= |$)/,
    titre: "Compte de la caisse",
    texte:
      "Je ne connais pas le contenu du tiroir. La clôture de votre caisse donne les espèces attendues : la page Caisse montre celles reçues de Cashpad. Demandez « Combien d'espèces hier ? » pour ce qui a été encaissé.",
    lien: { href: "/ventes/caisse", label: "Voir les clôtures" },
  },
  {
    mots: /(?<= |^)combien de (?:temps|jours|semaines) (?:pour (?:le |la |les )?|faut il pour )?(?:remplacer|recruter|embaucher|trouver un remplacant)(?= |$)|(?<= |^)combien de (?:temps|jours|semaines) (?:pour|avant de) (?:\w+ ){0,2}(?:remplacer|recruter)(?= |$)/,
    titre: "Remplacer quelqu'un",
    texte:
      "Je ne peux pas estimer ce délai : il dépend du poste et des candidats. Publiez l'offre dès que la date de départ est sûre, et demandez « Est-ce que j'ai assez de monde en février ? » avec votre mois pour voir les jours à couvrir.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)(?:combien de temps|temps|duree) (?:\w+ ){0,5}(?:encaiss\w*|addition|servir|service d une table|attente (?:des clients|en salle|a table)|reste\w* a table)(?= |$)/,
    titre: "Temps passé à table",
    texte:
      "Je ne mesure pas le temps de service, d'attente ou d'encaissement : votre caisse ne me le donne pas. Demandez « Quelle heure est la plus chargée ? » pour voir où il faut du monde.",
  },
  {
    mots: /(?<= |^)factures? (?:\w+ ){0,3}(?:manqu\w*|oubliee?s?)(?= |$)|(?<= |^)manqu\w* (?:\w+ ){0,3}factures?(?= |$)/,
    titre: "Factures manquantes",
    texte:
      "Je ne peux pas voir une facture qui n'est jamais arrivée. Demandez « Quel est mon coût matière ? » : un coût trop bas pour être vrai montre souvent des factures oubliées.",
    lien: { href: "/achats/factures", label: "Voir les factures reçues" },
  },
  {
    mots: /(?<= |^)(?:factures?|paiements?|mouvements?|operations?) (?:\w+ ){0,3}(?:rapproch\w*|justifi\w*|lettre\w*)(?= |$)|^(?:est ce qu |est ce que )?(?:il (?:me |nous )?manque(?: t il)?|manque t il|quels?|j ai|combien de|combien il manque de) (?:\w+ ){0,2}justificatifs?(?: manqu\w*| bancaires?| de banque| de paiement| a fournir)*$/,
    titre: "Rapprochement bancaire",
    texte:
      "Je ne lis pas ici quelles factures sont reliées à un paiement. La page Opérations montre celles qui attendent un justificatif, lues dans Pennylane.",
    lien: { href: "/banque/operations", label: "Voir les opérations" },
  },
  {
    mots: /^(?:combien (?:me )?coute|combien je (?:paie|paye|rembourse)|quel est|c est quoi) (?:mon |mes |le |pour mon )(?:credits?|prets?)(?= |$)(?!.*\d)|(?<= |^)(?:mensualites?|echeances?) (?:de |du |d )(?:mon |mes )?(?:credits?|prets?)(?= |$)(?!.*\d)|(?<= |^)(?:emprunts?|(?:dois|doit|devons|remboursements?|rembourse\w*) (?:\w+ ){0,3}(?:banque|credits?|prets?)|capital (?:\w+ )?restant)(?= |$)/,
    titre: "Emprunts",
    texte:
      "Je ne lis pas vos emprunts ici. Quand Pennylane est relié, ce qu'il reste à rembourser est dans Chiffres du comptable. L'échéancier exact se demande à votre banque. Je peux calculer une mensualité : demandez « Crédit de 30 000 € sur 5 ans à 4 % ».",
    lien: { href: "/finance/comptable", label: "Ouvrir Chiffres du comptable" },
  },
  {
    mots: /(?<= |^)(?:imprim\w* (?:\w+ ){0,3}etiquettes?|etiquettes? (?:\w+ ){0,3}imprim\w*)(?= |$)/,
    titre: "Étiquettes",
    texte: "Je n'imprime rien d'ici. Les étiquettes de vos préparations se créent et s'impriment dans HACCP.",
    lien: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
  },
  {
    mots: /(?<= |^)marges? (?:\w+ )?(?:sur|des|de) (?:les |mes |la |l )?(?:boissons?|alcools?|vins?|bieres?|desserts?|entrees?|plats|cocktails?|nourriture)(?= |$)/,
    titre: "Marge d'une famille",
    texte:
      "Je n'ai pas la marge d'une famille entière. Demandez « Quel est mon coût matière ? », qui sépare la nourriture et les boissons, ou la marge d'un plat précis.",
    lien: { href: "/finance/resultat", label: "Voir le résultat" },
  },
  {
    mots: /(?<= |^)(?:vaut|valeur de|vendre|prix de) (?:mon |ma |notre |le )(?:restaurants?|affaire|fonds|etablissement|brasserie|commerce)(?= |$)/,
    titre: "Valeur du restaurant",
    texte:
      "Je n'estime pas la valeur de votre restaurant : elle dépend du bail, du fonds et du marché. Votre expert-comptable peut la calculer.",
  },
  {
    mots: /^(?:le |la |mon |ma )(?:nouveau|nouvelle)(?: \w+)? (?:commence|arrive|demarre|debute) (?:quand|quel jour|a quelle (?:date|heure))$|^quand (?:est ce que )?(?:commence|arrive|demarre|debute) (?:le |la |mon |ma )(?:nouveau|nouvelle)(?: \w+)?$/,
    titre: "L'arrivée d'un salarié",
    texte:
      "Donnez-moi son prénom, par exemple « Quand commence Camille ? » : je lis la date de son contrat. Ses horaires sont dans le planning.",
    lien: { href: "/planning", label: "Ouvrir le planning" },
  },
  {
    mots: /(?<= |^)(?:exporte\w*|telecharge\w*|extraire|extraction)(?= |$)/,
    titre: "Exporter des données",
    texte:
      "Je réponds ici, mais je ne crée pas de fichier. Les fichiers pour votre comptable se téléchargent dans Finance.",
    lien: { href: "/finance/comptable/exports", label: "Ouvrir les exports" },
  },
  {
    mots: /(?<= |^)clients? (?:qui sont |sont )?(?:etrangere?s?|francais|francaises?|touristes?|jeunes|femmes|hommes|enfants|seniors?|locaux|du quartier)(?= |$)|(?<= |^)clients? (?:\w+ ){0,3}(?:vien\w*|arriv\w*) (?:de |d )(?:l )?(?:etranger|autres? pays|loin|province|quartier)(?= |$)|^(?:est ce que )?(?:(?:j ai|on a|y a t il|il y a) )?(?:combien|beaucoup|plus|quelle part|quel pourcentage) (?:de |d )(?:clients )?(?:americains?|anglais|allemands?|italiens?|espagnols?|chinois|japonais|asiatiques?|europeens?|parisiens?)(?= |$)(?! \w*(?:vin|biere|vendu))|^(?:(?:j ai |il y a )?combien (?:de |d )|(?:y a t il |j ai )?(?:plus|beaucoup) (?:de |d ))(?:touristes?|femmes|hommes|enfants|familles|couples|etrangers|jeunes|seniors|habitues|gens du quartier)(?: (?:(?:sont )?(?:viennent|venu\w*|passent?|mangent)(?: (?:manger|ici|chez (?:moi|nous)))?|(?:parmi |dans )?(?:mes|les) clients|que d \w+|j ai|on a|par (?:jour|mois|semaine)))?(?= |$)|(?<= |^)(?:touristes?|nationalites?) (?:dans (?:mes|les) clients|de mes clients|par (?:jour|mois))(?= |$)/,
    titre: "Qui sont vos clients",
    texte:
      "ALTAIR ne connaît ni l'âge, ni le pays, ni le profil de vos clients : la caisse compte des couverts, pas des personnes. Je peux donner les couverts, le ticket moyen et les clients qui ont une fiche de réservation.",
  },
  {
    mots: /(?<= |^)(?:combien|quelle quantite) (?:de |d )(?!tables?|places?|chaises?|couverts?|clients?|personnes?)[a-z]+ (?:\w+ ){0,3}par table(?= |$)|(?<= |^)taux (?:d occupation|de remplissage)(?= |$)|(?<= |^)(?:tourne\w*|rotations?) (?:\w+ ){0,2}(?:tables?|salle)(?= |$)|(?<= |^)rapporte (?:une |chaque |la )table(?= |$)|(?<= |^)(?:combien de|nombre de) (?:tables?|places?|chaises?)(?= (?:j ai|ai je|on a|a t on|nous avons|avons nous|dans|en salle|au total|en tout|y a)|$)|(?<= |^)capacite (?:d accueil|de (?:ma |la |notre )?salle|du (?:restaurant|resto))(?= |$)/,
    titre: "Tables de la salle",
    texte:
      "ALTAIR ne connaît pas le nombre de vos tables ni de vos places : je ne peux pas calculer de taux d'occupation ni ce que rapporte une table. Je sais donner les couverts et le ticket moyen.",
  },
  {
    mots: /(?<= |^)coute(?:nt)? (?:un |une |les |mes )?extras?(?= |$)|(?<= |^)(?:cout|prix) d un extra(?= |$)/,
    titre: "Coût d'un extra",
    texte:
      "Je n'ai pas le coût d'un extra à part : il dépend du taux écrit dans son contrat. Demandez « Combien coûte une heure de travail ? » pour la moyenne de l'équipe.",
    lien: { href: "/rh/masse-salariale", label: "Voir la masse salariale" },
  },
  {
    mots: /(?<= |^)fournisseurs? (?:est |sont )?(?:le |la |les )?(?:plus|moins) chers?(?= |$)(?! (?:pour|sur|en) (?:le |la |les |l |du |de la )?(?!tout|tous|general|moyenne)[a-z]{3,}$)/,
    titre: "Comparer les fournisseurs",
    texte:
      "Aucun fournisseur n'est le plus cher sur tout : les prix se comparent produit par produit. Demandez par exemple « Qui vend le beurre le moins cher ? ».",
    lien: { href: "/achats/comparatif", label: "Ouvrir le comparatif" },
  },
  {
    mots: /(?<= |^)(?:quand|quel jour|avant quand|quelle date|comment) (?:\w+ ){0,6}(?:heures|variables|elements?) (?:\w+ ){0,4}(?:comptable|cabinet|expert)(?= |$)/,
    titre: "Heures pour le comptable",
    texte:
      "La date dépend de votre cabinet : je ne la connais pas. Les heures du mois se vérifient et s'exportent dans RH, à la page Fin de mois.",
    lien: { href: "/rh/fin-de-mois", label: "Ouvrir Fin de mois" },
  },
  {
    mots: /(?<= |^)(?:prochaine?s?|combien de) (?:posts?|publications?|reels?|stor(?:y|ys|ies))(?= |$)|(?<= |^)(?:posts?|publications?|reels?|stor(?:y|ys|ies)) (?:prevue?s?|programmee?s?|a (?:venir|valider|publier))(?= |$)/,
    titre: "Publications prévues",
    texte: "Je ne lis pas votre calendrier de publications ici. Il est dans la page Réseaux sociaux.",
    lien: { href: "/reseaux-sociaux", label: "Voir le calendrier" },
  },
  {
    mots: /(?<= |^)(?:clients?|gens|tables?) (?:\w+ ){0,2}(?:restent|reste|restees?|tourne\w*)(?= |$)|(?<= |^)combien de temps (?:\w+ ){0,3}(?:reste\w*|passe\w*|dure\w*) (?:\w+ ){0,3}(?:clients?|gens|tables?|repas)(?= |$)|(?<= |^)rotations? (?:des |de |par )?(?:tables?|salle)(?= |$)/,
    titre: "Rotation des tables",
    texte:
      "Je ne connais pas l'heure d'arrivée et de départ des tables : je ne peux pas dire combien de temps les clients restent, ni combien de fois une table a tourné. Je sais donner les couverts par service.",
  },
  {
    mots: /(?<= |^)(?:livraisons?|receptions?|marchandises?|produits?) (?:\w+ ){0,2}(?:refusee?s?|non conformes?)(?= |$)/,
    titre: "Livraisons refusées",
    texte:
      "Je ne sors pas ici la liste des livraisons refusées ou non conformes. Le détail est sur chaque réception, avec ses photos.",
    lien: { href: "/achats/receptions", label: "Voir les réceptions" },
  },
  {
    mots: /(?<= |^)formations?(?= |$)/,
    titre: "Formations de l'équipe",
    texte:
      "Je ne lis pas ici qui a suivi quelle formation. Les formations à l'hygiène et leurs attestations sont dans HACCP, à la page Personnel.",
    lien: { href: "/haccp/personnel", label: "Voir les formations" },
  },
  {
    mots: /(?<= |^)(?:vues|abonnes|followers|likes|portee|publications?) (?:\w+ ){0,3}(?:instagram|insta|facebook|tiktok|reseaux)(?= |$)|^(?:quels?|quelles?|mon|ma|mes|le|la|les) (?:meilleure?s? )?(?:posts?|publications?|reels?|storys?|stories)(?= |$)|(?<= |^)(?:instagram|insta|facebook|tiktok) (?:\w+ ){0,3}(?:vues|abonnes|followers|likes)(?= |$)|^combien (?:de |d )(?:followers|abonnes)(?= |$)(?!.* newsletter)/,
    titre: "Réseaux sociaux",
    texte: "Je ne lis pas encore les chiffres des réseaux sociaux ici. Ils sont dans leur page de statistiques.",
    lien: { href: "/reseaux-sociaux/statistiques", label: "Voir les statistiques" },
  },
  {
    mots: /(?<= |^)(?:paye|payes|regle|regles) par (?:mes |les |nos |des )?clients(?= |$)|factures? (?:de |des |a |aux )?(?:mes |nos )?clients?(?= |$)|(?<= |^)clients? (?:\w+ ){0,3}(?:doivent|doit)(?= |$)|(?<= |^)(?:doivent|doit) (?:mes |les |nos )clients?(?= |$)|(?<= |^)argent (?:\w+ ){0,2}(?:dehors|chez) (?:\w+ ){0,2}clients?(?= |$)/,
    titre: "Factures de vos clients",
    texte:
      "Je ne donne pas ce montant ici. La page Factures client montre ce que vos clients vous doivent encore, lu dans Pennylane.",
    lien: { href: "/finance/factures/clients", label: "Voir les factures client" },
  },
  {
    mots: /(?<= |^)abonnements?(?= |$)(?!.*(?:instagram|facebook|insta))/,
    titre: "Abonnements",
    texte:
      "La page Abonnements additionne vos logiciels, téléphone et locations, d'après vos factures et vos charges, avec leur prochaine échéance.",
    lien: { href: "/finance/abonnements", label: "Voir mes abonnements" },
  },
];

/** « CA de novembre par rapport à octobre » : la période, et celle à laquelle la comparer. */
export function separerComparaison(texte: string): { principal: string; contre: string | null } {
  // « A dépassé 4 degrés en novembre » : une limite, et non deux choses comparées.
  if (/(?<= |^)depasse\w* (?:les )?\d+(?:,\d+)? ?degres?(?= |$)/.test(texte)) return { principal: texte, contre: null };
  const m =
    /^(.*?) (?:par rapport (?:a|au|aux)|compare(?:e?s|e)? (?:a|au|aux|avec)|contre|versus|vs|face (?:a|au)) (.+)$/.exec(
      texte,
    );
  // « Par rapport à l'année dernière, je suis où ? » : la comparaison est écrite en premier.
  const tete =
    /^(?:par rapport (?:a|au|aux)|compare (?:a|au|aux)) (.+?) (?:je suis|on est|j en suis|on en est|je me situe) (?:ou|comment|a combien)$/.exec(
      texte,
    );
  if (tete) return { principal: "ca", contre: tete[1]! };
  // « Le soir par rapport au midi en septembre » : deux services comparés, et non deux périodes.
  if (
    m &&
    /^(?:(?:le|la|du|au) )?(?:midis?|soirs?)(?= |$)/.test(m[2]!) &&
    /(?<= |^)(?:midis?|soirs?)(?= |$)/.test(m[1]!)
  )
    return { principal: texte, contre: null };
  // « par rapport au 1er au 15 octobre » : la plage a perdu son « du » dans « au ».
  if (m && m[1]) return { principal: m[1], contre: /^\d\w* (?:\w+ )?au \d/.test(m[2]!) ? `du ${m[2]!}` : m[2]! };
  // « En avance sur l'année dernière » : la période en cours face à celle d'avant.
  const a = AVANCE.exec(texte);
  if (a) return { principal: a[1]!, contre: a[2]! };
  const c = /^(?:compare|comparer|comparaison)(?: moi)? (.*?) (?:et|avec|a|au) (.+)$/.exec(texte);
  // « Compare midi et soir samedi » : deux services du même jour, et non deux périodes.
  if (c && /^(?:(?:le|la) )?(?:midis?|soirs?)$/.test(c[1]!) && /^(?:(?:le|la) )?(?:midis?|soirs?)(?= |$)/.test(c[2]!))
    return { principal: texte, contre: null };
  if (c) return { principal: c[1]!, contre: c[2]! };
  // « On fait plus que l'an dernier ? », « mieux qu'en novembre » : la période après « que » est celle à laquelle comparer.
  const q = QUE.exec(texte);
  return q ? { principal: q[1]!, contre: q[2]! } : { principal: texte, contre: null };
}
const TEMPS =
  "an|annee|semaine|mois|trimestre|hier|avant hier|veille|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|\\d{1,4}";
const QUE = new RegExp(
  `^(.*(?<= |^)(?:plus|moins|mieux|autant|pire|aussi bien|meilleure?s?)(?: [a-z]+){0,4}) (?:que|qu) ((?:(?:l|le|la|les|en|au|a|d|pendant|celui|celle|ceux|du|de) )*(?:meme )?(?:${TEMPS})(?= |$).*)$`,
);
const AVANCE = new RegExp(
  `^(.*(?<= |^)(?:en (?:avance|retard)(?= (?:sur|par rapport a) )|depasse\\w*|superieure?s?|inferieure?s?|(?:au dessus|en dessous)(?: ou (?:au dessus|en dessous))?(?= (?:de |du )(?!\\d)))(?: t (?:il|elle|on|ils|elles))?) (?:sur |par rapport a |a )?(?:ceux |celle |celles |celui )?((?:l |la |le |d |de |du ){0,2}(?:${TEMPS})(?= |$).*)$`,
);
/** Sans période écrite, la période en cours de même nature que celle à laquelle on compare. */
const EN_FACE: Partial<Record<PeriodeLue["nature"], string>> = {
  jour: "hier",
  semaine: "cette semaine",
  mois: "ce mois",
  annee: "cette annee",
};

/** La question sans le nom entier des établissements : « Café Martin » ne désigne pas Lou Martin. */
const sansSites = (texte: string, sites: readonly { name: string }[]): string =>
  sites
    .map((s) => normaliser(s.name))
    .filter(Boolean)
    .reduce((t, nom) => t.replaceAll(` ${nom} `, " "), ` ${texte} `)
    .trim();

const VENTES = "(?:ca|chiffres?(?: d affaires)?|recettes?|couverts?|clients?|ticket moyen|panier moyen)";
/** Tournures où un mot courant (« le café ») désigne une adresse ; le mot est le premier groupe. */
const LIEUX_DITS = [
  // « Le café gagne combien par mois », « combien gagne le café » : une adresse gagne ou vend, un café se vend.
  /^(?:et )?(?:le|la|l) ([a-z]{4,}) (?=(?:gagne|perd|vend|fait|marche)(?: t (?:il|elle))? (?:combien|comment|bien|quel))/,
  /^combien (?:gagne|perd|vend|fait) (?:le|la|l) ([a-z]{4,})(?= |$)/,
  /(?<= |^)(?:sans|hors|sauf|hormis|excepte)(?: compter)? (?:le|la|l) ([a-z]{4,})(?=$| (?:en|hier|avant|aujourd|ce|cet|cette|la|le|l|de|du|au|sur|depuis|pendant|entre|combien|c|\d+|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/,
  /(?<= |^)(?:masse salariale|resultats?|benefices?|personnel|couverts?|charges|restaurants?|planning) (?:\w+ ){0,3}(?:sans|hors|sauf|hormis|excepte) (?:(?:le|la|l) )?([a-z]{4,})(?= |$)/,
  /(?<= |^)(?:parts?|poids|pourcentages?|%) (?:du ca |du chiffre )?(?:du|de la|de l|fait la|fait le|represente la|represente le) ([a-z]{4,})(?= |$)/,
  /^(?:est ce que )?(?:le|la|l) ([a-z]{4,}) (?=(?:represente|pese|fait (?:combien|quel \w+|quelle part) (?:du|de|dans|sur)) )/,
  new RegExp(`^(?:le |les |mon |combien de |nombre de )?${VENTES} (?:du|de la|de l) ([a-z]{4,})(?= |$)`),
];
/** « CA sans la brasserie » : le nom entier de l'adresse remplace le mot courant qu'elle est seule à porter. */
function nomEntier(texte: string, sites: readonly { name: string }[]): string {
  if (sites.length < 2) return texte;
  const noms = sites.map((s) => normaliser(s.name));
  // Un nom déjà écrit en entier suffit.
  if (noms.some((n) => n && ` ${texte} `.includes(` ${n} `))) return texte;
  for (const re of LIEUX_DITS) {
    const m = re.exec(texte);
    const la = m ? noms.filter((n) => n.split(" ").includes(m[1]!)) : [];
    if (la.length !== 1) continue;
    const fin = m!.index + m![0].trimEnd().length;
    // « Du bistrot rouge », pour « Le Bistrot Rouge » : la suite du nom est déjà écrite.
    const suite = texte.slice(fin).trim().split(" ");
    while (suite.length && la[0]!.split(" ").includes(suite[0]!) && suite[0]!.length > 2) suite.shift();
    return `${texte.slice(0, fin - m![1]!.length)}${la[0]} ${suite.join(" ")}`.trim();
  }
  return texte;
}

/** « Le café gagne plus que la brasserie ? » : leurs résultats côte à côte, sinon leurs ventes. */
const coteACote = (texte: string) =>
  `${/(?<= )(?:rentable|argent|benefices?|gagne|rapporte)(?= )/.test(texte) ? "resultat" : "ca"} par restaurant`;
/** L'établissement nommé dans la question (nom entier, ou mot qui n'appartient qu'à lui) ; retiré de la phrase lue. */
export function trouverSite(
  ecrit: string,
  sites: readonly { id: string; name: string }[],
  suite = false,
): { id: string | null; tous: boolean; texte: string; plusieurs?: string[] } {
  const texte = nomEntier(ecrit, sites);
  if (/(?:tous|toutes) (?:les |mes )?(?:etablissements|restaurants|adresses)|(?:le |du )?groupe entier/.test(texte))
    return { id: null, tous: true, texte };
  const noms = sites.map((s) => ({ s, nom: normaliser(s.name) }));
  const portent = (dit: string) => noms.filter((x) => dit.split(" ").every((w) => x.nom.split(" ").includes(w)));
  // « Le café est-il plus rentable que la brasserie ? » : les deux adresses, l'une à côté de l'autre.
  const [, un, deuxieme] =
    /^(?:est ce que )?(?:le |la |l )?([a-z]{3,}(?: [a-z]+){0,2}?) (?:est|vend|gagne|marche|rapporte|fait|travaille)(?: t)?(?: il| elle)? (?:plus|moins|mieux)(?: \w+){0,3} que (?:le |la |l )?([a-z]{3,}(?: [a-z]+){0,2})$/.exec(
      texte,
    ) ?? [];
  const cotes = un && deuxieme ? [portent(un), portent(deuxieme)] : [];
  if (cotes.length && cotes.every((c) => c.length === 1) && cotes[0]![0] !== cotes[1]![0])
    return { id: null, tous: true, texte: coteACote(texte), plusieurs: cotes.map((c) => c[0]!.s.id) };
  const entier = noms
    .filter((x) => x.nom && ` ${texte} `.includes(` ${x.nom} `))
    .sort((a, b) => b.nom.length - a.nom.length)[0];
  // « CA du café contre la brasserie » : les deux noms demandent chaque adresse, et non la dernière nommée.
  const deux = noms.filter((x) => x.nom && ` ${texte} `.includes(` ${x.nom} `));
  if (deux.length > 1 && deux.every((x) => x === entier || !entier!.nom.includes(x.nom))) {
    if (
      / (?:plus|moins|mieux)(?: \w+){0,3} que /.test(texte) &&
      !lireQuestion(texte).intentions.some(
        (i) => i !== "ca" && i !== "meilleures_ventes" && i !== "resultat" && i !== "rentabilite",
      )
    )
      return { id: null, tous: true, texte: coteACote(texte), plusieurs: deux.map((x) => x.s.id) };
    const sans = deux.reduce(
      (t, x) => t.replace(new RegExp(` (?:(?:a|au|chez|de|du|pour|la|le|entre) )*${x.nom} `), " "),
      ` ${texte} `,
    );
    const mots = sans
      .replace(/ (?:contre|vs|ou|et|face a|par rapport a)(?= )/g, " ")
      .split(" ")
      .filter(Boolean);
    return {
      id: null,
      tous: true,
      texte: `${[...new Set(mots)].join(" ")} par restaurant`,
      plusieurs: deux.map((x) => x.s.id),
    };
  }
  // « Le CA sans le café » : les autres adresses, et non celle qu'on écarte.
  const ecarte = entier
    ? new RegExp(` (?:sans|hors|sauf|hormis|excepte)(?: compter)?(?: (?:le|la|l|au|a|chez))* ${entier.nom} `).exec(
        ` ${texte} `,
      )
    : null;
  if (ecarte && sites.length > 1)
    return {
      id: null,
      tous: true,
      texte: ` ${texte} `.replace(ecarte[0], " ").trim(),
      plusieurs: sites.filter((s) => s.id !== entier!.s.id).map((s) => s.id),
    };
  // « La part du café dans le CA » : les ventes de chaque adresse, et non celles du café seul.
  if (
    entier &&
    sites.length > 1 &&
    /(?<= |^)(?:parts?|poids|pourcentages?|%|represente|pese|fait combien (?:du|de|dans|sur))(?= )/.test(texte) &&
    /(?<= |^)(?:ca|chiffre|ventes?|total)(?= |$)/.test(texte)
  )
    return {
      id: null,
      tous: true,
      texte:
        ` ${texte} `
          .replace(` ${entier.nom} `, " ")
          .replace(/ (?:quel )?(?:parts?|poids|pourcentages?|%|(?:represente|pese)(?: combien)?) /, " ")
          .replace(/ (?:dans|du|de|le|la|total|fait|represente)(?= )/g, "")
          .trim() + " par restaurant",
    };
  if (entier)
    return {
      id: entier.s.id,
      tous: false,
      texte: ` ${texte} `
        .replace(` ${entier.nom} `, " ")
        .replace(/ (?:a|au|chez|de|du|pour|la|le)\s*$/, "")
        .trim(),
    };
  if (sites.length < 2) return { id: null, tous: false, texte };
  // « Le café et la brasserie » : deux mots courants qui désignent chacun une seule adresse.
  const [duo, a, b] =
    /(?<= |^)([a-z]{3,}) (?:et|ou|contre|vs) (?:celles? |ceux |celui )?(?:de |a |au |du |le |la |les |l )*([a-z]{3,})(?= |$)/.exec(
      texte,
    ) ?? [];
  const [x, y] = a && b ? [portent(a), portent(b)] : [[], []];
  if (duo && x!.length === 1 && y!.length === 1 && x![0] !== y![0])
    return {
      id: null,
      tous: true,
      texte: `${texte
        .replace(duo, " ")
        .replace(/ (?:a|au|de|du|le|la|l)(?= {2}|$)/g, " ")
        .replace(/ +/g, " ")
        .trim()} par restaurant`,
      plusieurs: [x![0]!.s.id, y![0]!.s.id],
    };
  // « Le café est-il rentable ? », « qui travaille au café demain » : la tournure dit une adresse, et non le produit.
  const endroit =
    /^(?:est ce que )?(?:le|la|l) ([a-z]{3,}) (?:(?:est|n est)(?: t)?(?: il| elle)?(?: pas)? (?:rentable|beneficiaire|deficitaire)|(?:gagne|perd)(?: t)?(?: il| elle)? de l argent)/.exec(
      texte,
    )?.[1] ??
    /^(?:les |la |mes |le )?(?:qui|combien de personnes|planning|equipe|avis|note|retards?|horaires?|reservations?|conges?|absences?|effectif|masse salariale|salaires?|resultats?|benefices?|objectifs?|rentabilite|tresorerie|charges|heures?)(?: \w+){0,3} (?:au|a la|a l|du|de la|de l) ([a-z]{3,})(?= |$)/.exec(
      texte,
    )?.[1] ??
    // « Glace au café » reste un dessert.
    /(?<!(?<= |^)(?:glace|mousse|tiramisu|eclair|gateau|creme|biscuit|dessert|macaron|opera|sirop|yaourt|religieuse|sorbet)s?) (?:au|a la) ([a-z]{3,})(?= |$)/.exec(
      texte,
    )?.[1];
  const la = endroit ? noms.filter((x) => x.nom.split(" ").includes(endroit)) : [];
  if (la.length === 1)
    return {
      id: la[0]!.s.id,
      tous: false,
      texte: texte.replace(new RegExp(`(?:^| )(?:le|la|l|au|a la|a l|du|de la|de l) ${endroit}(?= |$)`), "").trim(),
    };
  if (suite && /^et (?:pour )?(?:les deux|les trois|tous|toutes|en tout|au total|ensemble)$/.test(texte))
    return { id: null, tous: true, texte: "et" };
  // « La brasserie a fait combien hier ? » : avec l'article, le mot courant désigne l'adresse qui le porte, si elle est seule.
  const nomme = /(?<= |^)(?:la|ma) (brasserie|cantine|pizzeria|creperie)|(?:le|au|du|mon) (bistrot|bistro)(?= |$)/.exec(
    texte,
  );
  const porte = nomme ? noms.filter((x) => x.nom.split(" ").includes(nomme[1] ?? nomme[2]!)) : [];
  if (porte.length === 1) return { id: porte[0]!.s.id, tous: false, texte };
  // « Et à la brasserie ? » après une réponse : un mot courant suffit s'il n'est que dans un seul nom.
  const lieu = suite ? /^et (?:a la|a l|au|a|pour la|pour le|la|le) ([a-z]{3,})$/.exec(texte)?.[1] : undefined;
  const vises = lieu ? noms.filter((x) => x.nom.split(" ").includes(lieu)) : [];
  if (vises.length === 1) return { id: vises[0]!.s.id, tous: false, texte: "et" };
  const mots = new Set(texte.split(" "));
  const seuls = noms.filter(({ nom }) =>
    nom
      .split(" ")
      .some(
        (w) =>
          w.length >= 4 &&
          !BANALS.has(w) &&
          mots.has(w) &&
          noms.filter((y) => y.nom.split(" ").includes(w)).length === 1,
      ),
  );
  return { id: seuls.length === 1 ? seuls[0]!.s.id : null, tous: false, texte };
}
/** Mots trop courants pour désigner à eux seuls un établissement. */
const BANALS = new Set(
  "restaurant brasserie bistrot bistro cafe caisse marche table maison cuisine chez grand petit bar comptoir banque terrasse service carte menu chef jour soir midi semaine".split(
    " ",
  ),
);

/** Une question de ventes qui précise un produit, un endroit ou un service ne reçoit pas le total à la place. */
const VENTES_FILTRABLES = new Set<IntentionId>(["ca", "meilleures_ventes", "ventes_detail"]);
/** « Combien de couverts à 30 € pour faire 9 000 € » écrit son ticket : il passe avant la simulation au ticket habituel. */
const compteDe = (texte: string, today: string, periode?: PeriodeLue | null) => {
  const c = calculDemande(texte, today, periode);
  // « Combien de couverts demain soir » : les réservations, et non des ventes à venir.
  if (c?.genre === "ticket_service" && c.couverts) {
    const p = periode ?? lirePeriode(texte, today);
    if (p && p.period.to >= today) return null;
  }
  return c && (c.genre === "couverts_a" || c.genre === "tenir_baisse" || !simulationDemandee(texte)) ? c : null;
};
async function repondreSujet(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  const blocs = await repondreSujetBrut(id, d);
  // « Le résultat du samedi en novembre » : la réponse porte sur tout le mois, elle le dit.
  const jour = d.periode && nbJours(d.periode.entiere) > 7 && TOUT_LE_MOIS.has(id) ? jourNonSepare(d.texte) : null;
  // « Quel dessert se vend le mieux le soir » : les ventes d'un produit ne sont pas séparées par service.
  const service = blocs[0]?.titre.startsWith("Ventes : ") ? serviceDemande(d.texte) : null;
  if (service && !blocs[0]!.texte.toLowerCase().includes(service))
    return blocs.map((b, i) => (i ? b : sansPrecision(b, [service])));
  // « Est-ce que je peux embaucher ? » : la réponse dit ce qui manque, au lieu de laisser deviner (CA15-36).
  if (id === "personnel" && /(?<= |^)(?:embaucher|recruter)(?= |$)/.test(d.texte) && blocs[0])
    return blocs.map((b, i) =>
      i
        ? b
        : {
            ...b,
            texte: `Je ne peux pas dire oui ou non sans le salaire : demandez « Combien de ventes pour payer un salarié à 2 000 € ? ». ${b.texte}`,
          },
    );
  return jour && blocs[0] && !JSON.stringify(blocs[0]).toLowerCase().includes(jour.replace(" ", "-"))
    ? blocs.map((b, i) => (i ? b : sansPrecision(b, [jour])))
    : blocs;
}
async function repondreSujetBrut(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  const mois = moisAClasser(d.texte);
  if (mois?.sujet === id) return [await moisClasses(d, mois)];
  const bougent = id === "meilleures_ventes" ? produitsQuiBougentDans(d.texte) : null;
  if (bougent) return [await produitsQuiBougent(d, bougent)];
  const prise = id === "meilleures_ventes" ? priseDemandee(d.texte) : null;
  if (prise) return [await tauxDePrise(d, prise)];
  const compte = compteDe(d.texte, d.today, d.periode);
  if (compte && calculs.sujetDuCalcul(compte) === id) return [await calculs.calculer(d, compte)];
  const simulation = id === "ca" || id === "couverts" || id === "resultat" ? simulationDemandee(d.texte) : null;
  if (simulation && (id !== "resultat" || simulation.genre === "ventes" || simulation.genre === "prix"))
    return [await projets.simulation(d, simulation)];
  if (VENTES_FILTRABLES.has(id)) {
    const produits = produitsVendus(d.texte),
      lieu = lieuDemande(d.texte),
      service =
        id === "ca" || (id === "ventes_detail" && !/quel|heure|jour|meilleur|pire|mieux/.test(d.texte))
          ? serviceDemande(d.texte)
          : null;
    if (produits.length) {
      const blocs = await Promise.all(produits.map((x) => ventesDe(d, x, x === lieu ? "endroit" : "article")));
      return service ? blocs.map((b) => sansPrecision(b, [service])) : blocs;
    }
    if (lieu) return [await ventesDe(d, lieu, "endroit")];
    if (service) {
      const b = await ventesDuService(d, service),
        borne = limiteIgnoree(d.texte, "ca");
      return [borne ? motsInconnus(b, [borne]) : b];
    }
  }
  if (id === "prix_produit") {
    const vente = prixDeVenteDemande(d.texte);
    if (vente && sujetOuvert(d, "ca")) return [await prixDeVente(d, vente)];
    const revient = prixDeRevientDemande(d.texte);
    if (revient && sujetOuvert(d, "plats")) return [await terrain.plats({ ...d, texte: `marge sur le ${revient}` })];
    if (/(?<= |^)prix de revient$/.test(d.texte) && sujetOuvert(d, "plats")) return [await achats.coutRecette(d)];
  }
  const mots = id === "documents" ? documentDemande(d.texte) : null;
  if (mots) return [await documentsQuiParlent(d, mots)];
  const r = await REPONSEURS[id]!(d);
  const blocs = Array.isArray(r) ? r : [r];
  // La réponse peut venir d'un autre sujet (« combien de personnes demain midi » : les réservations, lues par service).
  const dit = blocs[0]?.sujet;
  // « Frais bancaires » : la réponse donne déjà cette charge à part, sous ce nom (C19-165).
  const ignores = nonPrisEnCompte(d.texte, dit && connu(INTENTION, dit) ? dit : id).filter(
    (m) => dit !== "charges" || !finance.chargeDite(m)?.[1].test(m),
  );
  if (ignores.length) return blocs.map((b, i) => (i ? b : sansPrecision(b, ignores)));
  // Les factures appliquent la leur.
  const limite =
    blocs[0]?.titre === "Factures d'achat" ? null : limiteIgnoree(d.texte, dit && connu(INTENTION, dit) ? dit : id);
  if (limite) return blocs.map((b, i) => (i ? b : motsInconnus(b, [limite])));
  const inconnus = nonCompris(d.texte, dit && connu(INTENTION, dit) ? dit : id, !!d.periode);
  return inconnus.length ? blocs.map((b, i) => (i ? b : motsInconnus(b, inconnus))) : blocs;
}
/** Sujets donnés pour toute la période : un jour de la semaine nommé à côté du mois n'y est pas séparé. */
const TOUT_LE_MOIS = new Set<IntentionId>([
  "ca",
  "couverts",
  "personnel",
  "matiere",
  "marge",
  "prime_cost",
  "resultat",
  "paiements",
  "meilleures_ventes",
  "achats",
]);
/** Sujets qui se répondent aussi pour un seul produit, avec la tournure qui le demande. */
const MEME_QUESTION: Partial<Record<IntentionId, string>> = {
  ca: "ventes de",
  meilleures_ventes: "ventes de",
  ventes_detail: "ventes de",
  achats: "achats de",
  stock: "stock de",
  prix_produit: "prix du",
};
/** Sujets chiffrés sans tableau par adresse : « par restaurant » demande alors une réponse pour chacune. */
const UN_PAR_SITE = new Set<IntentionId>([
  "personnel",
  "matiere",
  "prime_cost",
  "marge",
  "resultat",
  "achats",
  "tva",
  "paiements",
  "ventes_detail",
  "meilleures_ventes",
  "prevision_ca",
  "objectif",
  "avis",
  "stock",
]);
/** Leur réponse nomme déjà l'établissement de chaque ligne : une seule suffit pour « quel restaurant ». */
const LUS_ENSEMBLE = new Set<IntentionId>(["retards", "absences", "haccp", "stock", "livraisons", "pannes", "avoirs"]);
const QUEL_SITE = /(?<= |^)quel(?:le)?s? (?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/;
const PAR_SITE =
  /(?<= |^)(?:par|chaque|dans chaque|de chaque|(?:de |dans |pour )?(?:mes|les|nos) (?:deux|trois|quatre)) (?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/;
const SUR_UNE_PERSONNE = new Set<IntentionId>(["equipe_jour", "absences", "personnel", "retards"]);
const CHEZ_UN_FOURNISSEUR = new Set<IntentionId>(["achats", "a_payer", "livraisons"]);
/** La question vise un produit, un endroit, un service, un canal ou un fournisseur, et non le total. */
const precise = (texte: string): boolean =>
  [lieuDemande, serviceDemande, canalDemande, achatDemande, stockDemande, chezQui].some((f) => f(texte) !== null) ||
  produitsVendus(texte).length > 0 ||
  FACETTES.some((f) => f(texte)) ||
  finance.chargeDite(texte) !== null ||
  /(?<= |^)(?:(?:mes|quel|chaque|par|les) (?:deux |trois )?(?:restaurants?|etablissements?))(?= |$)/.test(texte) ||
  [
    joursHabituels,
    avisDemandes,
    motifAbsence,
    conditionFournisseur,
    compteDeCaisse,
    demandeProductivite,
    motDansAvis,
  ].some((f) => f(texte) !== null) ||
  /(?<= |^)(?:evolution|moins vendus?|pires? ventes?|flops?)(?= |$)/.test(texte);
/** Un angle du sujet que la question suivante ne redit pas : « combien de démissions ? », puis « et l'année dernière ? ». */
const FACETTES = [
  (t: string) => priseDemandee(t) !== null || produitsQuiBougentDans(t) !== null,
  // « Ce qui va sortir la semaine prochaine », puis « et la semaine d'après ? ».
  (t: string) => finance.SORTIES_PREVUES.test(t) || finance.RENTREES_PREVUES.test(t),
  (t: string) => finance.QUEL_JOUR_SERA.test(t),
  // « Le café gagne combien par mois », puis « et la brasserie ? ».
  (t: string) => /(?<= |^)(?:resultat|benefices?|gagne|perd)(?= |$).*(?<= )par mois(?= |$)/.test(t),
  demandeAlertesPlanning,
  demandeCongesEnAttente,
  demandeHuile,
  demandeHeures,
  demandeDeparts,
  demandeNouveaux,
  demandePertes,
  demandeTemperatures,
  demandeNettoyage,
  demandeCoutHoraire,
  demandeRecord,
  demandeParDate,
  demandeRemplacant,
  demandePointageDe,
  demandeReposDe,
  demandeTvaAchats,
  demandeBudgetAchats,
  demandePointages,
];
/** Le chiffre donné est un total : la réponse écrit ce qu'elle n'a pas su séparer. */
const sansPrecision = (b: Bloc, mots: readonly string[]): Bloc =>
  b.certitude === "absente"
    ? b
    : {
        ...b,
        texte: `${b.texte} Attention : ce chiffre compte tout, je ne sais pas isoler ${mots.map((m) => `« ${m} »`).join(" ni ")}.`,
        certitude: "partielle",
      };

const motsInconnus = (b: Bloc, mots: readonly string[]): Bloc =>
  b.certitude === "absente"
    ? b
    : {
        ...b,
        texte: `${b.texte} Attention : je n'ai pas compris ${mots.map((m) => `« ${m} »`).join(" ni ")}, ce chiffre n'en tient pas compte.`,
        certitude: "partielle",
      };

const AVENIR =
  /(?<= |^)(?:(?:vais|va|allons|vont) (?:\w+ ){0,2}\w+(?:er|ir|re|oir)|devrai|devrons|paierai|paierons|sera|seront|aurai|aurons)(?= |$)/;
const SANS_SUITE = new Set<IntentionId>(["capacites", "politesse", "definition", "calcul", "page", "action"]);

/** « Ses congés ? » après une réponse sur une personne : la question entière, à laquelle son nom est ajouté. */
const PERSONNE: readonly (readonly [RegExp, string])[] = [
  [
    /^(?:et )?(?:(?:il|elle) est (?:en )?(?:repos|repose) quand|quand (?:est ce qu )?(?:il|elle) est (?:en )?repos|(?:et )?ses (?:jours de )?repos)$/,
    "quels sont les jours de repos de",
  ],
  [
    /^(?:et )?ses (?:conges|vacances)$|^(?:et )?(?:il|elle) a (?:encore )?(?:combien de|des) conges$/,
    "combien de conges il reste a",
  ],
  [/^(?:et )?(?:son|quel) contrat$|^(?:il|elle) a quel contrat$/, "quel est le contrat de"],
  [/^(?:et )?(?:ses heures|(?:il|elle) a fait combien d heures)$/, "combien d heures a fait"],
  [/^(?:et )?(?:son planning|ses horaires|(?:il|elle) travaille quand)$/, "planning de"],
];
/** « Lequel est le pire ? » : le sens du classement ; `null` pour « quelle est la différence ? ». */
const rangDemande = (texte: string): "haut" | "bas" | null =>
  /(?<= |^)(?:pire|plus (?:bas|basse|faible|mauvaise?)|moins (?:forte?|haute?|gros|grosse|bonne?))$/.test(texte)
    ? "bas"
    : /(?<= |^)(?:meilleure?|mieux|plus (?:forte?|haute?|gros|grosse|bonne?)|moins (?:bas|basse|faible|mauvaise?))$/.test(
          texte,
        )
      ? "haut"
      : null;
/** « Et pour 220 000 ? » après « il me manque combien pour 250 000 » : le même calcul, un seul mot changé. */
function suiteChiffree(ecrit: string, avant: Contexte, today: string): Relance | null {
  const c = avant.precision
    ? compteDe(avant.precision, today, avant.periode ? lirePeriode(avant.periode, today) : null)
    : null;
  const suite = c ? suiteDuCalcul(ecrit, c) : null;
  return suite ? { genre: "autre", question: phraseDuCalcul(suite), sujets: [calculs.sujetDuCalcul(suite)] } : null;
}
const enPanne = (dit: string) =>
  /(?<= |^)(?:pannes?|(?:marche|chauffe|refroidit|tourne|demarre|allume) (?:pas|plus)|fuit|fuite|casse\w*|lache)(?= |$)/.test(
    dit,
  );
/** Une suite qui a besoin de plus que le sujet d'avant : les deux dernières périodes, le produit ou la personne. */
function suiteDe(ecrit: string, avant: Contexte, today: string): Relance | null {
  const a = (...ids: IntentionId[]) => ids.some((i) => avant.sujets.includes(i));
  if (
    avant.periodeAvant &&
    a("ca", "resultat", "couverts", "compte_rendu") &&
    /^(?:et )?(?:(?:c est )?(?:lequel|laquelle|quel mois|quelle semaine|quel jour)(?: des deux)? (?:est |etait )?(?:le |la )?(?:meilleure?|mieux|(?:plus|moins) (?:fort|haut|gros|bas|basse|faible|bon|bonne|mauvais|mauvaise)e?|pire)|(?:le |la )(?:meilleure?|pire|moins bonne?|plus mauvaise?)|la difference|quelle (?:est la )?difference|(?:compare|ca fait quoi) (?:les deux|la difference))$/.test(
      ecrit,
    )
  )
    return {
      genre: "autre",
      question: `et par rapport a ${avant.periodeAvant}`,
      sujets: a("compte_rendu") ? ["ca"] : [],
    };
  const dit = avant.precision ?? avant.question ?? "";
  const derniere = avant.derniere ?? dit;
  // « Comment s'est passé hier ? », puis « et le midi ? » : les ventes du service, et non le compte rendu entier.
  const service = /^et (?:le |ce |au )?(midi|soir)$/.exec(ecrit)?.[1];
  if (service && a("compte_rendu")) return { genre: "autre", question: `ca du ${service}`, sujets: ["ca"] };
  // « Le four ne chauffe plus », puis « qui j'appelle ? » ; « qui peut remplacer Léa ? », puis « et si personne ne peut ? ».
  if (
    /^(?:et )?(?:qui (?:est ce que )?(?:j |je |on )?(?:dois |doit )?appel\w+|j appelle qui)$/.test(ecrit) &&
    enPanne(derniere)
  )
    return { genre: "autre", question: "qui appeler pour une panne", sujets: [] };
  if (
    /^(?:et )?si personne (?:ne |n )?(?:peut|veut|est (?:dispo\w*|libre)|accepte)$/.test(ecrit) &&
    /remplac/.test(derniere)
  )
    return { genre: "autre", question: "personne ne peut remplacer un absent", sujets: [] };
  // « Le meilleur vendeur ? », puis « et de desserts ? » : la même limite, et non la carte.
  const vendus = /^et (?:de |d |des |en )(\w+)$/.exec(ecrit)?.[1];
  if (vendus && ventesParServeur(derniere)) return { genre: "autre", question: `qui vend le plus de ${vendus}` };
  // « Combien de réservations samedi ? », puis « dont combien de plus de 6 ? ».
  if (
    a("reservations") &&
    /^(?:et |dont )+(?:combien )?(?:de )?(?:groupes? )?(?:de )?plus de \d{1,3}(?: personnes)?$/.test(ecrit)
  )
    return {
      genre: "autre",
      question:
        `combien de reservations de plus de ${/\d+/.exec(ecrit)![0]} personnes ${motsDePeriode(avant.periode ?? "", today)}`.trim(),
      sujets: ["reservations"],
    };
  // « C'est quoi le food cost ? », puis « et le mien ? » : le chiffre du restaurant.
  const mot =
    /^(?:c est quoi|qu est ce que(?: c est que)?|definition d[eu]?|ca veut dire quoi) (?:le |la |les |l |un |une |du )?(\w+(?: \w+){0,2})$/.exec(
      derniere,
    )?.[1];
  if (
    mot &&
    /^(?:et )?(?:le mien|la mienne|les miens|les miennes|chez (?:moi|nous)|pour (?:moi|nous)|mon resto|le notre|la notre)$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `mon ${mot}` };
  // « Mon chef veut partir », puis « je le remplace comment ? » : l'embauche.
  if (
    /^(?:et )?(?:comment )?(?:je |on )?(?:le |la )?(?:remplace(?:r)?)(?: comment)?$/.test(ecrit) &&
    /(?<= |^)(?:partir|quitter|demission\w*|part|arreter)(?= |$)/.test(derniere)
  )
    return { genre: "autre", question: "embaucher par quoi commencer", sujets: [] };
  // « Un avis négatif cette semaine ? », puis « que dit-il ? » : le dernier de ce genre.
  if (
    a("avis") &&
    /^(?:et )?(?:que dit(?: il| elle)?|il dit quoi|ca dit quoi|qu est ce qu (?:il|elle|on) dit|montre(?: le| la)?(?: moi)?|qui l a (?:ecrit|laisse))$/.test(
      ecrit,
    )
  )
    return {
      genre: "autre",
      question: /(?<= |^)(?:negatifs?|mauvais|pires?|1 etoile|2 etoiles)(?= |$)/.test(derniere)
        ? "le dernier mauvais avis"
        : "le dernier avis",
      sujets: ["avis"],
      sansPeriode: true,
    };
  // « Quel est mon meilleur mois ? », puis « et mon pire ? » : le même classement, dans l'autre sens.
  if (
    /^(?:et )?(?:le |la |mon |ma |les |mes )?(?:pires?|moins bons?|moins bonnes?|plus mauvais\w*)$/.test(ecrit) &&
    /(?<= |^)meilleure?s?(?= |$)/.test(dit)
  )
    return { genre: "autre", question: dit.replace(/(?<= |^)meilleur(e?s?)(?= |$)/, "pire") };
  // « Que faire pour gagner plus ? », puis « et sans augmenter les prix ? » : les mêmes pistes, aucune ne touche aux prix.
  if (
    a("rentabilite") &&
    /^(?:et |mais )?sans (?:augmenter|toucher|monter|changer) (?:a |aux |les |mes |nos )?(?:prix|tarifs)$/.test(ecrit)
  )
    return { genre: "autre", question: dit, sujets: ["rentabilite"] };
  // « Combien je dois à Metro ? », puis « et à Transgourmet ? ».
  const du = a("a_payer") ? /^(?:et |puis )(?:a |chez )(?:la |le |l )?(\w{3,}(?: \w+)?)$/.exec(ecrit)?.[1] : null;
  if (du) return { genre: "autre", question: `combien je dois a ${du}`, sujets: ["a_payer"] };
  // « Le frigo est monté à 9 degrés », puis « je jette quoi ? » : les produits à jeter, et non les pertes du mois.
  if (
    /^(?:et )?(?:(?:je |on )?(?:dois |doit )?jett?e?r? quoi|(?:qu est ce que |que |quoi )(?:je |on )?(?:dois |doit |faut il )?jet\w+)$/.test(
      ecrit,
    ) &&
    /(?<= |^)(?:frigos?|refrigerateurs?|congelateurs?|chambres? froides?|vitrines?)(?= |$)/.test(derniere)
  )
    return { genre: "autre", question: "le frigo est tombe en panne je jette quoi", sujets: [] };
  // « Prix de la farine ? », puis « il m'en reste combien ? ».
  const produit = a("prix_produit") ? terrain.produitDemande(dit) : null;
  if (
    produit &&
    /^(?:et )?(?:il )?(?:m |nous )?(?:en )?reste(?: t il)? combien$|^(?:et )?(?:combien )?il (?:m |nous )?en reste$|^(?:et )?(?:le )?stock$|^j en ai encore$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `il me reste combien de ${produit}`, sujets: ["stock"] };
  // « Stock de beurre ? », puis « chez qui ? » ou « à quel prix ? ».
  const enStock = a("stock") ? stockDemande(dit) : null;
  if (
    enStock &&
    /^(?:et )?(?:chez qui|a quel prix|(?:c est )?(?:a )?combien(?: ca coute)?|ca coute combien|le prix|quel prix)$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `prix du ${enStock}`, sujets: ["prix_produit"] };
  // « Et le loyer ? », puis « ça représente combien ? » : sa part des ventes.
  const charge = a("charges") ? finance.chargeDite(dit) : null;
  if (
    charge &&
    /^(?:et )?(?:ca |il |elle )?(?:represente|pese|fait) (?:combien|quelle part|quel pourcentage)(?: (?:du|de mon) ca)?$/.test(
      ecrit,
    )
  )
    return { genre: "autre", question: `${dit} represente combien du ca`, sujets: ["charges"] };
  // « Quel plat rapporte le plus ? », puis « et le moins ? ».
  if (/^(?:et )?(?:le |la |les )?moins$/.test(ecrit) && /(?<= |^)(?:le|la|les) plus(?= |$)/.test(dit))
    return { genre: "autre", question: dit.replace(/(?<= |^)(le|la|les) plus(?= |$)/, "$1 moins") };
  // « Ça vaut le coup d'ouvrir le dimanche ? », puis « et le lundi ? ».
  const autreJour = /^(?:et )?le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/.exec(ecrit)?.[1];
  if (autreJour && a("ventes_detail") && /(?<= |^)(?:ouvrir|fermer|ouvre|ferme)(?= |$)/.test(dit))
    return {
      genre: "autre",
      question: dit.replace(/(?<= |^)(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?(?= |$)/, autreJour),
      sujets: ["ventes_detail"],
    };
  // « Réservations demain ? », puis « qui est en repos ? » : les mêmes jours à venir.
  const jours = avant.periode ? lirePeriode(avant.periode, today)?.entiere : null;
  if (
    jours &&
    jours.from > today &&
    !lirePeriode(ecrit, today) &&
    /^(?:et )?qui (?:est|sera|travaille|bosse|ne travaille) ?(?:pas|en repos|en conges?|absente?|la|present)?$/.test(
      ecrit,
    )
  ) {
    const fr = (j: string) => j.split("-").reverse().join("/");
    const quand = jours.from === jours.to ? `le ${fr(jours.from)}` : `du ${fr(jours.from)} au ${fr(jours.to)}`;
    return {
      genre: "autre",
      question: `${ecrit.replace(/^et /, "")} ${quand}`,
      sujets: [/repos|conge|pas|absent/.test(ecrit) ? "absences" : "equipe_jour"],
    };
  }
  // « CA de novembre », puis « et sans la terrasse ? ».
  if (a("ca") && /^(?:et )?(?:sans|hors|sauf) /.test(ecrit) && compteDe(`ventes ${ecrit.replace(/^et /, "")}`, today))
    return { genre: "autre", question: `ventes ${ecrit.replace(/^et /, "")}`, sujets: ["ca"] };
  // « Compare mes restaurants », puis « lequel gagne le plus ? ».
  if (
    a("ca", "couverts") &&
    /(?<= |^)(?:restaurants?|etablissements?)(?= |$)/.test(dit) &&
    /^(?:et )?(?:lequel|laquelle) /.test(ecrit)
  )
    return { genre: "autre", question: "quel restaurant vend le plus", sujets: ["ca"] };
  // « Achats chez le boucher », puis « la dernière facture ? ».
  const chez = a("achats") ? /(?<= |^)chez (?:(?:le|la|les|l) )?[a-z]\w+/.exec(dit)?.[0] : null;
  if (chez && /^(?:et )?(?:la |ma |sa |les |ses )?(?:dernieres?|plus grosses?) factures?$/.test(ecrit))
    return { genre: "autre", question: `${ecrit.replace(/^et /, "")} ${chez}`, sujets: ["achats"] };
  // « Planning de Yanis », puis « il est en repos quand ? », « ses congés ? ».
  const propres = a("equipe_jour", "absences", "personnel") ? motsPropres(dit) : [];
  // « Combien d'heures a fait Yanis ? », puis « qui en a fait le plus ? » : toute l'équipe, et non Yanis seul.
  if (
    propres.length &&
    /(?<= |^)heures?(?= |$)/.test(dit) &&
    /^(?:et )?qui (?:en )?(?:(?:a|fait) )*le (?:plus|moins)(?: travaille)?$/.test(ecrit)
  )
    return {
      genre: "autre",
      question: `qui a fait le ${ecrit.includes("moins") ? "moins" : "plus"} d heures`,
      sujets: ["personnel"],
    };
  if (propres.length === 1) {
    const suite = PERSONNE.find(([mots]) => mots.test(ecrit));
    if (suite) return { genre: "autre", question: `${suite[1]} ${propres[0]}` };
  }
  // « Combien de salariés ? », puis « en CDI ? », « et en cuisine ? ».
  const contrat = /^(?:et )?(?:en )?(cdi|cdd|apprentissage|extra|stage|cuisine|salle)$/.exec(ecrit)?.[1];
  if (contrat && a("equipe_jour") && demandeEffectif(dit))
    return { genre: "autre", question: `combien de salaries en ${contrat}`, sujets: ["equipe_jour"] };
  // « Combien d'heures a fait Lou ? », puis « elle a des heures sup ? ».
  if (
    a("personnel", "absences") &&
    /(?<= |^)heures?(?= |$)/.test(dit) &&
    /^(?:et )?(?:(?:il|elle|ils|elles) (?:a|ont) (?:fait )?|dont )?(?:combien )?(?:des |d |les )?heures? sup\w*(?: supplementaires?)?$/.test(
      ecrit,
    )
  ) {
    // La période est celle de la dernière réponse, et non celle de la première question.
    const mots = dit.split(" ");
    while (avant.periode && mots.length > 1 && seulementPeriode(mots.at(-1)!)) mots.pop();
    const question = `${mots.join(" ")} ${avant.periode ?? ""}`.trim();
    return {
      genre: "autre",
      question: question.replace(/heures?(?: sup\w*)?/, "heures sup"),
      sujets: ["personnel"],
    };
  }
  return null;
}

/** « Au café », « le midi », « les desserts » écrits seuls après une réponse : la suite de la question, sans son « et ». */
function avecEt(t: string, avant: Contexte, sites: readonly { name: string }[]): string | null {
  const mots = t.split(" ");
  if (mots.length > 4) return null;
  // Le mot propre à une adresse : « brasserie » pour « Brasserie Démo ».
  const noms = sites.map((s) => normaliser(s.name).split(" "));
  const dernier = mots.at(-1)!;
  if (sites.length > 1 && noms.filter((n) => n.includes(dernier)).length === 1) {
    if (/^(?:et )?\w+$/.test(t)) return `et a la ${dernier}`;
    if (/^(?:au|a la|a l|chez) \w+$/.test(t)) return `et ${t}`;
    // « CA de la brasserie », puis « et du café ? » : l'autre adresse, et non les cafés vendus.
    if (avant.etablissement && /^(?:et )?(?:du|de la|de l|celui du|celui de la|pour (?:le|la)|le|la) \w+$/.test(t))
      return `et a la ${dernier}`;
  }
  if (
    sites.length > 1 &&
    avant.etablissement &&
    !relance(t, avant.sujets) &&
    /^(?:et )?(?:les deux|(?:les |la )?(?:tous|toutes|totalite|total|deux))(?: (?:ensemble|reunis|confondus|restaurants?|etablissements?))*$/.test(
      t,
    )
  )
    return "et tous les restaurants";
  if (mots.length > 3) return null;
  if (/^(?:(?:le|ce|au) )?(?:midi|soir|matin)$/.test(t)) return `et ${t}`;
  if (!avant.sujets.some((x) => MEME_QUESTION[x]) || !/^(?:les?|la|l|des|du|de la) \w+$/.test(t)) return null;
  const seul = lireQuestion(relireRaccourci(t));
  const produit = seul.intentions.every((x) => seul.devine && MEME_QUESTION[x]);
  return produit && !relance(t, avant.sujets) && !/^le \w+di$/.test(t) ? `et ${t}` : null;
}

/** La question d'avant, avec la période de sa réponse, telle que `relireSuite` la reprend. */
/** « Depuis le 1er janvier » : « du 01/01/2025 au 23/12/2025 », les mêmes jours un an plus tôt. */
function memesJoursAvant(quand: string, today: string): string | null {
  const p = quand ? lirePeriode(quand, today) : null;
  if (!p) return null;
  const jour = (iso: string) => addMonths(iso, -12).split("-").reverse().join("/");
  return `du ${jour(p.period.from)} au ${jour(p.period.to)}`;
}

function avantLu(avant: Contexte, today: string): Avant {
  const dit = avant.precision ?? avant.question ?? "";
  const date = /^\d{2}\/\d{2}\/\d{4}$/.test(avant.periode ?? "");
  const quand = date ? `le ${avant.periode}` : motsDePeriode(avant.periode ?? "", today);
  const sien = motsDePeriode(dit, today);
  return {
    sujets: avant.sujets,
    quand,
    unAnAvant: memesJoursAvant(quand, today),
    contre: avant.contre ? motsDePeriode(avant.contre, today) || null : null,
    question: !quand || sien === quand ? dit : sien ? dit.replace(sien, quand) : `${dit} ${quand}`.trim(),
    produit: avant.sujets[0] === "stock" ? stockDemande(dit) : produitVendu(dit),
    // « Hier » n'est pas un jeudi que l'on compare au jeudi d'avant ; « samedi dernier » l'est.
    nommeUnJour: date && !/(?<= |^)(?:hier|aujourd hui|demain|veille)(?= |$)/.test(dit),
  };
}

/** « Résume-moi la semaine en 3 lignes » : le compte rendu seul, sans les cinq autres sujets. */
const enBref = (question: string, blocs: Bloc[]): Bloc[] =>
  blocs[0]?.sujet === "compte_rendu" &&
  /(?<= |^)(?:en (?:\d|une|deux|trois|quatre|cinq|quelques) (?:lignes?|phrases?|mots)|en bref|en resume|vite fait|rapidement)(?= |$)/.test(
    question,
  )
    ? blocs.slice(0, 1)
    : blocs;

const COUTE =
  /^(?:et )?(?:combien (?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute|(?:ca |cela |il |elle )(?:m a |nous a |me |nous |a )?coute combien|ca coute)$/;

/** Répond à une question. Aucune écriture : l'historique est tenu par `demander`. */
export async function repondre(
  ctx: AccessContext,
  brut: string,
  vue: Vue,
  avant: Contexte | null = null,
  now: Date = new Date(),
): Promise<Reponse> {
  // « Comment tu calcules le résultat ? » : le chiffre est lu, puis expliqué avec sa formule et ses sources.
  const aExpliquer = calculNomme(normaliser(brut));
  if (aExpliquer && !definir(normaliser(brut))) {
    const lu = await repondre(ctx, aExpliquer, vue, null, now);
    if (lu.contexte?.sujets.length && !lu.contexte.refus)
      return repondre(ctx, "comment tu calcules", vue, lu.contexte, now);
  }
  // « Je vends plus de vin que de bière ? » : les ventes de chacun, et lequel passe devant.
  const paireDeProduits = deuxProduits(normaliser(brut));
  if (paireDeProduits) {
    const [a, b, quand] = paireDeProduits;
    const lus = [];
    for (const nom of [a, b]) lus.push(await repondre(ctx, `ventes de ${nom} ${quand}`.trim(), vue, null, now));
    const [x, y] = lus.map((r) => r.blocs[0]!);
    if (x!.sujet === "ca" && y!.sujet === "ca") {
      const [u, v] = [x!, y!].map((k) => k.chiffres?.find((c) => c.figure.unit === "EUR")?.figure.value ?? null);
      const ecart = u && v ? toDecimal(u).comparedTo(toDecimal(v)) : null;
      const tete = ecart ? `Le plus vendu en euros : ${ecart > 0 ? a : b}. ` : "";
      return { ...lus[0]!, blocs: [{ ...x!, texte: `${tete}${x!.texte}` }, y!] };
    }
  }
  const today = todayParis(now);
  const tousSites = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  /** Les mots écrits, avant toute relecture, sans le nom d'un établissement. */
  const motsEcrits = sansSites(normaliser(brut), tousSites);
  // « Heures de Yanis », puis « il est là demain ? » : le pronom est la personne de la question d'avant.
  const pronom =
    /^(?:et )?(?:est ce qu )?(?:il|elle) (?=(?:est|sera|a ete|etait) (?:souvent |encore |toujours )?(?:la|present|absent|en (?:conge|repos|retard))|a pointe|travaille|bosse|vient|(?:commence|finit|arrive)(?! (?:quand|a quelle heure)$))/;
  // « Heures de Yanis », puis « son contrat finit quand ? », « combien de repos ? » : toujours de lui.
  const sien =
    /^(?:et |quand finit |quand se termine )*(?:son |sa |ses |combien de (?:jours de )?)(contrat|planning|horaires|heures|retards|absences|conges|repos|visite medicale)( (?:finit|se termine|commence) quand| cette semaine| ce mois(?: ci)?| la semaine (?:derniere|prochaine))?$/.exec(
      normaliser(brut),
    );
  const surQui = avant?.precision ?? avant?.question;
  if (
    surQui &&
    avant!.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    (pronom.test(normaliser(brut)) || COUTE.test(normaliser(brut)) || sien)
  ) {
    const d = { ctx, ids: tousSites.map((s) => s.id), today };
    const cites = (await presence.personnesDites(d, normaliser(surQui), true))?.cites ?? [];
    // « Combien ça me coûte ? » après ses heures : sa rémunération, qui reste dans sa fiche.
    if (cites.length === 1 && COUTE.test(normaliser(brut)))
      brut = `combien coute ${normaliser(presence.nomDe(cites[0]!)).split(" ")[0]}`;
    else if (cites.length === 1 && sien)
      brut = `${sien[1]} de ${normaliser(presence.nomDe(cites[0]!)).split(" ")[0]}${sien[2] ?? ""}`;
    else if (cites.length === 1) brut = normaliser(brut).replace(pronom, `${normaliser(presence.nomDe(cites[0]!))} `);
  }
  // « Factures de Metro », puis « la plus grosse » ou « et celles en retard ? » : toujours les siennes.
  if (avant?.sujets[0] === "achats" && avant.question && /(?<= |^)factures?(?= |$)/.test(avant.question)) {
    const dit = normaliser(brut);
    const tri = /^(?:et )?(?:(?:quelle est|c est quoi) )?la (plus (?:grosse|petite|recente)|derniere)$/.exec(dit)?.[1];
    if (tri)
      brut = `la ${tri} ${avant.question.replace(/(?<= |^)(?:la |ma )?(?:plus (?:grosse|petite|recente)|derniere) (?=facture)/, "").replace(/^(?:les|mes|la|ma|quelles? (?:sont|est)) /, "")}`;
    else if (
      /^(?:et )?(?:(?:celles?|les factures) )?(?:qui sont )?(?:en retard|a payer|impayees?|pas payees?)$/.test(dit)
    ) {
      const chez = /(?<= |^)(?:chez|factures? (?:de la|de|du)) (.+)$/.exec(avant.question)?.[1];
      const nom = chez && !lirePeriode(chez, todayParis(now)) ? ` chez ${chez}` : "";
      brut = `factures a payer${nom}`;
    }
  }
  // « CA du premier semestre », puis « et du second ? » : le même découpage.
  const decoupage = /(?<= |^)(semestre|trimestre|quinzaine)(?= |$)/.exec(normaliser(avant?.periode ?? ""))?.[1];
  const ordinal =
    /^(?:et )?(?:du |le |la |au |de la |pour le |pour la )?((?:premier|second|deuxieme|troisieme|quatrieme|dernier)e?)$/.exec(
      normaliser(brut),
    )?.[1];
  if (decoupage && ordinal) brut = `et le ${ordinal} ${decoupage}`;
  if (avant?.calcul) brut = memeCalcul(avant.calcul, normaliser(brut)) ?? brut;
  const personnes = await presence.personnesDites(
    { ctx, ids: tousSites.map((s) => s.id), today },
    sansSites(normaliser(brut), tousSites),
    !!avant?.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) && !!avant.precision,
  );
  // « Yaniss » : le nom de la fiche remplace celui qui a été écrit, et la réponse le dit.
  if (personnes?.lus.length) brut = remplacer(normaliser(brut), personnes.lus);
  // « CA de la brasserie », « et le café ? », puis « lequel gagne le plus ? » : les adresses, et non la dernière nommée.
  if (
    avant?.etablissement &&
    avant.sujets.length &&
    tousSites.length > 1 &&
    /^(?:et )?(?:lequel|laquelle)(?: des deux)? (?:gagne|vend|rapporte|marche|fait|perd|est (?:le |la )?(?:plus |moins )?(?:rentable|meilleure?))(?: |$)/.test(
      normaliser(brut),
    )
  )
    brut = `${/argent|rentable|gagne|perd/.test(normaliser(brut)) ? "resultat" : "ca"} par restaurant ${motsDePeriode(avant.periode ?? "", today)}`;
  // « Charges du café », puis « sans les salaires ? » : réécrite, la question reste sur la même adresse.
  const suiteLue = avant?.sujets.length ? relireSuite(normaliser(brut), avantLu(avant, today)) : null;
  if (suiteLue) brut = suiteLue;
  if (avant?.sujets.length) brut = avecEt(normaliser(brut), avant, tousSites) ?? brut;
  const site = trouverSite(normaliser(brut), tousSites, avant !== null);
  // « Pourquoi ? », « c'est trop ? », « montre-les » : la question ne se comprend qu'avec la réponse d'avant.
  const rel = avant
    ? (suiteChiffree(normaliser(site.texte || brut), avant, today) ??
      suiteDe(normaliser(site.texte || brut), avant, today) ??
      relance(normaliser(site.texte || brut), avant.sujets))
    : null;
  if (avant && rel?.genre === "autre" && rel.sansPeriode) avant = { ...avant, periode: null };
  const rang =
    rel?.genre === "autre" && rel.question.startsWith("et par rapport a ")
      ? rangDemande(normaliser(site.texte || brut))
      : null;
  const posee = normaliser(rel?.genre === "autre" ? rel.question : site.texte || brut);
  const relu = relireRaccourci(posee);
  // « Évolution des salaires sur 6 mois », puis « et la marge » : les six mêmes mois, et non les douze d'une première question.
  let l = lireQuestion(rel && avant?.periode && / sur les 12 derniers mois$/.test(relu) ? posee : relu);
  // « La différence entre novembre et octobre » : deux périodes comparées, et non onze mois additionnés.
  const ecart = relireEcart(l.texte, today);
  if (ecart !== l.texte) l = { ...l, texte: ecart, ...(l.intentions.length ? {} : { intentions: ["ca" as const] }) };
  // « Quel mois j'ai eu le plus de charges ? » : les charges, et non les ventes de chaque mois.
  const classe = moisAClasser(l.texte);
  if (classe) l = { ...l, intentions: [classe.sujet], autres: [], devine: false };
  // « Combien de nouveaux salariés cette année » : les arrivées, et non la masse salariale.
  if (demandeNouveaux(l.texte) && l.intentions[0] === "personnel")
    l = { ...l, intentions: ["equipe_jour"], autres: [], devine: false };
  // « Résultat de novembre sans le loyer » : le résultat, ce poste remis, et non le loyer.
  if (finance.resultatSansPoste(l.texte)) l = { ...l, intentions: ["resultat"], autres: [], devine: false };
  else if (
    /^(?:(?:mes|les|total des|quelles sont mes) )?(?:charges|depenses|frais) (?!fixes|variables)/.test(l.texte) &&
    finance.posteRetire(l.texte)
  )
    l = { ...l, intentions: ["charges"], autres: [], devine: false };
  // « Quel jour sera le plus fort la semaine prochaine ? » : la prévision de chaque jour.
  if (
    finance.QUEL_JOUR_SERA.test(l.texte) &&
    (/(?<= |^)(?:sera|seront|va etre|vont etre)(?= |$)/.test(l.texte) ||
      (lirePeriode(l.texte, today)?.entiere.from ?? "") > today)
  )
    l = { ...l, intentions: ["prevision_ca"], autres: [], devine: false };
  // « Rentrées d'argent prévues » : la banque, et non les ventes.
  if (finance.RENTREES_PREVUES.test(l.texte)) l = { ...l, intentions: ["tresorerie"], autres: [], devine: false };
  // « Quel plat est en baisse ? » : ses ventes comparées à celles d'avant, et non sa marge.
  const bougent = produitsQuiBougentDans(l.texte) ?? priseDemandee(l.texte);
  if (bougent) l = { ...l, intentions: ["meilleures_ventes"], autres: [], devine: false };
  // « Quel mois j'ai le moins vendu ? » : un classement de mois ou de jours, et non de produits.
  if (
    /^quel (?:jour|mois) (?!.*(?<= )(?:de|des|du) (?:plat|dessert|produit|boisson|vin|cafe)s?(?= |$)).*moins (?:bien )?vendu$|^quel (?:jour|mois) .*moins (?:bien )?vendu (?:en|cette|ce|depuis|de|l) /.test(
      l.texte,
    )
  )
    l = { ...l, intentions: ["ventes_detail"], autres: [], devine: false };
  // « Le résultat de novembre par rapport à l'an dernier » : le résultat, que la comparaison faisait lire comme le CA.
  if (l.intentions[0] === "ca" && !/(?<= |^)(?:ca|chiffres?|ventes?|vendu\w*|recettes?)(?= |$)/.test(l.texte)) {
    const { principal, contre } = separerComparaison(l.texte);
    const sans = contre && lirePeriode(contre, today) ? lireQuestion(principal) : null;
    if (sans?.intentions.length && !sans.devine && !["ca", "objectif"].includes(sans.intentions[0]!))
      l = { ...l, intentions: sans.intentions, autres: sans.autres };
  }
  // « Quel jour j'ai le plus de couverts ? », « couverts par jour » : des couverts, sans les ventes en plus.
  if (
    (demandeJoursDeCouverts(l.texte) || demandeCouvertsParJour(l.texte)) &&
    l.intentions.some((x) => x === "couverts" || x === "ventes_detail" || x === "ca") &&
    l.intentions.every((x) => ["couverts", "ventes_detail", "ca"].includes(x))
  )
    l = { ...l, intentions: ["couverts"], autres: [], devine: false };
  // « Combien je fais en moyenne les jours de semaine » : le CA, tant qu'aucun client n'est nommé.
  if (
    l.intentions[0] === "couverts" &&
    /(?<= |^)(?:je|on|nous) (?:fais|fait|faisons)(?= |$)/.test(l.texte) &&
    !/(?<= |^)(?:couverts?|clients?|personnes?|monde|ticket|panier|tickets|paniers)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["ca"] };
  // « À ce rythme je finis à combien ? » : la fin du mois en cours.
  if (/(?<= |^)(?:a ce rythme|(?:ca|je|on) continue comme ca)(?= |$)/.test(l.texte) && !lirePeriode(l.texte, today))
    l = { ...l, texte: "prevision du ca de ce mois ci", intentions: ["prevision_ca"], devine: false };
  // « Top 3 des fournisseurs » : les achats, et non un produit vendu.
  if (/(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/.test(l.texte))
    l = {
      ...l,
      texte: l.texte.replace(
        /(?<= |^)(?:top(?: \d+)?|classement) (?:de |des |de mes |mes )?fournisseurs(?= |$)/,
        "achats",
      ),
      intentions: ["achats"],
      devine: false,
    };
  // Une suite reprend la période de la réponse d'avant : « et la marge ? » après six mois de masse salariale.
  const periodeDuCalcul =
    lirePeriode(l.texte, today) ?? (rel && avant?.periode ? lirePeriode(avant.periode, today) : null);
  const compte = compteDe(l.texte, today, periodeDuCalcul);
  if (compte) l = { ...l, intentions: [calculs.sujetDuCalcul(compte)], devine: false };
  // « Prochain contrôle du gaz ? » : le registre de sécurité, et non les charges de gaz (C06-127).
  if (!compte && controlesDemandes(l.texte)) l = { ...l, intentions: ["documents"], devine: false };
  // « Yanis et Lou travaillent samedi ? » : deux noms et une date suffisent, même sans mot connu.
  if (
    personnes?.cites.length &&
    !l.intentions.length &&
    !rel &&
    !(avant && l.suite) &&
    (lirePeriode(l.texte, today) || /(?<= |^)(?:travail|boss|plannings?|horaires?|shifts?)/.test(l.texte))
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Quand Camille est arrivée ? » : son entrée dans l'équipe, et non une livraison.
  if (
    personnes?.cites.length &&
    /^(?:depuis quand|quand)(?= )/.test(l.texte) &&
    /(?<= |^)(?:arrivee?|embauchee?|entree?|la|commence)(?: ici)?$/.test(l.texte)
  )
    l = { ...l, texte: `anciennete ${l.texte}`, intentions: ["equipe_jour"], devine: false };
  // « Contrat d'Alex » : son contrat, et non sa fiche.
  if (personnes?.cites.length && !l.intentions.length && /(?<= |^)(?:contrats?|cdd|cdi)(?= |$)/.test(l.texte))
    l = { ...l, intentions: ["documents"], devine: false };
  // « Camille est dans quel restaurant ? » : son établissement, et non le CA de chacun.
  if (
    personnes?.cites.length &&
    /(?<= |^)(?:est|travaille|bosse) (?:dans|a) quel(?:le)? (?:restaurant|etablissement|site|adresse)(?= |$)/.test(
      l.texte,
    )
  )
    l = { ...l, intentions: [], autres: [], devine: false };
  // « Quel restaurant a la plus grosse masse salariale ? » : la masse salariale de chacun, et non leur CA.
  const autreQueCa =
    l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)
      ? lireQuestion(l.texte.replace(QUEL_SITE, " ")).intentions.find(
          (x) => (UN_PAR_SITE.has(x) || LUS_ENSEMBLE.has(x)) && !VENTES_FILTRABLES.has(x),
        )
      : undefined;
  if (autreQueCa) l = { ...l, intentions: [autreQueCa], devine: false };
  // « Quel restaurant a le plus de retards ? » : les retards, et non le CA de chacun.
  if (l.intentions[0] === "ca" && QUEL_SITE.test(l.texte)) {
    if (/(?<= |^)retards?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["retards"], devine: false };
    else if (/(?<= |^)stocks?(?= |$)/.test(l.texte)) l = { ...l, intentions: ["stock"], devine: false };
  }
  // « Quel restaurant a le plus gros stock ? » : la valeur du stock de chacun, et non ses ruptures.
  if (
    l.intentions[0] === "stock" &&
    QUEL_SITE.test(l.texte) &&
    /(?<= |^)(?:plus|moins)(?= |$)/.test(l.texte) &&
    !stockDemande(l.texte)
  )
    l = { ...l, texte: "combien vaut mon stock par restaurant" };
  // « Camille finit à quelle heure ? » : l'heure d'une personne, et non celle des ventes.
  if (
    personnes?.cites.length &&
    ["ventes_detail", "ca"].includes(l.intentions[0]!) &&
    /(?<= |^)(?:commence|finit|termine|arrive|part|embauche|debauche)(?= |$)/.test(l.texte)
  )
    l = { ...l, intentions: ["equipe_jour"], devine: false };
  // « Le café ou la brasserie, lequel marche le mieux ? » : leurs ventes.
  if (site.plusieurs && (!l.intentions.length || /(?<= |^)(?:lequel|laquelle|lesquels)(?= |$)/.test(l.texte)))
    l = { ...l, intentions: ["ca"], devine: false };
  // « Si j'ai 10 couverts de plus par jour » : la simulation seule, sans les ventes par jour de la semaine.
  if (l.intentions.length > 1 && ["ca", "couverts"].includes(l.intentions[0]!) && simulationDemandee(l.texte))
    l = { ...l, intentions: l.intentions.slice(0, 1) };
  /** La question d'avant, reposée telle quelle. */
  const redite = rel && rel.genre !== "autre" ? (avant!.question ?? avant!.precision ?? "et") : null;
  if (rel && (rel.genre !== "autre" || rel.sujets))
    l = {
      texte: redite ?? l.texte,
      intentions: redite ? [...avant!.sujets] : rel.genre === "autre" ? rel.sujets! : [],
      autres: [],
      suite: !redite,
      devine: false,
      incertain: false,
      ordre: null,
      ouComment: false,
    };
  // « Et en novembre ? », « combien en novembre ? » : la question d'avant, sur une autre période.
  const court = l.texte.replace(/^combien /, "");
  if (avant?.sujets.length && l.intentions.length && seulementPeriode(court)) l = { ...l, intentions: [], autres: [] };
  // « Combien de réservations ce soir ? », puis « et demain midi ? » : la question d'avant, sur un autre service.
  const sansService = court.replace(/(?<= |^)(?:midis?|soirs?|matins?)(?= |$)/g, "").trim();
  if (avant && l.suite && l.devine && sansService !== court && seulementPeriode(sansService))
    l = { ...l, intentions: [...avant.sujets], autres: [], devine: false };
  // « Et la semaine d'avant ? » part de la période de la réponse précédente.
  // Un classement des mois n'a pas de mois de départ : « et l'an dernier ? » est l'année entière.
  const base =
    avant && !rel && !moisAClasser(avant.precision ?? "") && (!l.intentions.length || l.devine)
      ? avant.periode
        ? lirePeriode(avant.periode, today, INTENTION[avant.sujets[0]!]?.sens === "futur")
        : // Les départs se lisent sur un an : « et l'année dernière ? » n'est pas le même jour, un an avant.
          avant.precision && (demandeNouveaux(avant.precision) || demandeDeparts(avant.precision))
          ? null
          : periodeParDefaut(INTENTION[avant.sujets[0]!]?.defaut ?? "mois", today)
      : null;
  const relative = base && periodeRelative(l.texte, base);
  // « Et le vin ? », « et le midi ? » après une réponse : la même question, sur ce mot.
  if (avant && l.suite && !relative && lirePeriode(l.texte, today) === null) {
    const s = avant.sujets.find((x) => MEME_QUESTION[x]);
    const nom = s && (!l.intentions.length || l.devine) && !precise(l.texte) ? produitDeSuite(l.texte) : null;
    const chez = chezQui(l.texte) !== null && avant.sujets.some((x) => CHEZ_UN_FOURNISSEUR.has(x));
    if (nom || chez || (!l.intentions.length && precise(l.texte)))
      l = { ...l, intentions: [...avant.sujets], autres: [], texte: nom ? `${MEME_QUESTION[s!]} ${nom}` : l.texte };
  }
  // « Combien d'heures Camille a fait ? », puis « et Yanis ? » : la même question, pour l'autre personne.
  if (
    avant &&
    l.suite &&
    !relative &&
    (!l.intentions.length || l.devine) &&
    avant.sujets.some((x) => SUR_UNE_PERSONNE.has(x)) &&
    hasPermission(ctx, "team.view")
  ) {
    const equipe = (
      await listEmployees(
        ctx,
        tousSites.map((s) => s.id),
      )
    ).map((x) => x.employee);
    const dit = normaliser(brut);
    if (presence.nommees(equipe, dit).length) {
      // Le nom d'avant est retiré : la réponse ne porte que sur la personne qui vient d'être nommée.
      const nom = dit.replace(/^(?:et|puis) (?:pour |de |d )?/, "");
      const ancien = (avant.precision ?? "").split(" ").map((w) => (presence.nommees(equipe, w).length ? null : w));
      const place = ancien.indexOf(null);
      const texte = place < 0 ? nom : ancien.flatMap((w, i) => (i === place ? [nom] : w === null ? [] : [w])).join(" ");
      l = { ...l, intentions: [...avant.sujets], autres: [], texte, devine: false };
    }
  }
  const fin = (blocs: Bloc[], suites: readonly string[], contexte: Contexte | null = avant): Reponse => ({
    v: 1,
    blocs,
    suites: [...suites],
    contexte: { ...(contexte ?? { sujets: [], periode: null, etablissement: null }), derniere: posee },
  });
  /** Un refus coupe la conversation : la suite ne reprend pas le sujet encore d'avant (CA15-10). */
  const refuser = (b: Bloc, suites: readonly string[], sujets: IntentionId[] = []): Reponse =>
    fin([b], suites, {
      sujets,
      periode: null,
      precision: null,
      question: null,
      etablissement: avant?.etablissement ?? null,
      refus: { titre: b.titre, texte: b.texte },
    });
  const ditBrut = normaliser(brut);
  // Une urgence passe avant tout, même quand la phrase nomme une personne ; lue aussi sans correction d'orthographe.
  const urgence = urgenceDemandee(ditBrut) ?? urgenceDemandee(l.texte);
  if (urgence) return fin([blocDefinition(urgence, vue.view)], []);
  const calendrier = calendrierDemande(ditBrut, today);
  if (calendrier) return fin([blocDefinition(calendrier, vue.view)], []);
  const repete = avant?.refus ? relance(ditBrut, ["ca"]) : null;
  const corrige = /^(?:(?:et|non|pardon|plutot|je voulais dire) )+(.+)$/.exec(ditBrut)?.[1];
  if (
    avant?.refus &&
    ((repete && ["pourquoi", "juger", "formule"].includes(repete.genre) && ditBrut !== "ca va") ||
      (!avant.sujets.length && corrige && seulementPeriode(corrige)))
  )
    return refuser(bloc({ sujet: "incompris", ...avant.refus }), [], avant.sujets);
  /** Sujets proches d'abord : une question mal lue se rattrape en un clic. */
  const proches = () =>
    l.autres
      .filter((i) => !SANS_SUITE.has(i) && sujetPermis(ctx, vue.view, i) === "oui")
      .slice(0, 3)
      .map((i) => INTENTION[i].exemples[0]!);
  const propose = () => exemples(ctx, vue.view, 4).map((e) => e.question);
  if (!l.texte)
    return fin([bloc({ sujet: "incompris", titre: "Question vide", texte: "Écrivez votre question." })], propose());

  // « D'où vient ce chiffre ? » en première question : aucun chiffre n'a été donné, donc aucun n'est choisi au hasard.
  const seule = avant?.sujets.length ? null : relance(l.texte, ["ca"]);
  if (seule && ["pourquoi", "juger", "formule"].includes(seule.genre) && l.texte !== "ca va")
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je n'ai pas encore donné de chiffre dans cette conversation. Posez d'abord votre question, puis demandez-moi de l'expliquer.",
        }),
      ],
      propose(),
    );
  // « Lequel est le plus rentable ? » sans rien avant : rien à départager.
  if (!avant?.sujets.length && !site.plusieurs && /^(?:lequel|laquelle|qui en)(?= )/.test(l.texte))
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "De quoi parlez-vous ?",
          texte:
            "Je ne sais pas ce que vous voulez comparer. Dites-le dans la question, par exemple « quel plat rapporte le plus ? » ou « quel restaurant vend le plus ? ».",
        }),
      ],
      propose(),
    );
  const calcul = calculette(ditBrut) ?? calculer(l.texte);
  if (calcul)
    return fin(
      [bloc({ sujet: "calcul", titre: calcul.titre, texte: calcul.texte, points: calcul.detail, certitude: "sure" })],
      [],
      /^(?:Prix de vente|Marge d'un plat|Du (?:HT|TTC)|Nombre de portions)/.test(calcul.titre)
        ? {
            sujets: avant?.sujets ?? [],
            periode: avant?.periode ?? null,
            precision: avant?.precision,
            question: avant?.question,
            etablissement: avant?.etablissement ?? null,
            calcul: l.texte,
          }
        : avant,
    );
  const def =
    compte?.genre === "feries" || compte?.genre === "fermer"
      ? null
      : demandeSmic(l.texte) || heuresDuSmic(l.texte)
        ? smicDuJour(today, heuresDuSmic(l.texte))
        : (jourFerie(l.texte) ??
          vacancesScolaires(l.texte, today) ??
          temperatureConseillee(l.texte) ??
          tauxTva(l.texte) ??
          usageDemande(l.texte) ??
          definir(l.texte));
  // « Quand Kevin est en repos ? » : une personne est nommée, la règle générale ne lui répond pas.
  if (def && (!personnes?.inconnu || MATERIEL.test(personnes.inconnu))) return fin([blocDefinition(def, vue.view)], []);
  // Quelqu'un est blessé ou va mal, sans règle propre : la consigne générale, jamais un chiffre (CA15-76).
  const blessure = blessureDite(ditBrut, !!personnes?.cites.length);
  if (blessure) return fin([blocDefinition(blessure, vue.view)], []);
  if (/(?<= |^)mots? de passe(?= |$)/.test(l.texte) && !motDePasseDemande(l.texte))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: "Votre mot de passe",
          texte:
            "Vous le changez dans votre profil. Si vous l'avez oublié, touchez « Mot de passe oublié » sur la page de connexion.",
          certitude: "sure",
          liens: [{ href: "/profil", label: "Ouvrir mon profil" }],
        }),
      ],
      [],
    );
  if (motDePasseDemande(l.texte))
    return refuser(
      bloc({
        sujet: "refus",
        titre: "Mots de passe et codes",
        texte:
          "Je ne connais et ne donne aucun mot de passe ni aucun code. Chacun change le sien depuis la page de connexion, avec « Mot de passe oublié ».",
      }),
      [],
    );
  // « Combien d'heures travaille Lou par semaine ? » : ses heures, et non la durée maximale.
  const sesHeures =
    heuresDUnePersonne(l.texte) !== null && !/(?<= |^)(?:sup\w*|max\w*|legal\w*|droit|peut|doit)(?= |$)/.test(l.texte);
  const regle =
    sesHeures ||
    personnes?.inconnu ||
    demandeRepos(l.texte) ||
    demandeReposDe(l.texte) ||
    demandeAlertesPlanning(l.texte) ||
    demandeHeuresSup(
      l.texte,
      (!!personnes?.cites.length && presence.supDe(l.texte)) || lirePeriode(l.texte, today) !== null,
    )
      ? null
      : regleDuTravail(l.texte, l.devine ? 0 : l.intentions.length);
  if (regle) {
    const b = blocDefinition(regle, vue.view);
    // « Les heures sup d'Alex » : la règle est donnée, mais ce n'est pas le compte de cette personne.
    return fin(
      [
        heuresDUnePersonne(l.texte)
          ? {
              ...b,
              texte: `Je ne compte pas les heures supplémentaires d'une seule personne : elles sont dans sa fiche. Voici la règle générale. ${b.texte}`,
              certitude: "partielle",
            }
          : b,
      ],
      [],
    );
  }

  const chercher = (q: string) =>
    (vue.chercherPages?.(q) ?? []).filter((x) => !pathHidden(x.href.split("?")[0]!, vue.view)).slice(0, 5);
  // « Comment ajouter un salarié ? » : la page s'appelle Équipe.
  const pages = (q: string) => {
    const lues = chercher(q);
    return lues.length || !/^(?:salaries?|employes?|serveu\w*|cuisini\w*|collaborateurs?|personnes?)$/.test(q)
      ? lues
      : chercher("equipe");
  };
  // Mots cherchés dans les documents : lus tels qu'ils sont écrits, sans correction d'orthographe.
  const ecrit = redite ?? (rel?.genre === "autre" ? rel.question : normaliser(site.texte || brut));
  const dansDocuments = documentDemande(ecrit) !== null;
  const geste = l.ordre || (gardeSonChiffre(l.intentions) && !personnes?.cites.length) ? null : gesteDemande(ditBrut);
  const guides = async () =>
    guidesPour(
      site.texte || brut,
      (await vue.guides?.()) ?? [],
      (mot) => !!personnes?.cites.some((p) => normaliser(presence.nomDe(p)).split(" ").includes(normaliser(mot))),
    );
  if (l.ordre) {
    const objet = l.texte.slice(l.texte.indexOf(" ") + 1);
    const sujets = l.intentions.filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui");
    return fin(
      [
        bloc({
          sujet: "action",
          titre: "Je ne fais aucune action à votre place",
          texte:
            "Pour votre sécurité, je lis et je calcule, mais je ne modifie, n'envoie et ne paie rien. Vous confirmez vous-même dans la page concernée.",
          certitude: "sure",
          liens: uniques([
            ...pages(motsUtiles(objet)),
            ...sujets.map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
          ]).slice(0, 4),
        }),
      ],
      [],
    );
  }
  // « Comment exporter mes ventes ? » : aucun fichier ne se crée ici, la limite le dit plus bas.
  if ((l.ouComment || geste === "comment") && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
    const pas = geste ? await guides() : [];
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  if (l.ouComment && !dansDocuments && !/(?<= |^)exporter(?= |$)/.test(l.texte)) {
    const trouves = uniques([
      ...pages(motsUtiles(l.texte)),
      ...l.intentions
        .filter((i) => INTENTION[i].page && sujetPermis(ctx, vue.view, i) === "oui")
        .map((i) => ({ href: INTENTION[i].page!, label: INTENTION[i].label })),
    ]).slice(0, 5);
    if (trouves.length)
      return fin(
        [
          bloc({
            sujet: "page",
            titre: "C'est ici",
            texte:
              trouves.length === 1
                ? `Ouvrez « ${trouves[0]!.label} ».`
                : "Voici les pages qui en parlent, la plus proche en premier.",
            certitude: "sure",
            liens: trouves,
          }),
        ],
        [],
      );
  }

  // « C'est férié demain ? » : oui ou non, avec le nom de la fête.
  const jourDit = /(?<= |^)ferie(?= |$)/.test(l.texte) ? lirePeriode(l.texte, today, true) : null;
  if (jourDit?.nature === "jour") {
    const jour = jourDit.entiere.from;
    const nom = publicHolidays(Number(jour.slice(0, 4))).find((x) => x.date === jour)?.label;
    const dit = `le ${nomJour(jour)} ${jour.split("-").reverse().join("/")}`;
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jour férié",
          texte: nom ? `Oui, ${dit} est férié : ${nom}.` : `Non, ${dit} n'est pas férié.`,
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  if (
    compte?.genre !== "feries" &&
    (/^(?:les )?(?:jours? )?feries?(?: (?:de |en |cette )?(?:annee|20\d\d))?$/.test(l.texte) ||
      (/(?<= |^)jours? feries?(?= |$)/.test(l.texte) &&
        /^(?:(?:j ai|on a|ai je|a t on)? ?(?:droit a )?combien|quels?|liste|les|y a|prochains?|(?:c est )?quand)/.test(
          l.texte,
        )))
  ) {
    const annee = lirePeriode(l.texte, today, true) ?? null;
    const p = annee ? annee.entiere : { from: today, to: addDaysIso(today, 365) };
    const jours = [...new Set([p.from.slice(0, 4), p.to.slice(0, 4)])]
      .flatMap((a) => publicHolidays(Number(a)))
      .filter((x) => x.date >= p.from && x.date <= p.to);
    return fin(
      [
        bloc({
          sujet: "definition",
          titre: "Jours fériés",
          texte: jours.length
            ? `${!annee && /(?<= |^)prochaine?(?= |$)(?! \d)/.test(l.texte) ? `Le prochain est ${jours[0]!.date === today ? "aujourd'hui" : `le ${nomJour(jours[0]!.date)} ${jours[0]!.date.split("-").reverse().join("/")}`} : ${jours[0]!.label}. ` : ""}${pluriel(jours.length, "jour férié", "jours fériés")} ${annee ? `(${periodeTexte(p)})` : "dans les 12 mois à venir"}.`
            : `Aucun jour férié (${periodeTexte(p)}).`,
          points: jours
            .slice(0, 13)
            .map((x) => `${nomJour(x.date)} ${x.date.split("-").reverse().join("/")} : ${x.label}`),
          certitude: "sure",
          aSavoir: ["Jours fériés de métropole. L'Alsace et la Moselle en ont deux de plus."],
        }),
      ],
      [],
    );
  }
  const embauche = embaucheDemandee(ditBrut) ?? embaucheDemandee(l.texte);
  if (embauche)
    return fin(
      [await coutEmbauche(ctx, site.id ? tousSites.filter((s) => s.id === site.id) : tousSites, today, embauche)],
      [],
    );
  // Lue aussi telle qu'elle est écrite : « exporter les ventes » a pu être corrigé en « emporter ».
  const limite =
    compte || l.texte.startsWith("prevision fermeture")
      ? undefined
      : LIMITES.find((x) => x.mots.test(l.texte) || x.mots.test(normaliser(brut)));
  if (limite) {
    const lien = limite.lien && !pathHidden(limite.lien.href, vue.view) ? [limite.lien] : [];
    return refuser(bloc({ sujet: "incompris", titre: limite.titre, texte: limite.texte, liens: lien }), []);
  }
  // « Un salarié s'est coupé », « je veux donner une prime » : un geste à faire, et non un chiffre à lire.
  if (geste) {
    const pas = await guides();
    if (pas.length) return fin([blocGuide(pas, true)], []);
  }
  if (donneePersonnelle(l.texte))
    return refuser(
      bloc({
        sujet: "page",
        titre: "Coordonnées",
        texte:
          "Je n'écris pas les coordonnées ici. Celles d'une personne de l'équipe sont dans sa fiche, celles d'un fournisseur dans la sienne.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
          ...(hasPermission(ctx, "purchases.view") && !pathHidden("/fournisseurs", vue.view)
            ? [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }]
            : []),
        ],
      }),
      [],
    );
  if (
    salaireDUnePersonne(l.texte) ||
    // « Combien coûte Lou ? », puis « et Alex ? » : le même refus.
    (avant?.refus?.titre === SALAIRE_DE &&
      personnes?.cites.length &&
      /^(?:et )?(?:(?:pour|de|d|celui|celle|le|salaire|combien|a) )*[a-z]+(?: [a-z]+)?$/.test(l.texte)) ||
    // « Que me coûte Yanis cette semaine » : un prénom de l'équipe, et non un fournisseur.
    (personnes?.cites.length === 1 &&
      /^(?:combien|que) (?:(?:me |nous )?coute|(?:je |on |nous )(?:paie|paye|payons|verse)s?(?: a)?) (?!le |la |les |l )/.test(
        l.texte,
      ))
  )
    return refuser(
      bloc({
        sujet: "page",
        titre: SALAIRE_DE,
        texte:
          "Je ne donne pas la rémunération d'une seule personne : c'est une donnée personnelle. Elle est dans sa fiche, ouverte aux comptes qui en ont le droit.",
        liens: [
          ...(hasPermission(ctx, "team.view") && !pathHidden("/equipe", vue.view)
            ? [{ href: "/equipe", label: "Ouvrir l'équipe" }]
            : []),
        ],
      }),
      sujetPermis(ctx, vue.view, "personnel") === "oui" ? [INTENTION.personnel.exemples[0]!] : [],
    );
  if (
    ventesParServeur(l.texte) ||
    // « Combien Camille a vendu hier ? » : ses ventes, et non celles du restaurant.
    (personnes?.cites.length && l.intentions[0] === "ca" && /(?<= |^)(?:vend\w*|encaisse\w*)(?= |$)/.test(l.texte))
  )
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Ventes par serveur",
        texte: "ALTAIR ne sait pas qui a fait chaque vente : je ne peux pas donner de chiffre par serveur.",
      }),
      sujetPermis(ctx, vue.view, "ca") === "oui" ? [INTENTION.ca.exemples[0]!] : [],
    );
  if (/(?<= |^)pourboires?(?= |$)/.test(l.texte))
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Pourboires",
        texte: "ALTAIR ne suit pas les pourboires : je n'ai aucun chiffre à vous donner.",
      }),
      sujetPermis(ctx, vue.view, "paiements") === "oui" ? [INTENTION.paiements.exemples[0]!] : [],
    );
  const impossible = periodeImpossible(l.texte, today);
  if (impossible)
    return refuser(bloc({ sujet: "incompris", titre: "Date à vérifier", texte: impossible }), [], l.intentions);

  // Sujets, période et établissement ; « et la semaine dernière ? » reprend ce qui n'est pas redit.
  const comparee = compte
    ? { principal: sansMotsDuCalcul(l.texte, compte), contre: null }
    : separerComparaison(completerDates(l.texte));
  // « CB contre espèces en novembre » : ce ne sont pas deux périodes, et le mois vaut pour les deux.
  const deuxChoses =
    !!comparee.contre &&
    !lirePeriode(comparee.principal, today) &&
    [paiementDemande, canalDemande, serviceDemande].some((f) => f(comparee.contre!) !== null);
  let principal = deuxChoses ? completerDates(l.texte) : comparee.principal;
  let contre = deuxChoses ? null : comparee.contre;
  // Un jeudi, « hier, plus que mercredi dernier ? » : le mercredi d'avant, et non hier comparé à lui-même.
  if (contre) {
    const a = lirePeriode(principal, today),
      b = lirePeriode(contre, today);
    if (a?.nature === "jour" && b?.nature === "jour" && a.period.from === b.period.from)
      contre = addDaysIso(b.period.from, -7).split("-").reverse().join("/");
    // « Compare novembre et décembre » le 24 décembre : le mois en cours d'abord, pour le comparer sur la même durée.
    const finie = a && b && a.nature === b.nature && a.nature !== "jour" && b.enCours && a.period.to < b.period.from;
    // Le résultat d'un mois en cours attend encore des factures : là, le mois fini reste la réponse.
    const sansFactures = !l.intentions.length || ["ca", "personnel", "couverts"].includes(l.intentions[0]!);
    const mots = finie && sansFactures && seulementPeriode(contre) ? motsDePeriode(principal, today) : "";
    if (mots && principal.includes(mots)) {
      principal = principal.replace(mots, contre);
      contre = mots;
    }
  }
  const aPeriode = !!relative || lirePeriode(principal, today) !== null;
  let sujets: IntentionId[] = dansDocuments
    ? ["documents"]
    : heuresDUnePersonne(l.texte)
      ? ["personnel"]
      : (!l.intentions.length || (l.devine && l.intentions[0] === "prix_produit")) && quantiteVendue(l.texte)
        ? ["ca"]
        : l.intentions;
  // « Combien hier ? », puis « quel plat a le mieux marché ? » ou « qui travaillait ? » : le passé parle du même jour.
  const memeMoment =
    !!avant?.periode &&
    !aPeriode &&
    /(?<= |^)(?:ce jour|cette semaine|ce mois|cette annee|ce moment) la(?= |$)|^(?:et )?(?:qui (?:travaillait|etait|bossait|servait)|(?:quels?|quelles?) .*(?:a|ont|avai(?:t|ent)) (?:le |la )?(?:plus|mieux|moins)(?= |$))|^(?:et )?(?:le|la) (?:meilleure?|pire|plus \w+) (?:service|heure|produit|plat|vente|moyen de paiement)s?$|^(?:et )?(?:combien|ils|elles) .*cout/.test(
      // Une tournure relue autrement garde le moment dit par les mots écrits.
      rel ? l.texte : ditBrut,
    );
  const reprend =
    !!rel ||
    memeMoment ||
    (!!avant && (l.suite || !sujets.length) && (aPeriode || !!site.id || site.tous || sujets.length > 0));
  if (!sujets.length && reprend) sujets = avant!.sujets;
  // « Le CA de samedi et de dimanche » : une réponse pour chacune des deux périodes.
  const paire = contre || relative || /(?<= |^)entre(?= )/.test(principal) ? null : / et (.+)$/.exec(principal);
  const seconde =
    paire &&
    seulementPeriode(paire[1]!) &&
    lirePeriode(paire[1]!, today) &&
    lirePeriode(principal.slice(0, paire.index), today)
      ? paire[1]!
      : null;
  const face = contre ? lirePeriode(contre, today) : null;
  const deduite =
    !aPeriode && !reprend && face
      ? face.nature === "jour" && face.period.from === addDaysIso(today, -1)
        ? "aujourd hui"
        : (EN_FACE[face.nature] ?? null)
      : null;
  // Relue plus tard par un autre sujet, « samedi » resterait celui de la réponse d'avant, passé ou à venir.
  const dAvant =
    reprend && avant!.periode
      ? periodeEcrite(
          avant!.periode,
          lirePeriode(avant!.periode, today, INTENTION[avant!.sujets[0]!]?.sens === "futur"),
        )
      : null;
  const textePeriode = relative
    ? relative
    : aPeriode && !(redite && dAvant)
      ? seconde
        ? principal.slice(0, paire!.index)
        : principal
      : (dAvant ?? deduite);
  // « CA des desserts hier », puis « et la semaine dernière ? » : la seconde question porte toujours sur les desserts.
  const suiteAVenir = !!dAvant && (lirePeriode(dAvant, today)?.period.from ?? today) > today;
  const garde = reprend && !l.intentions.length && !precise(l.texte) ? (avant!.precision ?? null) : null;
  const choisi =
    site.id ??
    (site.tous ? null : reprend || suiteLue || (avant && !avant.sujets.length) ? avant!.etablissement : null);
  const nommes = site.plusieurs;
  const sites = nommes
    ? tousSites.filter((s) => nommes.includes(s.id))
    : choisi && tousSites.some((s) => s.id === choisi)
      ? tousSites.filter((s) => s.id === choisi)
      : tousSites;

  if (
    personnes?.inconnu &&
    (!sujets.length || sujets.some((x) => SUR_UNE_PERSONNE.has(x)) || / d essai de /.test(l.texte))
  )
    return refuser(
      bloc({
        sujet: "incompris",
        titre: "Personne introuvable",
        texte: `Je ne trouve personne du nom de « ${majuscule(personnes.inconnu)} » dans votre équipe.`,
        liens: pathHidden("/equipe", vue.view) ? [] : [{ href: "/equipe", label: "Ouvrir l'équipe" }],
      }),
      [],
    );
  if (!sujets.length && personnes?.cites.length && !pathHidden("/equipe", vue.view))
    return fin(
      [
        bloc({
          sujet: "page",
          titre: personnes.cites.map(presence.nomDe).join(", "),
          texte: personnes.cites
            .map(
              (e) =>
                `${presence.nomDe(e)} est dans votre équipe (${[e.team, ...(tousSites.length > 1 ? tousSites.filter((s) => s.id === e.establishmentId).map((s) => s.name) : [])].join(", ")}).`,
            )
            .join(" "),
          certitude: "sure",
          liens: personnes.cites
            .slice(0, 4)
            .map((e) => ({ href: `/equipe/${e.id}`, label: `Fiche de ${presence.nomDe(e)}` })),
          aSavoir: personnes.lus.map(phraseLue),
        }),
      ],
      personnes.cites.slice(0, 1).flatMap((e) => [`Planning de ${e.firstName}`, `Congés de ${e.firstName}`]),
    );
  // « Le café du port » : un établissement seul. La suite de la conversation porte sur lui.
  if (!sujets.length && site.id && !motsUtiles(sansSites(normaliser(brut), tousSites)))
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: tousSites.find((s) => s.id === site.id)!.name,
          texte: "Que voulez-vous savoir sur cet établissement ? Vos prochaines questions porteront sur lui.",
          certitude: "sure",
        }),
      ],
      propose(),
      { sujets: [], periode: null, precision: null, question: null, etablissement: site.id },
    );
  if (!sujets.length) {
    // Aucun chiffre reconnu : l'Aide a peut-être le geste. Un compte demandé (« combien… ») n'y est jamais.
    const pas =
      aPeriode || avant?.sujets.length || demandeUnCompte(ditBrut) || ditBrut.split(" ").length < 4
        ? []
        : await guides();
    if (pas.length) return fin([blocGuide(pas, false)], []);
    const trouvees = pages(motsUtiles(l.texte));
    return fin(
      [
        bloc({
          sujet: "incompris",
          titre: "Je n'ai pas compris",
          texte: aPeriode
            ? "J'ai compris la période, mais pas ce que vous voulez savoir. Précisez par exemple « le CA » ou « la masse salariale »."
            : "Je préfère le dire plutôt que d'inventer une réponse. Essayez avec d'autres mots, ou une des questions ci-dessous.",
          aSavoir: [FILET_URGENCE],
          liens: [...trouvees, ECRIRE],
        }),
      ],
      uniquesTexte([...proches(), ...propose()]).slice(0, 4),
    );
  }
  if (sujets[0] === "politesse")
    return fin(
      [
        bloc({
          sujet: "politesse",
          titre: "IA.LTAIR",
          texte: /merci|super|parfait/.test(l.texte)
            ? "Avec plaisir. Une autre question ?"
            : /^(?:au revoir|a (?:bientot|demain|plus)|bonne (?:journee|soiree|nuit)|bon service|bon courage|bonne continuation)/.test(
                  l.texte,
                )
              ? "Bon service, à bientôt."
              : "Bonjour. Que voulez-vous savoir sur votre restaurant ?",
          certitude: "sure",
        }),
      ],
      propose(),
    );
  if (sujets[0] === "capacites") return fin([capacites(ctx, vue.view)], propose());

  const lire = (texte: string | null, sujet: IntentionId): PeriodeLue | null => {
    if (!texte) return null;
    // « Combien de TVA je vais payer en janvier » : le mois qui vient, même pour un sujet qui regarde d'habitude en arrière.
    // « Combien ça coûte samedi qui vient ? », puis « et dimanche ? » : le dimanche d'après.
    // « Objectif janvier », demandé en décembre : le mois qui vient, plus proche que celui d'il y a onze mois.
    if (sujet === "objectif") {
      const vient = lirePeriode(texte, today, true);
      if (vient?.nature === "mois" && vient.entiere.from <= addDaysIso(today, 92) && !/\d{4}|dernier|passe/.test(texte))
        return vient;
    }
    // « Qui a travaillé dimanche ? » : le dimanche passé, même pour le planning.
    const futur =
      !DEJA_FAIT.test(l.texte) &&
      (INTENTION[sujet].sens === "futur" || AVENIR.test(l.texte) || (reprend && suiteAVenir));
    const lue = lirePeriode(texte, today, futur);
    // « Solde au 15 novembre » demandé en décembre : le mois passé, et non dans onze mois.
    const passee =
      lue && (sujet === "tresorerie" || INTENTION[sujet].sens === "futur") && lue.entiere.from > addDaysIso(today, 183)
        ? lirePeriode(texte, today)
        : null;
    return passee ?? (lue && deduite ? { ...lue, parDefaut: true } : lue);
  };
  // Trois mois suffisent : au-delà, les ventes ne sont pas en retard, elles ne sont plus reçues.
  const ventesAu = hasPermission(ctx, "sales.view")
    ? await lastSalesDays(
        ctx,
        sites.map((s) => s.id),
        { from: addDaysIso(today, -92), to: addDaysIso(today, -1) },
      )
    : new Map<string, string>();
  const blocs = await Promise.all(
    sujets
      .flatMap((id) => (seconde ? [textePeriode, seconde] : [textePeriode]).map((t) => [id, t] as const))
      .map(async ([id, ecritPeriode]): Promise<Bloc[]> => {
        const i = INTENTION[id];
        // Les heures se lisent avec le droit de l'équipe ; leur coût demande celui des salaires.
        const permis = sujetPermis(
          ctx,
          vue.view,
          id === "personnel" &&
            (demandeHeures(garde ? `${l.texte} ${garde}` : l.texte) ||
              demandeHeuresSup(l.texte, lire(ecritPeriode, id) !== null))
            ? "absences"
            : id,
        );
        if (permis === "module")
          return [
            bloc({
              sujet: "module",
              titre: i.label,
              texte: "Ce module n'est pas ouvert dans votre ALTAIR : je n'ai pas ces données.",
            }),
          ];
        if (permis === "droit")
          return [
            bloc({
              sujet: "refus",
              titre: i.label,
              texte: "Votre compte n'a pas accès à ces données. Demandez l'accès au propriétaire du compte ALTAIR.",
            }),
          ];
        if (!sites.length && id !== "a_faire")
          return [
            bloc({
              sujet: "erreur",
              titre: i.label,
              texte: "Aucun établissement n'est encore créé dans votre compte.",
            }),
          ];
        const periode = lire(ecritPeriode, id);
        const face = periode ? (reference(periode, contre, today) ?? unAnPlusTot(periode, contre, today)) : null;
        try {
          const demande: DemandeVue = {
            ctx,
            sites,
            ids: sites.map((s) => s.id),
            total: tousSites.length,
            today,
            now,
            texte: dansDocuments ? ecrit : garde ? `${l.texte} ${garde}` : l.texte,
            ecrit: garde ? `${ecrit} ${garde}` : ecrit,
            periode,
            // Le CA donne toujours l'écart à un an : il le lit lui-même dans la question.
            contre: periode && id === "ca" ? reference(periode, contre, today) : face,
            ventesAu,
            packs: vue.view.packs,
            view: vue.view,
            isDemo: vue.isDemo,
            ...(rang ? { classer: rang } : {}),
            ...(personnes?.lus.length ? { lus: personnes.lus } : {}),
            ...(personnes?.absents.length ? { absents: personnes.absents } : {}),
          };
          // « La masse salariale par restaurant » : une réponse pour chacun, et non le total en silence.
          const separes =
            (UN_PAR_SITE.has(id) || (id === "ca" && produitsVendus(l.texte).length > 0)) &&
            sites.length > 1 &&
            sites.length <= SITES_MAX &&
            (PAR_SITE.test(l.texte) || QUEL_SITE.test(l.texte))
              ? sites
              : null;
          const reponses = separes
            ? await Promise.all(separes.map((s) => repondreSujet(id, { ...demande, sites: [s], ids: [s.id] })))
            : [await repondreSujet(id, demande)];
          const lus =
            separes && QUEL_SITE.test(l.texte)
              ? classerSites(
                  separes.map((s) => s.name),
                  reponses,
                  l.texte,
                  TROP_BEAU,
                )
              : reponses.flat();
          if (face && !separes && !lus.some((b) => COMPARE.test([b.texte, ...(b.points ?? [])].join(" ")))) {
            // Le sujet ne se compare pas de lui-même : la même réponse sur l'autre période, plutôt qu'un oubli en silence.
            if (SUR_DEUX_PERIODES.has(id) || (id === "ca" && lus[0]?.certitude !== "absente"))
              lus.push(
                ...(await repondreSujet(id, {
                  ...demande,
                  texte: principal,
                  ecrit: principal,
                  periode: { ...face, entiere: id === "reservations" ? face.entiere : face.period, enCours: false },
                  contre: null,
                })),
              );
            else if (lus[0] && lus[0].certitude !== "absente")
              lus[0] = {
                ...lus[0],
                aSavoir: [
                  SE_COMPARENT.has(id)
                    ? "Je ne fais pas la comparaison demandée : un des deux chiffres est incomplet ou manque."
                    : "Je ne sais pas comparer cette réponse à une autre période.",
                  ...(lus[0].aSavoir ?? []),
                ],
              };
          }
          return rel ? lus.map((b) => relire(b, rel.genre)) : lus;
        } catch (e) {
          if (e instanceof PermissionDeniedError)
            return [
              bloc({
                sujet: "refus",
                titre: i.label,
                texte: "Votre compte n'a pas accès à toutes les données nécessaires.",
              }),
            ];
          if (e instanceof DomainError) return [bloc({ sujet: "erreur", titre: i.label, texte: e.message })];
          console.error("[ialtair]", id, e);
          return [
            bloc({
              sujet: "erreur",
              titre: i.label,
              texte: "Le calcul n'a pas abouti. Je ne donne pas de chiffre incertain : réessayez dans un instant.",
              liens: i.page ? [{ href: i.page, label: "Ouvrir la page" }] : [],
            }),
          ];
        }
      }),
  );
  const suites = uniquesTexte([
    ...(garde || relative ? [] : proches()).slice(0, l.incertain ? 2 : 1),
    ...sujets.flatMap((s) => SUITES[s] ?? []),
  ])
    .filter((q) => {
      const x = lireQuestion(q);
      if (x.texte === l.texte || x.intentions.some((i) => sujetPermis(ctx, vue.view, i) !== "oui")) return false;
      // « Et la semaine dernière ? » n'est pas une suite quand la réponse porte déjà sur la semaine dernière.
      const autre = x.intentions.length ? null : lirePeriode(x.texte, today);
      const lue = sujets[0] ? lire(textePeriode, sujets[0]) : null;
      return !autre || autre.entiere.from !== lue?.entiere.from || autre.entiere.to !== lue.entiere.to;
    })
    .slice(0, l.autres.length ? 4 : 3);
  const gardes = sujets.filter((s) => !SANS_SUITE.has(s));
  // « Factures de la boucherie Léa » : un fournisseur, et non la personne.
  const noms = sujets.some((x) => SUR_UNE_PERSONNE.has(x)) ? (personnes?.cites.map((e) => e.firstName) ?? []) : [];
  const lus = direRang(
    motsEcrits,
    direTendance(motsEcrits, direPaiement(motsEcrits, enBref(motsEcrits, blocs.flat()).map(sansRedite))),
  );
  return fin(signalerOublis(motsEcrits, lus, noms), suites, {
    sujets: gardes,
    periode: textePeriode && gardes[0] ? periodeEcrite(textePeriode, lire(textePeriode, gardes[0])) : textePeriode,
    // « Prix du beurre », puis « chez qui ? » : le produit reste celui de la question d'avant.
    // « Planning de Yanis », puis « et la semaine prochaine ? » : la personne aussi.
    precision: compte
      ? phraseDuCalcul(compte)
      : precise(l.texte) ||
          (!garde && classe !== null) ||
          // « Heures sup ce mois-ci », puis « et le mois dernier ? » : encore les heures sup, et non la masse salariale.
          (!garde && gardes.includes("personnel") && demandeHeuresSup(l.texte, true)) ||
          (gardes.includes("prix_produit") && !garde) ||
          (!garde && blocs.flat().some((b) => /^Horaires : /.test(b.titre)))
        ? l.texte
        : garde,
    question: redite ?? (reprend && !l.intentions.length ? (avant!.question ?? null) : l.texte),
    etablissement: sites.length === 1 && tousSites.length > 1 ? sites[0]!.id : null,
    // Le classement garde ses deux périodes : « lequel est le pire ? », puis « et le meilleur ? ».
    periodeAvant: rang
      ? avant!.periodeAvant
      : avant?.periode &&
          reprend &&
          avant.periode !== textePeriode &&
          !contre &&
          avant.sujets.some((x) => gardes.includes(x))
        ? avant.periode
        : null,
    contre: contre ?? null,
  });
}

const SALAIRE_DE = "Salaire d'une personne";

/** La même précision, donnée par la période et par le calcul, n'est dite qu'une fois. */
const sansRedite = (b: Bloc): Bloc => (b.aSavoir ? { ...b, aSavoir: uniquesTexte(b.aSavoir) } : b);

/** « Combien la brasserie a fait hier » : « hier », la plus longue suite de mots qui ne dit qu'une période. */
function motsDePeriode(texte: string, today: string): string {
  const mots = normaliser(texte).split(" ");
  for (let n = mots.length; n > 0; n--)
    for (let i = 0; i + n <= mots.length; i++) {
      const bout = mots.slice(i, i + n).join(" ");
      if (seulementPeriode(bout) && lirePeriode(bout, today)) return bout;
    }
  return "";
}
/** Période de la réponse d'avant. Un jour nommé y est remplacé par sa date. */
function periodeEcrite(texte: string, p: PeriodeLue | null): string {
  // « Hier » et « demain » restent relus à la date du jour.
  return p?.nature === "jour" && !/(?<= |^)(?:hier|aujourd|demain|veille)(?= |$)/.test(texte)
    ? p.entiere.from.split("-").reverse().join("/")
    : texte;
}

/** Période de comparaison écrite, ramenée à la même durée quand la première est en cours. */
function reference(p: PeriodeLue, contre: string | null, today: string): PeriodeLue | null {
  const r = contre ? lirePeriode(contre, today) : null;
  // « novembre par rapport à l'an dernier » : la comparaison à un an est déjà dans chaque réponse.
  if (!r || (r.nature !== p.nature && r.nature === "annee")) return null;
  // « Hier par rapport à la semaine dernière » : le même jour de la semaine, et non un jour face à sept.
  if (p.nature === "jour" && r.nature !== "jour") {
    const jour =
      r.nature === "semaine"
        ? addDaysIso(r.entiere.from, rangJour(p.period.from))
        : r.nature === "mois" && r.entiere.to === addDaysIso(monthOf(p.period.from).from, -1)
          ? addDaysIso(p.period.from, -28)
          : null;
    if (!jour || jour >= p.period.from) return null;
    const un = { from: jour, to: jour };
    return {
      ...r,
      nature: "jour",
      period: un,
      entiere: un,
      enCours: false,
      dit: `${nomJour(jour)} ${jour.split("-").reverse().join("/")}`,
    };
  }
  if (!p.enCours) return r;
  const to = addDaysIso(r.entiere.from, nbJours(p.period) - 1);
  return { ...r, period: { from: r.entiere.from, to: to < r.entiere.to ? to : r.entiere.to } };
}

/** Sujets qui disent eux-mêmes l'écart demandé, quand les deux chiffres sont complets. */
const SE_COMPARENT = new Set<IntentionId>(["matiere", "resultat", "marge", "charges", "couverts"]);
/** Sujets sans écart calculé : une comparaison demandée donne une réponse pour chaque période. */
const SUR_DEUX_PERIODES = new Set<IntentionId>([
  "achats",
  "tva",
  "prime_cost",
  "retards",
  "absences",
  "personnel",
  "meilleures_ventes",
  "ventes_detail",
  "paiements",
  "reservations",
]);
const COMPARE = /(?:par rapport|, contre) /;
/** « Masse salariale d'octobre par rapport à l'an dernier » : octobre un an plus tôt, et non le mois d'avant. */
function unAnPlusTot(p: PeriodeLue, contre: string | null, today: string): PeriodeLue | null {
  if (!contre || p.period.from > today) return null;
  const r = lirePeriode(contre, today);
  if (r?.nature !== "annee" || r.entiere.from.slice(0, 4) !== String(Number(p.period.from.slice(0, 4)) - 1))
    return null;
  const { an, anDit } = comparaisons(p);
  return { ...p, period: an, entiere: an, enCours: false, arret: 0, dit: avecDates(minuscule(anDit), an) };
}

/** Mots qui portent le sens d'une recherche de page : « comment ajouter un salarié » cherche « salarie ». */
const VIDES = new Set(
  "brancher installer configurer parametrer activer desactiver enlever retirer remplir inscrire lancer ou est sont se trouve trouvent trouver je tu on nous vous puis peut peux voir comment faire pour ajouter creer modifier supprimer supprime changer imprimer envoyer envoie saisir importer relier connecter commander exporter telecharger inviter valider enregistrer declarer publier repondre ouvre ouvrir affiche montre va sur aller a dans cherche recherche moi me le la les l un une des du de d mon ma mes mon au aux page pages cette ce ces svp stp merci en et est que qui quoi avec".split(
    " ",
  ),
);
export const motsUtiles = (texte: string) =>
  texte
    .split(" ")
    .filter((w) => w.length > 1 && !VIDES.has(w) && !/^\d/.test(w))
    .join(" ");
const uniques = (xs: Lien[]) => [...new Map(xs.map((x) => [x.href.split("?")[0], x])).values()];
const uniquesTexte = (xs: string[]) => [...new Set(xs)];

/* ───────── Historique ───────── */

const verifier = (ctx: AccessContext) => {
  if (!peutDemander(ctx)) throw new PermissionDeniedError("ai.use");
};
const aMoi = (ctx: AccessContext) => and(eq(C.organizationId, ctx.organizationId), eq(C.userId, ctx.userId));

/**
 * Pendant une assistance, l'équipe ALTAIR ne lit que les conversations ouvertes en assistance : celles de la personne
 * restent privées, comme une conversation que la personne a reprise ensuite (C13-044).
 */
const ASSISTANCE = "assistance";
const lisibles = (ctx: AccessContext, dbx: DB) =>
  inAssistance()
    ? and(
        aMoi(ctx),
        notExists(
          dbx
            .select({ un: sql`1` })
            .from(M)
            .where(
              and(
                eq(M.conversationId, C.id),
                eq(M.role, "assistant"),
                sql`NOT coalesce(${M.tools} @> ${JSON.stringify([{ name: ASSISTANCE }])}::jsonb, false)`,
              ),
            ),
        ),
      )
    : aMoi(ctx);

async function maConversation(ctx: AccessContext, id: string, dbx: DB) {
  try {
    const [c] = await dbx
      .select()
      .from(C)
      .where(and(lisibles(ctx, dbx), eq(C.id, id)));
    if (c) return c;
  } catch (e) {
    if (!isMalformedId(e)) throw e;
  }
  throw new NotFoundError("Conversation introuvable.");
}

/**
 * Droits qui changent le contenu d'une réponse au-delà de ceux de son sujet : motif d'une absence (donnée de santé), solde de
 * banque d'un compte rendu, sujets réunis dans « ce que je dois faire ». Enregistrés avec la réponse (C13-092).
 */
const DROITS_LUS: readonly Permission[] = [
  ...new Set<Permission>([...INTENTIONS.flatMap((i) => i.droits), "team.sensitive", "documents.view"]),
];
const droitsDe = (ctx: AccessContext) => DROITS_LUS.filter((p) => hasPermission(ctx, p));
/** Réponses d'avant la v0.1383, sans leurs droits : ces sujets pouvaient montrer plus que le droit de leur page. */
const SUJETS_MELES = new Set<IntentionId>(["a_faire", "absences"]);

/** Droits retirés ou établissement fermé depuis la réponse : le bloc enregistré n'est plus montré. */
function relireAvecDroits(ctx: AccessContext, view: ModuleView, r: Reponse, outils: unknown): Reponse {
  const hors = sitesDe(outils).some((id) => !canAccessEstablishment(ctx, id));
  const droits = listeDe(outils, "droits");
  const perdu = droits?.some((p) => !hasPermission(ctx, p as Permission)) ?? false;
  const masque = (id: IntentionId) =>
    sujetPermis(ctx, view, id) !== "oui" ||
    ((hors || perdu) && (INTENTION[id].droits.length > 0 || id === "a_faire")) ||
    (!droits && SUJETS_MELES.has(id) && droitsDe(ctx).length < DROITS_LUS.length);
  return {
    ...r,
    blocs: r.blocs.map((b) =>
      connu(INTENTION, b.sujet) && masque(b.sujet)
        ? bloc({
            sujet: "refus",
            titre: b.titre,
            texte: "Vos accès ont changé depuis cette réponse : elle est masquée. Posez de nouveau la question.",
          })
        : b,
    ),
  };
}
/** Liste enregistrée avec la réponse (« sites », « droits ») ; `null` si elle n'y est pas. */
const listeDe = (outils: unknown, nom: string): string[] | null => {
  const o = Array.isArray(outils)
    ? (outils as { name?: string; input?: unknown }[]).find((x) => x?.name === nom)
    : null;
  return Array.isArray(o?.input) ? (o.input as unknown[]).filter((x): x is string => typeof x === "string") : null;
};
const sitesDe = (outils: unknown) => listeDe(outils, "sites") ?? [];

export interface MessageLu {
  id: string;
  auteur: "personne" | "ialtair";
  texte: string;
  reponse: Reponse | null;
  le: Date;
}

/** Pose une question et enregistre l'échange dans la conversation de la personne. */
export async function demander(
  ctx: AccessContext,
  input: { question: string; conversationId?: string | null },
  vue: Vue,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ conversationId: string }> {
  verifier(ctx);
  const question = input.question.replace(/\s+/g, " ").trim();
  if (question.length < 2) throw new IaltairError("Écrivez votre question.");
  if (question.length > QUESTION_MAX)
    throw new IaltairError(`Question trop longue : ${QUESTION_MAX} caractères au plus.`);
  const conv = input.conversationId ? await maConversation(ctx, input.conversationId, dbx) : null;

  const depuis = (ms: number) => new Date(now.getTime() - ms);
  const [n] = await dbx
    .select({
      minute: sql<number>`count(*) FILTER (WHERE ${M.createdAt} > ${depuis(60_000).toISOString()}::timestamptz)::int`,
      jour: sql<number>`count(*)::int`,
    })
    .from(M)
    .innerJoin(C, eq(C.id, M.conversationId))
    .where(and(aMoi(ctx), eq(M.role, "user"), gte(M.createdAt, depuis(86_400_000))));
  if ((n?.minute ?? 0) >= PAR_MINUTE) throw new IaltairError("Beaucoup de questions d'un coup : attendez une minute.");
  if ((n?.jour ?? 0) >= PAR_JOUR) throw new IaltairError(`${PAR_JOUR} questions par jour au plus : réessayez demain.`);

  const [dernier] = conv
    ? await dbx
        .select({ tools: M.tools })
        .from(M)
        .where(and(eq(M.conversationId, conv.id), eq(M.role, "assistant")))
        .orderBy(desc(M.createdAt))
        .limit(1)
    : [];
  const avant = dernier ? (relireReponse(dernier.tools)?.contexte ?? null) : null;
  const reponse = await repondre(ctx, question, vue, avant, now);
  const sites = (await listEstablishments(ctx, dbx)).map((r) => r.e.id);

  return dbx.transaction(async (tx) => {
    const id =
      conv?.id ??
      (
        await tx
          .insert(C)
          .values({ organizationId: ctx.organizationId, userId: ctx.userId, title: question.slice(0, 80) })
          .returning({ id: C.id })
      )[0]!.id;
    const commun = { organizationId: ctx.organizationId, conversationId: id };
    const t = new Date();
    await tx.insert(M).values([
      { ...commun, role: "user", content: question, createdAt: t },
      {
        ...commun,
        role: "assistant",
        content: enTexte(reponse),
        tools: [
          { name: "ialtair", input: reponse },
          { name: "sites", input: reponse.contexte?.etablissement ? [reponse.contexte.etablissement] : sites },
          { name: "droits", input: droitsDe(ctx) },
          ...(inAssistance() ? [{ name: ASSISTANCE, input: true }] : []),
        ],
        model: MODELE,
        // La réponse suit toujours sa question, même enregistrées dans la même milliseconde.
        createdAt: new Date(t.getTime() + 1),
      },
    ]);
    if (conv)
      await tx
        .update(C)
        .set({ updatedAt: t })
        .where(and(aMoi(ctx), eq(C.id, id)));
    // Ménage : ses conversations sans question depuis un an, au fil de l'eau (aucune tâche de fond).
    else await tx.delete(C).where(and(aMoi(ctx), lt(C.updatedAt, depuis(CONVERSATION_DAYS * 86_400_000))));
    return { conversationId: id };
  });
}

const parRegles = (dbx: DB) =>
  exists(
    dbx
      .select({ un: sql`1` })
      .from(M)
      .where(and(eq(M.conversationId, C.id), eq(M.model, MODELE))),
  );

/** Conversations de la personne, la plus récente d'abord (celles de l'ancien assistant à clé ne sont pas reprises). */
export async function listerConversations(ctx: AccessContext, limite = 30, dbx: DB = defaultDb) {
  verifier(ctx);
  return dbx
    .select({ id: C.id, titre: C.title, le: C.updatedAt })
    .from(C)
    .where(and(lisibles(ctx, dbx), parRegles(dbx)))
    .orderBy(desc(C.updatedAt))
    .limit(limite);
}

/** Les 40 derniers échanges d'une conversation. */
export async function lireConversation(
  ctx: AccessContext,
  id: string,
  view: ModuleView,
  dbx: DB = defaultDb,
): Promise<{ id: string; titre: string; messages: MessageLu[] }> {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  const derniers = dbx
    .select({ id: M.id })
    .from(M)
    .where(eq(M.conversationId, c.id))
    .orderBy(desc(M.createdAt))
    .limit(80);
  const rows = await dbx.select().from(M).where(inArray(M.id, derniers)).orderBy(asc(M.createdAt));
  return {
    id: c.id,
    titre: c.title,
    messages: rows.map((m) => {
      const r = m.role === "assistant" ? relireReponse(m.tools) : null;
      return {
        id: m.id,
        auteur: m.role === "user" ? "personne" : "ialtair",
        texte: m.role === "user" ? m.content : "",
        reponse: r ? relireAvecDroits(ctx, view, r, m.tools) : null,
        le: m.createdAt,
      };
    }),
  };
}

/**
 * Ses conversations, pour la copie de ses données (Mon compte). Ses questions lui appartiennent ; les réponses sont les chiffres du
 * restaurant : elles sont relues avec ses accès d'aujourd'hui, comme à l'écran, et rien n'en sort une fois l'accès retiré (C13-155).
 */
export async function copieConversations(userId: string, limite: number, dbx: DB = defaultDb) {
  const O = schema.organizations;
  const rows = await dbx
    .select({
      org: C.organizationId,
      packs: O.modulePacks,
      titre: C.title,
      debut: C.createdAt,
      role: M.role,
      texte: M.content,
      outils: M.tools,
      le: M.createdAt,
    })
    .from(C)
    .innerJoin(O, eq(O.id, C.organizationId))
    .leftJoin(M, eq(M.conversationId, C.id))
    .where(eq(C.userId, userId))
    .orderBy(desc(C.updatedAt), asc(M.createdAt), desc(M.role))
    .limit(limite);
  const acces = new Map<string, AccessContext | null>();
  for (const { org } of rows) if (!acces.has(org)) acces.set(org, await loadAccessContext(userId, org, dbx));
  return rows.map((x) => {
    const ligne = { titre: x.titre, le: x.le ?? x.debut };
    if (x.role === null) return { ...ligne, texte: null };
    if (x.role === "user") return { ...ligne, texte: `Vous : ${x.texte}` };
    const ctx = acces.get(x.org);
    const r = ctx && peutDemander(ctx) ? relireReponse(x.outils) : null;
    const lue = ctx && r ? enTexte(relireAvecDroits(ctx, viewOf({ modulePacks: x.packs }), r, x.outils)) : MASQUEE;
    return { ...ligne, texte: `IA.LTAIR : ${lue}` };
  });
}
const MASQUEE = "Réponse masquée : votre accès à ces chiffres est fermé.";

export async function supprimerConversation(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  verifier(ctx);
  const c = await maConversation(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(C).where(and(aMoi(ctx), eq(C.id, c.id)));
    // Le journal garde le geste, jamais le contenu des questions.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: AI_DELETE_ACTION,
      entityType: "ai_conversation",
      entityId: c.id,
    });
  });
}
