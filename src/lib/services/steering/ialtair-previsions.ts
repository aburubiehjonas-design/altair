import { Money, formatEUR, toDecimal, D } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { monthOf, addDaysIso } from "@/lib/reports/period";
import { type PeriodeLue, periodeParDefaut, nbJours, periodeTexte } from "@/lib/ialtair/periode";
import { monthPace } from "@/lib/ialtair/regles";
import { type Bloc, minuscule, valeur } from "@/lib/ialtair/reponse";
import { profitability } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { budgetVsActual, budgetYearGoal } from "@/lib/services/finance/budget";
import {
  type Demande,
  type Reponseur,
  aVenir,
  moisFini,
  miseEnGarde,
  periodeDe,
  blocChiffres,
  absent,
  lienSite,
  lienPeriode,
} from "@/lib/services/steering/ialtair-commun";
import { frDate, manque, nomMois } from "@/lib/services/steering/ialtair-finance-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";

/** « À combien je suis de mon objectif annuel ? » (C19-335) : l'objectif des douze mois et le réalisé de la page Budget. */
async function objectifAnnuel(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const annee = Number(p.entiere.from.slice(0, 4));
  const g = await budgetYearGoal(d.ctx, d.ids, annee, d.today);
  const liens = [lienSite(d, "/finance/budget", "Voir le budget")];
  const titre = `Objectif de l'année ${annee}`;
  if (!g.any)
    return blocChiffres("objectif", d, p, {
      titre,
      texte: `Aucun objectif de chiffre d'affaires n'est fixé pour ${annee}.`,
      chiffres: [],
      certitude: "absente",
      aSavoir: ["L'objectif de l'année est la somme de ceux des douze mois, fixés dans la page Budget."],
      liens,
    });
  const realise = g.actual && !absent(g.actual) ? g.actual : null;
  const mois = (xs: readonly string[]) => xs.map((m) => nomMois(`${m}-01`)).join(", ");
  const reste = g.target && realise ? Money.of(g.target).sub(Money.of(realise.value!)) : null;
  const fini = p.entiere.to < d.today;
  const avance = g.attainment ? toDecimal(g.attainment).gte(100) : null;
  return blocChiffres("objectif", d, p, {
    titre,
    texte: g.target
      ? realise
        ? `${valeur(realise)} HT réalisés sur ${formatEUR(Money.of(g.target))} pour l'année${fini ? "" : ", jusqu'à hier"}. ${
            reste!.amount.gt(0)
              ? fini
                ? `Il a manqué ${formatEUR(reste!)}.`
                : `Il reste ${formatEUR(reste!)}.`
              : "L'objectif de l'année est atteint."
          }`
        : `Objectif de l'année : ${formatEUR(Money.of(g.target))} HT. Les ventes ne sont pas connues.`
      : `L'objectif de l'année n'est pas complet : ${pluriel(g.missingMonths.length, "mois", "mois")} sans objectif${d.ids.length > 1 ? " pour au moins un restaurant" : ""}${g.missingMonths.length > 4 ? "" : ` (${mois(g.missingMonths)})`}.${realise ? ` ${valeur(realise)} HT réalisés depuis janvier.` : ""}`,
    points:
      g.attainment && !fini
        ? [
            `Vous êtes à ${g.attainment.replace(".", ",")} % de l'objectif attendu à ce jour, ${avance ? "en avance ou dans les temps" : "en retard"}.`,
          ]
        : [],
    chiffres: realise ? [{ figure: realise }] : [],
    certitude: g.target && realise && !g.unknownMonths.length ? "sure" : "partielle",
    aSavoir: g.unknownMonths.length
      ? [`Ventes inconnues pour ${mois(g.unknownMonths)} : le réalisé de l'année est trop bas.`]
      : [],
    liens,
  });
}

/**
 * « Je vais atteindre mon objectif ? » : oui ou non d'abord, du même avis que « en avance » ou « en retard » (C19-513).
 * Ventes par jour du calendrier contre ventes par jour d'ouverture : un restaurant fermé deux jours lisait « Non » à tort.
 */
