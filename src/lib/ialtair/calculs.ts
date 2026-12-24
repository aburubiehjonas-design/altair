/**
 * Questions d'IA.LTAIR qui demandent un calcul et non un total : « combien de jours au-dessus de 9 000 € », « semaine par
 * semaine », « il me manque combien pour faire 200 000 ». Sans cette lecture, le total du mois répondrait à la place.
 */
import { addDaysIso } from "@/lib/reports/period";
import { lirePeriode, MOTS_DE_PERIODE, type PeriodeLue } from "./periode";

const ici = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);
const NOMBRE = "(\\d+(?:,\\d+)?) ?(k|mille|millions?)?(?: ?(?:d )?(?:€|euros?))?";
/** « 10k », « 12,5 mille », « 9000 » : le montant écrit, en chaîne décimale. */
const montant = (n: string, milliers: string | undefined): string => {
  if (!milliers) return n.replace(",", ".");
  const [entier, decimales = ""] = n.split(","),
    zeros = milliers.startsWith("million") ? 6 : 3;
  return `${entier}${decimales.padEnd(zeros, "0").slice(0, zeros)}${decimales.length > zeros ? `.${decimales.slice(zeros)}` : ""}`;
};

export type Calcul =
  | { genre: "jours"; seuil: string; dessus: boolean; couverts: boolean }
  | { genre: "semaines"; mesure: "ca" | "couverts" | "ticket" | "achats" }
  | { genre: "mois"; seuil?: string; dessus?: boolean }
  | { genre: "postes"; sujet: "personnel" | "matiere" | "marge" }
  | { genre: "sauf"; rangs: readonly number[]; dit: string }
  | { genre: "mediane" }
  | { genre: "duree"; cible: string }
  | { genre: "trimestres" }
  | { genre: "part_jours"; rangs: readonly number[]; dit: string }
  | { genre: "financer"; montant: string; salaire: boolean }
  | { genre: "ticket_pour"; cible: string }
  | { genre: "couverts_a"; ticket: string; cible: string }
  | { genre: "plafond"; sujet: "personnel" | "matiere"; pct: string }
  | { genre: "familles"; parClient: boolean; alcool: boolean }
  | { genre: "manque"; cible: string }
  | { genre: "gain"; montant: string; sens: 1 | -1 }
  | { genre: "achats_par_mois" };

const JOURS = ici("(?:combien de|quels?|liste des?|nombre de|les) (?:jours?|journees?|fois)");
const DESSUS = ici(
  `(?:plus de|au dessus de|(?:depasse\\w*)(?: les| la barre des?)?|superieure?s? a|au moins) ${NOMBRE}(?! ?(?:couverts?|clients?|personnes?|heures?|h|%|jours?|minutes?))`,
);
const DESSOUS = ici(
  `(?:moins de|en dessous de|au dessous de|sous(?: les| la barre des?)?|inferieure?s? a) ${NOMBRE}(?! ?(?:couverts?|clients?|personnes?|heures?|h|%|jours?|minutes?))`,
);
/** Un autre sujet que les ventes : ces mots gardent la lecture habituelle. */
const AUTRE_SUJET = ici(
  "heures?|plannings?|equipe|personnel|salaires?|salariale|salaries?|absences?|conges?|repos|achats?|acheter?|factures?|fournisseurs?|livraisons?|commandes?|stocks?|couverts?|clients?|ticket|reservations?|haccp|temperatures?|avis|retards?|travaill\\w*|charges?|loyer|resultat|benefice|marge|matiere",
);
const SEMAINES = ici(
  "semaine (?:par|apres) semaine|(?:par|chaque) semaine|(?:quelle|meilleure|pire|plus mauvaise|plus (?:forte|faible)) semaine|semaine (?:la |le )?(?:plus|moins) (?:forte|faible|bonne|mauvaise)",
);
const PAR_MOIS = ici("evolu\\w*|mois (?:par|apres) mois|par mois|chaque mois");
const VENTES = ici("ca|chiffres?|ventes?|vendu\\w*|recettes?|fait");
const BOISSON = ici("boissons?|bar");
const NOURRITURE = ici("nourriture|solide|alimentaire|manger|cuisine|plats?");

