import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { lireQuestion } from "@/lib/ialtair/intentions";
import { type PeriodeLue } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { BANALS } from "@/lib/services/steering/ialtair-base";

/** « CA de novembre par rapport à octobre » : la période, et celle à laquelle la comparer. */
export function separerComparaison(texte: string): { principal: string; contre: string | null } {
  // « A dépassé 4 degrés en novembre » : une limite, et non deux choses comparées.
  if (/(?<= |^)depasse\w* (?:les )?\d+(?:,\d+)? ?degres?(?= |$)/.test(texte)) return { principal: texte, contre: null };
  // « Couverts en semaine contre le week-end en novembre » : deux sortes de jours sur la même période.
  if (deuxSortesDeJours(texte)) return { principal: texte, contre: null };
  const m =
    /^(.*?) (?:par rapport (?:a|au|aux)|compare(?:e?s|e)? (?:a|au|aux|avec)|contre|versus|vs|face (?:a|au)) (.+)$/.exec(
      texte,
    );
  // « Par rapport à l'année dernière, je suis où ? » : la comparaison est écrite en premier.
  const tete =
    /^(?:par rapport (?:a|au|aux)|compare (?:a|au|aux)) (.+?) (?:je suis|on est|j en suis|on en est|je me situe) (?:ou|comment|a combien)$/.exec(
      texte,
    );
  // « Compare du 1er au 15 novembre avec du 16 au 30 novembre » : le « au » de la plage ne sépare pas les deux.
  const plages =
    /^(?:compare|comparer|comparaison)(?: moi)? (.*?(?:du |le )?\d\w* (?:[a-z]+ )?au \d\w*(?: [a-z]+)??) (?:et|avec|a|au) ((?:du |le )?\d\w* (?:[a-z]+ )?au \d.+)$/.exec(
      texte,
    );
  if (plages) return { principal: plages[1]!, contre: `du ${plages[2]!.replace(/^(?:du|le) /, "")}` };
  if (tete) return { principal: "ca", contre: tete[1]! };
  // « Le soir par rapport au midi en septembre » : deux services comparés, et non deux périodes.
  if (
    m &&
    /^(?:(?:le|la|du|au) )?(?:midis?|soirs?)(?= |$)/.test(m[2]!) &&
    /(?<= |^)(?:midis?|soirs?)(?= |$)/.test(m[1]!)
  )
    return { principal: texte, contre: null };
  // « par rapport au 1er au 15 octobre » : la plage a perdu son « du » dans « au ».
  if (m && m[1])
    return {
      principal: m[1],
      contre: /^(?:le |celui du |la periode du )?\d\w* (?:\w+ )?au \d/.test(m[2]!)
        ? `du ${m[2]!.replace(/^(?:le |celui du |la periode du )/, "")}`
        : m[2]!,
    };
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
export const EN_FACE: Partial<Record<PeriodeLue["nature"], string>> = {
  jour: "hier",
  semaine: "cette semaine",
  mois: "ce mois",
  annee: "cette annee",
};

/** La question sans le nom entier des établissements : « Café Martin » ne désigne pas Lou Martin. */
export const sansSites = (texte: string, sites: readonly { name: string }[]): string =>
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
  // « Le café a progressé cette année ? », « combien le café doit faire par jour ? », « le café a combien en banque ? ».
  /^(?:est ce que )?(?:le|la|l) ([a-z]{4,}) (?=(?:a (?:progresse|recule)|progresse|recule|est en (?:hausse|baisse)) ?(?:cette annee|ce mois ci|ce trimestre|par rapport .*|depuis .*)?$)/,
  /^(?:est ce que )?(?:le|la|l) ([a-z]{4,}) (?=a (?:combien (?:en|a la|sur le) (?:banque|compte)|(?:de l |assez d )argent))/,
  /^combien (?:le|la|l) ([a-z]{4,}) (?=(?:doit|devrait) (?:faire|vendre|gagner|encaisser)(?= |$))/,
  /^(?:quel est )?(?:le |la )?(?:meilleure?|pire|plus (?:gros|mauvais|calme|fort)) (?:jour|mois|semaine|service|journee) (?:du|de la|de l) ([a-z]{4,})(?= |$)/,
  /^(?:les |mes )?factures (?:du|de la|de l) ([a-z]{4,})(?=$| (?:ce|cette|le mois|la semaine|en|depuis|a payer|impayees?|en retard))/,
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

const MOMENT_FINAL =
  / ((?:les? (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?|ce mois ci|cette (?:semaine|annee)|hier|(?:le mois|la semaine|l annee) derniere?|en [a-z]+))$/;
/** « Le café gagne plus que la brasserie ? » : leurs résultats côte à côte, sinon leurs ventes, au moment demandé. */
const coteACote = (texte: string) =>
  [
    /(?<= )(?:rentable|argent|benefices?|gagne|rapporte)(?= )/.test(texte) ? "resultat" : "ca",
    MOMENT_FINAL.exec(texte)?.[1],
    "par restaurant",
  ]
    .filter(Boolean)
    .join(" ");
/** « CA du café contre la brasserie » : chaque adresse nommée, l'une à côté de l'autre. */
function chacunDesDeux(texte: string, deux: { id: string; nom: string }[]) {
  if (
    / (?:plus|moins|mieux)(?: \w+){0,3} que /.test(texte) &&
    !lireQuestion(texte).intentions.some(
      (i) => i !== "ca" && i !== "meilleures_ventes" && i !== "resultat" && i !== "rentabilite",
    )
  )
    return { id: null, tous: true, texte: coteACote(texte), plusieurs: deux.map((x) => x.id) };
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
    plusieurs: deux.map((x) => x.id),
  };
}

/** « Le café est-il rentable ? », « qui travaille au café demain » : la tournure dit une adresse, et non le produit. */
const lieuDit = (texte: string) =>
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

/** « Le café est-il plus rentable que la brasserie ? » : les deux adresses, quand chaque mot n'en désigne qu'une. */
function faceAFace(texte: string, portent: (dit: string) => { s: { id: string } }[]) {
  const [, un, deuxieme] =
    /^(?:est ce que )?(?:le |la |l )?([a-z]{3,}(?: [a-z]+){0,2}?) (?:est|vend|gagne|marche|rapporte|fait|travaille)(?: t)?(?: il| elle)? (?:plus|moins|mieux)(?: \w+){0,3} que (?:le |la |l )?([a-z]{3,}(?: [a-z]+){0,2}?)(?: (?:(?:le|les) (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?|ce mois ci|cette (?:semaine|annee)|hier|(?:le mois|la semaine|l annee) derniere?|en [a-z]+))?$/.exec(
      texte,
    ) ?? [];
  const cotes = un && deuxieme ? [portent(un), portent(deuxieme)] : [];
  if (cotes.length && cotes.every((c) => c.length === 1) && cotes[0]![0] !== cotes[1]![0])
    return cotes.map((c) => c[0]!.s.id);
  return null;
}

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
  const face = faceAFace(texte, portent);
  if (face) return { id: null, tous: true, texte: coteACote(texte), plusieurs: face };
  const entier = noms
    .filter((x) => x.nom && ` ${texte} `.includes(` ${x.nom} `))
    .sort((a, b) => b.nom.length - a.nom.length)[0];
  // « CA du café contre la brasserie » : les deux noms demandent chaque adresse, et non la dernière nommée.
  const deux = noms.filter((x) => x.nom && ` ${texte} `.includes(` ${x.nom} `));
  if (deux.length > 1 && deux.every((x) => x === entier || !entier!.nom.includes(x.nom)))
    return chacunDesDeux(
      texte,
      deux.map((x) => ({ id: x.s.id, nom: x.nom })),
    );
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
  const endroit = lieuDit(texte);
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
