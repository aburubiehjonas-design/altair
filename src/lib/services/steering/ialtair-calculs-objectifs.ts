import { Money, formatEUR, toDecimal, D } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { lirePeriode, nomJour, rangJour } from "@/lib/ialtair/periode";
import { type Bloc, valeur } from "@/lib/ialtair/reponse";
import { addDaysIso } from "@/lib/reports/period";
import { profitability } from "@/lib/services/finance/forecast";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { normaliser } from "@/lib/ialtair/texte";
import {
  type Demande,
  absent,
  blocChiffres,
  periodeDe,
  moisFini,
  achatsIncomplets,
} from "@/lib/services/steering/ialtair-commun";
import { chargeDite } from "@/lib/services/steering/ialtair-postes";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { type De, frDate, sansVente, lienVentes, pct } from "@/lib/services/steering/ialtair-calculs-commun";

/** « C'est normal que lundi soit si bas ? » : ce jour face aux huit mêmes jours d'avant, sans deviner la cause. */
export async function jourHabituel(d: Demande, c: De<"jour_habituel">): Promise<Bloc> {
  const lue = lirePeriode(c.jour, d.today);
  let jour = lue?.period.from ?? addDaysIso(d.today, -1);
  // « Vendredi » un jeudi : celui de la semaine passée, car le prochain n'a pas encore de ventes.
  while (jour >= d.today) jour = addDaysIso(jour, -7);
  const p = lirePeriode(`le ${frDate(jour)}`, d.today)!;
  const nom = nomJour(jour);
  const avant = { from: addDaysIso(jour, -56), to: addDaysIso(jour, -7) };
  const [v, autres] = await Promise.all([ventes(d, p.period), ventes(d, avant, [rangJour(jour)])]);
  const titre = `Votre ${nom} face à d'habitude`;
  const dit = `le ${nom} ${frDate(jour)}`;
  if (absent(v.ca)) return sansVente(d, p, titre);
  const ca = Money.of(v.ca.value!);
  const refs = [...autres.parJour.entries()].sort((a, b) => a[1].compare(b[1]));
  const moyenne = refs.length
    ? Money.sum(refs.map(([, m]) => m))
        .div(refs.length)
        .round()
    : null;
  if (!moyenne || moyenne.isZero())
    return blocChiffres("ca", d, p, {
      titre,
      texte: `${valeur(v.ca)} HT ${dit}. Je n'ai pas de ${nom} plus ancien pour comparer.`,
      chiffres: [{ figure: v.ca }],
      certitude: "partielle",
      liens: lienVentes(d, p),
    });
  const [bas, haut] = [refs[0]!, refs.at(-1)!];
  const ecart = ca.amount.minus(moyenne.amount).div(moyenne.amount).times(100);
  const memeNiveau = ecart.abs().lt(0.5);
  const sens = ecart.isNegative() ? "moins" : "plus";
  const place =
    ca.compare(bas[1]) < 0
      ? `C'est plus bas que tous vos ${nom}s des 8 semaines d'avant.`
      : ca.compare(haut[1]) > 0
        ? `C'est plus haut que tous vos ${nom}s des 8 semaines d'avant.`
        : `Cela reste dans vos habitudes : ces ${nom}s vont de ${formatEUR(bas[1])} à ${formatEUR(haut[1])}.`;
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${valeur(v.ca)} HT ${dit}, ${memeNiveau ? "comme un" : `soit ${pct(ecart.abs())} de ${sens} qu'un`} ${nom} habituel (${formatEUR(moyenne)} HT en moyenne sur ${pluriel(refs.length, "jour")}). ${place}`,
    chiffres: [{ figure: v.ca }],
    certitude: refs.length < 3 || c.service ? "partielle" : "sure",
    aSavoir: [
      "Je compare des ventes. Je ne connais pas les autres causes : météo, travaux, fête ou matériel en panne.",
      ...(c.service ? [`Je compare la journée entière, et non le ${c.service} seul.`] : []),
    ],
    liens: lienVentes(d, p),
  });
}

/** « La part du samedi dans mon CA ». */
export async function partJours(d: Demande, c: De<"part_jours">): Promise<Bloc> {
  const lue = periodeDe(d, "ca");
  // Sur quelques jours, un samedi de plus ou de moins change tout : huit semaines entières quand rien n'est dit.
  const p =
    lue.parDefaut || addDaysIso(lue.period.from, 6) > lue.period.to
      ? { ...lirePeriode("8 dernieres semaines", d.today)!, parDefaut: true }
      : lue;
  const [v, tout] = await Promise.all([ventes(d, p.period, c.rangs), ventes(d, p.period)]);
  const titre = `Part des ventes ${c.dit}`;
  if (absent(tout.ca) || Money.of(tout.ca.value!).isZero()) return sansVente(d, p, titre);
  const m = absent(v.ca) ? Money.zero() : Money.of(v.ca.value!);
  return blocChiffres("ca", d, p, {
    titre,
    texte: `${pct(m.amount.div(Money.of(tout.ca.value!).amount).times(100))} de vos ventes se font ${c.dit} : ${formatEUR(m)} HT sur ${valeur(tout.ca)} HT.`,
    chiffres: [],
    certitude: "sure",
    sources: tout.ca.sources,
    aSavoir: p.parDefaut ? ["Calculé sur les 8 dernières semaines entières."] : [],
    liens: lienVentes(d, p),
  });
}

/** Ces ventes en nombre de couverts, au ticket HT de la période lue ; rien si la caisse ne transmet pas les couverts. */
export function enCouverts(ca: Money, r: Awaited<ReturnType<typeof profitability>>["result"]): string | null {
  if (absent(r.covers) || absent(r.revenueHt) || !toDecimal(r.revenueHt.value!).gt(0)) return null;
  const n = ca.amount.times(toDecimal(r.covers.value!)).div(toDecimal(r.revenueHt.value!));
  return n.gt(0)
    ? n
        .toDecimalPlaces(0, D.ROUND_UP)
        .toString()
        .replace(/\B(?=(\d{3})+$)/g, " ")
    : null;
}

/** « Combien de CA pour financer un salaire de 2 500 € ? » : la dépense, divisée par ce que laissent 100 € de ventes. */
export async function financer(d: Demande, c: Omit<De<"financer">, "genre">, dont?: string): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven, result: r } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate;
  const m = Money.of(c.montant);
  const connu = !absent(taux) && toDecimal(taux.value!).gt(0);
  const part = connu ? toDecimal(taux.value!).div(taux.unit === "percent" ? 100 : 1) : null;
  const ca = part ? Money.of(m.amount.div(part).toFixed(2)) : null;
  const couverts = ca && enCouverts(ca, r);
  // « Si je baisse mon loyer de 500 € » : une charge en moins va tout entière au bénéfice (C19-399).
  if (c.economie)
    return blocChiffres("seuil", d, p, {
      titre: `Économiser ${formatEUR(m)} par mois`,
      texte: `${formatEUR(m)} de charges en moins chaque mois, c'est ${formatEUR(m)} de bénéfice avant impôt en plus par mois, soit ${formatEUR(m.mul(12))} sur un an.${ca ? ` Pour gagner autant en vendant plus, il faudrait environ ${formatEUR(ca)} HT de ventes en plus par mois.` : ""}`,
      points: [],
      chiffres: part ? [{ figure: taux }] : [],
      certitude: "partielle",
      aSavoir: [
        "Le calcul est le même pour un loyer, l'énergie, une assurance ou une autre charge.",
        "Je compte cette somme hors taxes et chaque mois, avec les mêmes ventes. C'est un calcul, pas une prévision.",
      ],
      liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
    });
  // « Embaucher à 1 900 € net » : le coût complet est plus élevé, et la phrase le dit d'abord (C15-1012).
  const enNet = /(?<= |^)nets?(?= |$)/.test(d.ecrit)
    ? `${formatEUR(m)} nets coûtent plus que ce montant : il faut y ajouter toutes les cotisations. Sans elles, le calcul donne ceci. `
    : "";
  // « … combien de jours de ventes », « combien de couverts par jour » : ramené aux jours ouverts du mois lu (C15-991, 992).
  const enJours = /(?<= |^)combien de jours?(?= |$)/.test(d.ecrit) || /(?<= |^)combien de jours?(?= |$)/.test(d.texte);
  const parJour = /(?<= |^)par jour(?= |$)/.test(d.ecrit);
  const ouverts = ca && (enJours || parJour) ? (await ventes(d, p.period)).parJour.size : 0;
  const moyen = ouverts && !absent(r.revenueHt) ? toDecimal(r.revenueHt.value!).div(ouverts) : null;
  const auJour =
    !ca || !ouverts || !moyen?.gt(0)
      ? ""
      : enJours
        ? `Environ ${pluriel(Number(ca.amount.div(moyen).toDecimalPlaces(0, D.ROUND_UP).toString()), "jour")} de ventes, au rythme de ${p.dit}. `
        : `Environ ${formatEUR(Money.of(ca.amount.div(ouverts).toFixed(2)))} HT par jour${enCouverts(ca, r) ? `, soit ${enCouverts(Money.of(ca.amount.div(ouverts).toFixed(2)), r)} couverts par jour` : ""}, sur ${pluriel(ouverts, "jour ouvert", "jours ouverts")}. `;
  // « Combien de menus à 20 € pour payer mon loyer ? » : ce prix TTC, ramené hors taxes à 10 % (C15-2482).
  const vendu = /(?<= |^)combien (?:de |d )([a-z]{3,}) a (\d{1,3}(?:,\d{1,2})?) ?(?:€|euros?)(?= |$)/.exec(d.ecrit);
  const prixHt = vendu ? toDecimal(vendu[2]!.replace(",", ".")).times(100).div(110) : null;
  const enProduits =
    ca && vendu && prixHt?.gt(0)
      ? `Environ ${pluriel(Number(ca.amount.div(prixHt).toDecimalPlaces(0, D.ROUND_UP).toString()), vendu[1]!.replace(/s$/, ""))} à ${formatEUR(Money.of(vendu[2]!.replace(",", ".")))} TTC, avec 10 % de TVA. `
      : "";
  return blocChiffres("seuil", d, p, {
    titre: `Ventes pour financer ${formatEUR(m)}`,
    texte: ca
      ? `${enNet}${enProduits}${auJour}${dont ?? ""}Il faut environ ${formatEUR(ca)} HT de ventes${dont ? "" : " en plus"}${couverts ? `, soit environ ${couverts} couverts,` : ""} pour couvrir ${formatEUR(m)}${dont ? "" : " de dépense"}.`
      : `Je ne peux pas le calculer : il manque les ventes ou les achats de ${p.dit}.`,
    points: part
      ? [
          `Sur 100 € vendus en ${p.dit}, ${formatEUR(Money.of(taux.value!))} restaient après les marchandises et les commissions.`,
        ]
      : [],
    chiffres: part ? [{ figure: taux }] : [],
    certitude: part ? "partielle" : "absente",
    aSavoir: c.salaire
      ? [
          "Comptez le coût complet pour l'entreprise, cotisations patronales comprises : il est plus élevé que le salaire net ou brut.",
        ]
      : [],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien de couverts pour gagner 5 000 € ? » : le seuil du dernier mois fini, plus ce qu'il faut vendre pour ce bénéfice. */
export async function pourGagner(d: Demande, c: De<"gagner">): Promise<Bloc> {
  const p = moisFini(d);
  const { breakEven, result: r } = await profitability(d.ctx, d.ids, p.period, {});
  const taux = breakEven.contributionMarginRate,
    seuil = breakEven.breakEvenRevenue;
  // « 1 500 € par semaine » : ramené au mois du calcul, 52 semaines ou les jours ouverts, puis redit (CA15-196).
  const dite = Money.of(c.cible);
  const ouverts = c.par === "jour" ? (await ventes(d, p.period)).parJour.size : 0;
  const cible =
    c.par === "semaine"
      ? Money.of(dite.amount.times(52).div(12).toFixed(2))
      : c.par === "jour"
        ? Money.of(dite.amount.times(ouverts).toFixed(2))
        : dite;
  const connu =
    (c.par !== "jour" || ouverts > 0) &&
    !absent(taux) &&
    !absent(seuil) &&
    toDecimal(taux.value!).gt(0) &&
    !achatsIncomplets(r);
  const ca = connu
    ? Money.of(seuil.value!)
        .add(Money.of(cible.amount.div(toDecimal(taux.value!).div(taux.unit === "percent" ? 100 : 1)).toFixed(2)))
        .round()
    : null;
  const couverts = ca && enCouverts(ca, r);
  // La réponse revient à la durée demandée : « par semaine », « par jour ».
  const part =
    ca && c.par && Money.of((c.par === "semaine" ? ca.amount.times(12).div(52) : ca.amount.div(ouverts)).toFixed(2));
  const parts = part ? enCouverts(part, r) : null;
  const parPeriode = part ? ` Par ${c.par} : ${formatEUR(part)} HT${parts ? `, soit ${parts} couverts` : ""}.` : "";
  return blocChiffres("seuil", d, p, {
    titre: c.par
      ? `Ventes pour gagner ${formatEUR(dite)} par ${c.par}`
      : `Ventes pour gagner ${formatEUR(cible)} en un mois`,
    texte: ca
      ? `${c.par ? `${formatEUR(dite)} de bénéfice par ${c.par}, c'est environ ${formatEUR(cible)} par mois${c.par === "jour" ? `, sur ${pluriel(ouverts, "jour ouvert", "jours ouverts")}` : ""}. ` : ""}Il faut environ ${formatEUR(ca)} HT de ventes dans le mois${couverts ? `, soit ${couverts} couverts` : ""}, avec les charges de ${p.dit}.${parPeriode}`
      : `Je ne peux pas le calculer : il manque des ventes, des achats ou des charges en ${p.dit}.`,
    points: ca
      ? [
          `En ${p.dit} : ${valeur(r.revenueHt)} HT de ventes et ${valeur(r.operatingResult)} de résultat estimé.`,
          `Pour ne rien perdre, il fallait ${valeur(seuil)} HT.`,
        ]
      : [],
    chiffres: ca ? [{ figure: seuil }, { figure: taux }] : [],
    certitude: ca ? "partielle" : "absente",
    aSavoir: [
      "Avant impôt sur les bénéfices, et avant votre propre rémunération si elle n'est pas dans les charges.",
      "Marchandises et commissions suivent les ventes ; loyer, énergie et salaires sont comptés comme fixes.",
      ...(c.couverts && ca && !couverts ? ["Votre caisse ne transmet pas les couverts de ce mois."] : []),
    ],
    liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
  });
}

/** « Combien je dois vendre pour payer mon loyer ? » : cette charge, lue dans le dernier mois fini. */
export async function couvrir(d: Demande, c: De<"couvrir">): Promise<Bloc> {
  const p = moisFini(d);
  // Les salaires ne sont pas une facture : leur ligne se lit à part.
  const dite =
    chargeDite(c.charge) ?? (/^salaires$/.test(c.charge) ? ([/salaires/, /salaire/, "salaires"] as const) : null);
  const { chargesByCategory } = await getOperatingResult(d.ctx, d.ids, p.period);
  const ligne = dite && chargesByCategory.find((x) => dite[1].test(normaliser(x.label)));
  if (!ligne || !Money.of(ligne.amountHt).amount.gt(0))
    return blocChiffres("seuil", d, p, {
      titre: "Ventes pour couvrir une charge",
      texte: `Aucune charge « ${dite ? dite[2] : c.charge} » n'est connue pour ${p.dit}. Donnez-moi son montant : « combien de CA pour financer 2 500 € ».`,
      chiffres: [],
      certitude: "absente",
      liens: [{ href: "/finance/simulations", label: "Autres simulations" }],
    });
  return financer(
    d,
    { montant: ligne.amountHt, salaire: false },
    `${ligne.label} en ${p.dit} : ${formatEUR(Money.of(ligne.amountHt))} HT. `,
  );
}

/** « Quel ticket moyen pour faire 10 000 € par jour ? », avec les couverts d'une journée habituelle. */
export async function ticketPour(d: Demande, c: De<"ticket_pour">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const cible = Money.of(c.cible);
  const titre = `Ticket moyen pour faire ${formatEUR(cible)} par jour`;
  if (absent(v.ticket) || !v.jours)
    return blocChiffres("couverts", d, p, {
      titre,
      texte: "Il me manque le nombre de couverts des 4 dernières semaines : je ne peux pas le calculer.",
      chiffres: [],
      certitude: "absente",
      liens: lienVentes(d, p),
    });
  const parJour = toDecimal(v.couverts.value!).div(v.jours);
  // Bar et vente à emporter font déjà une part de la journée : le reste seul est à répartir entre les couverts (C19-307).
  const sansCouvert = v.aPart.div(v.jours).round();
  const reste = cible.sub(sansCouvert);
  if (reste.isZero() || reste.isNegative())
    return blocChiffres("couverts", d, p, {
      titre,
      texte: `Vos tickets sans couverts (bar, vente à emporter) font déjà ${formatEUR(sansCouvert)} TTC par jour de vente : l'objectif est atteint sans compter les tables.`,
      chiffres: [{ figure: v.ticket }],
      certitude: "partielle",
      liens: lienVentes(d, p),
    });
  return blocChiffres("couverts", d, p, {
    titre,
    texte: `Il faudrait ${formatEUR(reste.div(parJour).round())} TTC par couvert, avec vos ${parJour.toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente. Aujourd'hui : ${valeur(v.ticket)}.`,
    chiffres: [{ figure: v.ticket }],
    certitude: "partielle",
    aSavoir: [
      "Couverts et ticket moyen des 4 dernières semaines. L'objectif est compté TTC.",
      ...(sansCouvert.isZero()
        ? []
        : [
            `Les tickets sans couverts (bar, vente à emporter) restent à ${formatEUR(sansCouvert)} TTC par jour de vente.`,
          ]),
    ],
    liens: lienVentes(d, p),
  });
}

/** « Combien de couverts à 30 € pour faire 9 000 € ? » : le ticket écrit, et non celui du restaurant. */
export async function couvertsA(d: Demande, c: De<"couverts_a">): Promise<Bloc> {
  const p = lirePeriode("4 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const n = Money.of(c.cible).amount.div(Money.of(c.ticket).amount).toDecimalPlaces(0, D.ROUND_UP).toNumber();
  return blocChiffres("couverts", d, p, {
    titre: "Simulation",
    texte: `Il faut ${n.toLocaleString("fr-FR")} couverts à ${formatEUR(Money.of(c.ticket))} pour faire ${formatEUR(Money.of(c.cible))}.${absent(v.ticket) ? "" : ` Votre ticket moyen des 4 dernières semaines est de ${valeur(v.ticket)} TTC.`}`,
    chiffres: absent(v.ticket) ? [] : [{ figure: v.ticket }],
    certitude: "sure",
    liens: lienVentes(d, p),
  });
}

/** « Masse salariale pour rester sous 35 % » : la somme permise par les ventes de la période, face au réel. */
/** « Quel CA pour avoir 30 % de masse salariale ? » : le coût connu, divisé par la part voulue. */
export async function caPourPart(d: Demande, c: De<"ca_pour_part">): Promise<Bloc> {
  const p = periodeDe(d, c.sujet);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const f = c.sujet === "personnel" ? r.payrollChargesHt : r.costOfGoods;
  const quoi = c.sujet === "personnel" ? "personnel" : "marchandises";
  const titre = `Ventes pour ${pct(toDecimal(c.pct))} de ${quoi}`;
  if (absent(r.revenueHt)) return { ...sansVente(d, p, titre), sujet: c.sujet };
  const faut = absent(f) ? null : Money.of(f.value!).div(toDecimal(c.pct)).mul(100).round();
  const manque = faut?.sub(Money.of(r.revenueHt.value!)).round();
  return blocChiffres(c.sujet, d, p, {
    titre,
    texte:
      faut && manque
        ? `Il faudrait ${formatEUR(faut)} HT de ventes pour que vos ${valeur(f)} de ${quoi} pèsent ${pct(toDecimal(c.pct))} du CA. ${manque.amount.gt(0) ? `Il en manque ${formatEUR(manque)}.` : "C'est déjà atteint."}`
        : `Le coût du poste « ${quoi} » n'est pas connu sur cette période.`,
    chiffres: [{ figure: r.revenueHt }, ...(absent(f) ? [] : [{ figure: f }])],
    certitude: faut ? "partielle" : "absente",
    aSavoir: [
      c.sujet === "personnel"
        ? "Calculé avec la même équipe : plus de ventes peuvent demander plus d'heures."
        : "Les achats montent avec les ventes : pour baisser cette part, il faut surtout acheter mieux ou vendre plus cher.",
      ...(achatsIncomplets(r) && c.sujet === "matiere"
        ? ["Des factures d'achat manquent sans doute sur la période."]
        : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}

export async function plafond(d: Demande, c: De<"plafond">): Promise<Bloc> {
  const p = periodeDe(d, c.sujet);
  const r = await getOperatingResult(d.ctx, d.ids, p.period);
  const f = c.sujet === "personnel" ? r.payrollChargesHt : r.costOfGoods;
  const quoi = c.sujet === "personnel" ? "personnel" : "marchandises";
  const titre = `${c.sujet === "personnel" ? "Masse salariale" : "Achats"} à ${pct(toDecimal(c.pct))} du CA`;
  if (absent(r.revenueHt)) return { ...sansVente(d, p, titre), sujet: c.sujet };
  const max = Money.of(r.revenueHt.value!).mul(toDecimal(c.pct)).div(100).round();
  const reste = absent(f) ? null : max.sub(Money.of(f.value!)).round();
  return blocChiffres(c.sujet, d, p, {
    titre,
    texte: `${formatEUR(max)} au plus pour ${valeur(r.revenueHt)} HT de ventes.${
      reste
        ? ` Vous en êtes à ${valeur(f)} de ${quoi} : ${reste.isNegative() ? `${formatEUR(reste.negate())} de trop` : `encore ${formatEUR(reste)} possibles`}.`
        : ` Le coût du poste « ${quoi} » n'est pas connu sur cette période.`
    }`,
    chiffres: [{ figure: r.revenueHt }, ...(absent(f) ? [] : [{ figure: f }])],
    certitude: reste ? "partielle" : "absente",
    aSavoir: [
      ...(p.enCours ? ["Calculé sur les ventes déjà faites : la somme permise augmente avec les ventes à venir."] : []),
      ...(c.sujet === "matiere" && p.enCours ? ["Des factures d'achat peuvent encore manquer."] : []),
    ],
    liens: [{ href: "/finance/resultat", label: "Voir le résultat" }],
  });
}