const EN_COUVERTS = ici("(plus|moins) de (\\d+) (?:couverts?|clients?|personnes?)");
const SAUF = ici(
  "(?:hors|sans|sauf|hormis|excepte)(?: compter)?(?: les?| mes)? (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?ends?)s?",
);
const SEMAINE = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
const PART = ici("parts?|poids|pourcentages?|proportions?|represent\\w*|contre|vs|repartition");
/** « CA alcool », « combien de boissons vendues » : une famille entière, et non le total ni un produit qui porte ce mot. */
const FAMILLE_SEULE =
  /^(?:(?:combien|quel|est|le|la|les|l|mon|mes|de|d|du|des|en|on|j ai|a|ai|fait|vendue?s?|ventes?|ca|chiffres?|d affaires|euros?|total) )*(?:boissons?|alcools?|nourriture)(?= |$)(?! (?:sans|alcoolis\w*|non|chaudes?|fraiches?|froides?))/;
const POSTES = [
  ["personnel", ici("masse salariale|cout(?:s)? (?:du |de |des )?(?:personnel|main d oeuvre|salaires?)|salaires?")],
  ["matiere", ici("(?:couts?|ratio) (?:de |des |la )*(?:matieres?|marchandises)|food cost")],
  ["marge", ici("marges?(?: brutes?)?")],
] as const;

/** Une période d'au moins un mois et demi : la seule qu'on puisse découper en mois. */
const longue = (p: PeriodeLue | null): boolean => !!p && addDaysIso(p.period.from, 45) <= p.period.to;

