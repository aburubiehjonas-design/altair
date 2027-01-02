/**
 * Questions d'IA.LTAIR qui posent une limite sur autre chose que les ventes d'un jour : « combien de soirs à plus de
 * 4 000 € », « quels mois la masse salariale a dépassé 35 % », « combien de mois en perte », « plats à plus de 20 € ».
 */
import { borneEcrite, ici, pourcentageEcrit } from "./bornes";
import { serviceDemande } from "./precision";

interface Borne {
  /** Au-dessus de ce nombre ; `compris` : « au moins ». */
  de?: string;
  /** En dessous de ce nombre. Avec `de` : « entre … et … », bornes comprises. */
  a?: string;
  compris?: true;
}
export type SujetDuMois = "personnel" | "matiere" | "marge" | "resultat";
export type Seuil =
  /** Les mois un par un, face à un montant ou à une part du CA. */
  | ({ genre: "mois_a"; sujet: SujetDuMois; unite: "pct" | "eur" } & Borne)
  /** Les jours, les semaines ou les mois, face à un montant d'achats. */
  | ({ genre: "achats_a"; unite: "jours" | "semaines" | "mois" } & Borne)
  /** Les midis ou les soirs un par un. `rangs` : seulement ces jours de la semaine (lundi = 0). */
  | ({
      genre: "service_a";
      service: "midi" | "soir";
      mesure: "ca" | "couverts";
      rangs?: readonly number[];
      derniere?: true;
    } & Borne)
  /** « Le meilleur soir de novembre ». `semaine` : « de la semaine », donc quel jour de la semaine. */
  | {
      genre: "service_palmares";
      service: "midi" | "soir";
      sens: "haut" | "bas";
      rangs?: readonly number[];
      semaine?: true;
      /** « Ça vaut le coup d'ouvrir le lundi midi ? » : ce jour-là parmi les autres. */
      vise?: number;
    }
  /** « Les desserts à plus de 8 € » : le prix de vente moyen, et non le stock. `quoi` : seulement cette famille. */
  | ({ genre: "prix_carte"; quoi?: string } & Borne)
  /** « Les ventes sans fiche technique ». */
  | { genre: "sans_fiche" }
  /** « Si je baisse la masse salariale de 2 points ». */
  | { genre: "points"; sujet: "personnel" | "matiere"; points: string; sens: 1 | -1 }
  /** « Mon panier moyen le midi » : à côté de celui du soir. */
  | { genre: "ticket_service"; service: "midi" | "soir"; couverts?: true }
  /** « Combien va me coûter le planning de la semaine prochaine ? » */
  | { genre: "cout_planning" }
  /** « Ce qui se vend le mieux le dimanche » : tous les dimanches récents, et non le dernier. */
  | { genre: "ventes_du_jour"; rangs: readonly number[]; sens: "haut" | "bas" }
  /** « Ce qui se vend le mieux le soir », « le samedi soir ». Sans jour nommé : tous les jours de la période. */
  | { genre: "ventes_du_service"; service: "midi" | "soir"; rangs?: readonly number[]; sens: "haut" | "bas" };

