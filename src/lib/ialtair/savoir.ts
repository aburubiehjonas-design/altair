/**
 * Ce que IA.LTAIR explique et calcule sans lire aucune donnée (v0.907) : définitions de la restauration, règles HCR déjà
 * sourcées dans l'aide (`RULE_HELP`), conversions HT/TTC, pourcentages et prix de vente. Aucun flottant : `Money`/`D`.
 */
import { enChiffres } from "./nombres";
import { normaliser } from "./texte";
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import { BENCHMARKS } from "@/lib/finance/explain";
import { SCHOOL_CALENDAR_CHECKED_ON, SCHOOL_HOLIDAYS } from "@/lib/forecast/calendar";
import { RULE_HELP } from "@/lib/help/rules";
import { HCR_GRID_HISTORY, SMIC_ANNOUNCED, SMIC_HISTORY, SMIC_REFERENCE } from "@/lib/team/minimum-wage";

export interface Definition {
  titre: string;
  texte: string;
  formule?: string;
  source?: { label: string; url: string };
  page?: { href: string; label: string };
  /** Absent : la réponse est sûre. « partielle » : elle dit ce qu'elle ne peut pas affirmer. */
  certitude?: "sure" | "partielle" | "absente";
}

interface Entree extends Definition {
  mots: RegExp;
}
const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const DEFINITIONS: readonly Entree[] = [
  {
    mots: mots("prime cost"),
    titre: "Prime cost",
    texte:
      "Vos deux plus gros coûts réunis : les marchandises et le personnel. Repère usuel en restauration : 65 % du CA HT au plus (un repère, pas une norme).",
    formule: "(coût des marchandises + coût du personnel) ÷ CA HT × 100",
    page: { href: "/finance/resultat", label: "Résultat" },
  },
  {
    mots: mots("food cost|cout matiere|ratio matiere"),
    titre: "Coût matière (food cost)",
    texte:
      "La part du chiffre d'affaires dépensée en nourriture. Repère usuel : 30 % du CA HT, variable selon la carte (un repère, pas une norme).",
    formule: "coût des marchandises consommées ÷ CA HT × 100",
    page: { href: "/finance/resultat", label: "Résultat" },
  },
  {
    mots: mots("avoirs?"),
    titre: "Avoir",
    texte:
      "Le document par lequel un fournisseur vous rend de l'argent : produit manquant, abîmé, ou facturé trop cher. Il se déduit d'une facture ou se rembourse.",
    page: { href: "/achats/avoirs", label: "Avoirs" },
  },
  {
    mots: mots("masse salariale|cout du personnel"),
    titre: "Masse salariale",
    texte:
      "Les salaires bruts et les cotisations patronales de l'équipe. Repère usuel : 35 % du CA HT (un repère, pas une norme).",
    formule: "(salaires bruts + cotisations patronales) ÷ CA HT × 100",
    page: { href: "/finance/masse-salariale", label: "Masse salariale" },
  },
  {
    mots: mots("tickets? moyens?"),
    titre: "Ticket moyen",
    texte: "Ce que dépense en moyenne un client, ou une table si l'on compte par ticket.",
    formule: "CA TTC ÷ nombre de couverts (ou de tickets)",
    page: { href: "/ventes", label: "Ventes" },
  },
  {
    mots: mots("seuil de rentabilite|point mort"),
    titre: "Seuil de rentabilité",
    texte: "Le chiffre d'affaires à partir duquel vous ne perdez plus d'argent. Au-dessus, vous en gagnez.",
    formule: "charges fixes ÷ taux de marge sur coûts variables",
    page: { href: "/finance/previsions", label: "Prévisions" },
  },
  {
    mots: mots("marges? nettes?"),
    titre: "Marge nette",
    texte:
      "Ce qu'il reste des ventes une fois tout payé : marchandises, salaires, loyer, énergie, impôt. Dans ALTAIR, le résultat estimé s'en approche, avant impôt. Demandez « Combien j'ai gagné en novembre ? ».",
  },
  {
    mots: mots("marges? brutes?"),
    titre: "Marge brute",
    texte: "Ce qu'il reste des ventes une fois les marchandises payées, avant salaires, loyer et énergie.",
    formule: "CA HT − coût des marchandises",
    page: { href: "/finance/resultat", label: "Résultat" },
  },
  {
    mots: mots("coefficients?(?: multiplicateurs?)?"),
    titre: "Coefficient multiplicateur",
    texte: "Le nombre par lequel vous multipliez le coût matière d'un plat pour obtenir son prix de vente.",
    formule: "prix de vente HT ÷ coût matière HT",
    page: { href: "/menus", label: "Fiches techniques" },
  },
  {
    mots: mots("ebe|excedent brut(?: d exploitation)?"),
    titre: "Excédent brut d'exploitation (EBE)",
    texte: "Ce que l'activité rapporte avant les amortissements, les intérêts d'emprunt et l'impôt sur les bénéfices.",
    formule: "marge brute − autres achats et charges externes − impôts et taxes − personnel",
    page: { href: "/finance/pre-bilan", label: "Pré-bilan" },
  },
  {
    mots: mots("amortissements?"),
    titre: "Amortissement",
    texte:
      "Le prix d'un gros achat, comme un four, étalé sur ses années d'utilisation. Votre comptable en compte une part chaque année, sans nouvelle sortie d'argent.",
    formule: "prix d'achat HT ÷ durée d'utilisation",
    page: { href: "/finance/comptable", label: "Chiffres du comptable" },
  },
  {
    mots: mots("couverts?"),
    titre: "Couvert",
    texte: "Une personne servie. Une table de quatre personnes compte quatre couverts et un seul ticket.",
  },
  {
    mots: mots("demarque|pertes? (?:de )?stock"),
    titre: "Démarque",
    texte:
      "La différence entre le stock qui devrait rester et le stock compté : casse, produits périmés, erreurs de portion, vol.",
    formule: "stock théorique − stock compté",
    page: { href: "/stocks", label: "Stocks" },
  },
  {
    mots: mots("dlc secondaires?|(?:date|dlc) (?:limite )?apres ouverture"),
    titre: "DLC secondaire",
    texte:
      "La date que vous donnez à un produit une fois ouvert ou entamé. Elle part du jour d'ouverture, suit la durée écrite par le fabricant ou celle de votre plan de maîtrise sanitaire, et ne dépasse jamais la DLC de l'emballage. Vos durées se règlent dans ALTAIR, et l'étiquette calcule la date.",
    page: { href: "/haccp/etiquettes/conservation", label: "Durées de conservation" },
  },
  {
    mots: mots("dlc|date limite de consommation"),
    titre: "DLC",
    texte:
      "Date limite de consommation, « à consommer jusqu'au ». Passée cette date, un produit fragile ne se sert plus et se jette.",
    page: { href: "/haccp/etiquettes", label: "Étiquettes HACCP" },
  },
  {
    mots: mots("ddm|dluo|date de durabilite minimale"),
    titre: "DDM",
    texte:
      "Date de durabilité minimale, « à consommer de préférence avant ». Passée cette date, le produit peut perdre en goût sans être dangereux.",
    page: { href: "/haccp/etiquettes", label: "Étiquettes HACCP" },
  },
  {
    mots: mots("pms|plan de maitrise sanitaire"),
    titre: "Plan de maîtrise sanitaire (PMS)",
    texte:
      "Le dossier qui décrit comment votre cuisine maîtrise l'hygiène : bonnes pratiques, points HACCP, traçabilité. Il est demandé lors d'un contrôle.",
    page: { href: "/haccp/pms", label: "PMS" },
  },
  {
    mots: mots("ccp|points? (?:de controle )?critiques?(?: haccp)?"),
    titre: "Point critique (CCP)",
    texte:
      "Une étape où un danger se maîtrise par une mesure : le froid, la cuisson, le refroidissement. Vous fixez une limite, vous la contrôlez et vous notez ce que vous faites si elle est dépassée. Les vôtres sont dans votre plan de maîtrise sanitaire.",
    page: { href: "/haccp/pms", label: "PMS" },
  },
  {
    mots: /(?<= )(?:un|l|les|des) (?:ecarts?(?: (?:haccp|d hygiene))?|non conformites?|actions? correctives?)$/,
    titre: "Écart d'hygiène",
    texte:
      "Un contrôle qui n'est pas bon ou pas fait : frigo trop chaud, livraison refusée, relevé oublié. ALTAIR l'inscrit dans les actions correctives. Un responsable écrit ce qui a été fait, puis le clôt.",
    page: { href: "/haccp/actions-correctives", label: "Actions correctives" },
  },
  {
    mots: /(?<= )(?:(?:un|le) )?(?:numero de )?lot$/,
    titre: "Numéro de lot",
    texte:
      "Le code imprimé par le fabricant sur l'emballage, souvent après la lettre L. Il désigne les produits faits ensemble : en cas de rappel, il dit si les vôtres sont concernés.",
    page: { href: "/haccp/tracabilite", label: "Traçabilité" },
  },
  {
    mots: mots("haccp"),
    titre: "HACCP",
    texte:
      "La méthode qui repère les dangers en cuisine (froid, cuisson, contamination) et fixe les contrôles à faire et à noter.",
    page: { href: "/haccp", label: "HACCP" },
  },
  {
    mots: mots("ht|ttc|hors taxes?"),
    titre: "HT et TTC",
    texte:
      "HT : le prix sans la TVA, votre vrai revenu. TTC : ce que paie le client. La TVA encaissée est ensuite reversée à l'État.",
    formule: "TTC = HT × (1 + taux de TVA)",
  },
];