function verdictObjectif(
  texte: string,
  tenu: boolean | null,
  atteint: boolean,
  b: { current: boolean; elapsed: number },
) {
  if (!b.current || !b.elapsed || tenu === null || /combien/.test(texte)) return "";
  if (
    !/(?<= |^)(?:atteindre mon objectif|(?:vais|va|peux|peut) (?:l |y )(?:atteindre|arriver|tenir))(?= |$)/.test(texte)
  )
    return "";
  if (atteint) return "Oui, il est déjà atteint. ";
  return tenu ? "Oui, si vos ventes gardent ce rythme. " : "Non, pas à ce rythme. ";
}

export const objectif: Reponseur = async (d) => {
  const p = periodeDe(d, "objectif");
  if (p.nature === "annee" && p.entiere.from <= d.today) return objectifAnnuel(d, p);
  // Une année en cours finit plus tard : son objectif est celui du mois. « Objectif janvier » garde le mois demandé.
  const mois =
    p.nature !== "mois" && p.entiere.to.slice(0, 7) > d.today.slice(0, 7)
      ? d.today.slice(0, 7)
      : p.entiere.to.slice(0, 7);
  const b = await budgetVsActual(d.ctx, d.ids, mois, d.today);
  const lue: PeriodeLue = { ...p, nature: "mois", period: b.period, entiere: monthOf(`${mois}-01`), enCours: false };
  // Les ventes s'arrêtent au 23, les charges d'hier comprises : le taux de coût paraissait trop haut (CA15-32).
  const jusqua = d.ids.reduce((m, id) => ((d.ventesAu?.get(id) ?? "") > m ? d.ventesAu!.get(id)! : m), "");
  const arrete =
    b.current && jusqua >= b.period.from && jusqua < addDaysIso(d.today, -1)
      ? await budgetVsActual(d.ctx, d.ids, mois, addDaysIso(jusqua, 1))
      : null;
  const lignes = b.lines.map((x) => (x.unit === "percent" && arrete?.lines.find((y) => y.key === x.key)) || x);
  const l = b.lines.find((x) => x.key === "revenueHt");
  // « Quel objectif pour janvier ? » : le même mois, un an avant, pour en choisir un. ALTAIR ne le fixe pas.
  const [an, m] = mois.split("-");
  const unAnAvant = `${Number(an) - 1}-${m}`;
  const passe =
    !l?.target &&
    mois >= d.today.slice(0, 7) &&
    /(?<= |^)(?:quel|combien|propose\w*|conseil\w*|devrait|fixer|mettre|choisir)(?= |$)/.test(d.texte)
      ? (await budgetVsActual(d.ctx, d.ids, unAnAvant, d.today)).lines.find((x) => x.key === "revenueHt")?.actual.value
      : null;
  const repere = passe && !Money.of(passe).isZero() ? Money.of(passe) : null;
  if (!l?.target)
    return blocChiffres("objectif", d, lue, {
      texte: `Aucun objectif de chiffre d'affaires n'est fixé pour ce mois.${
        repere
          ? ` Pour en choisir un, partez de ${periodeTexte(monthOf(`${unAnAvant}-01`))} : ${formatEUR(repere)} HT. Avec 5 % de plus, par exemple : ${formatEUR(repere.mul("1.05").round())} HT. C'est à vous de le fixer.`
          : ""
      }`,
      chiffres: [],
      certitude: repere ? "partielle" : "absente",
      aSavoir: ["Un objectif se fixe une fois, ou se calcule depuis l'an dernier dans la page Budget."],
      liens: [{ href: "/finance/budget", label: "Fixer un objectif" }],
    });
  const rythme = monthPace({
    target: l.target,
    actualToDate: l.actual.value,
    elapsed: b.elapsed,
    daysInMonth: b.daysInMonth,
    openDaysLeft: b.openDaysLeft,
  });
  const cible = Money.of(l.target);
  // « Objectif de l'année prochaine » : les objectifs se fixent par mois, la réponse le dit.
  const parMois =
    p.nature === "annee"
      ? `Les objectifs se fixent mois par mois. Voici celui du mois (${nomMois(`${mois}-01`)}). `
      : "";
  const jusquA = b.current && b.elapsed ? " jusqu'à hier" : "";
  return blocChiffres("objectif", d, lue, {
    texte: `${parMois}${verdictObjectif(d.texte, l.favourable, !absent(l.actual) && Money.of(l.actual.value!).amount.gte(cible.amount), b)}${
      // « J'y suis à combien de pour cent ? » : la part atteinte, dite en premier.
      !absent(l.actual) && /(?<= |^)(?:pourcent\w*|pour ?cent|%)(?= |$)/.test(d.texte)
        ? `${toDecimal(l.actual.value!).div(toDecimal(cible.toFixed())).times(100).toDecimalPlaces(1).toString().replace(".", ",")} % de l'objectif du mois${jusquA}. `
        : ""
    }${
      absent(l.actual)
        ? `Objectif : ${formatEUR(cible)} HT. Aucune vente n'est encore importée ce mois-ci.`
        : rythme
          ? `${valeur(l.actual)} HT réalisés sur ${formatEUR(cible)}${jusquA}. Il reste ${formatEUR(rythme.remaining)}, soit ${formatEUR(rythme.perDay)} par jour pendant ${pluriel(rythme.daysLeft, "jour")} d'ouverture.`
          : `${valeur(l.actual)} HT réalisés pour un objectif de ${formatEUR(cible)}${jusquA}.`
    }`,
    points: l.attainment
      ? [
          b.elapsed >= b.daysInMonth
            ? `Objectif ${l.favourable ? "atteint" : "non atteint"} : ${l.attainment.replace(".", ",")} %.`
            : `Vous êtes à ${l.attainment.replace(".", ",")} % de l'objectif attendu à ce jour${l.favourable === null ? "" : l.favourable ? ", en avance ou dans les temps" : ", en retard"}.`,
        ]
      : [],
    chiffres: [{ figure: l.actual }],
    certitude: absent(l.actual) || !b.complete || parMois ? "partielle" : "sure",
    tableau: {
      colonnes: ["", "Objectif", "Réalisé"],
      nombres: [1, 2],
      lignes: lignes
        .filter((x) => x.target !== null)
        .map((x) => [
          x.label,
          valeur({ ...x.actual, value: x.target, unit: x.unit }),
          x.actual.value === null ? "Donnée manquante" : valeur(x.actual),
        ]),
    },
    aSavoir: [
      ...(b.complete ? [] : ["Au moins un établissement n'a pas d'objectif ce mois-ci : le total est partiel."]),
      ...(b.salesLate.length
        ? [
            `Ventes pas toutes reçues (dernière journée le ${frDate(b.salesLate.map((x) => x.until).sort()[0]!)}) : le réalisé est trop bas.`,
          ]
        : []),
    ],
    liens: [lienSite(d, "/finance/budget", "Voir le budget")],
  });
};