const SEMAINE = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
const JOUR = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const SERVICE = "(?:midis?|soirs?|soirees?|dejeuners?|diners?|services? (?:du |de )?(?:midi|soir))";
const COMBIEN = "(?:combien de|nombre de|quels?|quelles?|liste des)";
const JOURS_DITS = `${JOUR}s?(?:(?: ${SERVICE})? (?:et|ou) (?:(?:les|des|de) )?${JOUR}s?)*`;
/** Les midis ou les soirs qu'on compte. « Ce soir, plus de 4 000 ? » désigne un seul service. */
const DES_SERVICES = new RegExp(
  `(?<= |^)(?:${COMBIEN} (?:(?<j1>${JOURS_DITS}) )?${SERVICE}|(?:(?:les|mes|nos|des) |^)(?:(?<j2>${JOURS_DITS}) )?(?:midis|soirs|soirees|dejeuners|diners)|(?<derniere>derniere?s?) (?:(?<j3>${JOURS_DITS}) )?${SERVICE})(?= |$)`,
);
const DES_JOURS = ici(
  `${COMBIEN} (?:jours|fois)|^jours|les jours|(?:quand|la derniere fois)(?= .*(?:fait|faisons|depasse|eu)(?= |$))`,
);
const AUTRE_SUJET = ici(
  "heures?|plannings?|equipe|personnel|salaires?|salariale|salaries?|absences?|conges?|repos|achats?|achete\\w*|factures?|fournisseurs?|commandes?|stocks?|ticket|reserv\\w*|haccp|avis|retards?|travaill\\w*|charges?|loyer|resultat|benefice|marge|matiere|tables?",
);
const rangsDe = (dit: string | undefined) => SEMAINE.flatMap((j, i) => (dit?.includes(j) ? [i] : []));
const borneSeule = ({ de, a, compris }: Borne): Borne => ({
  ...(de ? { de } : {}),
  ...(a ? { a } : {}),
  ...(compris ? { compris } : {}),
});

const FORT = "meilleure?s?|records?|plus (?:gros(?:ses?)?|forte?s?|bon(?:ne)?s?|belles?)";
const FAIBLE = "pires?|plus (?:mauvaise?s?|faibles?|calmes?|petite?s?)|moins (?:bon(?:ne)?s?|forte?s?)";
const rangDuService = (adjectif: string) =>
  new RegExp(
    `(?<= |^)(?:${adjectif}) (?:(?:de |d )?(?:mes|tous les|des|du) )?(?:(${JOUR})s? )?${SERVICE}(?= |$)|(?<= |^)(?:quel |le |mon )(?:(${JOUR})s? )?(?:midi|soir|diner|dejeuner) (?:(?:a|qui|ete|etait|est|on|fait|marche|a t il) ){0,4}(?:(?:le|la) )?(?:${adjectif})(?= |$)`,
  );
const RANGS = [
  ["haut", rangDuService(`${FORT}|mieux`)],
  ["bas", rangDuService(FAIBLE)],
] as const;
/** « Quel soir marche le mieux ? », « quel midi je fais le moins de ventes ? » : un jour de la semaine, en moyenne. */
const QUEL_SERVICE = ici(
  "quels? (?:midi|soir) (?:(?:est ce que|qui) )?(?:je |on |nous |ca )?(?:marche|marchent|fais|fait|faisons|travaille|travaillons|vends|vend) le (plus|mieux|moins)(?: de (?:ventes?|ca|chiffre|monde|couverts?))?",
);
const OUVRIR = ici("ouvrir|ouvre|ouvert|fermer|ferme|vaut|utile|sert a quelque chose|rentable");
const PAS_UN_RANG = ici(
  "que|qu|produits?|plats?|desserts?|vins?|boissons?|serveu\\w*|heures?|ou|menus?|formules?|midi et (?:le )?soir",
);

