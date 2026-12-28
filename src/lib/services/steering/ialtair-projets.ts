/**
 * Réponses d'IA.LTAIR sur ce qui n'est pas encore arrivé (audit 360°, C15-083) : « si j'augmente mes prix de 5 % », « combien
 * de couverts pour faire 5 000 € », l'année en cours jusqu'à sa fin, le budget d'achats de la semaine. Lecture seule.
 */
import { D, FORECAST_MAX_DAYS, Money, formatEUR } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import type { PeriodeLue } from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import type { Simulation } from "@/lib/ialtair/precision";
import { evolution, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { lateSalesOn, profitability } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { budgetBoard } from "@/lib/services/purchasing/purchase-budgets";
import {
  SITES_MAX,
  absent,
  achatsIncomplets,
  avecSite,
  blocChiffres,
  lienPeriode,
  lienSite,
  moisFini,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { manque } from "@/lib/services/steering/ialtair-finance-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";

/** « Est-ce que je perds de l'argent ? » : la question porte sur le résultat, et non sur les ventes en moins. */
const SUR_LE_RESULTAT = /(?<= |^)(?:rentables?|perd\w*|pertes?|benefices?|resultats?|gagn\w*|rouge|vert)(?= |$)/;

/**
 * Le résultat du dernier mois fini avec x % de ventes en plus ou en moins (C19-340) : marge après marchandises et commissions,
 * loyer et salaires inchangés. Null sans le droit ou sans charges connues.
 */
async function resultatAvec(d: Demande, variation: D): Promise<{ texte: string; aSavoir: string[] } | null> {
  if (!hasPermission(d.ctx, "finance.view")) return null;
  const p = moisFini(d);
  const { breakEven, result } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  if (absent(taux) || absent(result.operatingResult) || absent(result.revenueHt)) return null;
  const avant = Money.of(result.operatingResult.value!);
  const effet = Money.of(result.revenueHt.value!)
    .mul(new D(taux.value!).div(taux.unit === "percent" ? 100 : 1))
    .mul(variation)
    .div(100);
  const apres = avant.add(effet).round();
  return {
    texte: `Votre résultat serait d'environ ${formatEUR(apres)} sur le mois, au lieu de ${formatEUR(avant)} (${p.dit})${apres.isNegative() ? " : vous perdriez de l'argent" : ""}. `,
    aSavoir: [
      ...manque(result),
      "Résultat estimé avant impôt : les marchandises et les commissions suivent les ventes, le loyer et les salaires ne bougent pas.",
    ],
  };
}

/**
 * Après un changement des prix de x %, les ventes en plus (baisse) ou en moins (hausse) qui gardent le même résultat (C19-348) :
 * x ÷ (marge − x) ou x ÷ (marge + x), la marge étant ce qui reste de 100 € vendus après marchandises et commissions. Null sans le droit ou sans marge connue ; « impossible » si la marge disparaît.
 */
async function clientsPourLeMemeResultat(d: Demande, variation: D): Promise<{ dit: string; part: D | null } | null> {
  if (!hasPermission(d.ctx, "finance.view")) return null;
  const p = moisFini(d);
  const { breakEven, result } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  if (absent(taux) || achatsIncomplets(result)) return null;
  const marge = new D(taux.value!).times(taux.unit === "percent" ? 1 : 100);
  return {
    dit: p.dit,
    part: marge.plus(variation).gt(0) ? variation.abs().div(marge.plus(variation)).times(100) : null,
  };
}

const frDate = (d: string) => d.split("-").reverse().join("/");
const pct = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toString().replace(".", ",")} %`;

/** Un effet se mesure sur quatre semaines entières et finies : chaque jour de la semaine y compte autant. */
const BASE_JOURS = 28;

/** « Si j'augmente mes prix de 5 % » : à ventes égales, et combien de clients peuvent manquer. */
async function simulerPrix(
  d: Demande,
  s: Extract<Simulation, { genre: "prix" }>,
  p: PeriodeLue,
  v: Awaited<ReturnType<typeof ventes>>,
  base: Pick<Bloc, "titre" | "sources" | "liens">,
): Promise<Bloc> {
  const taux = new D(s.nombre).times(s.sens);
  const effet = Money.of(v.ca.value!).mul(taux).div(100).round();
  // Vendre x % plus cher : le CA reste égal tant que les ventes ne reculent pas de plus de x ÷ (100 + x).
  const recul = taux.gt(0) ? taux.div(taux.plus(100)).times(100) : null;
  // Vendre x % moins cher : le même CA demande x ÷ (100 − x) de ventes en plus.
  const enPlus = taux.lt(0) && taux.gt(-100) ? taux.negated().div(taux.plus(100)).times(100) : null;
  const couverts =
    enPlus && !absent(v.couverts)
      ? new D(v.couverts.value!).times(enPlus).div(100).toDecimalPlaces(0, D.ROUND_UP).toNumber()
      : null;
  const garder = taux.isZero() ? null : await clientsPourLeMemeResultat(d, taux);
  const demandeClients = /(?<= |^)(?:clients?|couverts?|monde|ventes? en (?:plus|moins)|compenser)(?= |$)/.test(
    d.texte,
  );
  const plusDeClients = !garder
    ? null
    : garder.part
      ? taux.gt(0)
        ? `Votre résultat resterait le même avec environ ${pct(garder.part)} de clients en moins, d'après votre marge de ${garder.dit}.`
        : `Pour garder le même résultat, il faudrait environ ${pct(garder.part)} de clients en plus, d'après votre marge de ${garder.dit}.`
      : "Avec cette baisse, chaque vente vous ferait perdre de l'argent : aucun nombre de clients ne la rattrape.";
  return blocChiffres("ca", d, p, {
    ...base,
    texte: `${demandeClients && plusDeClients ? `${plusDeClients} ` : ""}Avec des prix ${s.sens > 0 ? "plus hauts" : "plus bas"} de ${pct(new D(s.nombre))} et les mêmes ventes, vous auriez fait ${formatEUR(s.sens > 0 ? effet : effet.negate())} HT ${s.sens > 0 ? "de plus" : "de moins"} en 4 semaines.`,
    points: recul
      ? [
          `Votre CA reste gagnant tant que vous ne perdez pas plus de ${pct(recul)} de vos ventes.`,
          "Vos achats et vos salaires ne changent pas : ce supplément va presque entier dans votre marge.",
        ]
      : enPlus
        ? [
            `Pour garder le même CA, il faudrait ${pct(enPlus)} de clients en plus${couverts ? `, soit ${pluriel(couverts, "couvert")} de plus en 4 semaines` : ""}.`,
            ...(demandeClients && plusDeClients
              ? []
              : [
                  plusDeClients ??
                    "Ces clients en plus demandent aussi des marchandises : pour garder le même résultat, il en faut davantage.",
                ]),
          ]
        : [],
    chiffres: [{ figure: v.ca }],
    certitude: "partielle",
    aSavoir: ["C'est un calcul, pas une prévision : je ne sais pas comment vos clients réagiraient."],
  });
}