type Rentabilite = Awaited<ReturnType<typeof profitability>>;

/** « Combien de couverts pour être rentable ? » : le seuil, divisé par ce que laisse un couvert. */
async function seuilEnCouverts(
  d: Demande,
  p: PeriodeLue,
  s: Rentabilite["breakEven"],
  result: Rentabilite["result"],
  parJour: Money | null,
) {
  // « Avec un ticket à 45 € » : ce ticket TTC à la place du ticket actuel, le seuil en euros ne change pas.
  const vise =
    /(?<= |^)(?:tickets?|paniers?)(?: moyens?)? (?:\w+ ){0,3}?(\d{1,4}(?:,\d{1,2})?) ?(?:€|euros?)(?= |$)/.exec(
      d.texte,
    );
  const actuel = vise ? (await ventes(d, p.period)).ticket : null;
  const change =
    vise && actuel && !absent(actuel) ? toDecimal(vise[1]!.replace(",", ".")).div(toDecimal(actuel.value!)) : null;
  const servis = result.covers.value === null ? null : toDecimal(result.covers.value);
  const parCouvert =
    servis?.gt(0) &&
    !absent(result.revenueHt) &&
    (vise || /(?<= |^)(?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte))
      ? toDecimal(result.revenueHt.value!)
          .div(servis)
          .times(change ?? 1)
      : null;
  const nombre = (ventesHt: D) =>
    ventesHt
      .div(parCouvert!)
      .toDecimalPlaces(0, D.ROUND_UP)
      .toString()
      .replace(/\B(?=(\d{3})+$)/g, " ");
  return parCouvert?.gt(0)
    ? `${change ? `Avec un ticket moyen de ${formatEUR(Money.of(vise![1]!.replace(",", ".")))} TTC (${valeur(actuel!)} aujourd'hui) : ` : ""}${
        parJour ? `environ ${nombre(parJour.amount)} couverts par jour, soit ` : "environ "
      }${nombre(toDecimal(s.breakEvenRevenue.value!))} couverts sur la période, à ${formatEUR(Money.of(parCouvert.toFixed(2)))} HT chacun en moyenne. `.replace(
        /^e/,
        "E",
      )
    : "";
}

export const seuil: Reponseur = async (d) => {
  // Les charges se comptent au mois : le seuil d'un seul jour est celui du mois, réparti sur ses jours.
  const unJour = d.periode?.nature === "jour";
  const p = unJour ? { ...periodeParDefaut("mois", d.today), parDefaut: false } : periodeDe(d, "seuil");
  const { breakEven: s, result, salesLate } = await profitability(d.ctx, d.ids, p.period, {}, undefined, d.today);
  const connu = !absent(s.breakEvenRevenue);
  // « Quand je serai rentable en février ? » : pas encore de ventes, le dernier mois fini sert de repère (C19-490).
  if (!connu && (aVenir(d, p) || (p.enCours && absent(result.revenueHt)))) {
    const repere = await seuil({ ...d, periode: moisFini(d), contre: null });
    if (repere && !Array.isArray(repere) && repere.certitude !== "absente")
      return {
        ...repere,
        texte: `Il n'y a pas encore de ventes sur cette période. Pour situer, ${moisFini(d).dit} : ${minuscule(repere.texte)}`,
      };
  }
  // « Combien dois-je vendre par jour » : la période entière du seuil, répartie sur ses jours.
  const parJour =
    connu && (unJour || /par jour|chaque jour|quotidien|journee/.test(d.texte))
      ? Money.of(s.breakEvenRevenue.value!).div(nbJours(p.period)).round()
      : null;
  const enCouverts = connu ? await seuilEnCouverts(d, p, s, result, parJour) : "";
  // « Seuil d'octobre par rapport à novembre » : l'autre seuil, à côté (C19-465).
  const autre =
    d.contre && connu && !unJour
      ? (await profitability(d.ctx, d.ids, d.contre.period, {}, undefined, d.today)).breakEven.breakEvenRevenue
      : null;
  const face = autre && !absent(autre) ? ` Pour ${minuscule(d.contre!.dit)}, il fallait ${valeur(autre)} HT.` : "";
  // « Ma marge de sécurité » : de combien les ventes peuvent baisser avant de perdre de l'argent (C19-464).
  const marge = s.safetyMargin.value;
  const securite =
    marge !== null && /(?<= |^)marge de securite(?= |$)/.test(d.ecrit)
      ? toDecimal(marge).gte(0)
        ? `Vos ventes peuvent baisser de ${valeur(s.safetyMargin)} avant de perdre de l'argent. `
        : `Vos ventes sont en dessous du seuil : marge de sécurité de ${valeur(s.safetyMargin)}. `
      : "";
  return blocChiffres("seuil", d, p, {
    texte: connu
      ? `${miseEnGarde(result)}${securite}${enCouverts}${parJour ? `Environ ${formatEUR(parJour)} HT par jour, en comptant tous les jours du calendrier. ` : ""}Il faut ${valeur(s.breakEvenRevenue)} HT de ventes sur la période pour ne rien perdre. ${s.reached ? `C'est atteint${s.breakEvenDate ? ` depuis le ${frDate(s.breakEvenDate)}` : ""}.` : "Ce n'est pas encore atteint."}${face}`
      : "Je ne peux pas calculer le seuil de rentabilité : il faut des ventes et des charges sur la période.",
    points: connu ? [`Vos ventes sur la période : ${valeur(result.revenueHt)} HT.`] : [],
    chiffres: connu
      ? [{ figure: s.breakEvenRevenue }, { figure: s.fixedCharges }, { figure: s.contributionMarginRate }]
      : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: [
      ...manque(result),
      ...(salesLate.length
        ? [
            `Ventes pas toutes reçues (dernière journée le ${frDate(salesLate.map((x) => x.until).sort()[0]!)}) : le seuil est peut-être déjà atteint.`,
          ]
        : []),
      "Marchandises et commissions suivent les ventes ; loyer, énergie et salaires sont comptés comme fixes.",
    ],
    liens: [lienPeriode(d, "/finance/previsions", "Voir le calcul", p)],
  });
};

