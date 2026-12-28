/** Réponses d'IA.LTAIR qui rapportent un chiffre à un autre : heures, série de jours, couverts, prix d'achat, trésorerie. Lecture seule. */
import { D, Money, formatEUR, toDecimal } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { ligneCorrespond } from "@/lib/ialtair/filtres";
import { desSalaires, tousLesAchats, toutesLesCharges, type Mesure } from "@/lib/ialtair/mesures";
import { lirePeriode, nbJours, nomJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { correspond } from "@/lib/ialtair/precision";
import type { Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { cashPosition } from "@/lib/services/finance/cash-position";
import { profitability } from "@/lib/services/finance/forecast";
import { salesGrouped } from "@/lib/services/finance/sales";
import { purchaseLinesOf } from "@/lib/services/purchasing/purchases-analyse";
import { signed } from "@/lib/services/purchasing/purchases-commun";
import {
  LIGNES_MAX,
  absent,
  achatsIncomplets,
  blocChiffres,
  borneDite,
  dansLaBorne,
  douzeMois,
  lienPeriode,
  moisDe,
  nombreFr,
  periodeDe,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";

type De<G extends Mesure["genre"]> = Extract<Mesure, { genre: G }>;
const frDate = (d: string) => d.split("-").reverse().join("/");
const SOURCE_VENTES = ["Ventes importées dans ALTAIR (la caisse reste la référence)"];
const lienVentes = (d: Demande, p: PeriodeLue) => [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)];

/** « Combien j'ai fait entre 12 h et 14 h hier ? » : seules les ventes dont l'heure est connue. */
export async function ventesEntreHeures(d: Demande, c: De<"heures">): Promise<Bloc> {
  const p = periodeDe(d, "ventes_detail");
  const [m, v] = await Promise.all([getSalesMetrics(d.ctx, d.ids, p.period), ventes(d, p.period)]);
  const lues = m.byHour.rows.flatMap((r) => {
    const h = /^(\d{1,2}) ?h/.exec(r.label)?.[1];
    if (h === undefined || r.ht.value === null) return [];
    // Une vente de 1 h du matin appartient au service de la veille.
    const rang = Number(h) < 6 ? Number(h) + 24 : Number(h);
    return [{ rang, nom: r.label, ht: Money.of(r.ht.value) }];
  });
  const gardees = lues.filter((x) => x.rang >= c.de && x.rang < c.a).sort((a, b) => a.rang - b.rang);
  const total = absent(v.ca) ? null : Money.of(v.ca.value!);
  const sansHeure = total ? total.sub(Money.sum(lues.map((x) => x.ht))) : Money.zero();
  const ici = Money.sum(gardees.map((x) => x.ht));
  const dit = c.a === 30 ? (c.de === 24 ? "après minuit" : `à partir de ${c.de} h`) : `de ${c.de} h à ${c.a % 24} h`;
  const flou = !sansHeure.isZero();
  const rien = ici.isZero();
  return blocChiffres("ventes_detail", d, p, {
    titre: `Ventes ${dit}`,
    texte: !total
      ? "Aucune vente n'est importée sur cette période."
      : !lues.length
        ? "Vos ventes importées ne donnent pas leur heure : je ne peux pas isoler ce moment."
        : rien
          ? flou
            ? `Aucune vente ${dit} parmi celles dont l'heure est connue. ${formatEUR(sansHeure)} HT n'ont pas d'heure : je ne peux pas dire s'il y en a eu à ce moment.`
            : `Aucune vente ${dit} sur cette période.`
          : `${formatEUR(ici)} HT ${dit}${flou ? ", parmi les ventes dont l'heure est connue" : ""}, sur ${formatEUR(total)} HT au total.`,
    chiffres: [],
    certitude: !lues.length || (rien && flou) ? "absente" : flou ? "partielle" : "sure",
    sources: SOURCE_VENTES,
    ...(gardees.length
      ? {
          tableau: {
            colonnes: ["Heure", "CA HT"],
            nombres: [1],
            lignes: gardees.map((x) => [x.nom, formatEUR(x.ht)]),
          },
        }
      : {}),
    aSavoir: [
      ...(lues.length && flou && !rien
        ? [`${formatEUR(sansHeure)} HT de ventes n'ont pas d'heure : elles ne sont pas comptées ici.`]
        : []),
      ...(c.minutes ? ["Je compte par heures entières : une heure entamée est comptée en entier."] : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Combien de jours d'affilée à plus de 5 000 € ? » : la plus longue suite de jours de vente, et celle en cours. */
export async function serieDeJours(d: Demande, c: De<"serie">): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) > 1 ? d.periode : douzeMois(d);
  const v = await ventes(d, p.period);
  const jours = [...v.parJour].filter(([j]) => j < d.today).sort(([a], [b]) => a.localeCompare(b));
  const suites: { du: string; au: string; n: number }[] = [];
  let courante: { du: string; au: string; n: number } | null = null;
  for (const [j, ht] of jours) {
    if (!dansLaBorne(ht.amount, c)) {
      courante = null;
      continue;
    }
    if (courante) Object.assign(courante, { au: j, n: courante.n + 1 });
    else suites.push((courante = { du: j, au: j, n: 1 }));
  }
  const rangees = [...suites].sort((a, b) => b.n - a.n || b.du.localeCompare(a.du));
  const plus = rangees[0];
  const enCours = courante as { du: string; au: string; n: number } | null;
  const dates = (s: { du: string; au: string }) =>
    s.du === s.au ? `le ${frDate(s.du)}` : `du ${frDate(s.du)} au ${frDate(s.au)}`;
  return blocChiffres("ca", d, p, {
    titre: `Jours de suite ${borneDite(c)} HT`,
    texte: !jours.length
      ? "Aucune vente n'est importée sur cette période."
      : !plus
        ? `Aucun jour ${borneDite(c)} HT sur cette période.`
        : `${plus.n > 1 ? `${plus.n} jours de suite au plus` : "Jamais deux jours de suite"}, ${dates(plus)}. ${
            enCours
              ? `En ce moment : ${pluriel(enCours.n, "jour")}, depuis le ${nomJour(enCours.du)} ${frDate(enCours.du)}.`
              : "Aucune série en cours."
          }`,
    chiffres: [],
    certitude: jours.length ? "sure" : "absente",
    sources: v.ca.sources,
    ...(plus
      ? {
          tableau: {
            colonnes: ["Du", "Au", "Jours"],
            nombres: [2],
            lignes: rangees.slice(0, 5).map((s) => [frDate(s.du), frDate(s.au), String(s.n)]),
          },
        }
      : {}),
    aSavoir: ["Je compte les jours avec des ventes : un jour de fermeture ne coupe pas la série."],
    liens: lienVentes(d, p),
  });
}

/** « Combien de desserts par couvert ? » : la quantité vendue, rapportée aux couverts de la même période. */
export async function parCouvert(d: Demande, c: De<"par_couvert">): Promise<Bloc> {
  const p = periodeDe(d, "couverts");
  const [articles, v] = await Promise.all([salesGrouped(d.ctx, d.ids, p.period, "article"), ventes(d, p.period)]);
  const siens = articles.filter((x) => correspond(x.nom, c.quoi) || correspond(x.groupe, c.quoi));
  const complets = siens.length > 0 && siens.every((x) => x.quantity !== null);
  const n = complets ? siens.reduce((s, x) => s.plus(toDecimal(x.quantity!)), new D(0)) : null;
  const couverts = absent(v.couverts) ? null : toDecimal(v.couverts.value!);
  const pour100 = n && couverts?.gt(0) ? n.div(couverts).times(100) : null;
  return blocChiffres("couverts", d, p, {
    titre: `Par couvert : ${c.quoi}`,
    texte: pour100
      ? `Environ ${nombreFr(pour100.toDecimalPlaces(pour100.lt(10) ? 1 : 0, D.ROUND_HALF_UP))} pour 100 couverts : ${nombreFr(n!)} vendus pour ${couverts!.toNumber().toLocaleString("fr-FR")} couverts.`
      : !siens.length
        ? `Aucune vente de la période ne porte le nom « ${c.quoi} ».`
        : !complets
          ? "Votre caisse n'envoie pas toutes les quantités de ce produit : je ne peux pas les compter."
          : "Les couverts de cette période ne sont pas connus.",
    chiffres: [],
    certitude: pour100 ? (v.couverts.warnings.length ? "partielle" : "sure") : "absente",
    sources: SOURCE_VENTES,
    aSavoir: [
      ...(siens.length
        ? [`Compté : les ventes dont le nom ou la famille contient « ${c.quoi} » dans votre caisse.`]
        : []),
      ...v.couverts.warnings,
    ],
    liens: lienVentes(d, p),
  });
}

const SALAIRES = [/salaires?/, /salaires/, "salaires et cotisations"] as const;
const TOUTES = [/charges?/, /./, "vos charges"] as const;
const MARCHANDISES = [/achats?/, /^achats|marchandises/, "vos achats"] as const;
/** « Si l'électricité augmente de 20 % » : la charge connue sur la période, au nouveau prix. */
async function prixCharge(
  d: Demande,
  c: De<"prix_achat">,
  p: PeriodeLue,
  [, libelle, nom]: NonNullable<ReturnType<typeof chargeDite>>,
): Promise<Bloc> {
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const siennes = r.chargesByCategory.filter((x) => libelle.test(normaliser(x.label)));
  const total = Money.sum(siennes.map((x) => Money.of(x.amountHt)));
  const connu = total.amount.gt(0);
  const paie = desSalaires(c.quoi);
  const plusieurs = libelle === TOUTES[1] || libelle === MARCHANDISES[1];
  const ecart = total.mul(toDecimal(c.pct).div(100)).round();
  return blocChiffres(paie ? "personnel" : libelle === MARCHANDISES[1] ? "achats" : "charges", d, p, {
    titre: `${nom.charAt(0).toUpperCase()}${nom.slice(1)} : ${c.sens > 0 ? "+" : "−"}${nombreFr(c.pct)} %`,
    texte: connu
      ? `${formatEUR(ecart)} HT de ${c.sens > 0 ? "plus" : "moins"} à payer sur la même durée : ${plusieurs ? `${nom} ont coûté` : "cette charge a coûté"} ${formatEUR(total)} HT.${nbJours(p.period) >= 365 ? ` Soit ${formatEUR(ecart.div(12).round())} HT par mois en moyenne.` : ""}`
      : `Aucune charge « ${nom} » n'est connue sur cette période.`,
    chiffres: [],
    certitude: connu ? "partielle" : "absente",
    sources: r.chargesHt.sources,
    aSavoir: connu
      ? [
          paie
            ? "C'est un calcul, pas une prévision : la même équipe et les mêmes heures que sur la période lue."
            : "C'est un calcul, pas une prévision : la même consommation que sur la période lue.",
          ...(paie === "smic"
            ? [
                "C'est un maximum : seuls les salaires au SMIC ou juste au-dessus suivent sa hausse, je compte ici toute la paie.",
              ]
            : []),
        ]
      : [],
    liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
  });
}

/** « Si mon loyer passe à 5 000 € » : l'écart avec le dernier mois entier, par mois puis sur un an. */
export async function chargePasse(d: Demande, c: De<"charge_passe">): Promise<Bloc> {
  const p = lirePeriode("le mois dernier", d.today)!;
  const [, libelle, nom] = chargeDite(c.quoi) ?? [null, null, c.quoi];
  const r = libelle ? await getOperatingResult(d.ctx, d.ids, p.period) : null;
  const siennes = r?.chargesByCategory.filter((x) => libelle!.test(normaliser(x.label))) ?? [];
  const actuel = Money.sum(siennes.map((x) => Money.of(x.amountHt)));
  const connu = actuel.amount.gt(0);
  const voulu = Money.of(c.montant);
  const ecart = voulu.sub(actuel);
  const plus = !ecart.isNegative();
  const abs = plus ? ecart : ecart.negate();
  return blocChiffres("charges", d, p, {
    titre: `${nom.charAt(0).toUpperCase()}${nom.slice(1)} à ${formatEUR(voulu)}`,
    texte: connu
      ? ecart.isZero()
        ? "C'est ce que cette charge a coûté le mois dernier : rien ne change."
        : `${formatEUR(abs)} HT de ${plus ? "plus" : "moins"} par mois, soit ${formatEUR(abs.mul(12))} HT sur un an. Aujourd'hui, cette charge coûte ${formatEUR(actuel)} HT par mois${d.ids.length > 1 ? ", tous vos établissements réunis" : ""}.`
      : `Aucune charge « ${nom} » n'est connue le mois dernier : je ne peux pas mesurer l'écart.`,
    chiffres: [],
    certitude: connu ? "partielle" : "absente",
    sources: r?.chargesHt.sources ?? [],
    aSavoir: connu
      ? [
          "Votre montant est lu comme un montant HT par mois.",
          "Comparé aux charges enregistrées pour cette catégorie le mois dernier, charges locatives ou abonnements compris.",
        ]
      : [],
    liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
  });
}

/** « Si le saumon augmente de 10 %, je perds combien ? » : ce que coûteraient les mêmes achats au nouveau prix. */
export async function prixAchat(d: Demande, c: De<"prix_achat">): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) >= 28 ? d.periode : douzeMois(d);
  const charge = desSalaires(c.quoi)
    ? SALAIRES
    : toutesLesCharges(c.quoi)
      ? TOUTES
      : tousLesAchats(c.quoi)
        ? hasPermission(d.ctx, "finance.view")
          ? MARCHANDISES
          : null
        : chargeDite(c.quoi);
  if (charge) {
    const b = await prixCharge(d, c, p, charge);
    if (charge !== MARCHANDISES || b.certitude !== "absente") return b;
  }
  const lignes = await purchaseLinesOf(d.ctx, d.ids, p.period);
  const siennes = tousLesAchats(c.quoi)
    ? lignes
    : lignes.filter(
        (l) =>
          ligneCorrespond({ nom: l.label, famille: l.family, categorie: l.category }, c.quoi) ||
          correspond(l.item, c.quoi),
      );
  const total = Money.sum(siennes.map((l) => signed(l.kind, l.lineHt)));
  const connu = siennes.length > 0 && total.amount.gt(0);
  const ecart = total.mul(toDecimal(c.pct).div(100)).round();
  const dit = tousLesAchats(c.quoi) ? "vos achats" : `« ${c.quoi} »`;
  return blocChiffres("achats", d, p, {
    titre: `Si ${dit} ${c.sens > 0 ? "augmente" : "baisse"}${tousLesAchats(c.quoi) ? "nt" : ""} de ${nombreFr(c.pct)} %`,
    texte: connu
      ? `${formatEUR(ecart)} HT de ${c.sens > 0 ? "plus" : "moins"} à payer, pour les mêmes quantités : vous avez acheté ${formatEUR(total)} HT sur cette période.`
      : lignes.length
        ? `Aucun achat ${dit} sur cette période : je ne peux pas chiffrer cette ${c.sens > 0 ? "hausse" : "baisse"}.`
        : "Aucune facture d'achat sur cette période.",
    chiffres: [],
    certitude: connu ? "partielle" : "absente",
    sources: ["Achats › factures fournisseurs"],
    aSavoir: connu
      ? [
          "C'est un calcul, pas une prévision : mêmes quantités et mêmes prix de vente que sur la période lue.",
          ...(tousLesAchats(c.quoi)
            ? []
            : [
                `Produits comptés : ${[...new Set(siennes.map((l) => l.item ?? l.label))].slice(0, LIGNES_MAX).join(", ")}.`,
              ]),
        ]
      : [],
    liens: [lienPeriode(d, "/achats/factures", "Voir les factures", p)],
  });
}

/** « Quel produit me coûte le plus cher ? » : les lignes des factures d'achat, additionnées par produit. */
export async function produitsAchetes(d: Demande): Promise<Bloc> {
  const p = d.periode ?? douzeMois(d);
  const lignes = await purchaseLinesOf(d.ctx, d.ids, p.period);
  const parProduit = new Map<string, { nom: string; ht: Money; chez: Set<string> }>();
  for (const l of lignes) {
    const nom = (l.item ?? l.label).trim();
    const x = parProduit.get(normaliser(nom)) ?? { nom, ht: Money.zero(), chez: new Set<string>() };
    x.chez.add(l.supplier);
    parProduit.set(normaliser(nom), { ...x, ht: x.ht.add(signed(l.kind, l.lineHt)) });
  }
  const xs = [...parProduit.values()].filter((x) => x.ht.amount.gt(0)).sort((a, b) => b.ht.compare(a.ht));
  const total = Money.sum(lignes.map((l) => signed(l.kind, l.lineHt)));
  return blocChiffres("achats", d, p, {
    titre: "Produits les plus achetés",
    texte: xs[0]
      ? `${xs[0].nom} : ${formatEUR(xs[0].ht)} HT, sur ${formatEUR(total)} HT d'achats détaillés.`
      : "Aucune facture d'achat détaillée sur cette période.",
    chiffres: [],
    certitude: xs.length ? "partielle" : "absente",
    sources: ["Achats › factures fournisseurs"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Produit", "Achats HT", "Chez qui"],
            nombres: [1],
            lignes: xs.slice(0, LIGNES_MAX).map((x) => [x.nom, formatEUR(x.ht), [...x.chez].sort().join(", ")]),
          },
        }
      : {}),
    aSavoir: xs.length
      ? ["Seules les factures détaillées ligne par ligne sont comptées. Un avoir diminue le montant du produit."]
      : [],
    liens: [lienPeriode(d, "/achats/factures", "Voir les factures", p)],
  });
}

/** Les trois derniers mois finis, d'un seul tenant. */
function troisMoisFinis(today: string): { p: PeriodeLue; mois: PeriodeLue["period"][] } {
  const debut = addDaysIso(monthOf(today).from, -1);
  const mois = moisDe({ from: monthOf(addDaysIso(monthOf(debut).from, -40)).from, to: monthOf(debut).to }).slice(-3);
  const plage = { from: mois[0]!.from, to: mois.at(-1)!.to };
  return {
    mois,
    p: {
      ...lirePeriode("3 derniers mois", today)!,
      nature: "plage",
      period: plage,
      entiere: plage,
      enCours: false,
      parDefaut: false,
    },
  };
}

/** « Si je perds 10 % de CA, je tiens combien de temps ? » : le résultat d'un mois moyen avec ces ventes en moins, puis la banque. */
export async function tenirSiBaisse(d: Demande, c: De<"tenir_baisse">): Promise<Bloc> {
  const { p, mois } = troisMoisFinis(d.today);
  const [soldes, resultats, { breakEven: s }, v] = await Promise.all([
    Promise.all(d.sites.map((x) => cashPosition(d.ctx, x.id, d.today, 30))),
    Promise.all(mois.map((m) => getOperatingResult(d.ctx, d.ids, m))),
    profitability(d.ctx, d.ids, p.period, {}),
    ventes(d, p.period),
  ]);
  const pct = c.pct.replace(".", ",");
  const complets = resultats.every((r) => !absent(r.chargesHt) && !absent(r.payrollChargesHt) && !achatsIncomplets(r));
  const connu = complets && !absent(v.ca) && !absent(s.fixedCharges) && !absent(s.variableCharges);
  const garde = toDecimal(100).minus(toDecimal(c.pct)).div(100);
  const parMois = connu
    ? Money.of(v.ca.value!)
        .sub(Money.of(s.variableCharges.value!))
        .mul(garde)
        .sub(Money.of(s.fixedCharges.value!))
        .div(3)
        .round()
    : null;
  const connus = soldes.flatMap((t) => (absent(t.figures.balance) ? [] : [Money.of(t.figures.balance.value!)]));
  const solde = Money.sum(connus);
  const perte = parMois?.amount.lt(0) ? Money.zero().sub(parMois) : null;
  const duree =
    perte && connus.length && solde.amount.gt(0)
      ? solde.amount.div(perte.amount).toDecimalPlaces(0, D.ROUND_DOWN).toNumber()
      : null;
  return blocChiffres("tresorerie", d, p, {
    titre: `Avec ${pct} % de ventes en moins`,
    texte: !parMois
      ? "Il manque des ventes ou des charges sur les trois derniers mois finis : je ne peux pas faire ce calcul."
      : !perte
        ? `Vous ne perdriez pas d'argent : il resterait environ ${formatEUR(parMois)} de résultat par mois, avant impôt. Votre trésorerie ne baisserait pas à cause de ces ventes en moins.`
        : `Vous perdriez environ ${formatEUR(perte)} par mois. ${
            duree === null
              ? connus.length
                ? `Votre solde est de ${formatEUR(solde)} : il ne couvre pas cette perte.`
                : "Aucun solde bancaire n'est connu : je ne peux pas dire combien de temps vous tenez."
              : duree < 1
                ? `Avec ${formatEUR(solde)} en banque, vous tenez moins d'un mois.`
                : `Avec ${formatEUR(solde)} en banque, vous tenez environ ${duree} mois.`
          }`,
    chiffres: [],
    certitude: parMois ? "partielle" : "absente",
    sources: ["Résultat estimé d'ALTAIR", "Comptes bancaires reliés"],
    aSavoir: [
      ...(parMois
        ? [
            "Moyenne des trois derniers mois finis. Les marchandises et les commissions baissent avec les ventes ; les salaires et les charges fixes restent les mêmes.",
            "La TVA et les remboursements d'emprunt n'y sont pas.",
          ]
        : []),
      ...(perte && connus.length && connus.length < d.sites.length
        ? [
            `${pluriel(d.sites.length - connus.length, "établissement")} sans solde bancaire connu : le vrai chiffre peut être différent.`,
          ]
        : []),
    ],
    liens: [
      { href: "/banque", label: "Voir la banque" },
      { href: "/finance/simulations", label: "Autres simulations" },
    ],
  });
}

/** « Combien de jours de trésorerie d'avance ? » : le solde, face aux charges d'un jour moyen des trois derniers mois finis. */
export async function autonomie(d: Demande): Promise<Bloc> {
  const { p, mois } = troisMoisFinis(d.today);
  const [soldes, resultats] = await Promise.all([
    Promise.all(d.sites.map((s) => cashPosition(d.ctx, s.id, d.today, 30))),
    Promise.all(mois.map((m) => getOperatingResult(d.ctx, d.ids, m))),
  ]);
  const connus = soldes.flatMap((t) => (absent(t.figures.balance) ? [] : [Money.of(t.figures.balance.value!)]));
  const solde = Money.sum(connus);
  const complets = resultats.every((r) => !absent(r.chargesHt) && !absent(r.payrollChargesHt) && !achatsIncomplets(r));
  const parJour = complets
    ? Money.sum(resultats.map((r) => Money.of(r.chargesHt.value!)))
        .div(nbJours(p.period))
        .round()
    : null;
  const possible = connus.length > 0 && parJour?.amount.gt(0) && solde.amount.gt(0);
  const jours = possible ? solde.amount.div(parJour!.amount).toDecimalPlaces(0, D.ROUND_DOWN) : null;
  return blocChiffres("tresorerie", d, p, {
    titre: "Trésorerie d'avance",
    texte: jours
      ? `Environ ${pluriel(jours.toNumber(), "jour")} si plus aucune vente ne rentrait : ${formatEUR(solde)} en banque, pour ${formatEUR(parJour!)} de charges par jour en moyenne.`
      : !connus.length
        ? "Aucun solde bancaire n'est connu : je ne peux pas faire ce calcul."
        : !solde.amount.gt(0)
          ? `Votre solde est de ${formatEUR(solde)} : il ne couvre aucune journée de charges.`
          : `${formatEUR(solde)} en banque. Il manque des charges sur les trois derniers mois finis : je ne peux pas dire combien de jours cela couvre.`,
    chiffres: [],
    certitude: jours ? "partielle" : "absente",
    sources: ["Comptes bancaires reliés", "Résultat estimé d'ALTAIR"],
    aSavoir: [
      ...(jours
        ? [
            "Charges hors taxes des trois derniers mois finis, réparties sur tous les jours du calendrier. La TVA et les remboursements d'emprunt n'y sont pas.",
          ]
        : []),
      ...(connus.length && connus.length < d.sites.length
        ? [
            `${pluriel(d.sites.length - connus.length, "établissement")} sans solde bancaire connu : le vrai chiffre peut être différent.`,
          ]
        : []),
    ],
    liens: [{ href: "/banque", label: "Voir la banque" }],
  });
}
