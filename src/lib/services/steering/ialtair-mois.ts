/** « Quel mois j'ai le plus dépensé en énergie ? » (IA.LTAIR) : les mois classés sur un poste, et non sur les ventes. Lecture seule. */
import { D, Money, NO_PAYMENT_METHOD, formatEUR, toDecimal } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { type PeriodeLue, lirePeriode, periodeTexte } from "@/lib/ialtair/periode";
import type { MoisClasses } from "@/lib/ialtair/precision";
import { valeur, type Bloc } from "@/lib/ialtair/reponse";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import {
  absent,
  achatsIncomplets,
  anneeDecoupee,
  blocChiffres,
  moisDe,
  nomMois,
  semaineCourte,
  ventesCoupees,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import { metriques } from "@/lib/services/steering/ialtair-finance-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { getOperatingResult } from "@/lib/services/steering/reporting";

const TITRES = {
  personnel: "Masse salariale",
  matiere: "Coût des marchandises",
  marge: "Marge brute",
  charges: "Charges",
  couverts: "Couverts",
  ticket: "Ticket moyen",
  tva: "TVA des ventes",
  resultat: "Résultat estimé",
} as const;
const MOIS_MAX = 12;
const SUIT_LES_VENTES = new Set<MoisClasses["poste"]>(["couverts", "tva", "marge"]);
/** Les semaines entières, du lundi au dimanche, d'une période. */
const semainesDe = ({ from, to }: Period): Period[] => {
  const out: Period[] = [];
  let lundi = weekOf(from).from;
  if (lundi < from) lundi = addDaysIso(lundi, 7);
  for (; addDaysIso(lundi, 6) <= to; lundi = addDaysIso(lundi, 7)) out.push(weekOf(lundi));
  return out;
};

/** Les trimestres ou les semestres d'une période, le premier et le dernier coupés à ses dates (C19-475). */
const partsDe = ({ from, to }: Period, mois: 3 | 6): Period[] => {
  const parts = new Map<string, Period>();
  for (const m of moisDe({ from, to })) {
    const cle = `${m.from.slice(0, 4)}-${Math.floor((Number(m.from.slice(5, 7)) - 1) / mois)}`;
    parts.set(cle, { from: parts.get(cle)?.from ?? m.from, to: m.to });
  }
  return [...parts.values()];
};
/** Le nom d'une part, et sa fin quand elle est entière. */
const partDite = (from: string, mois: 3 | 6) => {
  const n = Math.floor((Number(from.slice(5, 7)) - 1) / mois);
  const debut = `${from.slice(0, 4)}-${String(n * mois + 1).padStart(2, "0")}-01`;
  return {
    nom: `${n ? `${n + 1}e` : "1er"} ${mois === 3 ? "trimestre" : "semestre"} ${from.slice(0, 4)}`,
    entiere: { from: debut, to: monthOf(addDaysIso(debut, mois * 30 - 20)).to },
  };
};

/** Le montant d'un mois : `null` quand il manque, jamais zéro. */
async function duMois(d: Demande, { poste }: MoisClasses, m: { from: string; to: string }) {
  if (poste === "couverts" || poste === "ticket") {
    const v = await ventes(d, m);
    const f = v[poste];
    return { n: f.value === null ? null : toDecimal(f.value), dit: valeur(f), sources: f.sources, flou: false };
  }
  if (poste === "tva") {
    const f = (await metriques(d, m)).vatCollected;
    return { n: absent(f) ? null : toDecimal(f.value!), dit: valeur(f), sources: f.sources, flou: false };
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
          : poste === "resultat"
            ? r.operatingResult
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
    : `${formatEUR(Money.of(n.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)))}${poste === "personnel" || poste === "tva" || poste === "resultat" ? "" : " HT"}`;

/** La période découpée : celle de la question, sinon les douze derniers mois ou les huit dernières semaines. */
function periodesDuClassement(d: Demande, c: MoisClasses, taille: 3 | 6 | null) {
  const parSemaine = c.pas === "semaine";
  // « Charges moyennes par mois », puis « et en novembre ? » : ce mois seul, et non les douze derniers (C19-424).
  const seul =
    c.sens === "moyenne" &&
    !c.pas &&
    d.periode?.nature === "mois" &&
    d.periode.period.from.endsWith("-01") &&
    d.periode.period.to === monthOf(d.periode.period.from).to
      ? d.periode
      : null;
  const longue =
    seul ??
    (d.periode &&
    (parSemaine
      ? semainesDe(d.periode.period).length > 2
      : (taille ? partsDe(d.periode.period, taille) : moisDe(d.periode.period)).length > 1)
      ? d.periode
      : null);
  const p =
    longue ??
    (taille
      ? anneeDecoupee(d.texte, d.today, taille)
      : lirePeriode(parSemaine ? "8 dernieres semaines" : "12 derniers mois", d.today)!);
  return { seul, longue, p };
}

type Classe = { n: D; dit: string; nom: string };

/** Le plus haut et le plus bas, ou la raison de ne pas les donner. */
function phraseDuClassement({
  c,
  seul,
  un,
  dernier,
  enMoyenne,
}: {
  c: MoisClasses;
  seul: boolean;
  un?: Classe;
  dernier?: Classe;
  enMoyenne: string;
}) {
  const parSemaine = c.pas === "semaine";
  const pas = c.pas ?? "mois";
  const e = parSemaine ? "e" : "";
  const du = parSemaine ? "du " : "";
  const haut = c.sens !== "bas";
  const unite = c.poste === "couverts" ? " couverts" : c.poste === "ticket" ? " TTC par couvert" : "";
  return un && dernier && un !== dernier
    ? un.n.equals(dernier.n)
      ? `Le même montant chaque ${pas} : ${un.dit}${unite}.`
      : `${parSemaine ? "La semaine la" : `Le ${pas} le`} plus ${parSemaine ? "haute" : haut ? "haut" : "bas"} : ${du}${un.nom}, ${un.dit}${unite}. ${parSemaine ? "La" : "Le"} plus ${parSemaine ? "basse" : haut ? "bas" : "haut"} : ${du}${dernier.nom}, ${dernier.dit}${unite}.${ecart(un.n.minus(dernier.n).abs(), c.poste === "couverts")}`
    : seul && un
      ? "Un seul mois n'a pas de moyenne : demandez plusieurs mois."
      : enMoyenne
        ? `Aucun${e} autre ${pas} compl${parSemaine ? "ète" : "et"} et connu${e} pour comparer.`
        : c.sens === "moyenne"
          ? `Aucun${e} ${pas} compl${parSemaine ? "ète" : "et"} et connu${e} sur cette période : je ne peux pas faire de moyenne.`
          : `Il faut au moins deux ${c.pas ? `${c.pas}s` : "mois"} complets et connus : je ne peux pas les classer.`;
}

export async function moisClasses(d: Demande, c: MoisClasses): Promise<Bloc> {
  const parSemaine = c.pas === "semaine";
  const taille = c.pas === "trimestre" ? 3 : c.pas === "semestre" ? 6 : null;
  const { seul, longue, p } = periodesDuClassement(d, c, taille);
  const tranches = parSemaine ? semainesDe(p.period) : taille ? partsDe(p.period, taille) : moisDe(p.period);
  const pas = c.pas ?? "mois";
  const pasPluriel = c.pas ? `${c.pas}s` : "mois";
  // Les semaines sont féminines : « la semaine la plus haute », « aucune autre semaine complète ».
  const e = parSemaine ? "e" : "";
  const entiere = (from: string) => (taille ? partDite(from, taille).entiere : monthOf(from));
  const xs = await Promise.all(
    tranches.slice(-MOIS_MAX).map(async (m) => ({
      nom: parSemaine ? semaineCourte(m.from) : taille ? partDite(m.from, taille).nom : nomMois(m.from),
      plein:
        parSemaine ||
        (entiere(m.from).from === m.from &&
          entiere(m.from).to === m.to &&
          // Sans ses dernières ventes, un mois fini n'est pas « le plus bas » (C19-472).
          !(SUIT_LES_VENTES.has(c.poste) && ventesCoupees(d, m.to))),
      ...(await duMois(d, c, m)),
    })),
  );
  const classes = xs
    .filter((x): x is (typeof xs)[number] & { n: D } => x.plein && !x.flou && x.n !== null)
    .sort((a, b) => (c.sens === "bas" ? a.n.comparedTo(b.n) : b.n.comparedTo(a.n)));
  const dite = c.poste === "charges" ? chargeDite(d.texte) : null;
  const nom = dite ? `Charge « ${dite[2]} »` : TITRES[c.poste];
  const un = classes[0],
    dernier = classes.at(-1);
  const enMoyenne =
    c.sens === "moyenne" && un && !seul
      ? `${moyenneDite(D.sum(...classes.map((x) => x.n)).div(classes.length), c.poste)} par ${pas} en moyenne, sur ${pluriel(classes.length, `${pas} fini${e}`, `${pasPluriel} fini${e}s`)}. `
      : "";
  return blocChiffres(c.sujet, d, p, {
    titre: `${nom}, ${pas} par ${pas}`,
    texte:
      (seul && un ? `${moyenneDite(un.n, c.poste)} en ${un.nom}. ` : enMoyenne) +
      phraseDuClassement({ c, seul: !!seul, un, dernier, enMoyenne }),
    chiffres: [],
    certitude: seul && un ? "sure" : classes.length < 2 ? "absente" : classes.length < xs.length ? "partielle" : "sure",
    sources: un?.sources ?? [],
    tableau: {
      colonnes: [majuscule(pas), nom],
      nombres: [1],
      lignes: xs.map((x) => [`${x.nom}${x.plein ? "" : " (incomplet)"}`, x.dit]),
    },
    aSavoir: [
      ...(longue
        ? []
        : [
            `Pas de période dans votre question : j'ai pris ${taille ? periodeTexte(p.period) : `les ${parSemaine ? "8 dernières semaines finies" : "12 derniers mois"}`}.`,
          ]),
      ...(classes.length < xs.length
        ? [
            `${
              c.sens === "moyenne"
                ? pluriel(
                    xs.length - classes.length,
                    `${pas} n'est pas compté${e}`,
                    `${pasPluriel} ne sont pas compté${e}s`,
                  )
                : pluriel(xs.length - classes.length, `${pas} n'est pas classé`, `${pasPluriel} ne sont pas classés`)
            } : en cours, sans donnée, ou avec des achats qui manquent.`,
          ]
        : []),
      ...(c.poste === "tva" ? ["C'est la TVA de vos ventes, sans déduire celle de vos achats."] : []),
      ...(c.poste === "couverts" || c.poste === "ticket" || c.poste === "tva"
        ? []
        : ["Estimation de gestion d'ALTAIR. Votre comptabilité officielle reste Pennylane."]),
    ],
    liens: [
      c.poste === "couverts" || c.poste === "ticket" || c.poste === "tva"
        ? { href: "/ventes", label: "Voir les ventes" }
        : { href: "/finance/resultat", label: "Voir le résultat" },
    ],
  });
}

/** Les encaissements d'une période, par moyen de paiement ; `null` quand la caisse ne dit pas comment les clients ont payé. */
async function encaissements(d: Demande, periode: Period) {
  const m = await metriques(d, periode);
  const lignes = m.paymentSplit.flatMap((r) =>
    r.ttc.value === null ? [] : [{ nom: r.method, ttc: Money.of(r.ttc.value) }],
  );
  if (!lignes.length || m.paymentCoverage.value === null) return null;
  // « Mixte » ou sans moyen : une partie peut avoir été payée avec le moyen demandé (C19-311).
  const flou = lignes.filter(
    (r) => (r.nom === NO_PAYMENT_METHOD || /mixte/.test(normaliser(r.nom))) && !r.ttc.isZero(),
  );
  return { lignes, flou: Money.sum(flou.map((r) => r.ttc)), sources: m.paymentCoverage.sources };
}
type Moyen = { dit: string; libelle: RegExp };
const du = (e: NonNullable<Awaited<ReturnType<typeof encaissements>>>, libelle: RegExp) =>
  Money.sum(e.lignes.filter((r) => libelle.test(normaliser(r.nom))).map((r) => r.ttc));
const enEuros = (n: D) => formatEUR(Money.of(n.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)));
const partFloue = (m: Money, dit: string) =>
  m.isZero()
    ? []
    : [`${formatEUR(m)} sont notés « Mixte » ou sans moyen de paiement par la caisse : ${dit} n'y est pas connue.`];

/** « Espèces par mois », « moyens de paiement par mois » : une ligne par mois, et non le seul mois en cours (C19-446). */
export async function paiementsParMois(d: Demande, moyen: Moyen | null): Promise<Bloc> {
  const longue = d.periode && moisDe(d.periode.period).length > 1 ? d.periode : null;
  const p = longue ?? lirePeriode("12 derniers mois", d.today)!;
  const xs = await Promise.all(
    moisDe(p.period)
      .slice(-MOIS_MAX)
      .map(async (m) => ({
        nom: nomMois(m.from),
        plein: m.from.endsWith("-01") && m.to === monthOf(m.from).to,
        e: await encaissements(d, m),
      })),
  );
  const connus = xs.flatMap((x) => (x.plein && x.e ? [{ nom: x.nom, e: x.e }] : []));
  // Sans moyen nommé : une colonne pour chacun des plus utilisés.
  const totaux = new Map<string, Money>();
  for (const x of xs)
    for (const r of x.e?.lignes ?? []) totaux.set(r.nom, (totaux.get(r.nom) ?? Money.zero()).add(r.ttc));
  const noms = [...totaux].sort((a, b) => b[1].compare(a[1])).map(([nom]) => nom);
  const colonnes = moyen ? [majuscule(moyen.dit)] : noms.slice(0, 4);
  const vrais = noms.filter((n) => n !== NO_PAYMENT_METHOD);
  const tete = vrais.find((n) => !/mixte/.test(normaliser(n))) ?? vrais[0];
  const cases = (e: (typeof xs)[number]["e"]) =>
    colonnes.map((nom) => {
      if (!e) return "Donnée manquante";
      const lignes = e.lignes.filter((r) => (moyen ? moyen.libelle.test(normaliser(r.nom)) : r.nom === nom));
      return lignes.length ? formatEUR(Money.sum(lignes.map((r) => r.ttc))) : "Aucun";
    });
  const montants = moyen
    ? connus.map((x) => ({ nom: x.nom, n: du(x.e, moyen.libelle) })).sort((a, b) => b.n.compare(a.n))
    : [];
  const haut = montants[0],
    bas = montants.at(-1);
  const jamais = moyen !== null && montants.every((x) => x.n.isZero());
  const flou = Money.sum(connus.map((x) => x.e.flou));
  // La part se lit sur tous les encaissements des mêmes mois ; un remboursement la rend fausse, elle n'est alors pas dite.
  const part = (e: readonly NonNullable<(typeof xs)[number]["e"]>[]) => {
    const tout = Money.sum(e.flatMap((x) => x.lignes.map((r) => r.ttc)));
    const ici = moyen ? Money.sum(e.map((x) => du(x, moyen.libelle))) : Money.zero();
    return tout.amount.gt(0) && !ici.isNegative() && ici.amount.lte(tout.amount)
      ? `${ici.amount.div(tout.amount).times(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2).replace(".", ",")} %`
      : null;
  };
  const partTotale = part(connus.map((x) => x.e));
  return blocChiffres("paiements", d, p, {
    titre: `${moyen ? `Encaissements en ${moyen.dit}` : "Moyens de paiement"}, mois par mois`,
    texte: !connus.length
      ? "Aucun mois complet ne dit comment les clients ont payé."
      : !moyen
        ? `Voici vos encaissements TTC de chaque mois. Le moyen le plus utilisé : ${tete}.`
        : jamais
          ? `Aucun encaissement en ${moyen.dit} n'est connu sur ces mois.`
          : `${enEuros(D.sum(...montants.map((x) => x.n.amount)).div(montants.length))} TTC en ${moyen.dit} par mois en moyenne, sur ${pluriel(montants.length, "mois fini", "mois finis")}${partTotale ? `, soit ${partTotale} des encaissements` : ""}.${
              haut && bas && haut !== bas
                ? ` Le mois le plus haut : ${haut.nom}, ${formatEUR(haut.n)}. Le plus bas : ${bas.nom}, ${formatEUR(bas.n)}.`
                : ""
            }`,
    chiffres: [],
    certitude:
      !connus.length || jamais ? "absente" : connus.length < xs.length || !flou.isZero() ? "partielle" : "sure",
    sources: connus[0]?.e.sources ?? [],
    tableau: {
      colonnes: ["Mois", ...colonnes.map((c) => `${c} TTC`), ...(moyen ? ["Part"] : [])],
      nombres: moyen ? [1, 2] : colonnes.map((_, i) => i + 1),
      lignes: xs.map((x) => [
        `${x.nom}${x.plein ? "" : " (incomplet)"}`,
        ...cases(x.e),
        ...(moyen ? [(x.e && part([x.e])) ?? "Donnée manquante"] : []),
      ]),
    },
    aSavoir: [
      ...(longue ? [] : ["Pas de période dans votre question : j'ai pris les 12 derniers mois."]),
      ...partFloue(flou, moyen ? `la part en ${moyen.dit}` : "la part de chaque moyen"),
      ...(connus.length < xs.length ? ["Un mois en cours ou sans moyen de paiement connu n'est pas compté."] : []),
    ],
    liens: [{ href: "/ventes", label: "Voir les ventes" }],
  });
}

/** « Combien d'espèces en moyenne par jour ? » : le total divisé par les jours de vente ; `null` sans ce moyen (C19-446). */
export async function paiementParJour(d: Demande, p: PeriodeLue, moyen: Moyen): Promise<Bloc | null> {
  const [e, v] = await Promise.all([encaissements(d, p.period), ventes(d, p.period)]);
  const jours = v.parJour.size;
  if (!e || !jours) return null;
  const total = du(e, moyen.libelle);
  if (total.isZero()) return null;
  return blocChiffres("paiements", d, p, {
    titre: `Encaissements en ${moyen.dit}, par jour`,
    texte: `${enEuros(total.amount.div(jours))} TTC en ${moyen.dit} par jour en moyenne, sur ${pluriel(jours, "jour")} de vente (${formatEUR(total)} au total).`,
    chiffres: [],
    certitude: e.flou.isZero() ? "sure" : "partielle",
    sources: e.sources,
    aSavoir: partFloue(e.flou, `la part en ${moyen.dit}`),
    liens: [{ href: "/ventes", label: "Voir les ventes" }],
  });
}
