/** Classement des établissements dans une réponse d'IA.LTAIR. Sans base ni réseau. */
import { toDecimal } from "@/lib/finance";
import { valeur, type Bloc } from "./reponse";

/**
 * « Quel restaurant gagne le plus ? » (C19-169) : les réponses de chacun, du plus haut au plus bas, et le classement en tête.
 * Le pourcentage passe avant les euros (le plus gros restaurant dépense plus, sans avoir le pire ratio), sauf « la plus grosse »
 * ou « dépense le plus ». Un établissement sans chiffre, ou dont des achats manquent, est nommé et jamais classé (C19-158).
 */
export function classerSites(
  noms: readonly string[],
  reponses: readonly Bloc[][],
  texte: string,
  tropBeau: string,
): Bloc[] {
  const lignes = reponses.map((blocs, i) => ({
    blocs,
    nom: noms[i]!,
    douteux: !!blocs[0]?.texte.includes(tropBeau),
    figures: (blocs[0]?.chiffres ?? []).map((c) => c.figure).filter((f) => f.value !== null),
  }));
  const parmi = lignes.find((x) => x.figures.length)?.figures;
  if (!parmi) return reponses.flat();
  const enEuros = /(?<= |^)(?:gros|grosse|depense|coute)(?= |$)/.test(texte);
  const cle = (parmi.find((f) => f.unit === (enEuros ? "EUR" : "percent")) ?? parmi[0]!).key;
  const chiffres = lignes
    .flatMap((x) => {
      const f = x.figures.find((y) => y.key === cle);
      return f ? [{ ...x, f }] : [];
    })
    .sort((a, b) => toDecimal(b.f.value!).comparedTo(toDecimal(a.f.value!)));
  const classes = chiffres.filter((x) => !x.douteux);
  const douteux = chiffres.filter((x) => x.douteux);
  const sans = lignes.filter((x) => !chiffres.some((c) => c.nom === x.nom));
  const [tete, ...suite] = [...classes, ...douteux, ...sans].flatMap((x) => x.blocs);
  const liste = (xs: readonly { nom: string }[]) => xs.map((x) => x.nom).join(", ");
  return [
    {
      ...tete!,
      points: [
        ...(classes.length > 1
          ? [
              `${classes[0]!.f.label}, du plus haut au plus bas : ${classes.map((c) => `${c.nom} (${valeur(c.f)})`).join(", ")}.`,
            ]
          : []),
        ...(douteux.length ? [`Non classé, des achats manquent : ${liste(douteux)}.`] : []),
        ...(sans.length ? [`Sans chiffre connu : ${liste(sans)}.`] : []),
        ...(tete!.points ?? []),
      ],
    },
    ...suite,
  ];
}
