/**
 * Une phrase tapée dans la recherche (audit 360° chantier 08, tour 19) : « contrat Alex », « facture boucherie »,
 * « prix du saumon », « ventes du 15 décembre » ne donnaient aucune fiche, car « contrat » ou « prix » n'est pas écrit dans
 * la fiche. Quand la phrase entière ne trouve rien, on cherche seulement le nom ou la date, et la famille citée passe
 * devant. Règle pure, sans IA.
 */
import { sansAccent } from "@/lib/format/sans-accent";
import type { SearchFamily } from "@/lib/services/core/search";

import { estIban, sansMesure } from "@/lib/search/numbers";

const list = (v: string) => v.split(" ");

/** Mots qui relient ou posent la question, sans rien nommer. */
const LINK_WORDS = [
  ...list(
    "a ai as au aux avec avez avons avoir c ce ces cet cette chez combien comment d dans de des donne du elle en est et etait faire fait il j je l la le les leur m ma mes moi mon montre n nos notre nous on ont ou par pour qu quand que quel quelle quelles quels qui quoi s sa ses son sont sur t trouve trouver un une va voir vos votre n° nº no ref reference",
  ),
  // Demande dictée (C08-247) : « je voudrais le numéro de… », « donne-moi… », « … s'il te plaît ».
  ...list(
    "affiche afficher aller altair besoin bonjour cherche chercher donne donner donnez euh merci montrer montrez ok ouvre ouvrez ouvrir peut peux plait pouvez recherche rechercher salut stp svp te veut veux voudrais voudrait",
  ),
];
/** Moments sans date précise : ils ne sont écrits dans aucune fiche. */
const MOMENTS = list(
  "matin midi soir jour jours semaine mois annee annees prochain prochaine dernier derniere maintenant",
);
/** « Mois passé », « semaine en cours » : un moment, seulement après un autre. « Mot de passe » ou « cours de cuisine » non. */
const AFTER_MOMENT = new Set(["passe", "passee", "cours"]);
const wordKey = (w: string) => sansAccent(w).replace(/[?!.,;:]+$/, "");
const afterMoment = (words: readonly string[], i: number, isMoment: (w: string) => boolean): boolean =>
  AFTER_MOMENT.has(wordKey(words[i]!)) &&
  isMoment(words.slice(0, i).findLast((w) => !LINK_WORDS.includes(wordKey(w))) ?? "");
const MONTHS = new Set(list("janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre"));
/** Jour ou mois à côté d'un nom (« facture Metro novembre », « frigo hier ») : retiré, sauf s'il ne reste que lui. */
const DATE_WORDS = new Set([
  ...MONTHS,
  ...list("hier demain aujourd'hui avant-hier apres-demain lundi mardi mercredi jeudi vendredi samedi dimanche"),
]);

/** Mots qui disent quelle sorte de fiche est cherchée, et la famille à montrer d'abord. */
const FAMILY_WORDS: readonly (readonly [string, readonly SearchFamily[]])[] = [
  ["client clients cliente", ["clients"]],
  [
    "salarie salaries salariee employe employes employee contrat contrats paie bulletin bulletins salaire salaires conge conges absence absences absent absents repos planning horaire horaires heures shift travaille travaillent dpae acompte solde",
    ["equipe"],
  ],
  ["fournisseur fournisseurs", ["fournisseurs"]],
  ["prix tarif tarifs produit produits stock mercuriale coute", ["produits", "fournisseurs"]],
  ["recette recettes plat plats allergene allergenes marge", ["fiches", "categories"]],
  ["reservation reservations table couverts", ["reservations"]],
  ["devis", ["pannes"]],
  ["document documents papier papiers attestation", ["documents"]],
  ["ticket tickets addition", ["tickets"]],
  ["facture factures", ["factures", "pennylane"]],
  ["avoir avoirs", ["avoirs", "factures", "pennylane"]],
  ["transfert transferts", ["transferts"]],
  ["nettoyage nettoyer", ["suivi"]],
  ["inventaire inventaires", ["inventaires"]],
  ["newsletter newsletters campagne publication publications post posts", ["communications"]],
  [
    "commande commandes commander livraison livraisons reception receptions",
    ["commandes", "receptions", "fournisseurs"],
  ],
  ["temperature temperatures releve releves", ["haccp"]],
  [
    "virement virements paiement paiements paye prelevement prelevements remise cheque cheques",
    ["operations", "pennylane"],
  ],
  ["numero telephone tel portable adresse contact mail email siret siren", ["annuaire", "fournisseurs", "equipe"]],
  ["montant montants somme", ["factures", "pennylane", "operations"]],
  ["panne pannes reparation", ["pannes"]],
  ["controle controles verification registre exercice evacuation", ["registre", "securite", "suivi"]],
  ["risque risques duerp", ["duerp"]],
  ["avis", ["avis"]],
  ["fiche fiches", []],
  // Lu sur un papier (C08-248) : « EAN 3017… », « article 04512 », « BL 4587 », « total TTC 185,26 € ».
  ["ean gtin upc code barre barres code-barre code-barres article articles", ["produits"]],
  ["bl bon bons", ["receptions", "commandes"]],
  ["total ttc ht", ["factures", "pennylane", "operations"]],
  // « Commande boucherie en attente », « factures impayées boucherie » : l'état se lit sur la fiche trouvée.
  ["attente retard impaye impayes impayee impayees payes payee payees recu recue recus recues envoyee envoyees", []],
  // « La plus grosse facture », « facture sans bon » : une comparaison, que des avis (« sans plus ») contenaient (C08-258).
  ["plus moins cher chere chers cheres gros grosse grosses grand grande petit petite meilleur meilleure pire sans", []],
  // « Nouvelle commande boucherie » : le geste demandé n'est écrit dans aucune fiche.
  [
    "nouveau nouvelle ajoute ajouter cree creer modifie modifier supprime supprimer annule annuler imprime imprimer importe importer exporte exporter valide valider pose poser refuse refuser reparer change changer corriger calculer",
    [],
  ],
  ["vente ventes vendu ca chiffre affaires pointage pointages", []],
];
const FAMILY_OF = new Map(FAMILY_WORDS.flatMap(([words, families]) => list(words).map((w) => [w, families] as const)));
const DROPPED = new Set([...LINK_WORDS, ...MOMENTS, ...FAMILY_OF.keys()]);

