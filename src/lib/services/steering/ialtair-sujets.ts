import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { casDuProduit, joursDuProduit, servicesDesJours } from "@/lib/ialtair/services-des-jours";
import { type IntentionId, INTENTION } from "@/lib/ialtair/intentions";
import { nbJours, nomJour } from "@/lib/ialtair/periode";
import { achatDemande, stockDemande, chezQui } from "@/lib/ialtair/filtres";
import {
  enSemaine,
  jourNonSepare,
  serviceDemande,
  moisAClasser,
  produitsQuiBougentDans,
  priseDemandee,
  simulationDemandee,
  produitsVendus,
  lieuDemande,
  limiteIgnoree,
  prixDeVenteDemande,
  prixMoyenDemande,
  prixDeRevientDemande,
  documentDemande,
  nonPrisEnCompte,
  nonCompris,
  canalDemande,
  joursHabituels,
  avisDemandes,
  motifAbsence,
  conditionFournisseur,
  compteDeCaisse,
  demandeProductivite,
  motDansAvis,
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
} from "@/lib/ialtair/precision";
import { type Bloc } from "@/lib/ialtair/reponse";
import * as finance from "@/lib/services/steering/ialtair-finance";
import {
  ventesDe,
  ventesDuService,
  prixDeVente,
  prixMoyen,
  prixChange,
  documentsQuiParlent,
} from "@/lib/services/steering/ialtair-precision";
import * as terrainStock from "@/lib/services/steering/ialtair-terrain-stock";
import { produitCesJours, produitCompare, ventesDesServices } from "@/lib/services/steering/ialtair-services-jours";
import { moisClasses } from "@/lib/services/steering/ialtair-mois";
import * as calculs from "@/lib/services/steering/ialtair-calculs";
import * as achats from "@/lib/services/steering/ialtair-achats";
import { produitsQuiBougent, tauxDePrise } from "@/lib/services/steering/ialtair-produits";
import * as projets from "@/lib/services/steering/ialtair-projets";
import { type DemandeVue, sujetOuvert } from "@/lib/services/steering/ialtair-synthese";
import { connu } from "@/lib/format/dictionnaire";
import { compteDe } from "@/lib/services/steering/ialtair-base";
import { REPONSEURS } from "@/lib/services/steering/ialtair-reponseurs";