/** Règles du travail HCR : la phrase et la source officielle de l'aide, jamais reformulées. */
const REGLES: readonly { mots: RegExp; code: keyof typeof RULE_HELP; titre: string }[] = [
  {
    mots: mots(
      "(?:heures?|duree) (?:\\w+ ){0,4}par jour|(?:duree|temps) max\\w* (?:de travail )?(?:d une |de la |par |d un )(?:journee|jour)(?: de travail)?",
    ),
    code: "jour_max",
    titre: "Durée maximale par jour",
  },
  {
    mots: mots(
      "(?:heures?|duree|temps) (?:\\w+ ){0,4}(?:max|maximum|maximale?)(?! (?:\\w+ )?(?:par|dans (?:une|la)) jour\\w*)(?= |$)|(?:heures?|duree|temps) (?:\\w+ ){0,4}(?:par semaine(?! (?:en|de|du|depuis|ce|cette)(?= )))|48 ?h(?:eures)?",
    ),
    code: "semaine_max",
    titre: "Durée maximale par semaine",
  },
  { mots: mots("heures? sup(?:plementaires?)?"), code: "heures_sup", titre: "Heures supplémentaires" },
  { mots: mots("heures? complementaires?"), code: "heures_complementaires", titre: "Heures complémentaires" },
  {
    mots: mots("repos (?:hebdomadaire|hebdo|par semaine)|jours? de repos|jours? (?:d affilee|de suite|consecutifs)"),
    code: "repos_hebdo",
    titre: "Repos de la semaine",
  },
  {
    mots: mots("repos(?: quotidien| entre)?|(?<! a )11 ?h(?:eures)?"),
    code: "repos_quotidien",
    titre: "Repos entre deux journées",
  },
  { mots: mots("(?:temps de |duree de |la |une )?pauses?"), code: "pause", titre: "Pause" },
  { mots: mots("amplitude"), code: "amplitude", titre: "Amplitude de la journée" },
  {
    mots: mots("coupures?|(?:couper|decouper) (?:un |une |le |la |sa |son )?(?:shift|service|journee)"),
    code: "temps_partiel",
    titre: "Coupures à temps partiel",
  },
  { mots: mots("titres? de (?:travail|sejour)"), code: "titre_travail", titre: "Titre de travail" },
];

const DEMANDE =
  /^(?:c est quoi|qu est ce (?:que|qu)(?: c est(?: que)?)?(?: le| la| les| un| une| l)? |que (?:veut dire|signifie)|definition|definis|explique|(?:quelle )?(?:est la )?difference entre|ca veut dire quoi|a quoi (?:sert|correspond)|comment (?:se )?(?:calcule|calculer|est calcule))|(?:veut dire|c est quoi|signifie)(?: quoi)?$/;

/** « C'est quoi le prime cost ? » ; `null` si la question demande un chiffre et non une explication. */
export function definir(texte: string): Definition | null {
  if (
    /^(?:est ce que |est ce qu )?(?:je dois|on doit|dois je|doit on|il faut|faut il) (?:avoir |faire |ecrire )(?:un |le |mon )?(?:pms|plan de maitrise sanitaire)$/.test(
      texte,
    )
  )
    return DEFINITIONS.find((d) => d.titre.startsWith("Plan de maîtrise")) ?? null;
  if (
    !DEMANDE.test(texte) &&
    !/^(?:quels? (?:est|sont) )?(?:le |mon |mes |les )?coefficients?(?: multiplicateurs?| moyens?)?(?: (?:du|de|des|sur) .+)?$/.test(
      texte,
    )
  )
    return null;
  // « C'est quoi mon ticket moyen ? » demande le chiffre, « c'est quoi le ticket moyen ? » l'explication.
  if (/(?<= |^)c est quoi (?:mon|ma|mes|notre|nos)(?= )/.test(texte)) return null;
  // « C'est quoi le ticket moyen le soir ? » : un moment précis demande le chiffre.
  if (/ (?:le |au |du )?(?:midi|soir)$/.test(texte)) return null;
  // « C'est quoi le ticket moyen de samedi ? » : une date demande le chiffre, quand ALTAIR a une page qui le montre.
  const date =
    / (?:de |du |d |ce |cette |la |le |en )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|hier|aujourd hui|semaine|mois|annee|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: (?:derniere?|passee?|en cours|\d{4}))?$/.test(
      texte,
    );
  return DEFINITIONS.find((d) => d.mots.test(texte) && !(date && d.page)) ?? null;
}

/** Mots d'une question de droit : « un salarié peut travailler combien d'heures par jour » n'est pas une question de ventes. */
const DROIT =
  /(?<= |^)(?:(?:peut|peuvent|puis je|doit|doivent|a le droit de) (?:\w+ ){0,3}travaille|legal|legale|legales|obligatoires?|maximum|max|autorisee?s?|convention)/;

/** Droit aux congés, et non la liste des absents : « combien de jours de congés par mois ». */
const CONGES_DROIT =
  /(?<= |^)(?:combien de (?:jours? de )?(?:conges?|vacances|cp)(?: payes?)? .*(?:par (?:mois|an|annee)|droit|acquier\w*|cumul\w*)|(?:jours? de )?(?:conges?|cp)(?: payes?)? (?:par (?:mois|an|annee)|acquis par)|droits? (?:a |aux? )(?:combien de )?(?:jours? de )?(?:conges?|cp))(?= |$)/;
const CONGES: Definition = {
  titre: "Congés payés",
  texte:
    "Un salarié acquiert 2,5 jours ouvrables de congés payés par mois de travail effectif, soit 30 jours ouvrables (5 semaines) pour une année complète.",
  source: {
    label: "Code du travail, article L3141-3",
    url: "https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000033020826",
  },
  page: { href: "/equipe/conges", label: "Compteurs de congés" },
};

