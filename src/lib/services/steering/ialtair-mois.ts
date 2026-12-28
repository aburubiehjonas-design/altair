/** « Quel mois j'ai le plus dépensé en énergie ? » (IA.LTAIR) : les mois classés sur un poste, et non sur les ventes. Lecture seule. */
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode } from "@/lib/ialtair/periode";
import type { MoisClasses } from "@/lib/ialtair/precision";
import { valeur, type Bloc } from "@/lib/ialtair/reponse";
import { normaliser } from "@/lib/ialtair/texte";
import { monthOf } from "@/lib/reports/period";
import {
  absent,
  achatsIncomplets,
  blocChiffres,
  moisDe,
  nomMois,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { getOperatingResult } from "@/lib/services/steering/reporting";

const TITRES = {
  personnel: "Masse salariale",
  matiere: "Coût des marchandises",
  marge: "Marge brute",
  charges: "Charges",
  couverts: "Couverts",
  ticket: "Ticket moyen",
} as const;
const MOIS_MAX = 12;

/** Le montant d'un mois : `null` quand il manque, jamais zéro. */
async function duMois(d: Demande, { poste }: MoisClasses, m: { from: string; to: string }) {
  if (poste === "couverts" || poste === "ticket") {
    const v = await ventes(d, m);
    const f = v[poste];
    return { n: f.value === null ? null : toDecimal(f.value), dit: valeur(f), sources: f.sources, flou: false };
  }
  const r = await getOperatingResult(d.ctx, d.ids, m);
  const dite = poste === "charges" ? chargeDite(d.texte) : null;
  if (dite) {
    const ligne = r.chargesByCategory.find((x) => dite[1].test(normaliser(x.label)));
    return {
      n: ligne ? toDecimal(ligne.amountHt) : null,
      dit: ligne ? formatEUR(Money.of(ligne.amountHt)) : "Donnée manquante",
      sources: r.chargesHt.sources,
      flou: false,
    };
  }
  const f =
    poste === "personnel"
      ? r.payrollChargesHt
      : poste === "matiere"
        ? r.costOfGoods
        : poste === "marge"
          ? r.grossMargin
          : r.chargesHt;
  return {
    n: absent(f) ? null : toDecimal(f.value!),
    dit: absent(f) ? "Donnée manquante" : valeur(f),
    sources: f.sources,
    // Un mois sans ses achats paraîtrait le moins cher, ou celui de la meilleure marge.
    flou: poste !== "personnel" && achatsIncomplets(r),
  };
}

/** « Et le pire ? De combien ? » : l'écart entre les deux mois, en couverts ou en euros. */
const ecart = (n: D, couverts: boolean) =>
  ` Écart : ${couverts ? `${n.toNumber().toLocaleString("fr-FR")} couverts` : formatEUR(Money.of(n.toFixed(2)))}.`;

const moyenneDite = (n: D, poste: MoisClasses["poste"]) =>
  poste === "couverts"
    ? `${n.toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber().toLocaleString("fr-FR")} couverts`
    : `${formatEUR(Money.of(n.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)))}${poste === "personnel" ? "" : " HT"}`;

export async function moisClasses(d: Demande, c: MoisClasses): Promise<Bloc> {
  const longue = d.periode && moisDe(d.periode.period).length > 1 ? d.periode : null;
  const p = longue ?? lirePeriode("12 derniers mois", d.today)!;
  const xs = await Promise.all(
    moisDe(p.period)
      .slice(-MOIS_MAX)
      .map(async (m) => ({
        nom: nomMois(m.from),
        plein: m.from.endsWith("-01") && m.to === monthOf(m.from).to,
        ...(await duMois(d, c, m)),
      })),
  );
  const classes = xs
    .filter((x): x is (typeof xs)[number] & { n: D } => x.plein && !x.flou && x.n !== null)
    .sort((a, b) => (c.sens === "bas" ? a.n.comparedTo(b.n) : b.n.comparedTo(a.n)));
  const dite = c.poste === "charges" ? chargeDite(d.texte) : null;
  const nom = dite ? `Charge « ${dite[2]} »` : TITRES[c.poste];
  const unite = c.poste === "couverts" ? " couverts" : c.poste === "ticket" ? " TTC par couvert" : "";
  const un = classes[0],
    dernier = classes.at(-1);
  const haut = c.sens !== "bas";
  const enMoyenne =
    c.sens === "moyenne" && un
      ? `${moyenneDite(D.sum(...classes.map((x) => x.n)).div(classes.length), c.poste)} par mois en moyenne, sur ${pluriel(classes.length, "mois fini", "mois finis")}. `
      : "";
  return blocChiffres(c.sujet, d, p, {
    titre: `${nom}, mois par mois`,
    texte:
      enMoyenne +
      (un && dernier && un !== dernier
        ? un.n.equals(dernier.n)
          ? `Le même montant chaque mois : ${un.dit}${unite}.`
          : `Le mois le plus ${haut ? "haut" : "bas"} : ${un.nom}, ${un.dit}${unite}. Le plus ${haut ? "bas" : "haut"} : ${dernier.nom}, ${dernier.dit}${unite}.${ecart(un.n.minus(dernier.n).abs(), c.poste === "couverts")}`
        : enMoyenne
          ? "Aucun autre mois complet et connu pour comparer."
          : c.sens === "moyenne"
            ? "Aucun mois complet et connu sur cette période : je ne peux pas faire de moyenne."
            : "Il faut au moins deux mois complets et connus : je ne peux pas les classer."),
    chiffres: [],
    certitude: classes.length < 2 ? "absente" : classes.length < xs.length ? "partielle" : "sure",
    sources: un?.sources ?? [],
    tableau: {
      colonnes: ["Mois", nom],
      nombres: [1],
      lignes: xs.map((x) => [`${x.nom}${x.plein ? "" : " (incomplet)"}`, x.dit]),
    },
    aSavoir: [
      ...(longue ? [] : ["Pas de période dans votre question : j'ai pris les 12 derniers mois."]),
      ...(classes.length < xs.length
        ? [
            `${
              c.sens === "moyenne"
                ? pluriel(xs.length - classes.length, "mois n'est pas compté", "mois ne sont pas comptés")
                : pluriel(xs.length - classes.length, "mois n'est pas classé", "mois ne sont pas classés")
            } : en cours, sans donnée, ou avec des achats qui manquent.`,
          ]
        : []),
      ...(c.poste === "couverts" || c.poste === "ticket"
        ? []
        : ["Estimation de gestion d'ALTAIR. Votre comptabilité officielle reste Pennylane."]),
    ],
    liens: [
      c.poste === "couverts" || c.poste === "ticket"
        ? { href: "/ventes", label: "Voir les ventes" }
        : { href: "/finance/resultat", label: "Voir le résultat" },
    ],
  });
}