/** Une question de ventes qui précise un produit, un endroit ou un service ne reçoit pas le total à la place. */
export const VENTES_FILTRABLES = new Set<IntentionId>(["ca", "meilleures_ventes", "ventes_detail"]);
export async function repondreSujet(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  const blocs = (await repondreSujetBrut(id, d)).map((b, i) => (i ? b : endroitDit(id, d.texte, b)));
  // « Le résultat du samedi en novembre » : la réponse porte sur tout le mois, elle le dit.
  const jour = d.periode && nbJours(d.periode.entiere) > 7 && TOUT_LE_MOIS.has(id) ? jourNonSepare(d.texte) : null;
  // « Quel dessert se vend le mieux le soir » : les ventes d'un produit ne sont pas séparées par service.
  // « Couverts le midi en semaine » : le service est compté tous les jours, week-end compris.
  if (
    blocs[0] &&
    blocs[0].certitude !== "absente" &&
    serviceDemande(d.texte) &&
    enSemaine(d.texte) &&
    !blocs[0].titre.includes("lundi au vendredi")
  )
    return blocs.map((b, i) => (i ? b : sansPrecision(b, ["en semaine"])));
  const service = blocs[0]?.titre.startsWith("Ventes : ") ? serviceDemande(d.texte) : null;
  if (service && !blocs[0]!.texte.toLowerCase().includes(service))
    return blocs.map((b, i) => (i ? b : sansPrecision(b, [service])));
  // « Combien de couverts prévoir vendredi soir ? » : ce que font d'habitude ces jours-là, en plus des réservations.
  const aVenir = blocs[0]?.sujet;
  const jourAVenir =
    d.periode && d.periode.entiere.from === d.periode.entiere.to && d.periode.entiere.from >= d.today
      ? d.periode.entiere.from
      : null;
  if (
    (aVenir === "reservations" || aVenir === "prevision_ca") &&
    jourAVenir &&
    DU_MONDE.test(d.texte) &&
    !/(?<= |^)(?:reserv|resa|table)/.test(d.texte) &&
    sujetOuvert(d, "couverts")
  ) {
    const moment = serviceDemande(d.texte);
    const habitude = await repondreSujetBrut("couverts", {
      ...d,
      texte: `combien de couverts en moyenne le ${nomJour(jourAVenir)}${moment ? ` ${moment}` : ""}`,
      periode: null,
      contre: null,
    });
    const b = habitude[0];
    if (b && b.certitude !== "absente") {
      const dit: Bloc = {
        ...b,
        titre: "Couverts d'habitude",
        certitude: "partielle",
        aSavoir: [
          ...(b.aSavoir ?? []),
          "C'est une habitude, pas une prévision : une fête ou un événement change tout.",
        ],
      };
      return aVenir === "reservations" ? [...blocs, dit] : [dit, ...blocs];
    }
  }
  // « Est-ce que je peux embaucher ? » : la réponse dit ce qui manque, au lieu de laisser deviner (CA15-36).
  if (id === "personnel" && /(?<= |^)(?:embaucher|recruter)(?= |$)/.test(d.texte) && blocs[0]) {
    const metier =
      /(?<= )(serveu\w+|cuisini\w+|commis|plongeu\w+|barman|barmaid|runner|manager|chef|second)(?= |$)/.exec(
        d.texte,
      )?.[1];
    return blocs.map((b, i) =>
      i
        ? b
        : {
            ...b,
            texte: `Je ne peux pas dire oui ou non sans le salaire ${metier ? `de ce poste (${metier}) ` : ""}: demandez « Combien de ventes pour payer un salarié à 2 000 € ? ». ${b.texte}`,
          },
    );
  }
  return jour && blocs[0] && !JSON.stringify(blocs[0]).toLowerCase().includes(jour.replace(" ", "-"))
    ? blocs.map((b, i) => (i ? b : sansPrecision(b, [jour])))
    : blocs;
}
/** Ce que la réponse ne sépare pas du total, et doit dire. */
const nonIsoles = (texte: string, sujet: IntentionId) =>
  nonPrisEnCompte(texte, sujet).filter(
    (m) =>
      // « Frais bancaires » : la réponse donne déjà cette charge à part, sous ce nom (C19-165).
      (sujet !== "charges" || !finance.chargeDite(m)?.[1].test(m)) &&
      // « Combien de bénéfice cette année ? » : c'est le résultat lui-même, et non une part à isoler (C15-1506).
      !(sujet === "resultat" && /^(?:benefices?|benef|profits?|gains?|pertes?)$/.test(m)),
  );