/** « C'est quoi le SMIC ? », « combien est le SMIC horaire » ; « combien de salariés au SMIC » demande autre chose. */
export const demandeSmic = (texte: string): boolean =>
  /^(?:quel est )?(?:le )?salaire (?:minimum|minimal)(?: (?:legal|en cuisine|en salle|horaire|en restauration|hcr|(?:d |de |pour |du )?(?:un |une |le |la )?(?:serveu[a-z]+|cuisiniere?|plongeu[a-z]+|barman|commis|employee?|salariee?)))*$|^(?:(?:c est quoi|quel est|combien|est|fait|vaut|a|le|du|montant|taux) )*smic(?: (?:horaire|hotelier|hcr|en restauration|actuel|brut|est|a|combien|quoi|c est|aujourd hui|en ce moment))*$/.test(
    texte,
  );
/** « Salaire minimum pour 35 heures », « SMIC 24 h » : les heures par semaine demandées. */
const SMIC_HEURES =
  /^(?:(?:quel est|c est quoi|combien|est|fait|le|du|un) )*(?:smic|salaire (?:minimum|minimal|mini))(?: (?:mensuel|brut|legal|par mois|horaire))*(?: (?:pour|a|sur|de|au|en) (?:un (?:contrat|temps plein|temps partiel) (?:de |a )?)?)? ?(\d{1,2}) ?h(?:eures?)?(?: (?:par|la) semaine| par mois| combien)*$/;
const SMIC_MENSUEL =
  /^(?:(?:quel est|c est quoi|combien|est|fait|le|du) )*(?:smic|salaire (?:minimum|minimal|mini)) (?:brut )?(?:mensuel|par mois)(?: brut)?$/;
export const heuresDuSmic = (texte: string): number | null =>
  SMIC_MENSUEL.test(texte) ? 35 : Number(SMIC_HEURES.exec(texte)?.[1] ?? 0) || null;

/**
 * « Grille des salaires HCR », « salaire minimum niveau 2 échelon 1 » : la grille datée, jamais sous le SMIC. « Niveau 4 en
 * stock » ou « mon niveau de vente » n'en parlent pas.
 */
export function minimumHcr(texte: string, today: string): Definition | null {
  if (
    !/^(?:(?:quel(?:le)?s? (?:est|sont)|c est quoi|donne moi|combien (?:gagne|vaut|est)|montre moi) )?(?:la |le |les |un |une )?(?:grilles? (?:des |de |du )?(?:salaires? )?(?:hcr|conventionnelle?|(?:de )?(?:la |ma )?convention)|(?:salaires? )?minim(?:um|al|aux|a) (?:hcr|conventionnels?|(?:pour )?(?:un |le |au )?niveau \w+)(?: .*)?|(?:salaire )?(?:au )?niveau (?:[1-5]|i|ii|iii|iv|v) echelon [1-3](?: .*)?)$/.test(
      texte,
    )
  )
    return null;
  const grille = HCR_GRID_HISTORY.filter((g) => g.from <= today).at(-1);
  const smic = SMIC_HISTORY.filter((s) => s.from <= today).at(-1);
  if (!grille || !smic) return null;
  const fr = (d: string) => d.split("-").reverse().join("/");
  const euros = (x: string) => `${(D(x).lt(smic.hourlyGross) ? smic.hourlyGross : x).replace(".", ",")} €`;
  const lu = /niveau (\w+)(?: echelon (\d))?/.exec(texte);
  const niveau = lu ? (["I", "II", "III", "IV", "V"][Number(lu[1]) - 1] ?? lu[1]!.toUpperCase()) : null;
  const lignes = Object.entries(grille.grid)
    .filter(([n]) => !niveau || !grille.grid[niveau] || n === niveau)
    .map(([n, e]) => {
      const choisi = lu?.[2] && e[lu[2]] ? { [lu[2]]: e[lu[2]]! } : e;
      return `niveau ${n} : ${Object.entries(choisi)
        .map(([k, v]) => `échelon ${k}, ${euros(v)}`)
        .join(" ; ")}`;
    });
  return {
    titre: "Salaires minimum de la convention",
    texte: `Brut par heure, ${lignes.join(". ")}. Grille des hôtels, cafés et restaurants depuis le ${fr(grille.from)}, relevée au SMIC (${smic.hourlyGross.replace(".", ",")} €) quand elle est en dessous. Vérifiée le ${fr(SMIC_REFERENCE.verifiedOn)} : faites confirmer le niveau du poste par votre cabinet de paie.`,
  };
}

/** SMIC horaire en vigueur aujourd'hui, avec la date de départ du montant et celle de sa vérification. */
export function smicDuJour(today: string, heures: number | null = null): Definition | null {
  const smic = SMIC_HISTORY.filter((s) => s.from <= today).at(-1);
  if (!smic) return null;
  const fr = (d: string) => d.split("-").reverse().join("/");
  // 52 semaines sur 12 mois, comme le SMIC mensuel officiel. Au-delà de 35 h, les heures sont majorées : pas de total.
  const base = heures ? Math.min(heures, 35) : 0;
  const mois = base ? Money.of(smic.hourlyGross).mul(toDecimal(base).times(52).div(12)).round() : null;
  const mensuel = mois
    ? `Environ ${formatEUR(mois)} brut par mois pour ${base} heures par semaine${heures! > 35 ? ", plus les heures au-delà de 35, qui sont majorées" : ""}. Soit `
    : "";
  return {
    titre: "SMIC",
    texte: `${mensuel}${smic.hourlyGross.replace(".", ",")} € brut par heure depuis le ${fr(smic.from)}, pour un salarié majeur en métropole. Montant vérifié le ${fr(SMIC_REFERENCE.verifiedOn)}. Votre convention HCR peut prévoir plus selon le niveau du poste.`,
  };
}
/** « Le SMIC en 2027 », « le SMIC va augmenter en janvier ? », « le SMIC en 2025 » : une autre date que celle d'aujourd'hui (CA15-134). */
export function smicAutreDate(texte: string, today: string): Definition | null {
  if (!/^(?!.*(?<= |^)(?:combien de|salariee?s?|qui|si)(?= |$)).*(?<= |^)smic(?= |$)/.test(texte)) return null;
  const fr = (d: string) => d.split("-").reverse().join("/");
  const euros = (x: string) => `${x.replace(".", ",")} €`;
  if (/(?<= )mayotte(?= |$)/.test(texte))
    return {
      titre: "Le SMIC à Mayotte",
      texte: `10,03 € brut par heure à partir du ${fr(SMIC_ANNOUNCED.on)}, contre 9,71 € avant.`,
      source: {
        label: `Conseil des ministres du ${fr(SMIC_ANNOUNCED.announcedOn)}, vie-publique.fr`,
        url: SMIC_ANNOUNCED.url,
      },
    };
  const annonce = Number(SMIC_ANNOUNCED.on.slice(0, 4));
  const ecrite = Number(/(?<= |^)(20\d\d)(?= |$)/.exec(texte)?.[1] ?? 0);
  const bientot = /(?<= )(?:va|vas|janvier|l an prochain|l annee prochaine|prochaine?)(?= |$)/.test(texte);
  if (!ecrite && !bientot) return null;
  const annee = ecrite || annonce;
  if (annee === annonce)
    return {
      titre: `Le SMIC au ${fr(SMIC_ANNOUNCED.on)}`,
      texte: `Pas de hausse au ${fr(SMIC_ANNOUNCED.on)} : il reste à ${euros(SMIC_ANNOUNCED.hourlyGross)} brut par heure. La hausse du 01/12/2026 comptait déjà pour janvier. Seul Mayotte change, avec 10,03 €. Une autre hausse reste possible plus tard dans l'année.`,
      source: {
        label: `Conseil des ministres du ${fr(SMIC_ANNOUNCED.announcedOn)}, vie-publique.fr`,
        url: SMIC_ANNOUNCED.url,
      },
    };
  const connus = SMIC_HISTORY.filter(
    (s, i) => s.from <= `${annee}-12-31` && (SMIC_HISTORY[i + 1]?.from ?? "9999") > `${annee}-01-01`,
  );
  // Le premier montant connu commence en cours d'année : le début de cette année manque.
  if (annee > Number(today.slice(0, 4)) || !connus.length || SMIC_HISTORY[0]!.from > `${annee}-01-01`)
    return {
      titre: `Le SMIC en ${annee}`,
      texte: `Je ne connais pas le montant de ${annee}. Je connais ceux depuis le ${fr(SMIC_HISTORY[0]!.from)}. Demandez « SMIC » pour celui d'aujourd'hui.`,
      certitude: "partielle",
    };
  return {
    titre: `Le SMIC en ${annee}`,
    texte: `Brut par heure, en métropole : ${connus.map((s) => `${euros(s.hourlyGross)} depuis le ${fr(s.from)}`).join(", puis ")}.`,
  };
}
/** Un salarié de moins de 18 ans n'a pas la durée maximale des adultes. */
const HEURES_MINEURS: Definition = {
  titre: "Les heures d'un salarié de moins de 18 ans",
  texte:
    "8 heures par jour et 35 heures par semaine au plus. Une pause d'au moins 30 minutes dès 4 h 30 de travail d'affilée. Au moins 12 heures de repos entre deux journées, 14 heures avant 16 ans, et deux jours de repos par semaine en principe. Des dépassements existent, mais il faut une autorisation. Pour un apprenti, les heures de cours comptent comme du travail. Source : Code du travail, L3162-1, L3162-3, L3164-1 et L3164-2.",
  page: { href: "/planning", label: "Ouvrir le planning" },
  certitude: "partielle",
};
const HEURES_MOINS_DE_16: Definition = {
  titre: "Les heures d'un salarié de moins de 16 ans",
  texte:
    "35 heures par semaine au plus. Par jour : 7 heures pour un travail de vacances scolaires, 8 heures pour un apprenti. Une pause d'au moins 30 minutes dès 4 h 30 de travail d'affilée. Au moins 14 heures de repos entre deux journées, et deux jours de repos de suite par semaine en principe. Pas de travail entre 20 h et 6 h. Avant 16 ans, embaucher n'est permis que dans certains cas, comme l'apprentissage dès 15 ans après la troisième ou un travail léger pendant les vacances, avec l'accord de l'inspection du travail. Source : Code du travail, L3162-1, L3162-3, L3163-1, L3164-1, L3164-2 et D4153-3.",
  page: { href: "/planning", label: "Ouvrir le planning" },
  certitude: "partielle",
};
const MOINS_DE_16 = /(?<= |^)(?:1[45] ans|moins de 1[56] ans)(?= |$)/;
const SEIZE_OU_PLUS = /(?<= |^)(?<!moins de )(?:1[67] ans|1[45] (?:a|et|ou) 1[678] ans)(?= |$)/;
const MINEURS: Definition = {
  titre: "Travail d'un mineur le soir",
  texte:
    "Entre 16 et 18 ans, le travail est interdit de 22 h à 6 h. Dans un restaurant, l'inspection du travail peut autoriser jusqu'à 23 h 30. Avant 16 ans, il est interdit de 20 h à 6 h. Sources : Code du travail, L3163-1, L3163-2 et R3163-2.",
};