/** « Est-ce que je serai dans le rouge en février ? » : les ventes prévues face au seuil du dernier mois fini. */
export async function resultatAVenir(d: Demande): Promise<Bloc | null> {
  const lue = d.periode;
  if (!lue || /(?<= |^)impots?(?= |$)/.test(d.texte)) return null;
  // « Combien je vais gagner en janvier ? », le 4 janvier, sans aucune vente reçue : le mois entier est à prévoir (C19-488).
  const vierge =
    lue.enCours &&
    (lue.nature === "mois" || lue.nature === "annee") &&
    /(?<= |^)(?:gagner(?:ai|a|ons)|(?:vais|va|allons) gagner|(?:serai|sera|serons|(?:vais|va|allons) etre) (?:\w+ ){0,3}(?:rouge|vert|perte|benefices?|rentables?))(?= |$)/.test(
      d.texte,
    ) &&
    absent((await ventes(d, lue.period)).ca);
  if (!vierge && !aVenir(d, lue)) return null;
  // Le montant est celui du mois entier : la période écrite aussi, et non « du 1er au 3 janvier » (C19-493).
  const p: PeriodeLue = vierge ? { ...lue, period: lue.entiere, enCours: false } : lue;
  const titre = "Résultat d'une période à venir";
  const liens = [lienSite(d, "/finance/previsions", "Voir les prévisions")];
  const dernier = moisFini(d);
  const loin = p.entiere.to > addDaysIso(d.today, 366);
  const mois = p.nature === "mois";
  const [prevu, avant] =
    loin || !mois
      ? [null, null]
      : await Promise.all([
          calendarForecast(d.ctx, d.ids, p.entiere, undefined, d.today),
          profitability(d.ctx, d.ids, dernier.period, {}, undefined, d.today),
        ]);
  const faut =
    avant && !absent(avant.breakEven.breakEvenRevenue) ? Money.of(avant.breakEven.breakEvenRevenue.value!) : null;
  if (!prevu || absent(prevu.total) || !faut || !avant)
    return blocChiffres("resultat", d, p, {
      titre,
      texte:
        p.nature === "annee"
          ? `Je ne prévois pas une année entière : je ne peux pas dire ce que vous gagnerez en ${p.entiere.from.slice(0, 4)}. Demandez un seul mois, par exemple « Est-ce que je gagnerai de l'argent en février ? ».`
          : loin
            ? "C'est trop loin : je ne prévois pas vos ventes jusque-là, donc je ne peux pas dire si vous gagnerez de l'argent."
            : "Je ne peux pas dire d'avance si vous gagnerez de l'argent : demandez les ventes prévues d'un mois précis, puis votre seuil de rentabilité.",
      chiffres: [],
      certitude: "absente",
      liens,
    });
  const ventesPrevues = Money.of(prevu.total.value!);
  const ecart = ventesPrevues.sub(faut).round();
  const basse = prevu.totalLow ? Money.of(prevu.totalLow) : null;
  const serre = basse && !ecart.isNegative() && basse.compare(faut) < 0;
  return blocChiffres("resultat", d, p, {
    titre,
    texte: `${ecart.isNegative() ? "Sans doute une perte" : serre ? "Sans doute pas de perte, mais ce sera serré" : "Sans doute pas de perte"}. Ventes prévues : environ ${formatEUR(ventesPrevues)} HT. Il faudrait environ ${formatEUR(faut)} HT pour ne rien perdre, avec les charges de ${dernier.dit}.`,
    chiffres: [{ figure: prevu.total }, { figure: avant.breakEven.breakEvenRevenue }],
    certitude: "partielle",
    aSavoir: [
      ...manque(avant.result),
      "C'est une estimation : elle suppose les mêmes charges fixes et les mêmes prix d'achat que le dernier mois fini.",
    ],
    liens,
  });
}