/** « Si je vends 20 couverts de plus par jour ? » : une multiplication sur les ventes connues, dite comme telle. */
export async function simulation(d: Demande, s: Exclude<Simulation, { genre: "prix_plat" }>): Promise<Bloc> {
  const period = { from: addDaysIso(d.today, -BASE_JOURS), to: addDaysIso(d.today, -1) };
  const p: PeriodeLue = {
    nature: "plage",
    period,
    entiere: period,
    enCours: false,
    dit: "les 4 dernières semaines",
    parDefaut: false,
  };
  const v = await ventes(d, period);
  const base = {
    titre: "Simulation",
    sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"],
    liens: [
      lienPeriode(d, "/ventes", "Voir les ventes", p),
      { href: "/finance/simulations", label: "Autres simulations" },
    ],
  };
  const sujet = s.genre === "prix" || s.genre === "ventes" ? ("ca" as const) : ("couverts" as const);
  const rien = (texte: string) =>
    blocChiffres(sujet, d, p, { ...base, texte, chiffres: [], certitude: "absente", aSavoir: [] });
  if (absent(v.ca)) return rien("Je n'ai aucune vente sur les 4 dernières semaines : je ne peux rien simuler.");
  if (s.genre === "ventes") {
    const taux = new D(s.nombre);
    const effet = SUR_LE_RESULTAT.test(normaliser(d.ecrit).replace(/^\D*/, ""))
      ? await resultatAvec(d, taux.times(s.sens))
      : null;
    return blocChiffres(sujet, d, p, {
      ...base,
      texte: `${effet?.texte ?? ""}Avec ${pct(taux)} de ventes en ${s.sens > 0 ? "plus" : "moins"}, vous auriez fait ${formatEUR(Money.of(v.ca.value!).mul(taux).div(100).round())} HT de ${s.sens > 0 ? "plus" : "moins"} en 4 semaines.`,
      points: [
        s.sens > 0
          ? "Tout n'est pas du gain : vendre plus demande plus de marchandises, et parfois plus de personnel."
          : "Vos achats baisseraient aussi, mais votre loyer et vos charges fixes resteraient les mêmes.",
      ],
      chiffres: [{ figure: v.ca }],
      certitude: "partielle",
      aSavoir: ["C'est un calcul sur les 4 dernières semaines, pas une prévision.", ...(effet?.aSavoir ?? [])],
    });
  }
  if (s.genre === "prix") return simulerPrix(d, s, p, v, base);
  if (absent(v.ticket))
    return rien(
      "Il me manque le nombre de couverts des 4 dernières semaines : sans ticket moyen, je ne peux pas le calculer.",
    );
  const ticket = Money.of(v.ticket.value!);
  if (s.genre === "ticket") {
    const effet = Money.of(s.nombre).mul(new D(v.couverts.value!)).round();
    return blocChiffres(sujet, d, p, {
      ...base,
      texte: `${formatEUR(Money.of(s.nombre))} ${s.sens > 0 ? "de plus" : "de moins"} par couvert, c'est ${formatEUR(effet)} TTC ${s.sens > 0 ? "de plus" : "de moins"} en 4 semaines, avec vos ${valeur(v.couverts)} couverts.`,
      chiffres: [{ figure: v.ticket }, { figure: v.couverts }],
      certitude: "partielle",
      aSavoir: ["Ticket moyen et couverts des 4 dernières semaines, sans changement du nombre de clients."],
    });
  }
  if (s.genre === "ticket_a") {
    const ecart = Money.of(s.nombre).sub(ticket);
    const plus = ecart.isNegative() ? "de moins" : "de plus";
    const abs = ecart.isNegative() ? ecart.negate() : ecart;
    return blocChiffres(sujet, d, p, {
      ...base,
      texte: ecart.isZero()
        ? `Votre ticket moyen est déjà de ${formatEUR(ticket)} TTC.`
        : `Un ticket moyen de ${formatEUR(Money.of(s.nombre))} TTC au lieu de ${formatEUR(ticket)}, c'est ${formatEUR(abs.round())} ${plus} par couvert, soit environ ${formatEUR(abs.mul(new D(v.couverts.value!)).round())} TTC ${plus} en 4 semaines, avec vos ${valeur(v.couverts)} couverts.`,
      chiffres: [{ figure: v.ticket }, { figure: v.couverts }],
      certitude: "partielle",
      aSavoir: ["Ticket moyen et couverts des 4 dernières semaines, sans changement du nombre de clients."],
    });
  }
  if (s.genre === "atteindre") {
    const cible = Money.of(s.nombre);
    const n = cible.amount.div(ticket.amount).toDecimalPlaces(0, D.ROUND_UP);
    return blocChiffres(sujet, d, p, {
      ...base,
      texte: `Il faut environ ${n.toString()} couverts pour faire ${formatEUR(cible)} TTC, avec votre ticket moyen de ${formatEUR(ticket)}.`,
      points: [
        `Vous faites en moyenne ${new D(v.couverts.value!).div(v.jours).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente.`,
      ],
      chiffres: [{ figure: v.ticket }],
      certitude: "partielle",
      aSavoir: [
        "Ticket moyen TTC des 4 dernières semaines.",
        ...(v.aPart.isZero() ? [] : ["Les ventes sans couverts (bar, vente à emporter) s'ajoutent à ce calcul."]),
      ],
    });
  }
  const parJour = ticket.mul(new D(s.nombre)).round();
  const jours = s.par === "jour" ? v.jours : s.par === "semaine" ? 4 : 1;
  return blocChiffres(sujet, d, p, {
    ...base,
    texte: `${s.nombre} couverts ${s.sens > 0 ? "de plus" : "de moins"} par ${s.par} font environ ${formatEUR(parJour)} TTC ${s.sens > 0 ? "de plus" : "de moins"} par ${s.par}${
      s.par === "mois" ? "" : `, soit ${formatEUR(parJour.mul(jours).round())} en 4 semaines`
    }.`,
    chiffres: [{ figure: v.ticket }],
    certitude: "partielle",
    aSavoir: [
      `Calculé avec votre ticket moyen TTC des 4 dernières semaines${s.par === "jour" ? ` et ${pluriel(v.jours, "jour")} de vente` : ""}. Les achats et le personnel en plus ne sont pas comptés.`,
    ],
  });
}

