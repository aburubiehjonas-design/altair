import { Money, formatEUR, toDecimal, type Period, FORECAST_MAX_DAYS, D } from "@/lib/finance";
import { salesSide } from "@/lib/finance/my-money";
import { pluriel } from "@/lib/format/pluriel";
import { nomJour, type PeriodeLue, lirePeriode } from "@/lib/ialtair/periode";
import { type Bloc, evolution, minuscule, valeur } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { profitability } from "@/lib/services/finance/forecast";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { salesGrouped } from "@/lib/services/finance/sales";
import { purchasesSummary } from "@/lib/services/purchasing/purchases-analyse";
import { normaliser } from "@/lib/ialtair/texte";
import {
  type Demande,
  periodeDe,
  absent,
  blocChiffres,
  estAlcool,
  references,
  nomMois,
  moisFini,
  lienPeriode,
  moisDe,
} from "@/lib/services/steering/ialtair-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { type De, sansVente, lienVentes, pct, frDate, MOIS_MAX } from "@/lib/services/steering/ialtair-calculs-commun";

/** « Les boissons par rapport à la nourriture », « combien un client dépense en boisson ». */
export async function familles(d: Demande, c: De<"familles">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const [lignes, v] = await Promise.all([salesGrouped(d.ctx, d.ids, p.period, "article"), ventes(d, p.period)]);
  const titre = c.parClient ? "Boissons par client" : c.alcool ? "Part de l'alcool" : "Boissons et nourriture";
  if (absent(v.ca)) return sansVente(d, p, titre);
  const de = (cote: "food" | "drinks" | null) =>
    Money.sum(lignes.filter((x) => salesSide(x.groupe) === cote).map((x) => Money.of(x.amountHt)));
  const boissons = de("drinks"),
    plats = de("food"),
    autres = de(null);
  const connu = boissons.add(plats);
  if (connu.isZero())
    return blocChiffres("ca", d, p, {
      titre,
      texte: "Votre caisse ne range pas ces ventes en boissons et en nourriture : je ne peux pas les séparer.",
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  // Une ligne par famille : la caisse en donne une par produit.
  const parFamille = new Map<string, Money>();
  for (const x of lignes) {
    const nom = x.groupe?.trim() || "Sans famille";
    parFamille.set(nom, (parFamille.get(nom) ?? Money.zero()).add(Money.of(x.amountHt)));
  }
  const famillesAlcool = [...parFamille.keys()].filter(estAlcool);
  const alcools = Money.sum(lignes.filter((x) => estAlcool(x.groupe)).map((x) => Money.of(x.amountHt)));
  const total = connu.add(autres);
  const surTout = (m: Money) => pct(m.amount.div(total.amount).times(100));
  const phraseAlcool = !c.alcool
    ? ""
    : alcools.isZero()
      ? "Votre caisse n'a pas de famille « alcool » : je ne peux pas l'isoler des autres boissons. "
      : `Alcool : ${formatEUR(alcools)} HT, soit ${surTout(alcools)} des ventes. Boissons sans alcool : ${formatEUR(boissons.sub(alcools))} HT (${surTout(boissons.sub(alcools))}). `;
  // « Mes ventes de boissons ont baissé ? » : les mêmes familles sur la période d'avant (C15-971).
  const evolue =
    /(?<= |^)(?:baiss\w*|augment\w*|monte\w*|chut\w*|recul\w*|evolu\w*|progress\w*|hausse|(?:contre|par rapport (?:a|au)) (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|l an|(?:le |la )?(?:mois|semaine|annee)))(?= |$)/.test(
      normaliser(`${d.ecrit} ${d.texte}`),
    ) || !!d.contre;
  const c0 = evolue ? references(d, p) : null;
  const lignesAvant = c0 ? await salesGrouped(d.ctx, d.ids, c0.avant, "article") : [];
  const avantDe = (cote: "food" | "drinks") =>
    Money.sum(lignesAvant.filter((x) => salesSide(x.groupe) === cote).map((x) => Money.of(x.amountHt)));
  const enFigure = (m: Money) => ({ ...v.ca, value: m.toFixed() });
  const change = (nom: string, m: Money, cote: "food" | "drinks") => {
    const e =
      c0 && !avantDe(cote).isZero() ? evolution(enFigure(m), enFigure(avantDe(cote)), minuscule(c0.avantDit)) : null;
    return e ? `${nom} : ${e}. ` : "";
  };
  const ecarts = c0 ? `${change("Boissons", boissons, "drinks")}${change("Nourriture", plats, "food")}` : "";
  const sansAvant = evolue && !ecarts ? "Je n'ai pas de ventes à comparer sur la période d'avant. " : "";
  const couverts = absent(v.couverts) ? null : toDecimal(v.couverts.value!);
  const part = (m: Money) => pct(m.amount.div(connu.amount).times(100));
  const parClient =
    couverts?.gt(0) && autres.isZero()
      ? `${formatEUR(boissons.div(couverts).round())} HT de boissons par couvert. `
      : "";
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${ecarts}${sansAvant}${phraseAlcool}${c.parClient ? parClient || "Je ne peux pas le ramener à un client : il manque des couverts ou des familles de produits. " : ""}Boissons : ${formatEUR(boissons)} HT (${part(boissons)}). Nourriture : ${formatEUR(plats)} HT (${part(plats)}).`,
    chiffres: [],
    certitude:
      autres.isZero() && (!c.parClient || parClient) && (!c.alcool || !alcools.isZero()) ? "sure" : "partielle",
    sources: v.ca.sources,
    tableau: {
      colonnes: ["Famille", "CA HT", "Part"],
      nombres: [1, 2],
      lignes: [...parFamille]
        .filter(([, m]) => !m.isZero())
        .sort((a, b) => b[1].compare(a[1]))
        .slice(0, 12)
        .map(([nom, m]) => [nom, formatEUR(m), surTout(m)]),
    },
    aSavoir: [
      ...(p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(c.alcool && famillesAlcool.length
        ? [`Compté comme alcool, d'après les familles de votre caisse : ${famillesAlcool.join(", ")}.`]
        : []),
      ...(autres.isZero()
        ? []
        : [
            `${formatEUR(autres)} HT de ventes n'ont pas de famille connue : elles ne sont dans aucune des deux parts.`,
          ]),
    ],
    liens: lienVentes(d, p),
  });
}