function serviceEtLimite(texte: string): Seuil | null {
  const service = serviceDemande(texte);
  if (!service || AUTRE_SUJET.test(texte)) return null;
  const borne = borneEcrite(texte);
  if (borne) {
    const m = DES_SERVICES.exec(texte);
    if (!m && !DES_JOURS.test(texte)) return null;
    // « Soirs à plus de 30 » : un montant de ventes s'écrit en euros, en milliers ou avec trois chiffres.
    if (!borne.personnes && !/€|euros?/.test(borne.dit) && (borne.de ?? borne.a!).split(".")[0]!.length < 3)
      return null;
    const g = m?.groups ?? {};
    const rangs = rangsDe(g.j1 ?? g.j2 ?? g.j3);
    return {
      genre: "service_a",
      service,
      mesure: borne.personnes ? "couverts" : "ca",
      ...borneSeule(borne),
      ...(rangs.length ? { rangs } : {}),
      ...(g.derniere || ici("la derniere fois|quand").test(texte) ? { derniere: true as const } : {}),
    };
  }
  const vise = OUVRIR.test(texte) ? new RegExp(`(?:le|les|du) (${JOUR})s? ${SERVICE}(?= |$)`).exec(texte)?.[1] : null;
  if (vise) return { genre: "service_palmares", service, sens: "haut", semaine: true, vise: SEMAINE.indexOf(vise) };
  if (PAS_UN_RANG.test(texte)) return null;
  const quel = QUEL_SERVICE.exec(texte)?.[1];
  if (quel) return { genre: "service_palmares", service, sens: quel === "moins" ? "bas" : "haut", semaine: true };
  for (const [sens, re] of RANGS) {
    const m = re.exec(texte);
    if (!m) continue;
    const rangs = rangsDe(m[1] ?? m[2]);
    return {
      genre: "service_palmares",
      service,
      sens,
      ...(rangs.length ? { rangs } : {}),
      ...(!rangs.length && /(?<= |^)de (?:la|ma) semaine$/.test(texte) ? { semaine: true as const } : {}),
    };
  }
  return null;
}

const DES_MOIS = ici(`${COMBIEN} mois|^mois|(?:les|mes) mois|(?:quand|la derniere fois)(?= .*(?:depasse|perte|perdu))`);
const SUJETS_DU_MOIS: readonly (readonly [SujetDuMois, RegExp])[] = [
  ["personnel", ici("masse salariale|(?:couts? (?:du |de )?)?personnel|salaires?|ratio personnel")],
  ["matiere", ici("(?:couts?|ratio)?(?: de| des| la)* ?(?:matieres?|marchandises)|food cost")],
  ["marge", ici("marges?(?: brutes?)?")],
  ["resultat", ici("resultats?|benefices?|gagne\\w*|perdu|perdais|perds|pertes?|deficits?")],
];
const EN_PERTE = ici(
  "(?:en |de |a )?(?:pertes?|deficits?)|deficitaires?|(?:perdu|perdais|perds) (?:\\w+ ){0,2}argent|dans le rouge|(?:resultat|benefice)s? negatifs?|(?:pas|non) (?:ete )?rentables?",
);
const RENTABLES = ici(
  "rentables?|beneficiaires?|gagne (?:\\w+ ){0,2}argent|(?:resultat|benefice)s? positifs?|dans le vert",
);

function moisEtLimite(texte: string): Seuil | null {
  if (!DES_MOIS.test(texte) || ici("prochains?|plats?|produits?|par mois").test(texte)) return null;
  const pct = pourcentageEcrit(texte),
    eur = pct ? null : borneEcrite(texte);
  const sujet = SUJETS_DU_MOIS.find(([, re]) => re.test(texte))?.[0];
  if (pct && sujet) return { genre: "mois_a", sujet, unite: "pct", ...borneSeule(pct) };
  // « Mois à plus de 500 € de matières » : un montant, et non des pour cent sans leur signe.
  if (eur && sujet && !eur.personnes && (/€|euros?/.test(eur.dit) || (eur.de ?? eur.a!).split(".")[0]!.length >= 3))
    return { genre: "mois_a", sujet, unite: "eur", ...borneSeule(eur) };
  // « Quel mois j'ai perdu de l'argent ? » : le classement des mois répond déjà, avec le pire.
  if (eur || pct || ici("quel mois").test(texte)) return null;
  if (EN_PERTE.test(texte)) return { genre: "mois_a", sujet: "resultat", unite: "eur", a: "0" };
  return RENTABLES.test(texte) ? { genre: "mois_a", sujet: "resultat", unite: "eur", de: "0" } : null;
}