/**
 * CA HT estimé des jours passés dont les ventes ne sont pas arrivées (C19-153), restaurant par restaurant, comme la tuile
 * « Fin du mois » de l'accueil : sans lui, une caisse en retard d'une semaine annonçait un mois trop bas.
 */
async function joursNonRecus(d: Demande, hier: { from: string; to: string }) {
  const retards = await lateSalesOn(d.ctx, d.ids, hier, d.today);
  if (!retards.length) return null;
  const debut = new Map(retards.map((r) => [r.id, [addDaysIso(r.until, 1), hier.from].sort()[1]!]));
  const f = await calendarForecast(
    d.ctx,
    d.ids,
    { from: [...debut.values()].sort()[0]!, to: hier.to },
    undefined,
    d.today,
  );
  const jours = f.days.flatMap((j) =>
    j.byEstablishment.filter((x) => j.date >= (debut.get(x.establishmentId) ?? d.today)).map((x) => x.central),
  );
  const connus = jours.filter((x) => x !== null);
  return {
    total: connus.length === jours.length ? Money.sum(connus.map((x) => Money.of(x))) : null,
    depuis: retards.map((r) => r.until).sort()[0]!,
  };
}

/** « Sans doute plus que novembre » : l'écart prévu, s'il dépasse l'incertitude. */
function meilleurOuNon(plus: Money, f: Awaited<ReturnType<typeof calendarForecast>>, contreDit: string | null) {
  // Un écart plus petit que la moitié de la fourchette ne dit ni plus ni moins.
  const doute = f.totalLow && f.totalHigh ? Money.of(f.totalHigh).sub(Money.of(f.totalLow)).div(2) : null;
  const serre = !!doute && plus.amount.abs().lte(doute.amount);
  return serre
    ? `À peu près autant ${contreDit ? `que ${contreDit}` : "qu'un an avant"} : l'écart prévu, ${formatEUR(plus)} HT, est plus petit que l'incertitude. `
    : `${plus.isNegative() ? "Sans doute moins" : "Sans doute plus"} ${contreDit ? `que ${contreDit}` : "qu'un an avant"} : ${formatEUR(plus.isNegative() ? plus.negate() : plus)} HT de ${plus.isNegative() ? "moins" : "plus"}. `;
}