/** « d'huile » → « d huile », « aujourd'hui » inchangé. Sans regard en arrière : Safari 15 refuse tout le fichier qui en contient un. */
const sansElision = (tout: string, mot: string) => (/^(?:[cdjlmnst]|qu)$/i.test(mot) ? `${mot} ` : tout);

/** « Combien ai-je vendu », « a-t-on payé » : le pronom ne nomme rien. Une liste de verbes : « rendez-vous » reste entier. */
export const sansPronom = (q: string): string =>
  // « Donne-moi », « montre-nous » : le pronom d'une demande ne nomme rien non plus.
  q
    .replace(/(\p{L}{3})-(?:moi|nous)(?=\s|$)/giu, "$1")
    .replace(
      /(^|\s)(ai|as|a|avons|avez|ont|est|sont|fait|faisons|faites|font|doit|dois|devons|doivent|peut|peux|pouvons)-(?:t-)?(?:je|tu|il|elle|on|nous|vous|ils|elles)(?=\s|[?!.,;]|$)/gi,
      "$1$2",
    );

/** Nom ou date restant une fois les mots courants retirés, et familles citées ; null si la phrase n'en contient pas. */
export function namedPart(q: string): { name: string; families: SearchFamily[] } | null {
  // « l'avis d'Alex » : l'apostrophe sépare deux mots ; « aujourd'hui » reste entier.
  const split = (v: string) =>
    sansPronom(v)
      .replace(/(\p{L}*)['’]/gu, sansElision)
      .split(/\s+/)
      .filter(Boolean);
  // « Beurre 10 kg », « frigo 3 °C » : la quantité n'est pas écrite dans la fiche (C08-258).
  const bare = sansMesure(q);
  const words = split(/\p{L}{2}/u.test(bare) ? bare : q);
  const key = wordKey;
  const useful = words.filter(
    (w, i) => key(w) && !DROPPED.has(key(w)) && !afterMoment(words, i, (x) => MOMENTS.includes(key(x))),
  );
  // « Facture DEMO-F-110 du 14/12 », « boucherie 2026 », « Metro 12 décembre » : le nom ou le numéro suffit, la date
  // écrite à côté n'est pas dans la même colonne.
  const named = useful.some(
    (w) =>
      (/\p{L}{2}/u.test(w) || (/\p{L}/u.test(w) && /\d/.test(w))) &&
      !DATE_WORDS.has(key(w)) &&
      !/^\d{1,2}(?:er|h\d*)$/i.test(w),
  );
  const isDate = (w: string, i: number) =>
    DATE_WORDS.has(key(w)) ||
    (named &&
      (/^(?:20\d{2}|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?)$/.test(w) ||
        (/^\d{1,2}(?:er)?$/.test(w) && MONTHS.has(key(useful[i + 1] ?? "")))));
  const names = useful.filter((w, i) => !isDate(w, i));
  // « 15 décembre » et « 1er janvier » restent entiers : le mois n'est retiré qu'à côté d'un vrai nom.
  const kept = (names.some((w) => /\p{L}{2}/u.test(w) && !/^\d{1,2}er$/i.test(w)) ? names : useful).map((w) =>
    w.replace(/[?!,;:]+$/, ""),
  );
  if (!kept.length || kept.length === split(q).length) return null;
  const name = kept.join(" ");
  return name.length < 2
    ? null
    : { name, families: [...new Set(words.flatMap((w) => [...(FAMILY_OF.get(key(w)) ?? [])]))] };
}

/**
 * Mots à chercher un par un quand aucune fiche ne les contient tous (« beurre crèmerie », « boucherie et crèmerie », « cave
 * 185,26 € ») : trois au plus, les nombres d'abord parce qu'ils désignent une seule fiche. Vide pour un mot seul.
 */
export function separateWords(q: string): string[] {
  if (estIban(q)) return [];
  const words = (namedPart(q)?.name ?? q)
    .replace(/(\d)\s+(?=€|eur)/gi, "$1")
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\d]+|[?!,;:]+$/gu, ""))
    .filter(
      (w) =>
        !DROPPED.has(wordKey(w)) &&
        (/\p{L}{3}/u.test(w) || /\d.*\d.*\d/.test(w) || (/\p{L}/u.test(w) && /\d.*\d/.test(w))),
    );
  const list = [...new Set(words)].sort((a, b) => Number(/\d/.test(b)) - Number(/\d/.test(a)));
  return list.length < 2 ? [] : list.slice(0, 3);
}