const FETE =
  "(?:(?:le |les |un |de |du |a |pour |jours? )*(?:feries?|noel|1er mai|1er janvier|1er novembre|14 juillet|15 aout|8 mai|11 novembre|25 decembre|jour de l an|toussaint|ascension|pentecote|paques))";
const FERIE_OUVRIR = mots(
  `(?:dois|doit|devons|faut|oblige|obligatoire|droit|peut|peux|puis)(?: \\w+){0,5} (?:fermer|ouvrir|ferme|ouvert)(?: \\w+){0,2} ${FETE}`,
);
const FERIE_PAYE = mots(
  `(?:pay\\w*|major\\w*|double|coute\\w*) (?:\\w+ ){0,7}(?:${FETE}|dimanches?)|(?:${FETE}|dimanches?) (?:\\w+ ){0,4}(?:payee?s?|double|major\\w*)`,
);
/** « Je dois fermer le 1er janvier ? », « combien payer un extra le jour de Noël ? » : la règle, avec sa source. */
export function jourFerie(texte: string): Definition | null {
  if (FERIE_OUVRIR.test(texte) && !/(?<= )(?:sans payer|salaires?|recuper\w*)(?= |$)/.test(texte))
    return {
      titre: "Ouvrir un jour férié",
      texte:
        "Un restaurant peut ouvrir les jours fériés, c'est votre choix. Seul le 1er mai est chômé par la loi ; un restaurant qui ouvre ce jour-là paie double les personnes présentes. Vérifiez un arrêté local et les règles pour les moins de 18 ans.",
      source: {
        label: "Code du travail numérique, jours fériés en hôtels, cafés, restaurants",
        url: "https://code.travail.gouv.fr/contribution/1979-jours-feries-et-ponts-dans-le-secteur-prive",
      },
    };
  // « Combien me coûte un dimanche ? » : le coût d'une journée, et non la paie du dimanche.
  if (/(?<= |^)coute(?:nt)? (?:un|une|le|mes|les) (?:journee|dimanches?)(?= |$)(?! travaille)/.test(texte)) return null;
  if (/(?<= |^)(?:a|ont) coute (?:l |le |la |mon |mes )?(?:equipe|personnel|salaries|staff)(?= |$)/.test(texte))
    return null;
  if (!FERIE_PAYE.test(texte) || /(?<= |^)(?:factures?|fournisseurs?|tva|urssaf|ca|chiffre|ventes?)(?= |$)/.test(texte))
    return null;
  if (/(?<= |^)dimanches?(?= |$)/.test(texte))
    return {
      titre: "Travail le dimanche",
      texte:
        "La loi ne prévoit pas de salaire plus élevé le dimanche dans un restaurant. Le contrat ou un accord de votre entreprise peut en prévoir un : c'est alors lui qui compte.",
      source: {
        label: "Code du travail numérique, travail du dimanche en hôtels, cafés, restaurants",
        url: "https://code.travail.gouv.fr/contribution/1979-travail-du-dimanche-quelle-contrepartie",
      },
    };
  return {
    titre: "Jour férié travaillé",
    texte:
      "Seul le 1er mai est payé double par la loi. Pour les autres jours fériés, la convention des hôtels, cafés et restaurants prévoit une contrepartie qui dépend surtout de l'ancienneté : lisez la fiche officielle ou demandez à votre cabinet de paie avant de payer.",
    source: {
      label: "Code du travail numérique, jours fériés en hôtels, cafés, restaurants",
      url: "https://code.travail.gouv.fr/contribution/1979-jours-feries-et-ponts-dans-le-secteur-prive",
    },
  };
}

const ACCIDENT: Definition = {
  titre: "Accident du travail",
  texte:
    "L'employeur déclare l'accident à la caisse d'assurance maladie dans les 48 heures après l'avoir appris, sans compter les dimanches et jours fériés. Source : Code du travail et Code de la sécurité sociale, R441-3. Le registre des accidents est dans la page Sécurité.",
  page: { href: "/administratif/securite", label: "Ouvrir Sécurité" },
};