/** `periode` : celle de la réponse d'avant, quand la question n'en dit pas (« et la marge ? » après six mois de salaires). */
export function calculDemande(
  texte: string,
  today: string,
  periode: PeriodeLue | null = lirePeriode(texte, today),
): Calcul | null {
  const autre = AUTRE_SUJET.test(texte);
  const clients =
    JOURS.test(texte) && !/(?<= |^)(?:tables?|reservations?|groupes?)(?= |$)/.test(texte)
      ? EN_COUVERTS.exec(texte)
      : null;
  if (clients) return { genre: "jours", seuil: clients[2]!, dessus: clients[1] === "plus", couverts: true };
  if (ici("(?:combien de|quels?|nombre de|les) mois").test(texte) && !autre) {
    const plus = DESSUS.exec(texte),
      m = plus ?? DESSOUS.exec(texte);
    if (m) return { genre: "mois", seuil: montant(m[1]!, m[2]), dessus: !!plus };
  }
  const a = ici(
    `combien de (?:couverts?|clients?|personnes?) a ${NOMBRE} pour (?:faire|atteindre|avoir) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (a && /[1-9]/.test(a[1]!))
    return { genre: "couverts_a", ticket: montant(a[1]!, a[2]), cible: montant(a[3]!, a[4]) };
  const ticket = ici(
    `(?:ticket|panier)(?: moyen)? (?:\\w+ ){0,4}(?:pour|si je veux) (?:faire|atteindre|avoir) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (ticket && !/par (?:mois|semaine|an)(?= |$)/.test(texte))
    return { genre: "ticket_pour", cible: montant(ticket[1]!, ticket[2]) };
  const financer =
    ici(
      `(?:combien de|quel) (?:ca|chiffres?|ventes?) (?:\\w+ ){0,5}(?:financer|payer|couvrir|amortir|rembourser) (?:\\w+ ){0,5}${NOMBRE}`,
    ).exec(texte) ??
    ici(
      `si (?:j |on |je |nous )?(?:embauche\\w*|recrute\\w*|achete\\w*|investi\\w*|loue\\w*) (?:\\w+ ){0,5}${NOMBRE} (?:\\w+ ){0,5}combien de (?:ca|chiffre|ventes)`,
    ).exec(texte);
  if (financer && montant(financer[1]!, financer[2]).split(".")[0]!.length >= 3)
    return {
      genre: "financer",
      montant: montant(financer[1]!, financer[2]),
      salaire: /(?<= |^)(?:salaires?|salariee?s?|embauche\w*|recrute\w*|employee?s?|net|brut)(?= |$)/.test(texte),
    };
  const plafond = ici(
    "(masse salariale|personnel|salaires?|achats?|matieres?|marchandises) (?:\\w+ ){0,3}(?:pour )?(?:rester|etre|tenir|ne pas depasser) (?:\\w+ ){0,2}?(\\d{1,2}(?:,\\d+)?) ?(?:%|pour cent|pourcents?)",
  ).exec(texte);
  if (plafond)
    return {
      genre: "plafond",
      sujet: /masse|personnel|salaire/.test(plafond[1]!) ? "personnel" : "matiere",
      pct: plafond[2]!.replace(",", "."),
    };
  if (
    ici("(?:quel|meilleur|pire|par|chaque|combien de) trimestres?|trimestre (?:par|apres) trimestre").test(texte) &&
    !autre
  )
    return { genre: "trimestres" };
  const partJours = autre
    ? null
    : ici(
        "(?:parts?|pourcentages?|proportions?|%) (?:.* )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?ends?)s?",
      ).exec(texte)?.[1];
  if (partJours) {
    const i = SEMAINE.indexOf(partJours);
    return { genre: "part_jours", rangs: i < 0 ? [5, 6] : [i], dit: i < 0 ? "le week-end" : `le ${partJours}` };
  }
  const sauf = autre ? null : SAUF.exec(texte)?.[1];
  if (sauf) {
    const i = SEMAINE.indexOf(sauf);
    return { genre: "sauf", rangs: i < 0 ? [5, 6] : [i], dit: i < 0 ? "week-ends" : `${sauf}s` };
  }
  if (ici("medianes?").test(texte) && !autre) return { genre: "mediane" };
  const duree = ici(
    `(?:combien de (?:temps|jours)|quand) (?:\\w+ ){0,6}?(?:faire|atteindre|arriver a) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (duree && !autre && montant(duree[1]!, duree[2]).split(".")[0]!.length >= 4)
    return { genre: "duree", cible: montant(duree[1]!, duree[2]) };
  if (PAR_MOIS.test(texte) && longue(periode) && !ici("objectifs?|previsions?|prevu\\w*|ca").test(texte)) {
    const poste = POSTES.find(([, re]) => re.test(texte));
    if (poste && !/nettes?|par (?:couvert|plat|produit|heure)/.test(texte)) return { genre: "postes", sujet: poste[0] };
  }
  if (JOURS.test(texte) && !autre) {
    const plus = DESSUS.exec(texte),
      moins = plus ? null : DESSOUS.exec(texte);
    const m = plus ?? moins;
    if (m) return { genre: "jours", seuil: montant(m[1]!, m[2]), dessus: !!plus, couverts: false };
  }
  const si = ici(
    `si (?:je |on |nous )?(?:fais|faisais|fait|faisait|vends?|vendais|realise|gagne) ${NOMBRE} (?:\\w+ ){0,3}?(?:de |en )(plus|moins)`,
  ).exec(texte);
  if (si) return { genre: "gain", montant: montant(si[1]!, si[2]), sens: si[3] === "plus" ? 1 : -1 };
  const cible = ici(
    `(?:atteindre|arriver a|aller a|faire|manque (?:\\w+ )?pour|finir (?:\\w+ ){0,3}?a|terminer (?:\\w+ ){0,3}?a|depasser) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (
    cible &&
    !autre &&
    /(?<= |^)(?:manque|reste|par jour|faut|dois|encore|vais|va|arriver|possible)(?= |$)/.test(texte) &&
    montant(cible[1]!, cible[2]).split(".")[0]!.length >= 4
  )
    return { genre: "manque", cible: montant(cible[1]!, cible[2]) };
  if (/(?<= |^)achats?(?= |$)/.test(texte) && /(?<= |^)moyen\w*(?= |$)/.test(texte) && /par mois/.test(texte))
    return { genre: "achats_par_mois" };
  if (
    BOISSON.test(texte) &&
    /(?<= |^)(?:clients?|couverts?|personnes?)(?= |$)/.test(texte) &&
    /(?<= |^)(?:par|depens\w*|consomm\w*)(?= |$)/.test(texte)
  )
    return { genre: "familles", parClient: true, alcool: false };
  if (/(?<= |^)boissons?(?= |$)/.test(texte) && NOURRITURE.test(texte) && !autre)
    return { genre: "familles", parClient: false, alcool: false };
  const alcool = ici("alcools?|alcoolise\\w*").test(texte);
  if (
    !autre &&
    (((alcool || ici("boissons?|nourriture|cuisine").test(texte)) && PART.test(texte)) ||
      (FAMILLE_SEULE.test(texte) && (VENTES.test(texte) || (!/nourriture/.test(texte) && !!periode))))
  )
    return { genre: "familles", parClient: false, alcool };
  if (SEMAINES.test(texte)) {
    // « Combien de beurre je consomme par semaine » ne parle pas des ventes.
    if (!autre && !/(?<= |^)(?:consomm\w*|utilis\w*|kilos?|litres?)(?= |$)/.test(texte))
      return { genre: "semaines", mesure: "ca" };
    if (!/(?<= |^)(?:heures?|jours?|repos|contrats?|fournisseurs?|plannings?|reservations?)(?= |$)/.test(texte)) {
      if (/(?<= |^)(?:ticket|panier)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "ticket" };
      if (/(?<= |^)(?:couverts?|clients?)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "couverts" };
      if (/(?<= |^)achats(?= |$)/.test(texte)) return { genre: "semaines", mesure: "achats" };
    }
  }
  if (PAR_MOIS.test(texte) && VENTES.test(texte) && !autre) {
    // Une année entière a déjà sa réponse, mois par mois et classée.
    if (longue(periode) && (periode!.nature !== "annee" || /evolu/.test(texte))) return { genre: "mois" };
  }
  return null;
}

/** « CA desserts novembre », comme on l'écrit au téléphone : « CA des desserts ». Sans le « des », le total répondrait. */
export const relireRaccourci = (texte: string): string =>
  texte
    .replace(
      /^((?:le |la |les |mon |mes )?(?:ca|ventes?|chiffres?(?: d affaires)?)) (?=(?:pizzas?|desserts?|entrees?|plats?|burgers?|cocktails?|vins?|bieres?|cuisine|menus?|salades?|pates|glaces?|softs?|sodas?|viandes?|poissons?|terrasse|salle|comptoir|bar|etage|jardin|patio|rooftop)(?= |$))/,
      "$1 des ",
    )
    // « Factures metro novembre » : celles d'un fournisseur, et non les factures à payer.
    .replace(
      /^((?:les |mes )?(?:factures?|achats)) (?!impaye|paye|fourniss|recue|valid|achat|en |a |de |du |chez |par |semaine|mois|moyen|viande|boisson|alcool|legume|poisson|nourriture)([a-z]{4,}) ((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?)$/,
      (tout, quoi: string, qui: string, quand: string) =>
        /^(?:janvier|fevrier|mars|avril|juin|juillet|aout|septembre|octobre|novembre|decembre)$/.test(qui)
          ? tout
          : `${quoi} chez ${qui} en ${quand}`,
    )
    // « Salaire Camille » : la même question que « salaire de Camille ».
    .replace(/^(?:le )?(salaire|fiche de paie|paie) ([a-z]{3,})$/, (tout, quoi: string, qui: string) =>
      MOTS_DE_PERIODE.has(qui) ||
      /^(?:moyens?|brut|net|charge|minimum|maximum|mini|maxi|total|patron|gerant|equipe|horaire)$/.test(qui)
        ? tout
        : `${quoi} de ${qui}`,
    )
    // « De plus que l'an dernier en novembre » : novembre face au même mois un an avant, et non ce mois-ci.
    .replace(
      /(?<= |^)(?:que|qu) (l an dernier|l annee derniere|l an passe|l annee passee) (en [a-z]+)$/,
      "$2 par rapport a $1",
    )
    .replace(
      /^(?:une? |la |les )?(?:projections?|previsions?|estimations?) (?:de |a |pour |jusqu a )?(?:la )?fin (?:de l |d )annee$/,
      "prevision du ca de cette annee",
    )
    .replace(
      /(?<= |^)si (?:je |on |nous )?perd(?:s|ons)? (\d{1,5} (?:couverts?|clients?))(?= |$)/,
      "si j ai $1 de moins",
    )
    // « Heures par semaine en novembre » : les heures faites, et non la durée légale.
    .replace(/^(?:nombre d |combien d )?heures? par semaine (?=(?:en|de|depuis|ce|cette) )/, "heures travaillees ");

const ECART = ici(
  "differences?|ecarts?|baisse\\w*|hausses?|augment\\w*|evolu\\w*|progress\\w*|croissance|chang\\w*|perdu|gagne|compar\\w*|(?:en|de) (?:plus|moins)",
);
/**
 * « La différence entre novembre et octobre » : deux périodes à comparer, et non la plage qui va de l'une à l'autre. La plus
 * récente passe devant. « Croissance depuis l'an dernier » : cette année face à la précédente.
 */
export function relireEcart(texte: string, today: string): string {
  if (!ECART.test(texte)) return texte;
  const depuis =
    /(?<= |^)depuis (l annee derniere|l an dernier|l an passe|l annee passee|le mois dernier|la semaine derniere)(?= |$)/.exec(
      texte,
    );
  if (depuis) {
    const ici = /semaine/.test(depuis[1]!) ? "cette semaine" : /mois/.test(depuis[1]!) ? "ce mois ci" : "cette annee";
    return `${texte.replace(depuis[0], "").trim()} ${ici} par rapport a ${depuis[1]}`;
  }
  const m = /(?<= |^)entre (?:le |la |l )?(.+?) et (?:le |la |l )?(.+)$/.exec(texte);
  if (!m) return texte;
  const a = lirePeriode(m[1]!, today),
    b = lirePeriode(m[2]!, today);
  if (!a || !b || a.entiere.from === b.entiere.from) return texte;
  const [recente, ancienne] = a.entiere.from > b.entiere.from ? [m[1], m[2]] : [m[2], m[1]];
  const reste = texte.slice(0, m.index).trim();
  return `${reste} ${recente} par rapport a ${ancienne}`.trim();
}

/** « Sans les lundis », « la part du samedi », « semaine par semaine » : ces mots ne sont pas la période demandée. */
export const sansMotsDuCalcul = (texte: string, c: Calcul): string =>
  c.genre === "semaines"
    ? texte
        .replace(/(?<= |^)(?:semaine (?:par|apres)|par|chaque) semaine(?= |$)/, "")
        .replace(/ +/g, " ")
        .trim()
    : c.genre === "sauf"
      ? texte.replace(SAUF, "").replace(/ +/g, " ").trim()
      : c.genre === "part_jours"
        ? texte
            .replace(
              /(?<= |^)(?:du |de |le |les |des )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?(?= |$)/,
              "",
            )
            .trim()
        : texte;

const jourDe = (rangs: readonly number[]) => (rangs.length > 1 ? "week end" : SEMAINE[rangs[0]!]!);
const ecrit = (n: string) => `${n.replace(".", ",")} euros`;
/** La question courte d'un calcul, relue telle quelle par `calculDemande` : elle suit la conversation (« et en octobre ? »). */
export function phraseDuCalcul(c: Calcul): string {
  switch (c.genre) {
    case "jours":
      return `combien de jours a ${c.dessus ? "plus" : "moins"} de ${c.couverts ? `${c.seuil} couverts` : ecrit(c.seuil)}`;
    case "semaines":
      return `${{ ca: "ventes", couverts: "couverts", ticket: "ticket moyen", achats: "achats" }[c.mesure]} semaine par semaine`;
    case "mois":
      return c.seuil ? `combien de mois a ${c.dessus ? "plus" : "moins"} de ${ecrit(c.seuil)}` : "evolution des ventes";
    case "postes":
      return `evolution ${{ personnel: "de la masse salariale", matiere: "du cout matiere", marge: "de la marge" }[c.sujet]}`;
    case "sauf":
      return `ventes sans les ${jourDe(c.rangs)}s`;
    case "part_jours":
      return `part du ${jourDe(c.rangs)}`;
    case "mediane":
      return "mediane des ventes";
    case "duree":
      return `combien de temps pour faire ${ecrit(c.cible)}`;
    case "trimestres":
      return "ventes par trimestre";
    case "financer":
      return `combien de ca pour financer ${c.salaire ? "un salaire de " : ""}${ecrit(c.montant)}`;
    case "ticket_pour":
      return `ticket moyen pour faire ${ecrit(c.cible)}`;
    case "couverts_a":
      return `combien de couverts a ${ecrit(c.ticket)} pour faire ${ecrit(c.cible)}`;
    case "plafond":
      return `${c.sujet === "personnel" ? "masse salariale" : "achats"} pour rester a ${c.pct.replace(".", ",")} %`;
    case "familles":
      return c.parClient ? "boissons par client" : c.alcool ? "part de l alcool" : "boissons contre nourriture";
    case "manque":
      return `combien il manque pour ${ecrit(c.cible)}`;
    case "gain":
      return `si je fais ${ecrit(c.montant)} de ${c.sens > 0 ? "plus" : "moins"}`;
    case "achats_par_mois":
      return "achats moyens par mois";
  }
}

const SEUL = new RegExp(
  `^(?:et )?(?:(?:pour|de|avec|a|si|je|fais|faire|atteindre|vends) )*${NOMBRE}(?: (?:de|en) (plus|moins))?$`,
);
const SEUIL_SEUL = new RegExp(
  `^(?:et )?(?:a |avec |les jours a )?(plus de|au dessus de|moins de|en dessous de|sous) (?:les )?${NOMBRE}$`,
);
const JOUR_SEUL =
  /^(?:et )?(?:sans |hors |sauf )?(?:le |les |du |des |de |la part du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?$/;
/** « Et pour 220 000 ? », « et en dessous de 5 000 ? », « et du dimanche ? » : le calcul d'avant, avec ce seul changement. */
export function suiteDuCalcul(texte: string, c: Calcul): Calcul | null {
  const jour = JOUR_SEUL.exec(texte)?.[1];
  if (jour && (c.genre === "sauf" || c.genre === "part_jours"))
    return calculDemande(`${c.genre === "sauf" ? "ventes sans les" : "part du"} ${jour}`, "2026-01-01", null);
  const borne = SEUIL_SEUL.exec(texte);
  if (borne && ((c.genre === "jours" && !c.couverts) || (c.genre === "mois" && c.seuil)))
    return { ...c, seuil: montant(borne[2]!, borne[3]), dessus: /plus|dessus/.test(borne[1]!) };
  const m = SEUL.exec(texte);
  // « Et 2025 ? » demande une année.
  if (m && !/^20[1-4]\d$/.test(m[1]!)) {
    const n = montant(m[1]!, m[2]);
    switch (c.genre) {
      case "jours":
        return { ...c, seuil: n };
      case "mois":
        return c.seuil ? { ...c, seuil: n } : null;
      case "manque":
      case "duree":
      case "ticket_pour":
      case "couverts_a":
        return { ...c, cible: n };
      case "financer":
        return { ...c, montant: n };
      case "gain":
        return { ...c, montant: n, sens: m[3] ? (m[3] === "plus" ? 1 : -1) : c.sens };
      default:
        return null;
    }
  }
  if (c.genre === "manque" && /^(?:et )?(?:ca fait combien )?par jour$/.test(texte)) return c;
  if (c.genre === "semaines") {
    const mesure = /^(?:et )?(?:les? |mes |mon )?(ca|ventes|couverts|clients|ticket(?: moyen)?|achats)$/.exec(
      texte,
    )?.[1];
    if (mesure)
      return {
        genre: "semaines",
        mesure:
          /ca|ventes/.test(mesure) && mesure !== "achats"
            ? "ca"
            : mesure.startsWith("ticket")
              ? "ticket"
              : mesure === "achats"
                ? "achats"
                : "couverts",
      };
  }
  if (c.genre === "postes" || (c.genre === "mois" && !c.seuil)) {
    const reste = /^(?:et )?(?:la |le |les |ma |mon |mes )?(.+)$/.exec(texte)?.[1] ?? "";
    if (/^(?:ca|ventes)$/.test(reste)) return { genre: "mois" };
    if (/^(?:masse salariale|personnel|salaires)$/.test(reste)) return { genre: "postes", sujet: "personnel" };
    if (/^(?:cout )?matieres?$/.test(reste)) return { genre: "postes", sujet: "matiere" };
    if (/^marge(?: brute)?$/.test(reste)) return { genre: "postes", sujet: "marge" };
  }
  return null;
}
