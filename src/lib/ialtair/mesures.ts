/**
 * Questions d'IA.LTAIR qui demandent une part ou un rapport : « entre 12 h et 14 h », « combien de jours d'affilée à plus de
 * 5 000 € », « desserts par couvert », « si le saumon augmente de 10 % », « combien de jours de trésorerie ».
 */
import { enChiffres } from "./nombres";
import { NOMBRE, borneEcrite, ici, montant } from "./bornes";

export type Mesure =
  /** Les ventes entre deux heures. `minutes` : la question donne des demi-heures, la réponse compte des heures entières. */
  | { genre: "heures"; de: number; a: number; minutes?: true }
  /** Les jours de vente qui se suivent au-dessus ou en dessous d'un montant. */
  | { genre: "serie"; de?: string; a?: string; compris?: true }
  /** Un produit rapporté aux couverts. */
  | { genre: "par_couvert"; quoi: string }
  /** Le prix d'un produit acheté, d'une charge ou des salaires qui bouge. */
  | { genre: "prix_achat"; quoi: string; pct: string; sens: 1 | -1 }
  /** « Quel produit me coûte le plus cher » : les produits achetés, classés par montant. */
  | { genre: "produits_achetes" }
  /** « Je tiens combien de temps avec ma trésorerie ». */
  | { genre: "autonomie" }
  /** « Si je perds 10 % de CA, je tiens combien de temps ». */
  | { genre: "tenir_baisse"; pct: string }
  /** « Si je ferme une semaine en août, je perds combien ». `jours` : la durée écrite ; `flou` : une durée non chiffrée. */
  | { genre: "fermer"; jours?: number; flou?: true }
  /** « Quel jour férié marche le mieux ». */
  | { genre: "feries" }
  /** « Il me reste combien à faire pour battre novembre ». */
  | { genre: "battre"; contre: string }
  /** « Si je fais 9 000 € par jour » : la fin du mois à ce montant. */
  | { genre: "rythme_vise"; montant: string }
  /** « Si mon loyer passe à 5 000 € » : l'écart avec ce que cette charge coûte aujourd'hui. */
  | { genre: "charge_passe"; quoi: string; montant: string };

/** Un horaire de travail, un relevé, une réservation : ces heures-là ne sont pas celles des ventes. */
const PAS_DES_VENTES = ici(
  "menages?|nettoyages?|controles?|plannings?|equipe|personnel|qui|salarie\\w*|serveu\\w*|cuisini\\w*|travaill\\w*|bosse\\w*|heures? sup\\w*|absences?|conges?|repos|reserv\\w*|tables?|livr\\w*|commande\\w*|fournisseurs?|releves?|temperatures?|haccp|retards?|pointage\\w*|meteo|temps|achats?|ferme\\w*|ouvr\\w*|couverts?|clients?|monde|ticket|avis",
);
const VENTES = ici("ca|chiffres?|ventes?|vendu\\w*|recettes?|encaisse\\w*|fait|faisons|fais|combien");
const H = "(\\d{1,2})(?: ?(?:h|heures?) ?(\\d{2})?|(?= (?:et|a) ))";
const HF = "(\\d{1,2}) ?(?:h|heures?) ?(\\d{2})?";
const ENTRE_HEURES = ici(`(?:entre|de) ${H} (?:et|a) ${HF}`);
const APRES = ici(`(?:apres|a partir de|des) ${HF}`);
const AVANT = ici(`(?:avant|jusqu a) ${HF}`);
const MINUIT = ici("apres minuit");
const MATIN = ici("(?:du|le|chaque|ce|les) matins?|en matinee|la matinee");
function heuresDemandees(texte: string): Mesure | null {
  if (!VENTES.test(texte) || PAS_DES_VENTES.test(texte)) return null;
  const entre = ENTRE_HEURES.exec(texte),
    apres = entre ? null : APRES.exec(texte),
    avant = entre || apres ? null : AVANT.exec(texte);
  const m = entre ?? apres ?? avant;
  if (!m) {
    if (MINUIT.test(texte)) return { genre: "heures", de: 24, a: 30 };
    return MATIN.test(texte) ? { genre: "heures", de: 6, a: 12 } : null;
  }
  const minutes = (x: string | undefined) => !!x && x !== "00";
  const de = avant ? 6 : Number(m[1]);
  // « Jusqu'à 14 h 30 » : l'heure entamée compte.
  const [fin, reste] = entre ? [Number(m[3]), m[4]] : avant ? [Number(m[1]), m[2]] : [30, undefined];
  // Le service finit après minuit : « de 22 h à 2 h ».
  const entamee = fin + (minutes(reste) ? 1 : 0);
  const a = entamee <= de ? entamee + 24 : entamee;
  if (de > 23 || a > 30 || a <= de) return null;
  return {
    genre: "heures",
    de,
    a,
    ...(minutes(reste) || (!avant && minutes(m[2])) ? { minutes: true as const } : {}),
  };
}