/** Le jour où les ventes prévues couvrent ce qui manque, dit comme une prévision. Vide si un jour ne se prévoit pas. */
async function jourAtteint(d: Demande, reste: Period, manquant: Money): Promise<string> {
  const max = addDaysIso(reste.from, FORECAST_MAX_DAYS - 1);
  const to = reste.to < max ? reste.to : max;
  let cumul = Money.zero();
  for (const j of (await calendarForecast(d.ctx, d.ids, { from: reste.from, to }, undefined, d.today)).days) {
    if (j.closed) continue;
    if (j.revenue.value === null) return "";
    cumul = cumul.add(Money.of(j.revenue.value));
    if (cumul.compare(manquant) >= 0)
      return `Sans doute le ${nomJour(j.date)} ${frDate(j.date)}, si les ventes suivent la prévision. `;
  }
  return `Sans doute pas avant le ${frDate(to)} : la prévision donne ${formatEUR(cumul.round())} HT d'ici là. `;
}

/** « Il me manque combien pour faire 200 000 € ce mois-ci ? » : le montant écrit, et non l'objectif enregistré. */
export async function manque(d: Demande, c: { cible: string }, titre?: string): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  const { from, to } = lue.entiere;
  const hier = addDaysIso(d.today, -1);
  const fait: Period = { from, to: to < hier ? to : hier };
  const p: PeriodeLue = { ...lue, enCours: false };
  const cible = Money.of(c.cible);
  const v = fait.from <= fait.to ? await ventes(d, fait) : null;
  const realise = v && !absent(v.ca) ? Money.of(v.ca.value!) : Money.zero();
  const manquant = cible.sub(realise);
  const restants =
    to < d.today ? 0 : Math.round((Date.parse(to) - Date.parse(d.today > from ? d.today : from)) / 86_400_000) + 1;
  // « Quand est-ce que j'atteindrai 200 000 € ce mois-ci ? » : le jour où les ventes prévues y arrivent (CA15-147).
  const quand =
    /(?<= |^)quand(?= |$)/.test(normaliser(d.ecrit)) && restants && manquant.compare(Money.zero()) > 0
      ? await jourAtteint(d, { from: d.today > from ? d.today : from, to }, manquant)
      : "";
  const deja =
    v && !absent(v.ca)
      ? `${formatEUR(realise)} HT déjà faits.`
      : "Aucune vente n'est encore importée sur cette période.";
  return blocChiffres(
    "ca",
    d,
    { ...p, period: lue.entiere },
    {
      titre: titre ?? `Pour faire ${formatEUR(cible)} HT`,
      texte:
        manquant.compare(Money.zero()) <= 0
          ? `C'est déjà atteint : ${formatEUR(realise)} HT.`
          : restants
            ? `${quand}Il manque ${formatEUR(manquant.round())} HT, soit ${formatEUR(manquant.div(restants).round())} par jour pendant ${pluriel(restants, "jour")}, aujourd'hui compris. ${deja}`
            : `La période est finie : il a manqué ${formatEUR(manquant.round())} HT. ${deja}`,
      chiffres: v && !absent(v.ca) ? [{ figure: v.ca }] : [],
      certitude: v && !absent(v.ca) && !quand ? "sure" : "partielle",
      aSavoir: [
        ...(lue.parDefaut ? [`Pas de période dans votre question : j'ai pris ${lue.dit}.`] : []),
        `Je compte ${formatEUR(cible)} hors taxes, et les ventes importées jusqu'à hier.`,
      ],
      liens: lienVentes(d, p),
    },
  );
}