/** « La TVA sur l'alcool, c'est combien ? » : le taux, et non la TVA encaissée. */
export function tauxTva(ecrit: string): Definition | null {
  const texte = ecrit.replace(/(?<= |^)mon (?=taux(?= |$))/, "le ");
  if (
    !/(?<= |^)tva(?= |$)/.test(texte) ||
    /\d|(?<= |^)(?:encaisse\w*|collecte\w*|payer?|dois|doit|declar\w*|mois|semaine|annee|hier|trimestre|montant|mes|ma|mon)(?= |$)/.test(
      texte,
    ) ||
    !(
      /(?<= |^)(?:taux|quelle?|c est combien|combien|a combien)(?= |$)/.test(texte) ||
      // « TVA sur un café à emporter ? » : un produit, donc un taux. « TVA sur les ventes » reste un montant.
      /^(?:la )?tva (?:sur|d|de|du|pour) (?:un|une|le|la|l|du|de la|des) (?!vente|achat|charge|loyer)/.test(texte)
    )
  )
    return null;
  const quoi = /(?<= |^)(?:alcools?|vins?|bieres?|champagnes?|cocktails?)(?= |$)/.test(texte)
    ? "Boissons alcoolisées : 20 %, sur place comme à emporter."
    : /(?<= |^)(?:sur place|emporter|livraisons?|plats?|repas|restaurant|nourriture|menus?|desserts?|cafes?|sodas?)(?= |$)/.test(
          texte,
        )
      ? "Repas servis sur place, et plats à emporter ou livrés à manger tout de suite : 10 %. Produits qui se conservent, comme une bouteille d'eau fermée : 5,5 %. Alcool : toujours 20 %."
      : null;
  return quoi
    ? { titre: "Taux de TVA", texte: `${quoi} En cas de doute sur un produit, demandez à votre expert-comptable.` }
    : null;
}

/** Règle HCR demandée (« combien d'heures sup », « temps de pause ») ; `sujets` : la question a déjà un autre sens. */
export function regleDuTravail(texte: string, sujets = 0): Definition | null {
  if (CONGES_DROIT.test(texte)) return CONGES;
  if (
    /(?<= |^)accidents? (?:du|de|au) travail(?= |$)|(?<= |^)declar\w* (?:un |l |une? |cet )?accidents?(?! (?:de (?:voiture|la route|scooter)|du vehicule))(?= |$)/.test(
      texte,
    ) &&
    /(?<= |^)(?:delais?|declar\w*|combien de (?:temps|jours|heures)|quand|que faire|quoi faire|comment)(?= |$)/.test(
      texte,
    )
  )
    return ACCIDENT;
  if (
    /(?<= |^)apprentie?s?(?= |$)/.test(texte) &&
    /(?<= |^)(?:peut|peuvent|droit|autorise\w*|legal|jusqu)(?= |$)/.test(texte) &&
    /(?<= |^)(?:soirs?|nuits?|tard|quelle heure|22 ?h|23 ?h)(?= |$)/.test(texte)
  )
    return {
      ...MINEURS,
      titre: "Travail d'un apprenti le soir",
      texte: `Un apprenti majeur suit les mêmes règles que les autres salariés. S'il est mineur : ${MINEURS.texte.charAt(0).toLowerCase()}${MINEURS.texte.slice(1)}`,
    };
  if (
    /(?<= |^)(?:mineure?s?|1[4-7] ans|moins de 18 ans)(?= |$)/.test(texte) &&
    /(?<= |^)(?:combien d heures?|combien de temps|heures? (?:maxi\w*|max|par (?:jour|semaine))|durees?|temps de (?:travail|repos)|pauses?|repos|35 ?h(?:eures)?|8 ?h(?:eures)?)(?= |$)/.test(
      texte,
    ) &&
    !/(?<= |^)(?:soirs?|nuits?|minuit|tard|apres|22 ?h|23 ?h|pay\w*|salaires?|cout\w*)(?= |$)/.test(texte)
  )
    return MOINS_DE_16.test(texte) && !SEIZE_OU_PLUS.test(texte) ? HEURES_MOINS_DE_16 : HEURES_MINEURS;
  if (
    /(?<= |^)(?:mineure?s?|1[4-7] ans)(?= |$)/.test(texte) &&
    /(?<= |^)(?:soirs?|nuits?|minuit|tard|heures?|(?:19|2[0-3]) ?h)(?= |$)/.test(texte)
  )
    return MINEURS;
  if (sujets && !DROIT.test(texte)) return null;
  const r = REGLES.find((x) => x.mots.test(texte));
  if (!r) return null;
  const h = RULE_HELP[r.code];
  return { titre: r.titre, texte: h.text, source: h.source };
}

/* ───────── Calculs ───────── */