/**
 * « L'année sera meilleure ? » : ce qui est déjà vendu, plus la prévision jusqu'à la fin de la période, comparé à la même période
 * entière un an avant. `null` quand la période n'est pas commencée, ou finit au-delà de l'horizon des prévisions.
 */
export async function finDePeriode(d: Demande): Promise<Bloc | null> {
  const p = d.periode;
  if (!p || p.nature === "jour" || p.entiere.from >= d.today || p.entiere.to < d.today) return null;
  if (!hasPermission(d.ctx, "sales.view")) return null;
  const { from, to } = p.entiere;
  if (addDaysIso(d.today, FORECAST_MAX_DAYS - 1) < to) return null;
  // Une semaine se compare aux mêmes jours (364 jours avant), un mois ou une année aux mêmes dates.
  const recul = (j: string) => (p.nature === "semaine" ? addDaysIso(j, -364) : unAnAvant(j));
  const unAn = { from: recul(from), to: recul(to) };
  // « C'est mieux que l'an dernier ? » : tout le mois, et non les seuls jours déjà passés (C15-789).
  const lAnDernier =
    !!d.contre && d.contre.entiere.from >= addDaysIso(unAn.from, -3) && d.contre.entiere.to <= addDaysIso(unAn.to, 3);
  const contreDit = d.contre && !lAnDernier ? minuscule(d.contre.dit) : null;
  const an = d.contre && !lAnDernier ? d.contre.entiere : unAn;
  const hier = { from, to: addDaysIso(d.today, -1) };
  const [fait, avant, f, retard] = await Promise.all([
    ventes(d, hier),
    ventes(d, an),
    calendarForecast(d.ctx, d.ids, { from: d.today, to }, undefined, d.today),
    joursNonRecus(d, hier),
  ]);
  if (absent(fait.ca) || absent(f.total) || (retard && !retard.total)) return null;
  const realise = Money.of(fait.ca.value!);
  const estimes = retard?.total ?? Money.zero();
  const prevu = Money.of(f.total.value!).add(estimes).round();
  const total = realise.add(prevu).round();
  const entiere: PeriodeLue = { ...p, period: p.entiere, enCours: false };
  const estime = { ...fait.ca, value: total.toFixed() };
  // Un an avant à moitié vide ferait croire à une très bonne année.
  const comparable = !absent(avant.ca) && (!!d.contre || avant.jours * 10 >= fait.jours * 9);
  const e = comparable ? evolution(estime, avant.ca, contreDit ?? "un an avant") : null;
  // « Décembre sera meilleur que novembre ? » : oui ou non d'abord, et de combien.
  const plus = d.contre && e ? total.sub(Money.of(avant.ca.value!)).round() : null;
  const enTete = plus ? meilleurOuNon(plus, f, contreDit) : "";
  return blocChiffres("prevision_ca", d, entiere, {
    texte: `${enTete}Environ ${formatEUR(total)} HT à la fin de la période : ${formatEUR(realise)} déjà faits et ${formatEUR(prevu)} prévus d'ici au ${frDate(to)}.`,
    points: [
      ...(retard
        ? [
            `Ventes reçues jusqu'au ${frDate(retard.depuis)} seulement : ${formatEUR(estimes)} sont estimés pour les jours qui manquent.`,
          ]
        : []),
      ...(e ? [`CA estimé ${e} : ${valeur(avant.ca)} HT du ${frDate(an.from)} au ${frDate(an.to)}.`] : []),
      ...(f.totalLow && f.totalHigh
        ? [
            `Fourchette : de ${formatEUR(realise.add(estimes).add(Money.of(f.totalLow)))} à ${formatEUR(realise.add(estimes).add(Money.of(f.totalHigh)))}.`,
          ]
        : []),
    ],
    chiffres: [{ figure: f.total }],
    certitude: "partielle",
    aSavoir: [
      "Le reste est une prévision, pas un résultat : elle part des mêmes jours des semaines passées, des réservations, des jours fériés et des vacances.",
      ...(comparable ? [] : ["Les ventes d'il y a un an sont incomplètes : je ne compare pas."]),
    ],
    liens: [lienSite(d, "/finance/previsions", "Voir les prévisions")],
  });
}
/** Même date un an plus tôt ; le 29 février devient le 28. */
const unAnAvant = (j: string) => `${Number(j.slice(0, 4)) - 1}${j.slice(4) === "-02-29" ? "-02-28" : j.slice(4)}`;

