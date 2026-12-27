/**
 * Dernier recours d'IA.LTAIR quand aucune tournure connue n'est reconnue : les mots du métier désignent le sujet.
 * « * » accepte toutes les fins (« nettoy* » : nettoyer, nettoyage). Un mot partagé entre deux sujets pèse moins.
 */
import { connu } from "@/lib/format/dictionnaire";
import type { IntentionId } from "./intentions";

/** Mots qui désignent un sujet à eux seuls. */
const FORTS: Partial<Record<IntentionId, string>> = {
  haccp:
    "menage nettoy* etiquette* hygiene hygienique temperatures* frigo* congelateur* refrigerateur* chambre chambres peremption perim* sanitaire* tracabilite desinfect* releve releves dlc ddm huile huiles friteuse* rappel rappels cuisson refroidissement nuisible* rats souris cafard* inspecteur* inspection* ddpp",
  avis: "avis etoiles plaign* plainte* reclamation* commentaire* reputation tripadvisor thefork satisfait* mecontent* satisfaction remarque* critique* google note notent",
  documents:
    "contrat contrats bail assurance* document* papier* attestation* echeance* kbis licence permis renouvel* expire* expiration certificat* controle controles",
  stock:
    "gaspill* pertes perte jete* jetons poubelle inventaire* stock stocks reserve cave bouteille* rupture* manquer casse manque manquent epuise* restant*",
  personnel:
    "productivite productif* salaire* paie paies masse remuneration* cotisation* heures supplementaires sup smic main oeuvre salle cuisine",
  equipe_jour:
    "retard retards pointe pointage* pointes arrive arrivent bosse bossent travaille travaillent service poste shift shifts horaire horaires",
  absences: "absent* absence* conge conges vacances maladie malade* arret arrets rtt",
  planning_propose: "effectif* renfort* surnombre planning plannings interim extra extras",
  politesse: "merci bonjour salut bonsoir",
  capacites: "chatgpt gpt gemini robot claude",
  couverts:
    "assiette* convive* couvert* client clients clientele tablee* servi servis attables frequentation panier ticket addition",
  ventes_detail:
    "creneau* creux affluence rush charge chargee chargees dimanche lundi pointe morte mort morts calme terrasse emporter livraison repartition part proportion canal service services",
  meilleures_ventes:
    "vend vends vendent vendu vendus commandent prefere* best seller star succes populaire* top flop classement",
  plats:
    "plat plats menu menus carte recette recettes burger pizza dessert desserts entrecote formule portion portions fiche",
  achats: "fournisseur* metro commande commandes achat achats depense depenses marchandise* grossiste*",
  hausses: "augment* hausse* flambe* inflation renegoci*",
  livraisons: "livraison* livre livreur* recevoir recoit recois recevons reception* bon camion",
  avoirs: "avoir avoirs litige* manquant* erreur erreurs credit",
  a_payer: "impaye* echeance* payer regler reglement* dois devons dette* oublie* relance*",
  tresorerie: "banque* bancaire* tresorerie solde decouvert compte comptes liquidite* virement* agio*",
  charges:
    "loyer* electricite gaz eau energie edf charge charges abonnement* telephone internet honoraires comptable frais couter coute coutent cher chers",
  resultat: "benefic* perte pertes perds perdre deficit* profit* gagne gagner rouge resultat net",
  rentabilite: "econom* rentab* ameliorer optimis* progresser conseil* astuce* reduire baisser levier* rogner",
  tva: "tva fisc fiscal* impot* taxe* declaration*",
  paiements:
    "carte cb especes cheque* paiement* reglement* titre titres resto swile edenred apple sans contact pourboire*",
  matiere: "matiere matieres food ingredient* nourriture ratio",
  marge: "marge marges coefficient* brute",
  objectif: "objectif* but budget cible atteindre atteint avance",
  prevision_ca: "previ* plein pleine saint noel reveillon ferie feries attend* attendre prochain prochaine demain",
  ca: "ca recette recettes encaisse* chiffre chiffres mieux compare* evolution progression ventes vente",
  compte_rendu: "bilan topo infos resume* synthese rapport point recap* moral associe tendance*",
  anomalies: "bizarre* anormal* anomalie* alerte* probleme* souci* erreur erreurs inquiet* louche ecart ecarts",
  a_faire: "faire priorite* urgent* tache* commence commencer oublie*",
};

/** Le sujet n'est pas dans ALTAIR : ne rien proposer vaut mieux qu'un chiffre sans rapport. */
const HORS_SUJET =
  /(?<= |^)(?:perdre du poids|taxi|blague|match|heure est il|(?:reserve|reserver)(?: moi)? (?:un|une) (?:train|avion|hotel|taxi|billet)|foot|coupe du monde|(?:qui|equipe) (?:a )?gagnee?|film|musique|chanson|poeme|president|capitale|horoscope|amour|traduis|traduire)(?= |$)/;

interface Entree {
  id: IntentionId;
  mot: string;
  debut: boolean;
}
const ENTREES: readonly Entree[] = Object.entries(FORTS).flatMap(([id, mots]) =>
  mots.split(" ").map((m) => ({ id: id as IntentionId, mot: m.replace("*", ""), debut: m.endsWith("*") })),
);

/** Mots entiers du lexique : justes tels quels, jamais « corrigés ». */
export const MOTS_DU_LEXIQUE: readonly string[] = ENTREES.filter((e) => !e.debut && e.mot.length >= 5).map(
  (e) => e.mot,
);

export const horsSujet = (texte: string): boolean => HORS_SUJET.test(texte);

/** La question contient-elle un mot de ce sujet ? `null` : ce sujet n'a pas de mots à lui. */
export const nommeLeSujet = (texte: string, sujet: string): boolean | null =>
  connu(FORTS, sujet) ? texte.split(" ").some((w) => sujetsDuMot(w).includes(sujet as IntentionId)) : null;

/** Sujets qui partagent un mot : « menage » → haccp. */
export const sujetsDuMot = (mot: string): IntentionId[] => [
  ...new Set(ENTREES.filter((e) => (e.debut ? mot.startsWith(e.mot) : mot === e.mot)).map((e) => e.id)),
];

function classement(texte: string): (readonly [IntentionId, number])[] {
  const points = new Map<IntentionId, number>();
  for (const w of new Set(texte.split(" "))) {
    const ids = sujetsDuMot(w);
    // En douzièmes, pour rester en nombres entiers.
    for (const id of ids) points.set(id, (points.get(id) ?? 0) + Math.floor(12 / ids.length));
  }
  return [...points].sort((a, b) => b[1] - a[1]);
}

/** Le sujet désigné par le plus de mots ; à égalité ou sans mot net, rien : la question reste « pas comprise ». */
export function parLesMots(texte: string): IntentionId | null {
  const [un, deux] = classement(texte);
  return un && un[1] >= 6 && un[1] > (deux?.[1] ?? 0) ? un[0] : null;
}

/** Sujets possibles, du plus probable au moins probable : proposés en un clic quand la question reste incertaine. */
export const possibles = (texte: string): IntentionId[] =>
  horsSujet(texte) ? [] : classement(texte).map(([id]) => id);