/** « Si je fais 9 000 € par jour ? » : les ventes déjà faites, plus ce montant chaque jour qui reste. Un calcul, pas une prévision. */
export async function rythmeVise(d: Demande, c: De<"rythme_vise">): Promise<Bloc> {
  const lue = d.periode && d.periode.entiere.to >= d.today ? d.periode : lirePeriode("ce mois", d.today)!;
  const { from, to } = lue.entiere;
  const hier = addDaysIso(d.today, -1);
  const v = from <= hier ? await ventes(d, { from, to: hier }) : null;
  const fait = v && !absent(v.ca) ? Money.of(v.ca.value!) : null;
  const debut = d.today > from ? d.today : from;
  const jours = Math.round((Date.parse(to) - Date.parse(debut)) / 86_400_000) + 1;
  const parJour = Money.of(c.montant);
  const plus = parJour.mul(jours);
  return blocChiffres(
    "ca",
    d,
    { ...lue, enCours: false, period: lue.entiere },
    {
      titre: `À ${formatEUR(parJour)} par jour`,
      texte: `${fait ? `Vous finiriez à environ ${formatEUR(fait.add(plus).round())} HT` : `Vous feriez ${formatEUR(plus.round())} HT`} : ${pluriel(jours, "jour")} à ${formatEUR(parJour)}, aujourd'hui compris${fait ? `, en plus des ${formatEUR(fait)} HT déjà faits` : ""}.`,
      chiffres: v && !absent(v.ca) ? [{ figure: v.ca }] : [],
      certitude: "partielle",
      aSavoir: [
        `Je compte ${formatEUR(parJour)} hors taxes chaque jour, même vos jours de fermeture. C'est un calcul, pas une prévision.`,
        ...(fait ? [] : ["Aucune vente n'est encore importée sur cette période."]),
      ],
      liens: lienVentes(d, lue),
    },
  );
}