const ACHATS = ici("achats?|achete\\w*|depense\\w* (?:chez|en marchandises?)|factures? d achats?");
const UNITE_ACHATS = new RegExp(`(?<= |^)(?:${COMBIEN} |les |mes |^)(jours?|fois|semaines?|mois)(?= |$)`);
function achatsEtLimite(texte: string): Seuil | null {
  if (
    !ACHATS.test(texte) ||
    ici("chez|fournisseurs?|produits?|viandes?|boissons?|par (?:jour|semaine|mois)").test(texte)
  )
    return null;
  const borne = borneEcrite(texte),
    u = UNITE_ACHATS.exec(texte)?.[1];
  if (!borne || borne.personnes || !u) return null;
  return {
    genre: "achats_a",
    unite: u.startsWith("sem") ? "semaines" : u === "mois" ? "mois" : "jours",
    ...borneSeule(borne),
  };
}

const CARTE = ici(
  `(?:${COMBIEN} |les |mes |des |nos |^)(plats?|produits?|articles?|desserts?|entrees?|boissons?|vins?|cocktails?|bieres?|pizzas?|menus?|formules?)`,
);
const PAS_UN_PRIX = ici(
  "fait|font|vendue?s?|rapport\\w*|ca|chiffre|ventes?|marges?|couts?|revien\\w*|fois|jours?|kg|kilos?|stocks?|inventaire|commande\\w*|achat\\w*|achete\\w*|fournisseurs?|factures?|par (?:jour|semaine|mois)|gagne\\w*|perte\\w*",
);
const SANS_FICHE =
  /(?<= |^)(?:sans|aucune|(?:pas|non)(?: encore)?(?: de| (?:relie|lie|rattache|associe)e?s? a(?: une)?)?|manqu\w*(?: de| une| des| la)?) (?:leur |la )?(?:fiches?(?: techniques?)?|recettes?)(?= |$)/;

/** « Le planning de samedi me coûte combien ? » : ce jour-là seulement, et non toute la semaine. */
const UN_SEUL_JOUR = ici(
  "hier|aujourd hui|ce soir|ce midi|demain|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\\d{1,2} (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)",
);
const CHANGE = "(baiss\\w*|redui\\w*|diminu\\w*|augment\\w*|mont\\w*|gagn\\w*|perd\\w*)";
const POSTE = "(masse salariale|personnel|salaires?|matieres?|marchandises|food cost)";
const N_POINTS = "(?:de |d )?(un|\\d{1,2}(?:,\\d+)?) points?";
/** « Je baisse la masse salariale de 2 points », « la masse salariale baisse d'un point », « je gagne 1 point de coût matière ». */
const POINTS = [
  [ici(`${CHANGE} (?:\\w+ ){0,4}${POSTE} ${N_POINTS}`), 1, 2, 3],
  [ici(`${POSTE} (?:\\w+ )?${CHANGE} ${N_POINTS}`), 2, 1, 3],
  [ici(`${CHANGE} (?:\\w+ )?${N_POINTS} (?:\\w+ ){0,3}${POSTE}`), 1, 3, 2],
] as const;
/** Le compte seul : une moyenne, une comparaison ou une réservation gardent leur propre réponse. */
const COUVERTS =
  /^(?!.*(?<= |^)(?:reserv\w*|travaill\w*|bosse\w*|equipe|planning|service|faut|manqu\w*|ce soir|demain|prochaine?s?|moyenne?s?|par|que|qu|contre|compar\w*|quels?|quelles?|prevu\w*|attendu\w*|heures?|jours?|et)(?= |$)).*(?<= |^)(?:couverts|combien de (?:clients|personnes|monde))(?= |$)/;
const TICKET = ici("(?:ticket|panier)s?(?: moyens?)?");
const COUT_PLANNING = ici(
  "(?:cout\\w*|coute\\w*|prix) (?:\\w+ ){0,3}plannings?|plannings? (?:\\w+ ){0,5}(?:coute\\w*|cout)|masse salariale (?:prevue|planifiee)",
);
const SE_VEND = ici(
  "vend(?:ent|u|us|ue|ues)? (?:\\w+ )?le (?:plus|mieux|moins)|(?:top|flop|meilleures|pires) (?:\\w+ ){0,2}ventes|(?:plus|moins|mieux) vendu\\w*|(?:plats?|produits?|formules?|menus?) (?:\\w+ ){0,2}(?:plus|moins) (?:commandee?s?|demandee?s?|consommee?s?|prise?s?)|(?:plats?|produits?) (?:qui |que |les |mes |clients? |on ){0,3}(?:commandent|commande|prennent|prend|part|partent|sort|sortent|marche|marchent) le (?:plus|moins|mieux)",
);
const LE_JOUR = ici("(?:le|les|du) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?");