const AFFILEE = ici(
  "(?:d affilee|de suite|a la suite|consecutifs?|qui se suivent)|(?:plus longue|meilleure|pire) serie|serie de jours",
);
function serieDemandee(texte: string): Mesure | null {
  if (
    !AFFILEE.test(texte) ||
    ici("travaill\\w*|bosse\\w*|repos|absen\\w*|conges?|planning|qui|salarie\\w*").test(texte)
  )
    return null;
  const b = borneEcrite(texte);
  if (!b || b.personnes) return null;
  return {
    genre: "serie",
    ...(b.de ? { de: b.de } : {}),
    ...(b.a ? { a: b.a } : {}),
    ...(b.compris ? { compris: true as const } : {}),
  };
}

const PAR_COUVERT = ici(
  "(?:combien|nombre) (?:de |d |des )((?!(?:ca|charges?|couts?|chiffres?|ventes?|euros?|boissons?|alcools?|temps|fois|personnes?|heures?|marge|benefice|tickets?|salarie\\w*|serveu\\w*)(?= |$))[a-z]{3,}(?: (?:de |du )?(?!par |vendu)[a-z]+)?) (?:(?:vendue?s?|je|on|vends?|vendons|en moyenne) )*par (?:couverts?|clients?|personnes?)",
);

/** Ce qui se vend ou se paie autrement qu'à un fournisseur : une autre réponse existe, ou aucune. */
const PAS_UN_ACHAT = ici(
  "ventes?|ca(?! (?:change|fait|donne|coute|represente))|chiffre|carte|menus?|tarifs?|couverts?|clients?|frequentation|ticket|panier|masse|tva|impots?|objectif|heures?|marge|mes prix|nos prix|les prix|prix de (?:vente|la carte)",
);
const SI_ACHAT = ici(
  "si (?:le |la |les |l |mon |ma |mes )?(?:prix |cout |tarif )?(?:du |de la |de l |des |de |d )?([a-z]{3,}(?: (?:de |du |d )?[a-z]{3,})??) (?:\\w+ )?(augment\\w*|mont\\w*|baiss\\w*|diminu\\w*|grimp\\w*|pren\\w*) (?:encore )?(?:de )?(\\d{1,3}(?:,\\d+)?) ?(?:%|pour ?cents?)",
);
const TOUS_LES_ACHATS =
  /^(?:achats?|matieres?(?: premieres?)?|marchandises?|fournisseurs?|produits?|ingredients?|nourriture)$/;

const AUTONOMIE = ici(
  "(?:combien de (?:jours|semaines|mois)|combien de temps) (?:\\w+ ){0,5}(?:tresorerie|treso|en banque|avance|tenir|tiens|tient)|(?:jours|semaines|mois) de (?:tresorerie|treso)(?: d avance)?",
);