/** « Combien il me reste à faire pour battre l'an dernier ? » : le total de la période citée devient le montant à atteindre. */
export async function battre(d: Demande, c: De<"battre">): Promise<Bloc> {
  const contre = lirePeriode(c.contre, d.today)!;
  // Décembre se compare à une période de même nature : l'année à l'année, le mois au mois, sauf si la question le dit.
  const nature = contre.nature === "annee" ? "annee" : contre.nature === "semaine" ? "semaine" : "mois";
  const p =
    d.periode ?? lirePeriode({ annee: "cette annee", semaine: "cette semaine", mois: "ce mois" }[nature], d.today)!;
  // « Ce mois-ci pour battre l'an dernier » : le même mois, un an avant.
  const unAn = nature === "annee" && p.nature !== "annee";
  const vise: Period = unAn
    ? p.nature === "mois"
      ? monthOf(`${Number(p.entiere.from.slice(0, 4)) - 1}${p.entiere.from.slice(4)}`)
      : { from: addDaysIso(p.entiere.from, -364), to: addDaysIso(p.entiere.to, -364) }
    : contre.entiere;
  const nom = unAn && p.nature === "mois" ? nomMois(vise.from) : contre.dit;
  const v = await ventes(d, vise);
  if (absent(v.ca) || vise.from >= p.entiere.from)
    return blocChiffres("ca", d, p, {
      titre: `Pour battre ${nom}`,
      texte: `Je ne peux pas comparer : ${absent(v.ca) ? "aucune vente n'est importée sur la période à battre" : "la période à battre n'est pas finie"}.`,
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  const b = await manque({ ...d, periode: p }, { cible: v.ca.value! }, `Pour battre ${nom}`);
  return { ...b, points: [`À battre : ${valeur(v.ca)}, du ${frDate(vise.from)} au ${frDate(vise.to)}.`] };
}

/** « Si je fais 10 000 € de plus, je gagne combien ? » : la marge qui reste après les coûts qui suivent les ventes. */
export async function gain(d: Demande, c: De<"gain">): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  const m = Money.of(c.montant);
  const plus = c.sens > 0 ? "de plus" : "de moins";
  const connu = !absent(taux);
  return blocChiffres("resultat", d, p, {
    titre: "Simulation",
    texte: connu
      ? `${formatEUR(m)} HT de ventes ${plus}, c'est environ ${formatEUR(
          m
            .mul(toDecimal(taux.value!))
            .div(taux.unit === "percent" ? 100 : 1)
            .round(),
        )} de résultat ${plus}, avant impôt.`
      : `Je ne peux pas le calculer : il manque les ventes ou les achats de ${p.dit}.`,
    points: connu
      ? [
          `Sur 100 € vendus en ${p.dit}, ${formatEUR(Money.of(taux.value!))} restaient après les marchandises et les commissions.`,
        ]
      : [],
    chiffres: connu ? [{ figure: taux }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      "C'est un calcul, pas une prévision : loyer, énergie et salaires sont supposés inchangés. S'il faut plus de personnel, le gain est plus petit.",
    ],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien je gagne sur 1 000 € de ventes ? » : la part moyenne, toutes charges payées, du dernier mois fini. */
export async function resteSur(d: Demande, c: De<"reste_sur">): Promise<Bloc> {
  const p = moisFini(d);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const connu = !absent(r.operatingResult) && !absent(r.revenueHt) && Money.of(r.revenueHt.value!).amount.gt(0);
  const m = Money.of(c.montant);
  const taux = connu ? Money.of(r.operatingResult.value!).amount.div(Money.of(r.revenueHt.value!).amount) : null;
  const reste = taux ? m.mul(taux).round() : null;
  const manque = r.missingCategories.length > 0;
  return blocChiffres("resultat", d, p, {
    titre: `Ce qu'il reste sur ${formatEUR(m)} de ventes`,
    texte: !reste
      ? `Je ne peux pas le calculer : il manque les ventes ou les charges de ${p.dit}.`
      : reste.isNegative()
        ? `Rien : en ${p.dit}, ${formatEUR(m)} HT de ventes vous ont coûté ${formatEUR(reste.negate())} de plus qu'ils n'ont rapporté.`
        : `Environ ${formatEUR(reste)}, avant impôt, une fois tout payé : marchandises, équipe, loyer et autres charges, comme en ${p.dit}.`,
    points: reste
      ? [
          "C'est une moyenne. Une vente de plus rapporte davantage, car le loyer est déjà payé : demandez « Si je fais 1 000 € de plus ? ».",
        ]
      : [],
    chiffres: connu ? [{ figure: r.operatingResult }, { figure: r.revenueHt }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: manque
      ? ["Des charges de ce mois ne sont pas encore saisies : le vrai reste est sans doute plus bas."]
      : [],
    liens: [lienPeriode(d, "/finance/resultat", "Voir le résultat", p)],
  });
}

/** « Mes achats moyens par mois » : les mois finis de la période, ou des douze derniers mois. */
export async function achatsParMois(d: Demande): Promise<Bloc> {
  const debut = monthOf(d.today).from;
  let from = debut;
  for (let i = 0; i < MOIS_MAX; i++) from = monthOf(addDaysIso(from, -1)).from;
  const long = d.periode && d.periode.period.to >= addDaysIso(d.periode.period.from, 45) ? d.periode : null;
  const period = long?.period ?? { from, to: addDaysIso(debut, -1) };
  const p: PeriodeLue = long ?? {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 12 derniers mois finis",
    parDefaut: true,
  };
  const entiers = moisDe(p.period)
    .filter((m) => m.from.endsWith("-01") && m.to === monthOf(m.from).to && m.to < d.today)
    .slice(-MOIS_MAX);
  const xs = [];
  for (const m of entiers) xs.push({ m, r: await purchasesSummary(d.ctx, d.ids, m) });
  const connus = xs.filter((x) => x.r.invoiceCount);
  return blocChiffres("achats", d, p, {
    titre: "Achats moyens par mois",
    texte: connus.length
      ? `${formatEUR(
          Money.sum(connus.map((x) => x.r.totalHt))
            .div(connus.length)
            .round(),
        )} HT d'achats par mois en moyenne, sur ${pluriel(connus.length, "mois avec des factures", "mois avec des factures")}.`
      : "Aucune facture d'achat sur les mois finis de cette période : je ne peux pas faire de moyenne.",
    chiffres: [],
    certitude: connus.length ? (connus.length === xs.length ? "sure" : "partielle") : "absente",
    sources: ["Achats › factures fournisseurs"],
    ...(connus.length
      ? {
          tableau: {
            colonnes: ["Mois", "Achats HT"],
            nombres: [1],
            lignes: xs.map((x) => [nomMois(x.m.from), x.r.invoiceCount ? formatEUR(x.r.totalHt) : "Donnée manquante"]),
          },
        }
      : {}),
    aSavoir: [
      ...(p.parDefaut ? ["Pas de période dans votre question : j'ai pris les 12 derniers mois finis."] : []),
      ...(connus.length && connus.length < xs.length ? ["Les mois sans facture ne sont pas dans la moyenne."] : []),
    ],
    liens: [{ href: "/achats/factures", label: "Voir les factures" }],
  });
}

const TITRE_POSTE = { personnel: "Masse salariale", matiere: "Coût des marchandises", marge: "Marge brute" } as const;

/** « L'évolution de la masse salariale sur six mois » : le montant et sa part du CA, mois par mois. */
export async function postes(d: Demande, { sujet }: De<"postes">): Promise<Bloc> {
  const p = periodeDe(d, sujet);
  const lus = await Promise.all(
    moisDe(p.period)
      .slice(-MOIS_MAX)
      .map(async (m) => ({ m, r: await getOperatingResult(d.ctx, d.ids, m) })),
  );
  const xs = lus.map(({ m, r }) => {
    const f = sujet === "personnel" ? r.payrollChargesHt : sujet === "matiere" ? r.costOfGoods : r.grossMargin;
    const ca = absent(r.revenueHt) ? null : Money.of(r.revenueHt.value!);
    const part = !absent(f) && ca?.amount.gt(0) ? toDecimal(f.value!).div(ca.amount).times(100) : null;
    return { m, f, part, plein: m.from.endsWith("-01") && m.to === monthOf(m.from).to };
  });
  const connus = xs.filter((x) => x.plein && x.part);
  const a = connus[0],
    b = connus.at(-1);
  const ecart = a && b && a !== b ? b.part!.minus(a.part!).toDecimalPlaces(1, D.ROUND_HALF_UP) : null;
  return blocChiffres(sujet, d, p, {
    titre: `${TITRE_POSTE[sujet]}, mois par mois`,
    texte: b
      ? `${valeur(b.f)} en ${nomMois(b.m.from)}, soit ${pct(b.part!)} du CA HT${ecart ? ` : ${ecart.isZero() ? "comme" : `${ecart.abs().toString().replace(".", ",")} ${ecart.abs().gte(2) ? "points" : "point"} de ${ecart.gt(0) ? "plus" : "moins"} qu'`}${ecart.isZero() ? " " : ""}en ${nomMois(a!.m.from)}` : ""}.`
      : "Il manque les ventes ou les coûts de ces mois : je ne peux pas montrer d'évolution.",
    chiffres: [],
    certitude: connus.length > 1 ? (connus.length === xs.length ? "sure" : "partielle") : "absente",
    sources: b?.f.sources,
    tableau: {
      colonnes: ["Mois", TITRE_POSTE[sujet], "Part du CA HT"],
      nombres: [1, 2],
      lignes: xs.map((x) => [
        `${nomMois(x.m.from)}${x.plein ? "" : " (incomplet)"}`,
        valeur(x.f),
        x.part ? pct(x.part) : "Donnée manquante",
      ]),
    },
    aSavoir: [
      "Estimation de gestion d'ALTAIR. Votre comptabilité officielle reste Pennylane.",
      ...(connus.length < xs.length ? ["Un mois incomplet ou sans donnée n'est pas comparé."] : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

/** « Le CA hors dimanche » : les autres jours, et ce que pesaient les jours retirés. */
export async function sauf(d: Demande, c: De<"sauf">): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(
    d,
    p.period,
    [0, 1, 2, 3, 4, 5, 6].filter((i) => !c.rangs.includes(i)),
  );
  const titre = `Ventes sans les ${c.dit}`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${valeur(v.ca)} HT sans les ${c.dit}, soit ${formatEUR(Money.of(v.ca.value!).div(v.jours).round())} HT en moyenne par jour de vente (${pluriel(v.jours, "jour")}).`,
    chiffres: [{ figure: v.ca }],
    certitude: "sure",
    aSavoir: p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : [],
    liens: lienVentes(d, p),
  });
}

/** « La médiane de mes ventes » : la moitié des jours font plus, l'autre moitié moins. */
export async function mediane(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "ca");
  const v = await ventes(d, p.period);
  if (absent(v.ca)) return sansVente(d, p, "Journée médiane");
  const xs = [...v.parJour.values()].sort((a, b) => a.compare(b));
  const m = Math.floor(xs.length / 2);
  const milieu = xs.length % 2 ? xs[m]! : xs[m - 1]!.add(xs[m]!).div(2).round();
  return blocChiffres("ca", d, p, {
    titre: "Journée médiane",
    texte: `${formatEUR(milieu)} HT : la moitié de vos ${xs.length} jours de vente font plus, l'autre moitié fait moins. La moyenne est de ${formatEUR(Money.of(v.ca.value!).div(xs.length).round())} HT.`,
    chiffres: [],
    certitude: "sure",
    sources: v.ca.sources,
    aSavoir: p.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : [],
    liens: lienVentes(d, p),
  });
}

/** « Combien de temps pour faire 50 000 € ? » : au rythme des 28 derniers jours finis. */
export async function duree(d: Demande, c: De<"duree">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const cible = Money.of(c.cible);
  const titre = `Temps pour faire ${formatEUR(cible)} HT`;
  if (absent(v.ca) || Money.of(v.ca.value!).isZero()) return sansVente(d, p, titre);
  const jours = Math.round((Date.parse(p.period.to) - Date.parse(p.period.from)) / 86_400_000) + 1;
  const parJour = Money.of(v.ca.value!).div(jours);
  const n = cible.amount.div(parJour.amount).toDecimalPlaces(0, D.ROUND_UP).toNumber();
  return blocChiffres("ca", d, p, {
    titre,
    texte: `Environ ${pluriel(n, "jour")}, au rythme des 4 dernières semaines : ${formatEUR(parJour.round())} HT par jour, jours fermés compris.`,
    chiffres: [],
    certitude: "partielle",
    sources: v.ca.sources,
    aSavoir: ["C'est un calcul sur le passé, pas une promesse : une fête, la météo ou une fermeture change le rythme."],
    liens: lienVentes(d, p),
  });
}