/** « CA par mois en livraison », « ventes par semaine au bar » : un tableau de tout le restaurant le dit (C19-440). */
function endroitDit(id: IntentionId, texte: string, b: Bloc): Bloc {
  if (id !== "ca" && id !== "couverts" && id !== "ventes_detail") return b;
  const reponse = `${b.titre} ${b.texte}`.toLowerCase();
  const tus = [lieuDemande(texte), canalDemande(texte)?.dit ?? null].filter(
    (x): x is string => x !== null && !reponse.includes(x),
  );
  return tus.length ? sansPrecision(b, tus) : b;
}
/** « Le vendredi soir en novembre », « le midi en semaine » : ce service, ces jours-là seulement ; null si ce n'est pas la question. */
async function servicesDits(
  id: IntentionId,
  d: DemandeVue,
  compte: ReturnType<typeof compteDe>,
): Promise<Bloc[] | null> {
  const sujetDuService = id === "ventes_detail" ? "ca" : id;
  if ((sujetDuService === "ca" || sujetDuService === "couverts") && !lieuDemande(d.texte)) {
    const q =
      (compte && compte.genre !== "ticket_service") || produitsVendus(d.texte).length
        ? null
        : servicesDesJours(d.texte, !!d.periode && nbJours(d.periode.entiere) > 7);
    const deux = q && q.jours.length * q.services.length > 1;
    if (q && (id !== "ventes_detail" || deux || !/quel|heure|jour|meilleur|pire|mieux/.test(d.texte))) {
      const b = await ventesDesServices(d, q, sujetDuService);
      const ignores = nonPrisEnCompte(d.texte, id).filter((m) => !DIT_LE_SERVICE.test(m)),
        endroit = ENDROIT.exec(d.texte)?.[0],
        inconnus = nonCompris(d.texte, id, !!d.periode);
      if (ignores.length || endroit) return [sansPrecision(b, ignores.length ? ignores : [endroit!])];
      return [inconnus.length ? motsInconnus(b, inconnus) : b];
    }
  }
  return null;
}

async function ventesDesProduits(
  d: DemandeVue,
  produits: string[],
  lieu: string | null,
  service: ReturnType<typeof serviceDemande>,
): Promise<Bloc[]> {
  // « Combien de cafés en semaine ? », « le vin du vendredi soir en novembre » : ces jours-là seulement.
  const longue = !!d.periode && nbJours(d.periode.entiere) > 7;
  // « Plus de café le midi ou le soir ? », « plus de formules le mardi ou le jeudi ? » : les deux, comparés.
  const cas = lieu ? [] : casDuProduit(d.texte, longue, !d.periode);
  const compares = cas.length > 1 ? await Promise.all(produits.map((x) => produitCompare(d, x, cas))) : null;
  if (compares?.every((b) => b !== null)) return compares.filter((b) => b !== null);
  // « Combien de vins hier soir ? » : ce soir-là, et non la journée.
  const ceService = /quel|meilleur|pire|(?:le|les) (?:plus|moins)/.test(d.texte) ? null : serviceDemande(d.texte);
  const seul = ceService && !cas.length && (!d.periode || nbJours(d.periode.entiere) === 1);
  const q = lieu ? null : (joursDuProduit(d.texte, longue) ?? (seul ? { service: ceService, jours: null } : null));
  const cesJours = q && (await Promise.all(produits.map((x) => produitCesJours(d, x, q))));
  if (cesJours?.every((b) => b !== null)) return cesJours.filter((b) => b !== null);
  const blocs = await Promise.all(produits.map((x) => ventesDe(d, x, x === lieu ? "endroit" : "article")));
  return service ? blocs.map((b) => sansPrecision(b, [service])) : blocs;
}

/** Ventes d'un produit, d'un endroit ou d'un service ; null quand la question porte sur le total. */
async function ventesFiltrees(id: IntentionId, d: DemandeVue): Promise<Bloc[] | null> {
  const produits = produitsVendus(d.texte),
    lieu = lieuDemande(d.texte),
    service =
      id === "ca" || (id === "ventes_detail" && !/quel|heure|jour|meilleur|pire|mieux/.test(d.texte))
        ? serviceDemande(d.texte)
        : null;
  if (produits.length) return ventesDesProduits(d, produits, lieu, service);
  if (lieu) return [await ventesDe(d, lieu, "endroit")];
  if (service) {
    const b = await ventesDuService(d, service),
      borne = limiteIgnoree(d.texte, "ca");
    return [borne ? motsInconnus(b, [borne]) : b];
  }
  return null;
}

async function prixDuProduit(d: DemandeVue): Promise<Bloc[] | null> {
  const vente = prixDeVenteDemande(d.texte);
  if (vente && sujetOuvert(d, "ca")) return [await prixDeVente(d, vente)];
  const revient = prixDeRevientDemande(d.texte);
  if (revient && sujetOuvert(d, "plats")) return [await terrainStock.plats({ ...d, texte: `marge sur le ${revient}` })];
  if (/(?<= |^)prix de revient$/.test(d.texte) && sujetOuvert(d, "plats")) return [await achats.coutRecette(d)];
  return null;
}