const FERMER = ici(
  "(?:si (?:je |on |nous )?(?:\\w+ )?|(?:interet|coute\\w*|perds?|perdre|perte|rentable|vaut le coup) (?:\\w+ ){0,3})ferm(?:e|er|ais|ait|ons|eture)|(?:je |on |nous )?(?:ferm(?:e|er|ons)|fermeture)(?= .*(?:coute\\w*|perds?|perdre|perdrais|manqu\\w*)(?= |$))",
);
/** « Si je ferme le lundi » parle de tous les lundis : le jour type de la semaine y répond déjà. */
const FERMER_CHAQUE = ici(
  "(?:(?:le |les |tous les )(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s)(?! \\d)",
);
const FERMER_DUREE = ici("(?:pendant )?(une?|\\d{1,3}) (jours?|semaines?|mois)( et demie?)?");
/** « Quelques jours », « plusieurs semaines » : une durée sans nombre, à dire plutôt qu'à deviner. */
const FERMER_FLOU = ici("(?:quelques|plusieurs|des) (?:jours|semaines)");
const EN_JOURS = { j: 1, s: 7, m: 30 } as const;
/** « Une semaine et demie » : arrondie au jour entier. */
const ET_DEMI = { j: 1, s: 4, m: 15 } as const;
function fermetureDemandee(dit: string): Mesure | null {
  const texte = enChiffres(dit);
  if (!FERMER.test(texte) || FERMER_CHAQUE.test(texte) || ici("midis?|soirs?|heures?|\\d{1,2} ?h").test(texte))
    return null;
  const [, n, unite, demi] = FERMER_DUREE.exec(texte) ?? [];
  const u = (unite?.[0] ?? "j") as keyof typeof EN_JOURS;
  const jours = n ? (/^une?$/.test(n) ? 1 : Number(n)) * EN_JOURS[u] + (demi ? ET_DEMI[u] : 0) : 0;
  if (jours > 0 && jours <= 366) return { genre: "fermer", jours };
  return { genre: "fermer", ...(n || FERMER_FLOU.test(texte) ? { flou: true } : {}) };
}
const FERIES = ici("(?:jours? )?feries?");
const feriesDemandes = (texte: string): boolean =>
  FERIES.test(texte) &&
  ici("ca|chiffres?|ventes?|vend\\w*|marche\\w*|rapporte\\w*|fait|fais|meilleure?s?|pires?").test(texte) &&
  !ici("ouvr\\w*|ferm\\w*|pay\\w*|travaill\\w*|droit|majore?\\w*|prochains?|demain|equipe|hors|sans|sauf").test(texte);
const BATTRE = ici(
  "(?:battre|depasser|egaler|rattraper|faire (?:mieux|plus|autant) (?:que|qu)) ((?:(?:le|la|les|l|mon|ma|en|au|a|record|chiffre|ca|celui|celle|du|de|d) )*(?:(?:mois|semaine|annee|an) (?:derniere?|passee?|precedente?|d avant)|(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\\d\\d)?|20\\d\\d))",
);

/** Des ventes en baisse, et la durée que couvre la banque. */
const BAISSE = ici(
  "(?:(?:perds?|perd|baisse\\w*|diminue\\w*|chute\\w*|recule\\w*|moins) (?:\\w+ ){0,3}(\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cents?)|(\\d{1,2}(?:,\\d+)?) ?(?:%|pour ?cents?) (?:\\w+ ){0,3}(?:en moins|de moins|de baisse))",
);
const TENIR = ici("(?:tiens|tient|tenir|tiendrai\\w*|tenons|survi\\w*)");
function baisseDemandee(texte: string): Mesure | null {
  const m = TENIR.test(texte) && ici("ca|chiffres?|ventes?|activite|clients?").test(texte) ? BAISSE.exec(texte) : null;
  const pct = m?.[1] ?? m?.[2];
  return pct && /[1-9]/.test(pct) ? { genre: "tenir_baisse", pct: pct.replace(",", ".") } : null;
}

const PRODUITS_ACHETES = ici(
  "(?:quels?|quelles?|sur quels?|les|mes|top \\d+ des) (?:\\w+ )?(?:produits?|articles?|ingredients?|marchandises?|matieres? premieres?) (?:\\w+ ){0,3}(?:(?:me |nous )?coute(?:nt)? le plus|(?:achete|depense|commande)\\w* le plus|(?:les )?plus achetes?)",
);

const RYTHME_VISE = new RegExp(
  `(?<= |^)(?:si |en )(?:je |on |nous )?(?:fais|fait|faisant|faisons|faisais|faisait|vends|vend) (?:a |encore )?${NOMBRE} ?(?:€|euros?|k|e)? ?(?:ht )?(?:de ca |de chiffre |de ventes )?(?:par|chaque) jour(?= |$)`,
);

const CHARGE_PASSE = new RegExp(
  `(?<= |^)si (?:mon |ma |mes |le |la |l |les )?((?:loyer|electricite|energie|gaz|eau|assurance|telephone|internet|comptable|publicite|maintenance)s?) (?:passe(?:nt|rait)?|monte(?:nt|rait)?|grimpe|descend|baisse|tombe|est|etait) a ${NOMBRE} ?(?:€|euros?)?(?: par mois)?$`,
);

