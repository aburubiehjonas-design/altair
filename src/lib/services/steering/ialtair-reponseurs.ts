import { hasPermission } from "@/lib/auth/permissions";
import { type IntentionId, demandePluieEtVentes } from "@/lib/ialtair/intentions";
import { seulementPeriode } from "@/lib/ialtair/periode";
import {
  nomDeProduit,
  demandeProductivite,
  demandeCoutHoraire,
  demandeCoutMoyen,
  demandeHeuresSup,
  demandeHeures,
  platDemande,
  conditionFournisseur,
  demandeTvaAchats,
  demandeBudgetAchats,
  demandeListeFournisseurs,
  demandeFactures,
  demandeBaisses,
  demandePertes,
  demandeDlc,
  demandePrixCarte,
  demandeCoutRecette,
  demandeAlertesPlanning,
  demandeDeparts,
  demandeRemplacant,
  demandeFinContrat,
  demandeAnciennete,
  demandeNouveaux,
  demandePlanningFait,
  demandeSignatures,
  demandeRepos,
  demandeEffectif,
  demandeReposDe,
  demandeCongesPris,
  demandeSoldeConges,
  demandePointageDe,
  demandePointages,
  demandeControleOfficiel,
  demandeRappels,
  demandeHuile,
  demandeNettoyage,
  demandeTemperatures,
  demandeContratDe,
  demandeEcheancesRh,
} from "@/lib/ialtair/precision";
import { type Bloc } from "@/lib/ialtair/reponse";
import * as finance from "@/lib/services/steering/ialtair-finance";
import { ventesDe } from "@/lib/services/steering/ialtair-precision";
import * as terrain from "@/lib/services/steering/ialtair-terrain";
import * as terrainStock from "@/lib/services/steering/ialtair-terrain-stock";
import * as terrainAchats from "@/lib/services/steering/ialtair-terrain-achats";
import * as terrainEquipe from "@/lib/services/steering/ialtair-terrain-equipe";
import * as terrainHaccp from "@/lib/services/steering/ialtair-terrain-haccp";
import * as terrainAvis from "@/lib/services/steering/ialtair-terrain-avis";
import * as achats from "@/lib/services/steering/ialtair-achats";
import * as rh from "@/lib/services/steering/ialtair-rh";
import { caisse } from "@/lib/services/steering/ialtair-caisse";
import * as liaisons from "@/lib/services/steering/ialtair-liaisons";
import * as hygiene from "@/lib/services/steering/ialtair-hygiene";
import * as dehors from "@/lib/services/steering/ialtair-dehors";
import * as suivi from "@/lib/services/steering/ialtair-suivi";
import * as presenceReservations from "@/lib/services/steering/ialtair-presence-reservations";
import * as presence from "@/lib/services/steering/ialtair-presence";
import * as presenceCommun from "@/lib/services/steering/ialtair-presence-commun";
import * as presencePointages from "@/lib/services/steering/ialtair-presence-pointages";
import * as presenceRepos from "@/lib/services/steering/ialtair-presence-repos";
import * as personne from "@/lib/services/steering/ialtair-personne";
import * as projets from "@/lib/services/steering/ialtair-projets";
import {
  type DemandeVue,
  sujetOuvert,
  anomalies,
  rentabilite,
  compteRendu,
} from "@/lib/services/steering/ialtair-synthese";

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
export const REPONSEURS: Partial<Record<IntentionId, (d: DemandeVue) => Promise<Bloc | Bloc[]>>> = {
  ca: finance.ca,
  // « Combien de personnes demain midi ? » : les tables réservées, et non des ventes qui n'existent pas encore.
  couverts: (d) =>
    d.periode &&
    (d.periode.period.from > d.today ||
      (d.periode.period.from === d.today && /(?<= |^)combien de tables?(?= |$)/.test(d.texte)))
      ? sujetOuvert(d, "reservations")
        ? presenceReservations.reservations(d)
        : finance.prevision(d)
      : finance.couverts(d),
  // « Ma pire journée de novembre, il s'est passé quoi ? » : son compte rendu, pour qui a le droit de le lire.
  ventes_detail: (d) =>
    /^compte rendu de ma (?:pire|meilleure) journee(?= |$)/.test(d.texte) && sujetOuvert(d, "compte_rendu")
      ? compteRendu(d)
      : finance.ventesDetail(d),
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
          : demandeHeuresSup(d.texte, d.periode !== null || presenceCommun.supDe(d.texte))
            ? presence.heuresSup(d)
            : demandeHeures(d.texte)
              ? presence.heuresTravail(d)
              : finance.personnel(d),
  matiere: finance.matiere,
  prime_cost: finance.primeCost,
  // « Marge sur le café gourmand » : la fiche du plat, et non la marge de tout le restaurant.
  marge: (d) => (platDemande(d.texte) && sujetOuvert(d, "plats") ? terrainStock.plats(d) : finance.marge(d)),
  resultat: async (d) => (await finance.resultatAVenir(d)) ?? finance.resultat(d),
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
              : terrainAchats.achats(d),
  hausses: (d) =>
    demandeBaisses(d.texte) && !terrainAchats.produitEnHausse(d.texte) ? achats.baisses(d) : terrainAchats.hausses(d),
  // « Combien rapporte le café ? », « le café hier » : la carte, et non un prix d'achat.
  prix_produit: (d) => {
    if (platDemande(d.texte) && sujetOuvert(d, "plats")) return terrainStock.plats(d);
    const vendu = d.periode && !terrainAchats.produitDemande(d.texte) ? venduSeul(d.texte) : null;
    return vendu && sujetOuvert(d, "ca") ? ventesDe(d, vendu, "article") : terrainAchats.prixProduits(d);
  },
  livraisons: terrainAchats.livraisons,
  avoirs: terrainAchats.avoirs,
  stock: (d) =>
    demandePertes(d.texte) ? achats.pertes(d) : demandeDlc(d.texte) ? achats.datesLimites(d) : terrainStock.stock(d),
  allergenes: achats.allergenes,
  plats: (d) =>
    demandePrixCarte(d.texte)
      ? achats.prixCarte(d)
      : demandeCoutRecette(d.texte)
        ? achats.coutRecette(d)
        : terrainStock.plats(d),
  equipe_jour: async (d) =>
    (await rh.parPoste(d)) ??
    (/(?<= |^)ecart au contrat(?= |$)/.test(d.texte)
      ? personne.heuresPrevuesEtContrat(d)
      : demandeAlertesPlanning(d.texte)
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
                  ? presencePointages.planningFait(d)
                  : demandeSignatures(d.texte)
                    ? presencePointages.signaturesPlanning(d)
                    : demandeRepos(d.texte)
                      ? presenceRepos.repos(d)
                      : demandeEffectif(d.texte)
                        ? rh.effectif(d)
                        : ((await presenceRepos.horairesDe(d)) ?? terrainEquipe.equipeJour(d))),
  absences: async (d) =>
    (demandeReposDe(d.texte) ? await personne.reposDe(d) : null) ??
    (demandeCongesPris(d.texte) ? await rh.congesPris(d) : null) ??
    (demandeRepos(d.texte)
      ? presenceRepos.repos(d)
      : demandeSoldeConges(d.texte)
        ? rh.soldeConges(d)
        : terrainEquipe.absences(d)),
  retards: async (d) =>
    (demandePointageDe(d.texte) ? await personne.pointagesDe(d) : null) ??
    (demandePointages(d.texte) ? presencePointages.pointagesManquants(d) : presencePointages.retards(d)),
  pannes: suivi.pannes,
  clients: suivi.clients,
  reservations: presenceReservations.reservations,
  planning_propose: terrainEquipe.planningPropose,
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
                : terrainHaccp.haccp(d),
  caisse,
  connexions: liaisons.connexions,
  acomptes: liaisons.acomptes,
  meteo: (d) => (demandePluieEtVentes(d.texte) && sujetOuvert(d, "ca") ? dehors.pluieEtVentes(d) : dehors.meteo(d)),
  quartier: dehors.quartier,
  echeances: dehors.echeances,
  avis: terrainAvis.avis,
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
export const SUITES: Partial<Record<IntentionId, readonly string[]>> = {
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