function autresCalculs(texte: string): Seuil | null {
  for (const [re, verbe, poste, nb] of POINTS) {
    const m = re.exec(texte);
    const n = m?.[nb] === "un" ? "1" : m?.[nb]?.replace(",", ".");
    if (m && n && /[1-9]/.test(n))
      return {
        genre: "points",
        sujet: /masse|personnel|salaire/.test(m[poste]!) ? "personnel" : "matiere",
        points: n,
        // « Gagner un point » de coût, c'est le baisser.
        sens: /^(?:augment|mont|perd)/.test(m[verbe]!) ? 1 : -1,
      };
  }
  const service = TICKET.test(texte) ? serviceDemande(texte) : null;
  if (service && !/\d+ ?(?:€|euros?)|tickets? resto|restaurants?/.test(texte))
    return { genre: "ticket_service", service };
  // « Combien de couverts hier soir ? » : ceux du service, et non ceux de la journée.
  const servis = COUVERTS.test(texte.replace(/^et /, "").replace(/ il y a \d+ jours(?= |$)/, ""))
    ? serviceDemande(texte)
    : null;
  if (servis && !/\d+ ?(?:€|euros?|couverts?|clients?|personnes?)/.test(texte))
    return { genre: "ticket_service", service: servis, couverts: true };
  if (COUT_PLANNING.test(texte) && !ici("heures?").test(texte) && !UN_SEUL_JOUR.test(texte))
    return { genre: "cout_planning" };
  const vendus = SE_VEND.test(texte) && !ici("serveu\\w*|jours?|semaines?|quand").test(texte);
  const jour = vendus && !ici("derniere?s?|passe|prochain\\w*").test(texte) ? LE_JOUR.exec(texte)?.[1] : null;
  const i = jour ? SEMAINE.indexOf(jour) : -1;
  const rangs = jour ? { rangs: i < 0 ? [5, 6] : [i] } : null;
  const sens = ici("moins|flop|pires").test(texte) ? "bas" : "haut";
  const moment =
    vendus &&
    !ici(
      "quels? (?:midis?|soirs?)|desserts?|entrees?|vins?|bieres?|cocktails?|boissons?|cafes?|fromages?|pizzas?|burgers?|cartes?",
    ).test(texte)
      ? serviceDemande(texte)
      : null;
  if (moment) return { genre: "ventes_du_service", service: moment, ...rangs, sens };
  if (rangs && !ici("midis?|soirs?").test(texte)) return { genre: "ventes_du_jour", ...rangs, sens };
  return null;
}

export function seuilDemande(texte: string): Seuil | null {
  if (
    SANS_FICHE.test(texte) &&
    ici("ventes?|vendue?s?|plats?|produits?|articles?|carte").test(texte) &&
    !ici("salarie\\w*|employe\\w*|clients?|stocks?|fournisseurs?|comment|pourquoi").test(texte)
  )
    return { genre: "sans_fiche" };
  const lu = autresCalculs(texte) ?? achatsEtLimite(texte) ?? moisEtLimite(texte) ?? serviceEtLimite(texte);
  if (lu) return lu;
  const carte = PAS_UN_PRIX.test(texte) ? null : CARTE.exec(texte)?.[1];
  if (carte) {
    const quoi = /^(?:produit|article)/.test(carte) ? {} : { quoi: carte.replace(/s?$/, "s") };
    const borne = borneEcrite(texte);
    if (borne && !borne.personnes && /€|euros?/.test(borne.dit))
      return { genre: "prix_carte", ...quoi, ...borneSeule(borne) };
  }
  return null;
}