/**
 * « Poser des congés », « relire les avis » : le geste en tête n'est écrit dans aucun titre, ce qui suit l'est (C08-261). Un infinitif
 * seulement, et suivi d'au moins un mot.
 */
export const sansGeste = (q: string): string => {
  const [first, ...rest] = q.trim().split(/\s+/);
  const left = rest.filter((w) => !isLinkWord(w));
  return left.length && /^\p{L}{2,}(?:er|ir|dre|ire|ttre)$/iu.test(first!) ? left.join(" ") : q;
};

/** Dit au-dessus des résultats trouvés mot par mot : sinon ils passeraient pour une réponse à toute la phrase. */
export const SPLIT_NOTICE = "Aucune fiche ne contient tous ces mots. Celles-ci en contiennent un.";

/** Mots sans rien nommer (« du », « les », « quelles »). */
export const isLinkWord = (w: string): boolean => LINK_WORDS.includes(wordKey(w));

const PERIOD_WORDS = new Set([
  ...MOMENTS,
  ...DATE_WORDS,
  ...list(
    "lundi mardi mercredi jeudi vendredi samedi dimanche trimestre semestre mensuel mensuelle hebdomadaire annuel annuelle",
  ),
]);

/**
 * La phrase sans sa période (tour 25) : « congés août », « avis de la semaine », « charges de décembre 2026 » n'ouvraient
 * que des guides d'aide, alors que « congés » ouvre sa page. Null s'il n'y a pas de période, ou rien d'autre qu'elle.
 */
export function withoutPeriod(q: string): string | null {
  const words = sansPronom(q)
    .replace(/(\p{L}*)['’]/gu, sansElision)
    .split(/\s+/)
    .filter(Boolean);
  const key = wordKey;
  const isPeriod = (w: string) =>
    PERIOD_WORDS.has(key(w)) || /^(?:\d{1,2}(?:er)?|20\d{2}|\d{1,2}[/.-]\d{1,2}.*)$/.test(key(w));
  if (!words.some(isPeriod)) return null;
  const kept = words.filter((w, i) => !isPeriod(w) && !afterMoment(words, i, isPeriod) && !LINK_WORDS.includes(key(w)));
  const short = kept.join(" ");
  // « Jour de l'an » : il ne reste que « an », qui ne nomme aucune page.
  return short.length >= 3 ? short : null;
}

/** « Service du soir » nomme un réglage ; dans « réservations ce soir », « soir » ne dit que le moment. */
export const isMoment = (w: string): boolean => MOMENTS.includes(wordKey(w));

/** La personne pose une question : IA.LTAIR sait la calculer, la recherche ne fait que retrouver des pages et des fiches. */
export const isQuestion = (q: string): boolean =>
  /\?\s*$|^(?:combien|comment|pourquoi|quand|ou est|ou sont|qui|que|quel|quelle|quels|quelles|est-ce|y a-t-il)(?:\s|$)/.test(
    sansAccent(q).trim(),
  ) && q.trim().split(/\s+/).length >= 3;
