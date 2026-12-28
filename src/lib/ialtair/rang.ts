/**
 * « Et le deuxième ? », « mon troisième plus gros fournisseur » (audit 360°, tour 38) : la réponse classe déjà, elle dit la
 * ligne demandée au lieu de répéter la première. Règle pure : la ligne vient du tableau affiché, jamais d'un nouveau calcul.
 */
import { Money, formatEUR, toDecimal } from "@/lib/finance";
import type { Bloc } from "./reponse";

const RANGS: readonly [RegExp, number][] = [
  [/(?<= |^)(?:deuxiemes?|seconde?|2e|2eme)(?= |$)/, 2],
  [/(?<= |^)(?:troisiemes?|3e|3eme)(?= |$)/, 3],
  [/(?<= |^)(?:quatriemes?|4e|4eme)(?= |$)/, 4],
  [/(?<= |^)(?:cinquiemes?|5e|5eme)(?= |$)/, 5],
];
/** « Deuxième trimestre », « deuxième service » : une période ou un lieu, et non un rang. */
const PAS_UN_RANG =
  /(?<= |^)(?:deuxieme|second|seconde|troisieme|quatrieme|\de|\deme) (?:trimestre|semestre|quinzaine|semaine|service|restaurant|etablissement|frigo|jour ferie)(?= |$)|(?<= )(?:trimestre|semestre|quinzaine|semaine) (?:\w+ ){0,3}(?:contre|rapport|compare\w*) /;
/** Les tableaux rangés du premier au dernier. */
const CLASSEMENT = new Set(["Fournisseur", "Produit", "Plat", "Charge"]);

const NOMBRES = ["deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix"];
const DIT = NOMBRES.join("|");
/** « Mes 3 plus gros fournisseurs », « les cinq plats les plus vendus », « le top 3 des plats ». */
const PREMIERS = [
  new RegExp(
    `(?<= |^)(?:les|mes|nos|vos|des|sont) ([2-9]|10|${DIT}) (?:premiere?s |derniere?s )?(?:meilleure?s?|pires?|plus|moins|principa(?:ux|les)|premiere?s)(?= |$)`,
  ),
  new RegExp(
    `(?<= |^)(?:les|mes|nos|des|sont) ([2-9]|10|${DIT}) (?!(?:derniere?s?|prochaine?s?|jours?|semaines?|mois|annees?|heures?|restaurants?|restos?|etablissements?|sites?) )[a-z]+ (?:qui |que |les |le |la |mieux |plus )`,
  ),
  new RegExp(`(?<= |^)top (?:des )?([2-9]|10|${DIT})(?= |$)`),
];
/** Un montant affiché, relu comme un nombre exact. */
const enNombre = (x: string) =>
  toDecimal(
    x
      .replace(/[^\d,−-]/g, "")
      .replace("−", "-")
      .replace(",", "."),
  );
const montant = (x: string) => /€/.test(x) && !/€ ?\/|%/.test(x);

/** « Quel est mon pire mois ? », « et le pire ? » : le plus faible se dit en premier (C15-909). */
function direLePire(question: string, bloc: Bloc): Bloc {
  if (bloc.titre !== "Ventes par mois") return bloc;
  if (
    !/(?<= |^)(?:pire|plus (?:mauvais|faible|calme|bas|petit)|moins (?:bon|fort)|(?:le |vend\w* )moins)(?= |$)/.test(
      question,
    )
  )
    return bloc;
  return {
    ...bloc,
    texte: bloc.texte.replace(
      /Votre meilleur mois est ([^()]+\([^)]*\)), le plus faible ([^()]+\([^)]*\))\./,
      "Votre mois le plus faible est $2, le meilleur $1.",
    ),
  };
}