const nombre = (n: string) => n.replace(".", ",");
const limiteDite = (c: Borne, unite: string) =>
  c.de && c.a
    ? `entre ${nombre(c.de)} et ${nombre(c.a)} ${unite}`
    : c.de
      ? `${c.compris ? "a au moins" : "a plus de"} ${nombre(c.de)} ${unite}`
      : `a moins de ${nombre(c.a!)} ${unite}`;
const DU_MOIS = {
  personnel: "de masse salariale",
  matiere: "de cout matiere",
  marge: "de marge",
  resultat: "de resultat",
} as const;
/** La question courte, relue telle quelle par `seuilDemande`. */
export function phraseDuSeuil(c: Seuil): string {
  const jours = (rangs?: readonly number[]) => (rangs ? `${rangs.map((i) => `${SEMAINE[i]}s`).join(" et ")} ` : "");
  switch (c.genre) {
    case "mois_a":
      if (c.sujet === "resultat" && c.unite === "eur" && c.a === "0") return "combien de mois en perte";
      if (c.sujet === "resultat" && c.unite === "eur" && c.de === "0") return "combien de mois rentables";
      return `combien de mois ${limiteDite(c, c.unite === "pct" ? "%" : "euros")} ${DU_MOIS[c.sujet]}`;
    case "achats_a":
      return `combien de ${c.unite} ${limiteDite(c, "euros")} d achats`;
    case "service_a":
      return `${c.derniere ? "derniers" : "combien de"} ${jours(c.rangs)}${c.service}s ${limiteDite(c, c.mesure === "couverts" ? "couverts" : "euros")}`;
    case "service_palmares":
      if (c.vise !== undefined) return `ouvrir le ${SEMAINE[c.vise]} ${c.service}`;
      return `${c.sens === "haut" ? "meilleur" : "pire"} ${c.rangs ? `${SEMAINE[c.rangs[0]!]} ` : ""}${c.service}${c.semaine ? " de la semaine" : ""}`;
    case "prix_carte":
      return `les ${c.quoi ?? "produits"} ${limiteDite(c, "euros")}`;
    case "sans_fiche":
      return "ventes sans fiche technique";
    case "points":
      return `si je ${c.sens > 0 ? "monte" : "baisse"} ${c.sujet === "personnel" ? "la masse salariale" : "les matieres"} de ${nombre(c.points)} points`;
    case "ticket_service":
      return c.couverts ? `combien de couverts le ${c.service}` : `ticket moyen le ${c.service}`;
    case "cout_planning":
      return "cout du planning";
    case "ventes_du_jour":
      return `ce qui se vend le ${c.sens === "haut" ? "mieux" : "moins"} le ${c.rangs.length > 1 ? "week end" : SEMAINE[c.rangs[0]!]}`;
    case "ventes_du_service":
      return `ce qui se vend le ${c.sens === "haut" ? "mieux" : "moins"} ${c.rangs ? `le ${c.rangs.length > 1 ? "week end" : SEMAINE[c.rangs[0]!]} ${c.service}` : `le ${c.service}`}`;
  }
}