/** Réponse du sujet, qui dit ce qu'elle n'a pas su isoler ou comprendre. */
async function reponseEntiere(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  const r = await REPONSEURS[id]!(d);
  const blocs = Array.isArray(r) ? r : [r];
  // La réponse peut venir d'un autre sujet (« combien de personnes demain midi » : les réservations, lues par service).
  const dit = blocs[0]?.sujet;
  const ignores = nonIsoles(d.texte, dit && connu(INTENTION, dit) ? dit : id);
  if (ignores.length) return blocs.map((b, i) => (i ? b : sansPrecision(b, ignores)));
  // Les factures appliquent la leur.
  const limite =
    blocs[0]?.titre === "Factures d'achat" ? null : limiteIgnoree(d.texte, dit && connu(INTENTION, dit) ? dit : id);
  if (limite) return blocs.map((b, i) => (i ? b : motsInconnus(b, [limite])));
  const inconnus = nonCompris(d.texte, dit && connu(INTENTION, dit) ? dit : id, !!d.periode);
  return inconnus.length ? blocs.map((b, i) => (i ? b : motsInconnus(b, inconnus))) : blocs;
}
async function repondreSujetBrut(id: IntentionId, d: DemandeVue): Promise<Bloc[]> {
  const mois = moisAClasser(d.texte);
  if (mois?.sujet === id) {
    const b = await moisClasses(d, mois);
    // « … en moyenne par semaine en terrasse » : le tableau compte tout, et le dit (C19-435).
    const ignores = nonIsoles(d.texte, id);
    return [ignores.length ? sansPrecision(b, ignores) : b];
  }
  const bougent = id === "meilleures_ventes" ? produitsQuiBougentDans(d.texte) : null;
  if (bougent) return [await produitsQuiBougent(d, bougent)];
  const prise = id === "meilleures_ventes" ? priseDemandee(d.texte) : null;
  if (prise) return [await tauxDePrise(d, prise)];
  const compte = compteDe(d.texte, d.today, d.periode);
  const services = await servicesDits(id, d, compte);
  if (services) return services;
  if (compte && calculs.sujetDuCalcul(compte) === id) return [await calculs.calculer(d, compte)];
  const simulation = id === "ca" || id === "couverts" || id === "resultat" ? simulationDemandee(d.texte) : null;
  if (simulation?.genre === "prix_plat") return [await prixChange(d, simulation)];
  if (simulation && (id !== "resultat" || simulation.genre === "ventes" || simulation.genre === "prix"))
    return [await projets.simulation(d, simulation)];
  // « CA du midi le samedi contre le dimanche » : les deux jours, sans le service, et la réponse le dit.
  const unService = VENTES_FILTRABLES.has(id) || id === "couverts" ? serviceDemande(d.texte) : null;
  if (unService && !produitsVendus(d.texte).length && deuxSortesDeJours(d.texte))
    return [await REPONSEURS[id === "couverts" ? id : "ca"]!(d)].flat().map((b) => sansPrecision(b, [unService]));
  const moyen = id === "ca" || id === "prix_produit" || id === "plats" ? prixMoyenDemande(d.texte) : null;
  if (moyen && sujetOuvert(d, "ca"))
    return ["produit" in moyen ? await prixDeVente(d, moyen.produit) : await prixMoyen(d, moyen.famille)];
  const filtrees = VENTES_FILTRABLES.has(id) ? await ventesFiltrees(id, d) : null;
  if (filtrees) return filtrees;
  const prix = id === "prix_produit" ? await prixDuProduit(d) : null;
  if (prix) return prix;
  const mots = id === "documents" ? documentDemande(d.texte) : null;
  if (mots) return [await documentsQuiParlent(d, mots)];
  return reponseEntiere(id, d);
}
const DU_MONDE =
  /(?<= |^)(?:combien|prevoir|attendre|attend|attends) (?:\w+ ){0,5}(?:monde|clients?|couverts?|personnes?)(?= |$)|(?<= |^)(?:couverts?|clients?|monde) (?:\w+ ){0,3}(?:prevoir|prevus?|attendus?)(?= |$)/;