/** « Est-ce que je dépasse mon budget ? » : les budgets d'achat de la semaine, poste par poste. */
export async function budgetAchats(d: Demande): Promise<Bloc> {
  const lus = await Promise.all(
    d.sites.slice(0, SITES_MAX).map(async (s) => ({ s, b: await budgetBoard(d.ctx, s.id, d.now) })),
  );
  const postes = lus.flatMap(({ s, b }) => b.postes.filter((x) => x.gauge.budget).map((x) => ({ s, x })));
  const depasses = postes.filter(({ x }) => x.gauge.state === "depasse");
  const budget = Money.sum(postes.map(({ x }) => x.gauge.budget!)),
    engage = Money.sum(postes.map(({ x }) => x.gauge.spent));
  const sansPrix = postes.reduce((n, { x }) => n + x.unpricedCount, 0);
  const semaine = lus[0] ? { from: lus[0].b.monday, to: lus[0].b.sunday } : null;
  return blocChiffres(
    "achats",
    d,
    semaine && {
      nature: "semaine",
      period: semaine,
      entiere: semaine,
      enCours: false,
      dit: "cette semaine",
      parDefaut: false,
    },
    {
      titre: "Budget d'achats de la semaine",
      texte: !postes.length
        ? "Aucun budget d'achat n'est fixé : je ne peux pas dire si vous le dépassez."
        : `${formatEUR(engage)} HT engagés sur ${formatEUR(budget)}. ${
            depasses.length
              ? `Budget dépassé : ${depasses.map(({ s, x }) => avecSite(d, s.name, x.label)).join(", ")}.`
              : "Aucun budget dépassé."
          }${sansPrix ? ` Montant incomplet : un prix reste à confirmer dans ${pluriel(sansPrix, "commande")}.` : ""}`,
      chiffres: [],
      certitude: !postes.length ? "absente" : sansPrix ? "partielle" : "sure",
      sources: ["Achats › budgets et commandes de la semaine"],
      ...(postes.length
        ? {
            tableau: {
              colonnes: ["Poste", "Budget", "Engagé", "Reste"],
              nombres: [1, 2, 3],
              lignes: postes.map(({ s, x }) => [
                avecSite(d, s.name, x.label),
                formatEUR(x.gauge.budget!),
                formatEUR(x.gauge.spent),
                formatEUR(x.gauge.budget!.sub(x.gauge.spent)),
              ]),
            },
          }
        : {}),
      aSavoir: postes.length
        ? [
            "Engagé : commandes envoyées, confirmées ou reçues, du lundi au dimanche. Les charges du mois ont leur page Budget.",
          ]
        : [],
      liens: [
        lienSite(d, "/achats/budgets", postes.length ? "Voir les budgets" : "Fixer un budget"),
        { href: "/finance/budget", label: "Objectifs du mois" },
      ],
    },
  );
}