export function mesureDemande(texte: string): Mesure | null {
  const passe = CHARGE_PASSE.exec(texte);
  if (passe) return { genre: "charge_passe", quoi: passe[1]!, montant: montant(passe[2]!, undefined) };
  const vise = RYTHME_VISE.exec(texte);
  if (vise && !ici("couverts?|clients?|plats?").test(texte))
    return { genre: "rythme_vise", montant: montant(vise[1]!, vise[2]) };
  if (PRODUITS_ACHETES.test(texte)) return { genre: "produits_achetes" };
  const baisse = baisseDemandee(texte);
  if (baisse) return baisse;
  const fermer = fermetureDemandee(texte);
  if (fermer) return fermer;
  if (feriesDemandes(texte)) return { genre: "feries" };
  const contre = ici("combien|manque|reste|encore|vais|va|allons").test(texte) ? BATTRE.exec(texte)?.[1] : null;
  if (contre && !ici("couverts?|clients?|resultat|benefice|marge|avis").test(texte)) return { genre: "battre", contre };
  const serie = serieDemandee(texte);
  if (serie) return serie;
  const achat = PAS_UN_ACHAT.test(texte) ? null : SI_ACHAT.exec(texte);
  if (achat && /[1-9]/.test(achat[3]!))
    return {
      genre: "prix_achat",
      quoi: achat[1]!,
      pct: achat[3]!.replace(",", "."),
      sens: /^(?:baiss|diminu)/.test(achat[2]!) ? -1 : 1,
    };
  // « Tenir sans vendre » : la réponse sur la banque l'a déjà, établissement par établissement (C19-174).
  if (
    AUTONOMIE.test(texte) &&
    !ici(
      "commandes?|stocks?|livraisons?|conges?|repos|factures?|retards?|tenir (?:\\w+ ){0,4}(?:avec|sans) (?:\\w+ ){0,3}(?:argent|tresorerie|vendre|ventes?|rentrees?|recettes?|clients?)",
    ).test(texte)
  )
    return { genre: "autonomie" };
  const quoi = PAR_COUVERT.exec(texte)?.[1];
  if (quoi) return { genre: "par_couvert", quoi };
  return heuresDemandees(texte);
}

/** « Si le SMIC augmente » : `smic` ne touche qu'une partie des salaires. */
export const desSalaires = (quoi: string) =>
  /^smic/.test(quoi) ? "smic" : /^(?:salaires?|paies?|personnel|cotisations?)$/.test(quoi) ? "tous" : null;
/** « Si je baisse mes charges de 10 % » : toutes, et non une seule. */
export const toutesLesCharges = (quoi: string) => /^(?:charges?|depenses?|frais|couts?)$/.test(quoi);
export const tousLesAchats = (quoi: string) => TOUS_LES_ACHATS.test(quoi);

const fr = (n: string) => n.replace(".", ",");
/** La question courte, relue telle quelle par `mesureDemande`. */
export function phraseDeLaMesure(c: Mesure): string {
  switch (c.genre) {
    case "heures":
      if (c.de === 24) return "ventes apres minuit";
      return c.a === 30 ? `ventes apres ${c.de}h` : `ventes entre ${c.de}h et ${c.a % 24}h`;
    case "serie":
      return `jours d affilee ${c.de && c.a ? `entre ${fr(c.de)} et ${fr(c.a)} euros` : c.de ? `a ${c.compris ? "au moins" : "plus de"} ${fr(c.de)} euros` : `a moins de ${fr(c.a!)} euros`}`;
    case "par_couvert":
      return `combien de ${c.quoi} par couvert`;
    case "prix_achat":
      return `si ${c.quoi} ${c.sens > 0 ? "augmente" : "baisse"} de ${fr(c.pct)} %`;
    case "autonomie":
      return "combien de jours de tresorerie";
    case "produits_achetes":
      return "les produits que j achete le plus";
    case "tenir_baisse":
      return `si mes ventes baissent de ${fr(c.pct)} % je tiens combien de temps`;
    case "fermer":
      return `si je ferme${c.jours ? ` ${c.jours} jours` : ""}`;
    case "feries":
      return "ventes des jours feries";
    case "battre":
      return `combien il reste pour battre ${c.contre}`;
    case "rythme_vise":
      return `si je fais ${fr(c.montant)} euros par jour`;
    case "charge_passe":
      return `si mon ${c.quoi} passe a ${fr(c.montant)} euros`;
  }
}