const ENDROIT = /(?<= |^)(?:terrasse|comptoir|bar|emporter|livraisons?|salle)(?= |$)/;
/** Précisions que la réponse sur un service certains jours prend déjà en compte. */
const DIT_LE_SERVICE = /midi|soir|dejeuner|diner|semaine|week|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche/;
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
export const MEME_QUESTION: Partial<Record<IntentionId, string>> = {
  ca: "ventes de",
  meilleures_ventes: "ventes de",
  ventes_detail: "ventes de",
  achats: "achats de",
  stock: "stock de",
  prix_produit: "prix du",
};
/** Sujets chiffrés sans tableau par adresse : « par restaurant » demande alors une réponse pour chacune. */
export const UN_PAR_SITE = new Set<IntentionId>([
  "retards",
  "charges",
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
export const LUS_ENSEMBLE = new Set<IntentionId>([
  "retards",
  "absences",
  "haccp",
  "stock",
  "livraisons",
  "pannes",
  "avoirs",
]);
export const QUEL_SITE = /(?<= |^)quel(?:le)?s? (?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/;
export const PAR_SITE =
  /(?<= |^)(?:par|chaque|dans chaque|de chaque|(?:de |dans |pour )?(?:mes|les|nos) (?:deux|trois|quatre)) (?:restaurants?|etablissements?|sites?|adresses?)(?= |$)/;
export const SUR_UNE_PERSONNE = new Set<IntentionId>(["equipe_jour", "absences", "personnel", "retards"]);
export const CHEZ_UN_FOURNISSEUR = new Set<IntentionId>(["achats", "a_payer", "livraisons"]);
/** La question vise un produit, un endroit, un service, un canal ou un fournisseur, et non le total. */
export const precise = (texte: string): boolean =>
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
  // « Quel jour de la semaine marche le moins ? », puis « et chez Café Démo ? ».
  (t: string) => /(?<= |^)jours? de la semaine(?= |$)/.test(t),
  (t: string) => priseDemandee(t) !== null || produitsQuiBougentDans(t) !== null,
  // « Quel plat marche le moins ? », puis « et en novembre ? ».
  (t: string) => /(?<= |^)(?:vend\w*|march\w*|part\w*|sort\w*|plai\w*) le moins(?= |$)/.test(t),
  // « Ce qui va sortir la semaine prochaine », puis « et la semaine d'après ? ».
  (t: string) => finance.SORTIES_PREVUES.test(t) || finance.RENTREES_PREVUES.test(t),
  (t: string) => finance.QUEL_JOUR_SERA.test(t),
  // « Le café gagne combien par mois », puis « et la brasserie ? ».
  (t: string) => /(?<= |^)(?:resultat|benefices?|gagne|perd)(?= |$).*(?<= )par mois(?= |$)/.test(t),
  // « Combien de jours j'ai perdu de l'argent en novembre ? », puis « et en octobre ? » : encore les jours (CA19-243).
  (t: string) => /(?<= |^)(?:combien de jours|le jour ou) j ai (?:perdu|gagne)(?= |$)/.test(t),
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

export const AVENIR =
  /(?<= |^)(?:(?:vais|va|allons|vont) (?:\w+ ){0,2}\w+(?:er|ir|re|oir)|devrai|devrons|paierai|paierons|sera|seront|aurai|aurons|(?:je|j|on|nous) (?:\w{1,3} )?(?!vrai)\w{2,}(?:rai|ra|rons))(?= |$)/;
export const SANS_SUITE = new Set<IntentionId>(["capacites", "politesse", "definition", "calcul", "page", "action"]);