const TAUX = [
  { taux: "10", dit: "sur place et plats à emporter à consommer tout de suite" },
  { taux: "20", dit: "alcool" },
  { taux: "5.5", dit: "produits à conserver" },
] as const;
const NOMBRE = "(\\d{1,9}(?:,\\d{1,4})?)";
const lire = (s: string) => toDecimal(s.replace(",", "."), "nombre");
const pc = (d: D) => `${d.toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;

/** Le pourcentage écrit est une marge (« 75 % de marge », « marge de 70 % »), et non un coût matière. */
const tauxDeMarge = (q: string): boolean =>
  new RegExp(`${NOMBRE} % de (?:marge|benefice)|marge (?:brute )?(?:de |a |est |= )*${NOMBRE} %`).test(q) ||
  (/(?<= |^)marges?(?= |$)/.test(q) && !/(?<= |^)(?:cout matiere|matiere|food cost|ratio)(?= |$)/.test(q));

/** « Coûte 9 €, je le vends combien ? », puis « et avec 75 % de marge ? », « et s'il coûte 10 € ? » : le même calcul, refait. */
export function memeCalcul(ecrit: string, dite: string): string | null {
  const suite = enChiffres(dite);
  // « 50 couverts à 35 euros », puis « et avec 60 ? », « et à 40 euros ? » : la même multiplication.
  const produit = /^(\d+(?:,\d+)?) fois (\d+(?:,\d+)?)( euros)?$/.exec(ecrit);
  if (produit) {
    const autre =
      /^(?:et |mais )*(?:avec |a |pour |si (?:je |on )(?:fais|fait|ai|a) )?(\d+(?:,\d+)?)(?: (couverts?|clients?|personnes?|tables?)| ?(€|euros?))?$/.exec(
        suite,
      );
    if (!autre) return null;
    return autre[3] ? `${produit[1]} fois ${autre[1]} euros` : `${autre[1]} fois ${produit[2]}${produit[3] ?? ""}`;
  }
  // Une marge déjà calculée a son prix et son coût : ils sont repris tels qu'ils ont été lus, dans n'importe quel ordre.
  const marge = calculer(ecrit)?.marge;
  const avant = marge
    ? `${marge.alcool ? "vin" : "plat"} vendu ${marge.prix} €${marge.taxe ? ` ${marge.taxe}` : ""} cout ${marge.cout} €`
    : ecrit;
  // « Combien de portions de 180 g dans 5 kilos ? », puis « et avec 200 g ? », « et dans 8 kilos ? ».
  if (/(?<= |^)(?:portions?|parts?|assiettes?|paves?|steaks?)(?= |$)/.test(ecrit)) {
    const autre =
      /^(?:et |mais )*(?:avec |a |de |en |pour |dans |sur |si je fais )*(\d+(?:,\d+)?) ?(kg|kilos?|g|grammes?)$/.exec(
        suite,
      );
    const unite = autre && (/^k/.test(autre[2]!) ? "(?:kg|kilos?)" : "(?:g|grammes?)");
    const place = new RegExp(`(?<= |^)\\d+(?:,\\d+)? ?${unite}(?= |$)`, "g");
    const lu = enChiffres(ecrit);
    return autre && lu.match(place)?.length === 1 ? lu.replace(place, `${autre[1]} ${autre[2]}`) : null;
  }
  // « 250 € HT en TTC à 20 % », puis « et à 10 % ? ».
  if (new RegExp(` a ${NOMBRE} ?%`).test(avant) && / (?:ht|ttc)(?: |$)/.test(avant)) {
    const autre = new RegExp(`^(?:et |mais )*(?:a |avec )?(?:une tva (?:de |a ))?${NOMBRE} ?%$`).exec(suite);
    if (autre) return avant.replace(new RegExp(` a ${NOMBRE} ?%`), ` a ${autre[1]} %`);
  }
  // « Je veux 70 % de marge… », puis « et avec 75 ? » : le même pourcentage, dit sans son signe.
  const nu = tauxDeMarge(avant) && !marge ? /^(?:et |mais )*(?:avec |a |pour )(\d{2}(?:,\d+)?)$/.exec(suite) : null;
  if (nu) return memeCalcul(ecrit, `${nu[1]} %`);
  const taux = new RegExp(
    `^(?:et |mais )*(?:avec |a |pour |si je (?:veux|vise|fais|garde) )?(?:une? (marge|cout matiere|food cost) (?:de |a ))?${NOMBRE} ?%(?: de (marge|cout matiere|food cost))?$`,
  ).exec(suite);
  if (taux) {
    const nature = taux[1] ?? taux[3] ?? (tauxDeMarge(avant) ? "marge" : "cout matiere");
    const cout = new RegExp(`(?:cout(?: matiere)?|coute)(?: de| est| a)? ${NOMBRE}|${NOMBRE}(?: €)? de cout`).exec(
      avant,
    );
    return cout ? `prix de vente pour un cout de ${cout[1] ?? cout[2]} € avec ${taux[2]} % de ${nature}` : null;
  }
  // « Je vends mon burger 14 €, il me coûte 4 », puis « et si je le mets à 15 ? » : le même plat, avec cet autre prix.
  // « Et à 17 ? » : après un prix de vente, c'est ce prix qui change ; le coût ne bouge que s'il est nommé.
  const vendu = /(?<= |^)(?:vendu\w*|prix de vente(?! pour un cout)|vends?)(?= |$)/.test(avant);
  const prix = new RegExp(
    `^(?:et |mais )*(?:si )?(?:(?:je |on )(?:le |la |les )?(?:re)?(?:vends?|vend|vendais|mets?|passe|affiche|facture)(?: a)?${vendu ? "|(?:re)?vendue?(?: a)?|a|pour|au prix de|un prix de" : ""}) ${NOMBRE}(?: ?(?:€|euros?))?(?: (ht|ttc))?$`,
  ).exec(suite);
  if (prix) {
    const vente = new RegExp(
      `((?:vendu\\w*|prix de vente|vends?|vend)(?: (?!cout|achet|pay|marge)[a-z]+){0,4}? )${NOMBRE}(?: ?(?:€|euros?))?(?: (ht|ttc))?`,
    );
    return vente.test(avant)
      ? avant.replace(vente, (_, debut: string, _n: string, taxe?: string) => {
          const t = prix[2] ?? taxe;
          return `${debut}${prix[1]} €${t ? ` ${t}` : ""}`;
        })
      : null;
  }
  const cout =
    new RegExp(
      `^(?:et |mais )*(?:si |s )?(?:je |on )?(?:il |elle |ca |l |le |la )?(?:me |nous )?(?:coute|coutait|revient a|revenait a|achete(?: a)?|paie|paye|(?:avec |a )?(?:un )?cout(?: de| a)?) ${NOMBRE}(?: ?(?:€|euros?))?$`,
    ).exec(suite) ??
    (vendu ? null : new RegExp(`^(?:et |mais )*(?:a |pour |avec )${NOMBRE} ?(?:€|euros?)$`).exec(suite));
  return cout
    ? avant.replace(new RegExp(`((?:cout(?: matiere)?|coute)(?: de| est| a)? )${NOMBRE}`), `$1${cout[1]}`)
    : null;
}

/** Le prix de carte : 20 % de TVA pour un verre d'alcool, 10 % pour le reste. */
const ttcDe = (ht: Money, q: string): string => {
  const tva = tvaDe(q);
  return `${formatEUR(ht.mul(new D(tva).div(100).plus(1)).round())} TTC avec une TVA de ${tva} %`;
};

export interface Calcul {
  titre: string;
  texte: string;
  detail: string[];
  /** Un nombre du calcul est un exemple, et non celui de la question. */
  exemple?: true;
  /** Le prix et le coût lus dans la question, pour refaire le calcul avec un autre. */
  marge?: { prix: string; cout: string; taxe?: string; alcool: boolean };
}

/** Vendu à 20 % de TVA, et non à 10 % comme un plat. */
const ALCOOL =
  /(?<= |^)(?:vins?|bieres?|champagnes?|cocktails?|alcools?|whiskys?|rhums?|vodkas?|gins?|cidres?|aperitifs?|digestifs?)(?= |$)/;

/** Une bouteille est du vin, sauf si la question nomme de l'eau ou un soda. */
const SANS_ALCOOL = /(?<= |^)(?:eau|sodas?|jus|coca|limonade|huile|lait|sirop|the)(?= |$)/;
const tvaDe = (q: string) =>
  ALCOOL.test(q) || (/(?<= |^)bouteilles?(?= |$)/.test(q) && !SANS_ALCOOL.test(q)) ? "20" : "10";

/** La question avec les mots du calcul : « me revient à », « de marchandise », « multiplié par ». */
function motsDuCalcul(texte: string): string {
  return (
    texte
      .replace(/€/g, " € ")
      .replace(/euros?/g, "€")
      .replace(/ ?%/g, " %")
      .replace(/\s+/g, " ")
      // « Me revient à 4,20 € », « coût de 4 € multiplié par 3,5 », « gagner 70 % » (CA15-52) : les mots du calcul.
      .replace(
        /(?<= )(?:a |avec |pour )?(\d+(?:,\d+)?) € de (?:matieres?(?: premieres?)?|marchandises?|ingredients?|produits)(?= |$)/,
        "cout $1 €",
      )
      // « Mon menu à 22 € est-il rentable s'il coûte 7 € ? »
      .replace(
        /^(?:est ce que |est ce qu )?((?:un |une |mon |ma |le |la )(?:[a-z]+ ){1,3})a (\d+(?:,\d+)?) €(?: (ht|ttc))? (?:est(?: il| elle)? |c est )?(?:assez )?(?:rentable|interessant|bien) (?:si |s )(?:il |elle |ca )?(?:me |nous )?(?:coute|revient a) /,
        (_, x: string, prix: string, t?: string) => `${x}a ${prix} €${t ? ` ${t}` : ""} coute `,
      )
      // « Combien je gagne sur un café à 2,50 qui coûte 0,35 », « quelle marge sur un burger à 15 avec un coût de 4,20 ».
      .replace(
        /^(?:combien|quelle?|je|on|c est|ca)(?: [a-z]+){0,5} (?:sur|avec|pour) ((?:un |une |mon |ma |le |la )(?:[a-z]+ ){1,3})a (\d+(?:,\d+)?)(?: €)?(?: (ht|ttc))? (?:(?:si|s|et|qui|avec) )?(?:(?:il|elle|ca) )?(?:me |nous )?(?:revient a |coute |(?:un )?cout (?:matiere )?(?:de )?)(?=\d)/,
        (_, x: string, prix: string, t?: string) => `${x}a ${prix} €${t ? ` ${t}` : ""} coute `,
      )
      .replace(/(?<= |^)(?:me |nous )?revien(?:t|nent) a (?=\d)/, "coute ")
      .replace(/(?<= )(?:(?:a )?multipli\w* par) (?=\d+(?:,\d+)?(?: |$)(?!%|€))/, "coefficient ")
      .replace(/(?<=(?: |^)(?:gagner|gagne|marger|garder) \d{1,2}(?:,\d+)? %)(?! de)/, " de marge")
      .trim()
  );
}

/** Du HT au TTC, ou l'inverse, au taux demandé ou à chaque taux. */
function conversionDeTaxe(q: string): Calcul | null {
  const m = new RegExp(
    `${NOMBRE}(?: €)? (ht|ttc)(?: (?:en|vers|=|font|fait|combien|ca fait))*(?: combien)?(?: en)?(?: (ht|ttc))?`,
  ).exec(q);
  if (
    m &&
    (m[3] || /tva|prix (?:ht|ttc) |ht (?:en|vers)|ttc (?:en|vers)|combien/.test(q)) &&
    m[2] !== m[3] &&
    !/cout|vendu/.test(q)
  ) {
    const de = m[2]!,
      base = Money.of(lire(m[1]!));
    const ecrit =
      new RegExp(`(?:a|tva(?: a| de)?|taux(?: de)?) ${NOMBRE} %`).exec(q) ?? new RegExp(`${NOMBRE} %`).exec(q);
    const taux = ecrit ? [{ taux: lire(ecrit[1]!).toString(), dit: "taux demandé" }] : TAUX;
    const lignes = taux.map(({ taux: t, dit }) => {
      const k = lire(String(t).replace(".", ",")).div(100).plus(1);
      const autre = de === "ht" ? base.mul(k).round() : base.div(k).round();
      const tva = de === "ht" ? autre.sub(base) : base.sub(autre);
      return {
        autre,
        texte: `TVA ${String(t).replace(".", ",")} % (${dit}) : ${formatEUR(autre)} ${de === "ht" ? "TTC" : "HT"}, dont ${formatEUR(tva)} de TVA`,
      };
    });
    return {
      titre: de === "ht" ? "Du HT au TTC" : "Du TTC au HT",
      texte: ecrit
        ? `${formatEUR(base)} ${de.toUpperCase()} font ${formatEUR(lignes[0]!.autre)} ${de === "ht" ? "TTC" : "HT"}.`
        : `${formatEUR(base)} ${de.toUpperCase()}, selon le taux de TVA :`,
      detail: lignes.map((l) => l.texte),
    };
  }
  return null;
}

/** Le coût écrit dans la question, et la question réécrite quand le prix de vente vient d'abord. */
function coutLu(q: string): { q: string; cout: string } | null {
  let m = new RegExp(`(?:cout(?: matiere)?|coute)(?: de| est| a)? ${NOMBRE}`).exec(q);
  // « Un vin acheté 8 €, vendu 32 € » : les deux prix sont là, c'est la marge de ce produit.
  m ??= new RegExp(
    `(?:achete\\w*|achat|paye\\w*|paie)(?: a| de| est)? ${NOMBRE}(?=.*(?:vendu\\w*|vente|vends?|revends?|revendu\\w*)(?: a| de| est)? \\d)`,
  ).exec(q);
  // « Je vends 30 € un produit acheté 9 € » : les mêmes deux prix, dans l'autre ordre.
  m ??= new RegExp(`(?<= |^)(?:re)?vends?(?: a)? \\d.* (?:achete\\w*|paye\\w*)(?: a)? ${NOMBRE}(?: €)?(?= |$)`).exec(q);
  // « Une bouteille à 30 € achetée 9 » : le prix de vente vient d'abord, sans le mot « vendu ».
  const deuxPrix =
    m || /(?<= |^)(?:vend|revend)/.test(q)
      ? null
      : new RegExp(
          `(?<= |^)((?:un |une |mon |ma |le |la )(?:[a-z]+ ){1,3})a ${NOMBRE}(?: €)? (?:que j ai |qu on a )?(?:achetee?|payee?)(?: a)? ${NOMBRE}(?: €)?$`,
        ).exec(q);
  if (deuxPrix) {
    q = `${q.slice(0, deuxPrix.index)}${deuxPrix[1]}vendu ${deuxPrix[2]} €`;
    m = [deuxPrix[3]!, deuxPrix[3]!] as unknown as RegExpExecArray;
  }
  // « Un burger à 4 € de coût ».
  m ??= new RegExp(`${NOMBRE}(?: €)? de cout`).exec(q);
  return m && { q, cout: m[1]! };
}

/** Vendu tant, coûte tant : la marge, le coût matière et le coefficient. */
function margeDuPlat(q: string, coutDit: string, cout: Money, vente: string, taxe: string | undefined): Calcul | null {
  // Un prix de carte s'entend TTC : lu HT sans le dire, il gonflerait la marge de la TVA.
  const ttc = taxe !== "ht";
  const tva = tvaDe(q);
  const prix = Money.of(lire(vente));
  const ht = ttc ? prix.div(new D(tva).div(100).plus(1)).round() : prix;
  if (ht.isZero()) return null;
  const marge = ht.sub(cout);
  return {
    titre: "Marge d'un plat",
    marge: { prix: vente, cout: coutDit, alcool: tva === "20", ...(taxe ? { taxe } : {}) },
    texte: `Marge : ${formatEUR(marge)} HT par portion, soit ${pc(marge.amount.div(ht.amount).times(100))} du prix.`,
    detail: [
      ttc
        ? `Prix de vente : ${formatEUR(prix)} TTC, soit ${formatEUR(ht)} HT avec une TVA de ${tva} %`
        : `Prix de vente : ${formatEUR(ht)} HT`,
      `Coût matière : ${formatEUR(cout)}, soit ${pc(cout.amount.div(ht.amount).times(100))} du prix HT`,
      `Coefficient : ${ht.amount.div(cout.amount).toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",")}`,
      ...(taxe ? [] : ["Votre prix de vente est lu TTC. S'il est hors taxes, écrivez « HT » après."]),
    ],
  };
}

/** Un coût, avec un prix de vente, un taux ou un coefficient. `undefined` : ce coût ne suffit pas, la suite cherche encore. */
function avecLeCout(q: string, coutDit: string, coutDuProduit: boolean): Calcul | null | undefined {
  const cout = Money.of(lire(coutDit));
  // « Un plat à 18 € il me coûte 5 € » : le premier montant est le prix de vente.
  const vendu =
    new RegExp(
      `(?:re)?(?:vendu\\w*|vente|prix de vente|vends?)(?: (?!cout|achet|pay|marge)[a-z]+){0,4}? ${NOMBRE}(?! ?%)(?: €)?(?: (ht|ttc))?`,
    ).exec(q) ??
    new RegExp(
      `^(?:un |une |mon |ma |le |la )(?:[a-z]+ ){1,3}a ${NOMBRE}(?: €)?(?: (ht|ttc))? (?:et )?(?:il |elle |qui |ca )?(?:me |nous )?coute `,
    ).exec(q);
  if (vendu && !cout.isZero()) return margeDuPlat(q, coutDit, cout, vendu[1]!, vendu[2]);
  const ratio = new RegExp(`${NOMBRE} %`).exec(q);
  const coef = new RegExp(`coef(?:ficient)?(?: de)? ${NOMBRE}`).exec(q);
  const p = ratio ? lire(ratio[1]!) : null,
    c = coef ? lire(coef[1]!) : null;
  if ((p && p.gt(0) && p.lt(100)) || (c && c.gt(0))) {
    // « 75 % de marge » : le coût n'est que le quart du prix. « 30 % de coût matière » : il en est 30 %.
    const enMarge = !c && tauxDeMarge(q);
    const part = enMarge ? new D(100).minus(p!) : p;
    const ht = (c ? cout.mul(c) : cout.div(part!.div(100))).round();
    return {
      titre: "Prix de vente conseillé",
      texte: `Prix de vente : ${formatEUR(ht)} HT, soit ${ttcDe(ht, q)}.`,
      detail: [
        c
          ? `${formatEUR(cout)} × coefficient ${coef![1]} = ${formatEUR(ht)} HT`
          : enMarge
            ? `${ratio![1]} % de marge laissent ${pc(part!)} pour le coût : ${formatEUR(cout)} ÷ ${pc(part!)} = ${formatEUR(ht)} HT`
            : `${formatEUR(cout)} ÷ ${ratio![1]} % = ${formatEUR(ht)} HT`,
        ...(coutDuProduit ? [`${formatEUR(cout)} est lu comme ce que le produit vous coûte.`] : []),
      ],
    };
  }
  // Aucun taux donné : le repère courant, annoncé comme tel.
  if (
    !p &&
    !c &&
    !cout.isZero() &&
    /(?<= |^)(?:vendre|vends|prix (?:\w+ ){0,3}(?:mettre|vente|faire|carte))(?= |$)/.test(q)
  ) {
    const ht = cout.div(BENCHMARKS.materialPct.div(100)).round();
    return {
      titre: "Prix de vente au repère",
      texte: `Avec le repère courant de ${pc(BENCHMARKS.materialPct)} de coût matière : ${formatEUR(ht)} HT, soit ${ttcDe(ht, q)}.`,
      detail: [
        `${formatEUR(cout)} ÷ ${pc(BENCHMARKS.materialPct)} = ${formatEUR(ht)} HT`,
        "C'est un repère, pas un prix imposé : regardez aussi les prix autour de vous. Pour un autre taux, écrivez-le : « coût 4 € à 25 % ».",
      ],
    };
  }
  return undefined;
}

/** « 15 % de 2300 », « 1 200 moins 15 % », « 12 fois 4 ». */
function operation(q: string): Calcul | null {
  let m = new RegExp(`${NOMBRE} % (?:de|sur) ${NOMBRE}(?: |$)`).exec(q);
  if (m && !/(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)/.test(q)) {
    const r = Money.of(lire(m[2]!).times(lire(m[1]!)).div(100)).round();
    return {
      titre: "Pourcentage",
      texte: `${m[1]} % de ${m[2]} font ${formatEUR(r).replace(/\s?€$/, "")}.`,
      detail: [],
    };
  }
  m = new RegExp(`(?:^| )${NOMBRE}(?: €)? (fois|x|plus|moins|divise par) ${NOMBRE}( %)?(?: |$)`).exec(q);
  // « 1 200 moins 15 % » : le pourcentage du premier nombre, et non 15.
  if (m?.[4] && (m[2] === "plus" || m[2] === "moins")) {
    const base = lire(m[1]!);
    const part = Money.of(base.times(lire(m[3]!)).div(100)).round();
    const nu = (x: Money) => formatEUR(x).replace(/\s?€$/, "");
    return {
      titre: "Calcul",
      texte: `${m[1]} ${m[2]} ${m[3]} % font ${nu(m[2] === "plus" ? Money.of(base).add(part) : Money.of(base).sub(part))}.`,
      detail: [`${m[3]} % de ${m[1]} = ${nu(part)}`],
    };
  }
  if (m) {
    const a = lire(m[1]!),
      b = lire(m[3]!);
    if (m[2] === "divise par" && b.isZero()) return null;
    const r =
      m[2] === "plus" ? a.plus(b) : m[2] === "moins" ? a.minus(b) : m[2] === "divise par" ? a.div(b) : a.times(b);
    return {
      titre: "Calcul",
      texte: `${m[1]} ${m[2] === "x" ? "fois" : m[2]} ${m[3]} font ${formatEUR(Money.of(r).round()).replace(/\s?€$/, "")}.`,
      detail: [],
    };
  }
  return null;
}

/** « 1200 HT en TTC à 10 % », « 15 % de 2300 », « prix de vente pour un coût de 4,50 à 30 % », « vendu 18 HT, coût 4,50 ». */
export function calculer(texte: string): Calcul | null {
  let q = motsDuCalcul(texte);
  const taxe = conversionDeTaxe(q);
  if (taxe) return taxe;
  // « Coefficient 4 sur 11 € », « si je multiplie par 3,5 un coût de 4 € », « 4 € coefficient 3,5 ».
  // « Marge de 65 % sur un cocktail à 2,40 € » : ce qu'il coûte, le prix de vente reste à trouver.
  const surCout = new RegExp(
    `^(?:une |avec (?:une )?|je veux (?:une )?)?(?:marge de ${NOMBRE} %|${NOMBRE} % de marge) (?:sur|pour) (?:un |une |mon |ma |le |la )?((?:[a-z]+ ){1,3})a ${NOMBRE}(?: €)?$`,
  ).exec(q);
  if (surCout) q = `${surCout[3]}cout ${surCout[4]} ${surCout[1] ?? surCout[2]} % de marge`;
  const seul =
    new RegExp(
      `^(?:avec |un |le |si |je |j applique |on )*(?:multipli\\w* par|coef(?:ficient)?(?: de)?) ${NOMBRE} (?:(?:a|sur|pour|avec|un|une|mon|le|cout|matiere|achat|de) )*${NOMBRE}(?: €)?(?: (?:ca |cela )?(?:fait|donne) combien)?$`,
    ).exec(q) ??
    new RegExp(
      `^${NOMBRE} € (?:avec (?:un )?|au )?coef(?:ficient)?(?: de)? ${NOMBRE}(?: (?:ca |cela )?(?:fait|donne) combien)?$`,
    ).exec(q);
  if (seul) {
    const [coef, cout] = q.startsWith(`${seul[1]} €`) ? [seul[2]!, seul[1]!] : [seul[1]!, seul[2]!];
    return calculer(`cout ${cout} coefficient ${coef}`);
  }
  const lu = coutLu(q);
  const plat = lu ? avecLeCout(lu.q, lu.cout, !!surCout) : undefined;
  if (plat !== undefined) return plat;
  return operation(lu?.q ?? q);
}

const VACANCES_SCOLAIRES =
  /^(?:(?:c est |a )?(?:quand|quelles?|quel(?:le)?s? (?:sont|est)|dates?)(?: \w+){0,4} )?(?:(?:les |des |mes )?(?:prochaines? )?)?vacances (?:scolaires(?: \d{4}| prochaines?)?|(?:scolaires )?(?:(?:de |d |du |des |de la |de l )?(noel|toussaint|fevrier|hiver|paques|printemps|avril|ete))(?: \d{4}| prochaines?)?)$/;
const VACANCES_DITES: Record<string, RegExp> = {
  noel: /noel/,
  toussaint: /toussaint/,
  fevrier: /hiver/,
  hiver: /hiver/,
  paques: /printemps/,
  printemps: /printemps/,
  avril: /printemps/,
  ete: /ete/,
};
/** « Quand sont les vacances scolaires ? » : les deux prochaines, zone par zone, et non les congés de l'équipe. */
export function vacancesScolaires(texte: string, today: string): Definition | null {
  const lu = VACANCES_SCOLAIRES.exec(
    texte.replace(
      /^((?:les |des )?vacances scolaires) (?:commencent|debutent|sont|tombent|c est) quand$/,
      "quand sont $1",
    ),
  );
  // « Et les vacances de Noël ? » après le CA demande les ventes de ces jours : il faut « quand » ou « scolaires ».
  if (!lu || !/(?<= |^)(?:quand|quel(?:le)?s?|dates?|scolaires)(?= |$)/.test(texte)) return null;
  const dites = lu[1] ? VACANCES_DITES[lu[1]] : null;
  const jour = (d: string) => d.split("-").reverse().join("/");
  const venir = SCHOOL_HOLIDAYS.filter((v) => v.to >= today).sort((a, b) => a.from.localeCompare(b.from));
  const noms = [...new Set(venir.map((v) => v.label))]
    .filter((nom) => !dites || dites.test(normaliser(nom)))
    .slice(0, 2);
  if (!noms.length) return null;
  // Un même nom revient chaque année : seules les dates les plus proches comptent.
  const lignes = noms.map((nom) => {
    const debut = venir.find((v) => v.label === nom)!.from;
    const dates = venir
      .filter((v) => v.label === nom && Date.parse(v.from) - Date.parse(debut) < 60 * 86_400_000)
      .map((v) => `${v.zones.length > 2 ? "" : `zone ${v.zones.join(" et ")} `}du ${jour(v.from)} au ${jour(v.to)}`);
    return `${nom} : ${dates.join(", ")}.`;
  });
  return {
    titre: "Vacances scolaires",
    texte: `${lignes.join(" ")} Paris est en zone C.`,
    source: {
      label: `Calendrier scolaire officiel, relevé le ${jour(SCHOOL_CALENDAR_CHECKED_ON)}`,
      url: "https://www.education.gouv.fr/calendrier-scolaire-100148",
    },
  };
}