/** La question sans les mots de la mesure : ce qui reste peut dire une période. `null` : ce n'est pas une mesure. */
export function sansMotsDeLaMesure(texte: string, c: { genre: string }): string | null {
  const reste = (t: string) => t.replace(/ +/g, " ").trim();
  switch (c.genre) {
    case "heures":
      return reste(
        texte
          .replace(ENTRE_HEURES, " ")
          .replace(APRES, " ")
          .replace(AVANT, " ")
          .replace(MINUIT, " ")
          .replace(MATIN, " "),
      );
    case "serie": {
      const dit = borneEcrite(texte)?.dit;
      return reste(
        (dit ? texte.replace(dit, " ") : texte).replace(AFFILEE, " ").replace(ici("(?:combien de )?jours"), " "),
      );
    }
    case "par_couvert":
      return reste(texte.replace(PAR_COUVERT, " "));
    case "prix_achat":
      return reste(texte.replace(SI_ACHAT, " "));
    case "produits_achetes":
      return reste(texte.replace(PRODUITS_ACHETES, " "));
    case "autonomie":
    case "tenir_baisse":
      return "";
    case "fermer":
      return reste(enChiffres(texte).replace(FERMER, " ").replace(FERMER_DUREE, " ").replace(FERMER_FLOU, " "));
    case "feries":
      return reste(texte.replace(FERIES, " "));
    case "battre":
      return reste(texte.replace(BATTRE, " "));
    case "rythme_vise":
      return reste(texte.replace(RYTHME_VISE, " "));
    case "charge_passe":
      return "";
    default:
      return null;
  }
}

/** « Et de 5 % ? », « et le beurre ? », « et entre 19 h et 21 h ? » : la mesure d'avant, avec ce seul changement. */
export function suiteDeLaMesure(texte: string, c: { genre: string }): Mesure | null {
  const m = c as Mesure;
  const mots = texte.replace(/^et (?:si )?(?:pour |avec )?/, "").replace(/^(?:les|le|la|l|des|du|de la|de) (?!\d)/, "");
  if (m.genre === "heures") return /\d/.test(mots) ? heuresDemandees(`ventes ${mots}`) : null;
  if (m.genre === "serie") {
    // « Et de 8 000 ? » : la même limite, avec un autre montant.
    const seul = ici(`(?:(?:a|de|pour) )?${NOMBRE}`).exec(mots);
    if (seul && seul[0] === mots && !(m.de && m.a)) {
      const n = montant(seul[1]!, seul[2]);
      return { ...m, ...(m.de ? { de: n } : { a: n }) };
    }
    const suivante = borneEcrite(mots);
    return suivante && !/[a-z]{3,}/.test(mots.replace(suivante.dit, ""))
      ? serieDemandee(`jours de suite ${mots}`)
      : null;
  }
  if (m.genre === "tenir_baisse") {
    const p = /^(?:de )?(\d{1,2}(?:,\d+)?) ?(?:%|pour ?cents?)$/.exec(mots)?.[1];
    return p && /[1-9]/.test(p) ? { ...m, pct: p.replace(",", ".") } : null;
  }
  if (m.genre === "prix_achat") {
    const p = /^(?:de )?(\d{1,3}(?:,\d+)?) ?(?:%|pour ?cents?)$/.exec(mots)?.[1];
    if (p && /[1-9]/.test(p)) return { ...m, pct: p.replace(",", ".") };
    return /^[a-z]{3,}$/.test(mots) &&
      !/^(?:hier|demain|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|pourquoi|comment|alors)$/.test(
        mots,
      )
      ? { ...m, quoi: mots }
      : null;
  }
  if (m.genre === "par_couvert")
    return /^(?:desserts?|entrees?|plats?|cafes?|vins?|bieres?|cocktails?|fromages?|digestifs?|aperitifs?)$/.test(mots)
      ? { ...m, quoi: mots }
      : null;
  return null;
}
