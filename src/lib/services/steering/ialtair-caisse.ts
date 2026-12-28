/** Réponses d'IA.LTAIR sur ce que la caisse compte en plus du chiffre d'affaires : tickets, articles, remises, annulations. */
import { D, toDecimal } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { compteDeCaisse } from "@/lib/ialtair/precision";
import { chiffre, evolution, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { salesGrouped } from "@/lib/services/finance/sales";
import { getSalesDetail } from "@/lib/services/finance/sales-detail";
import { metriques } from "@/lib/services/steering/ialtair-finance-commun";
import { ventes } from "@/lib/services/steering/ialtair-ventes";
import { blocChiffres, lienPeriode, periodeDe, references, type Demande } from "@/lib/services/steering/ialtair-commun";

/** « Combien d'articles vendus hier ? » : la somme des quantités, ou rien si la caisse ne les envoie pas toutes. */
async function articles(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "caisse");
  const xs = await salesGrouped(d.ctx, d.ids, p.period, "article");
  const connus = xs.length > 0 && xs.every((x) => x.quantity !== null);
  const total = chiffre({
    key: "ialtair.articles_vendus",
    label: "Articles vendus",
    value: connus ? xs.reduce((n, x) => n.plus(toDecimal(x.quantity!)), toDecimal("0")).toFixed() : null,
    unit: "count",
    formula: "Somme des quantités des ventes importées",
    sources: ["Ventes importées dans ALTAIR (la caisse reste la référence)"],
    period: p.period,
    isDemo: d.isDemo,
    reliability: "high",
  });
  return blocChiffres("caisse", d, p, {
    titre: "Articles vendus",
    texte: connus
      ? `${valeur(total)} articles vendus.`
      : xs.length
        ? "Votre caisse n'envoie pas toutes les quantités : je ne peux pas compter les articles."
        : "Je n'ai aucune vente sur cette période.",
    chiffres: connus ? [{ figure: total }] : [],
    certitude: connus ? "sure" : "absente",
    liens: [lienPeriode(d, "/ventes/analyse", "Voir les ventes par produit", p)],
  });
}

export async function caisse(d: Demande): Promise<Bloc> {
  const quoi = compteDeCaisse(d.texte) ?? "tickets";
  if (quoi === "articles") return articles(d);
  const p = periodeDe(d, "caisse");
  const c = references(d, p);
  const { kpis: k, previousKpis: a, lineCount } = await getSalesDetail(d.ctx, d.ids, p.period, { compare: c.avant });
  const liens = [lienPeriode(d, "/ventes/tickets", "Voir les tickets", p)];
  const vide = "Je n'ai aucune vente sur cette période.";
  if (quoi === "tickets") {
    // « Combien de tickets par jour ? » : la moyenne des jours de vente d'abord.
    const jours = /(?<= |^)par jour(?= |$)/.test(d.texte) ? (await ventes(d, p.period)).parJour.size : 0;
    const parJour =
      jours > 1 && k.tickets.value !== null
        ? `${toDecimal(k.tickets.value).div(jours).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} tickets par jour de vente en moyenne (${jours} jours). En tout : `
        : "";
    const e = a ? evolution(k.tickets, a.tickets, minuscule(c.avantDit)) : null;
    return blocChiffres("caisse", d, p, {
      titre: "Tickets de caisse",
      texte: lineCount ? `${parJour}${valeur(k.tickets)} tickets, ${valeur(k.averageTicketTtc)} TTC par ticket.` : vide,
      points: e ? [`Tickets ${e}.`] : [],
      chiffres: lineCount
        ? [
            { figure: k.tickets, avant: a?.tickets, avantDit: c.avantDit },
            { figure: k.averageTicketTtc, avant: a?.averageTicketTtc, avantDit: c.avantDit },
          ]
        : [],
      liens,
    });
  }
  if (quoi === "annulations") {
    const n = k.refundLines.value === null ? 0 : Number(k.refundLines.value);
    // « Combien de remboursements ? » : leur montant, déjà retiré des ventes (C19-408).
    if (/(?<= |^)remboursements?(?= |$)/.test(d.texte))
      return blocChiffres("caisse", d, p, {
        titre: "Remboursements en caisse",
        texte: !lineCount
          ? vide
          : n
            ? `${valeur(k.refundsTtc)} TTC remboursés, sur ${pluriel(n, "ligne négative", "lignes négatives")} : des remboursements ou des corrections. Ce montant est déjà retiré de vos ventes.`
            : "Aucun remboursement dans les ventes de cette période.",
        chiffres: lineCount && n ? [{ figure: k.refundsTtc }, { figure: k.refundLines }] : [],
        ...(lineCount ? {} : { certitude: "absente" as const }),
        aSavoir: ["Un ticket annulé avant paiement n'y est pas : votre caisse ne me l'envoie pas."],
        liens,
      });
    return blocChiffres("caisse", d, p, {
      titre: "Annulations en caisse",
      texte: lineCount
        ? `Je ne vois pas les tickets annulés avant paiement : votre caisse ne me les envoie pas. ${n ? `${pluriel(n, "ligne négative", "lignes négatives")} dans les ventes : ce sont des remboursements ou des corrections.` : "Aucune ligne négative (remboursement ou correction) dans les ventes."}`
        : vide,
      chiffres: lineCount ? [{ figure: k.refundLines }] : [],
      certitude: lineCount ? "partielle" : "absente",
      liens,
    });
  }
  const remises = k.discountsTtc.value !== null,
    offerts = k.compsTtc.value !== null;
  const part = /(?<= |^)(?:pourcentage|pour ?cent|taux|part)(?= |$)|%/.test(d.texte)
    ? (await metriques(d, p.period)).discountRatePct
    : null;
  const dit = [
    remises ? `${valeur(k.discountsTtc)} TTC de remises` : null,
    offerts ? `${valeur(k.compsTtc)} TTC d'offerts, au prix de la carte` : null,
  ].filter(Boolean);
  return blocChiffres("caisse", d, p, {
    titre: "Remises et offerts",
    texte: !lineCount
      ? vide
      : dit.length
        ? `${dit.join(" et ")}${part?.value ? `, soit ${valeur(part)} de vos ventes au prix de la carte` : ""}.`
        : "Votre caisse ne m'envoie ni les remises ni les offerts : je ne peux pas les compter.",
    chiffres: [...(remises ? [{ figure: k.discountsTtc }] : []), ...(offerts ? [{ figure: k.compsTtc }] : [])],
    ...(dit.length ? {} : { certitude: "absente" as const }),
    aSavoir:
      dit.length === 1 ? [`${remises ? "Les offerts" : "Les remises"} ne sont pas dans les ventes importées.`] : [],
    liens,
  });
}