/** Les premières lignes demandées, nommées dans la phrase ; le tableau seul ne se lit pas à voix haute (C15-905). */
export function direPremiers(question: string, tous: Bloc[]): Bloc[] {
  const blocs = tous.map((b) => direLePire(question, b));
  const lu = PREMIERS.map((re) => re.exec(question)?.[1]).find(Boolean);
  const [premier, ...reste] = blocs;
  const t = premier?.tableau;
  if (!lu || !premier || !t || premier.certitude === "absente") return blocs;
  const n = NOMBRES.includes(lu) ? NOMBRES.indexOf(lu) + 2 : Number(lu);
  const classe =
    CLASSEMENT.has(t.colonnes[0]!) ||
    /^(?:Meilleures journées|Journées les plus faibles|Meilleurs week-ends|Week-ends les plus faibles)$/.test(
      premier.titre,
    );
  // « Les plus vendus en quantité » : le nombre vendu, puisque l'ordre en dépend.
  const parQuantite = t.colonnes[1] === "Quantité" && premier.aSavoir?.includes("Classement par quantité vendue.");
  const colonne = parQuantite ? 1 : (t.lignes[0]?.findIndex(montant) ?? -1);
  const chrono = /^Ventes par (?:mois|semaine)$/.test(premier.titre);
  const banque = t.colonnes[0] === "Date" && /plus (?:gros|grand)/.test(question);
  if (!(classe || chrono || banque) || colonne < 1) return blocs;
  // Les mois et les semaines sont dans l'ordre des dates : rangés ici par montant, sans ceux qui ne sont pas finis.
  const valeurDe = (x: readonly string[]) => enNombre(x[colonne]!);
  const pire = /(?<= |^)(?:pires?|plus (?:mauvais\w*|faibles?|calmes?)|moins)(?= |$)/.test(question);
  const lignes = (
    chrono
      ? t.lignes
          .filter((x) => !/en cours|incompl/.test(x[0]!))
          .sort((a, b) => valeurDe(pire ? a : b).cmp(valeurDe(pire ? b : a)))
      : t.lignes
  ).slice(0, n);
  if (lignes.length < 2) return blocs;
  // Deux factures du même fournisseur se distinguent par leur date.
  const dites = lignes.map((x) =>
    banque
      ? `${x[2]} le ${x[0]} (${x[colonne]})`
      : `${x[0]}${t.colonnes[1] === "Date" ? ` le ${x[1]}` : ""} (${x[colonne]})`,
  );
  // La phrase d'origine nomme déjà le premier : il ne se répète pas.
  const suite = premier.texte
    .replace(
      /(?:^| )(?:Premier fournisseur|En tête[^:€.]*|La plus grosse|La plus petite|Votre journée la plus faible|La plus grosse opération|Votre meilleure journée|Votre meilleur week-end|Votre week-end le plus faible) : (?:[^€.]* vendus|[^€]*€(?: HT)?)(?:, le [\d/]+)?(?: \([^)]*\))?\./,
      "",
    )
    .trim();
  // « Combien ils représentent ? » : leur somme et sa part, et non le seul total de tous les fournisseurs (C19-377).
  const total = t.colonnes[0] === "Fournisseur" ? /^([^€]*€) HT d'achats/.exec(premier.texte)?.[1] : undefined;
  const ensemble = Money.sum(lignes.map((x) => Money.of(valeurDe(x))));
  const part =
    total && enNombre(total).gt(0)
      ? `Ensemble : ${formatEUR(ensemble)}, soit ${ensemble.amount.div(enNombre(total)).times(100).toFixed(1).replace(/\.0$/, "").replace(".", ",")} % du total. `
      : "";
  const court = lignes.length < n ? `La liste n'en compte que ${t.lignes.length}. ` : "";
  return [
    {
      ...premier,
      texte: `${court}Dans l'ordre : ${dites.slice(0, -1).join(", ")} et ${dites.at(-1)}. ${part}${suite}`.trim(),
    },
    ...reste,
  ];
}

export function direRang(question: string, blocs: Bloc[]): Bloc[] {
  const rang = PAS_UN_RANG.test(question) ? undefined : RANGS.find(([re]) => re.test(question))?.[1];
  const [premier, ...reste] = blocs;
  const t = premier?.tableau;
  if (!rang || !premier || !t || premier.certitude === "absente") return blocs;
  // Les mois sont dans l'ordre des dates : le deuxième se cherche dans leurs montants (C15-998).
  const mois = /^Ventes par (?:mois|semaine)$/.test(premier.titre);
  if (mois) {
    const pire = /(?<= |^)(?:pires?|plus (?:mauvais\w*|faibles?|calmes?)|moins)(?= |$)/.test(question);
    const x = t.lignes
      .filter((l) => montant(l[1] ?? "") && !/en cours|incompl/.test(l[0]!))
      .sort((a, b) => enNombre(pire ? a[1]! : b[1]!).cmp(enNombre(pire ? b[1]! : a[1]!)))[rang - 1];
    return x
      ? [
          { ...premier, texte: `N° ${rang}${pire ? " des plus faibles" : ""} : ${x[0]}, ${x[1]}. ${premier.texte}` },
          ...reste,
        ]
      : blocs;
  }
  if (!CLASSEMENT.has(t.colonnes[0]!) && premier.titre !== "Meilleures journées") return blocs;
  const ligne = t.lignes[rang - 1];
  const dit = ligne
    ? `N° ${rang} : ${ligne[0]}${t.colonnes[1] === "Quantité" ? ` (quantité : ${ligne[1]})` : `, ${ligne[1]}`}.`
    : `Il n'y a pas de n° ${rang} : la liste n'en compte que ${t.lignes.length}.`;
  return [{ ...premier, texte: `${dit} ${premier.texte}` }, ...reste];
}