/** La question sans les mots du calcul : ce qui reste peut dire une période. `null` : ce n'est pas un de ces calculs. */
export function sansMotsDuSeuil(texte: string, c: { genre: string }): string | null {
  const reste = (t: string) => t.replace(/ +/g, " ").trim();
  switch (c.genre) {
    case "mois_a":
    case "achats_a": {
      const dit = pourcentageEcrit(texte)?.dit ?? borneEcrite(texte)?.dit;
      return reste(
        (dit ? texte.replace(dit, " ") : texte).replace(
          new RegExp(`(?<= |^)(?:${COMBIEN} |les |mes |^)(?:jours?|fois|semaines?|mois)(?= |$)`),
          " ",
        ),
      );
    }
    case "service_a":
    case "service_palmares": {
      const dit = borneEcrite(texte)?.dit;
      return reste(
        (dit ? texte.replace(dit, " ") : texte)
          .replace(DES_SERVICES, " ")
          .replace(/(?<= |^)combien de (?:jours|fois)(?= |$)|(?<= |^)(?:la derniere fois|quand)(?= |$)/, " ")
          .replace(
            new RegExp(`(?<= |^)(?:${JOUR}s? )?(?:le |du )?${SERVICE}(?: de (?:la|ma) semaine$)?(?= |$)`, "g"),
            " ",
          ),
      );
    }
    case "prix_carte": {
      const dit = borneEcrite(texte)?.dit;
      return reste(dit ? texte.replace(dit, " ") : texte);
    }
    case "ventes_du_jour":
      return reste(texte.replace(LE_JOUR, " "));
    case "ventes_du_service":
      return reste(
        texte.replace(LE_JOUR, " ").replace(new RegExp(`(?<= |^)(?:le |du |au )?${SERVICE}(?= |$)`, "g"), " "),
      );
    case "points":
      return reste(POINTS.reduce((t, [re]) => t.replace(re, " "), texte));
    case "ticket_service":
      return reste(texte.replace(new RegExp(`(?<= |^)(?:le |du |au )?${SERVICE}(?= |$)`, "g"), " "));
    case "sans_fiche":
    case "cout_planning":
      return texte;
    default:
      return null;
  }
}

/** « Et à plus de 5 000 ? », « et le midi ? », « et le pire ? », « et le coût matière ? » : le calcul d'avant, avec ce seul changement. */
export function suiteDuSeuil(texte: string, c: { genre: string }): Seuil | null {
  const s = c as Seuil;
  const mots = texte.replace(/^et (?:pour |avec )?/, "").replace(/^(?:les|le|la|l|des|du|de la) /, "");
  if (s.genre === "ticket_service" && /^(?:midis?|soirs?)$/.test(mots))
    return { ...s, service: mots.startsWith("m") ? "midi" : "soir" };
  if (s.genre === "ventes_du_service" && /^(?:midis?|soirs?)$/.test(mots))
    return { ...s, service: mots.startsWith("m") ? "midi" : "soir" };
  if (s.genre === "ventes_du_jour")
    return /^(?:l |d )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?$/.test(mots)
      ? seuilDemande(`ce qui se vend le ${s.sens === "haut" ? "mieux" : "moins"} le ${mots}`)
      : null;
  if (s.genre === "service_a" || s.genre === "service_palmares") {
    if (/^(?:midis?|soirs?)$/.test(mots)) return { ...s, service: mots.startsWith("m") ? "midi" : "soir" };
    if (s.genre === "service_palmares") {
      const jour = SEMAINE.indexOf(mots.replace(/s$/, ""));
      if (jour >= 0 && s.vise !== undefined) return { ...s, vise: jour };
      const sens = new RegExp(`^(?:(${FORT})|(${FAIBLE}))$`).exec(mots);
      return sens ? { ...s, sens: sens[1] ? "haut" : "bas" } : null;
    }
  }
  if (s.genre === "mois_a" && s.unite === "pct") {
    const sujet = SUJETS_DU_MOIS.find(([, re]) => new RegExp(`^(?:${re.source})$`).test(mots))?.[0];
    if (sujet) return { ...s, sujet };
  }
  if (s.genre === "mois_a" || s.genre === "achats_a" || s.genre === "service_a" || s.genre === "prix_carte") {
    const pct = s.genre === "mois_a" ? pourcentageEcrit(mots) : null;
    const borne = pct ?? borneEcrite(mots);
    if (!borne || /[a-z]{3,}/.test(mots.replace(borne.dit, ""))) return null;
    const { de: _de, a: _a, compris: _compris, ...reste } = s;
    return {
      ...reste,
      ...(s.genre === "mois_a" ? { unite: pct ? "pct" : "eur" } : {}),
      ...(s.genre === "service_a" && "personnes" in borne && borne.personnes ? { mesure: "couverts" } : {}),
      ...borneSeule(borne),
    } as Seuil;
  }
  return null;
}
