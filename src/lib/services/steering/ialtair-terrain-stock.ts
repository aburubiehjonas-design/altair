import { formatEUR, Money } from "@/lib/finance";
import { pluriel, accord } from "@/lib/format/pluriel";
import { lirePeriode } from "@/lib/ialtair/periode";
import { type Bloc, minuscule, chiffre } from "@/lib/ialtair/reponse";
import { platDemande, correspond } from "@/lib/ialtair/precision";
import { MENU_QUADRANTS } from "@/lib/finance/menu-engineering";
import { listInventories } from "@/lib/services/purchasing/stock";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { menuEngineering } from "@/lib/services/purchasing/menu-engineering";
import { stockDuProduit } from "@/lib/services/steering/ialtair-achats";
import {
  type Demande,
  blocChiffres,
  lienSite,
  type Reponseur,
  LIGNES_MAX,
  avecSite,
  quantiteFr,
  periodeDe,
  lienPeriode,
} from "@/lib/services/steering/ialtair-commun";
import { lus, frDate, nonLus, nb, reste } from "@/lib/services/steering/ialtair-terrain-commun";

/** « Le dernier inventaire, c'était quand ? » : la date du dernier comptage validé de chaque restaurant. */
async function dernierInventaire(d: Demande): Promise<Bloc> {
  const xs = (
    await listInventories(
      d.ctx,
      lus(d).map((s) => s.id),
    )
  ).filter(({ inv }) => inv.status === "validated");
  const par = lus(d).map((s) => ({ s, x: xs.find(({ inv }) => inv.establishmentId === s.id) }));
  const connus = par.filter((y) => y.x);
  return blocChiffres("stock", d, null, {
    titre: "Dernier inventaire",
    texte: xs[0]
      ? `Dernier inventaire validé : le ${frDate(xs[0].inv.countDate)}${d.sites.length > 1 ? ` (${xs[0].establishmentName})` : ""}.`
      : "Aucun inventaire validé.",
    chiffres: [],
    certitude: xs.length ? "sure" : "absente",
    sources: ["Stocks › inventaires validés"],
    ...(connus.length && par.length > 1
      ? {
          tableau: {
            colonnes: ["Restaurant", "Dernier inventaire"],
            lignes: par.map(({ s, x }) => [s.name, x ? frDate(x.inv.countDate) : "Jamais"]),
          },
        }
      : {}),
    aSavoir: nonLus(d),
    liens: [lienSite(d, "/stocks/inventaires", "Voir les inventaires")],
  });
}

export const stock: Reponseur = async (d) => {
  if (/(?<= |^)derniers? inventaires?(?= |$)|(?<= |^)inventaires? (?:\w+ ){0,3}quand(?= |$)/.test(d.texte))
    return dernierInventaire(d);
  const produit = await stockDuProduit(d);
  if (produit) return produit;
  const tous = await Promise.all(
    lus(d).map(async (s) => ({ s, rows: await stockLevels(d.ctx, s.id, { asOf: d.today }) })),
  );
  const connus = tous.flatMap(({ s, rows }) => rows.filter((r) => r.levelQuantity !== null).map((r) => ({ s, r })));
  const bas = connus
    .filter(({ r }) => r.status === "rupture" || r.status === "sous_minimum")
    // Une rupture sans minimum fixé est souvent un produit qu'on n'achète plus : seuls les produits suivis sont signalés.
    .filter(({ r }) => r.minStock !== null || r.targetStock !== null)
    .sort(
      (a, b) =>
        Number(b.r.status === "rupture") - Number(a.r.status === "rupture") ||
        a.r.item.name.localeCompare(b.r.item.name, "fr"),
    );
  // « J'ai trop de stock de quoi ? » : ce qui dépasse le stock voulu, sinon ce qui immobilise le plus d'argent.
  if (
    /(?<= |^)(?:trop (?:de |d )?(?:stock|produits?|marchandises?)|en trop|surstock\w*|dort|dorment)(?= |$)/.test(
      d.texte,
    ) &&
    !/(?<= |^)(?:argent|euros?|valeur|vaut)(?= |$)/.test(d.texte)
  ) {
    const trop = connus.filter(({ r }) => r.targetStock !== null && r.levelQuantity!.gt(r.targetStock));
    const chers = connus.filter(({ r }) => r.value).sort((a, b) => b.r.value!.compare(a.r.value!));
    const montres = trop.length ? trop : chers;
    return blocChiffres("stock", d, null, {
      titre: "Stock en trop",
      texte: !connus.length
        ? "Aucun inventaire validé : je ne connais pas votre stock."
        : trop.length
          ? `${pluriel(trop.length, "produit")} au-dessus du stock voulu.`
          : `Aucun produit ne dépasse un stock voulu noté dans ALTAIR.${chers.length ? ` Celui qui immobilise le plus d'argent : ${chers[0]!.r.item.name}, ${formatEUR(chers[0]!.r.value!.round())} HT.` : ""}`,
      chiffres: [],
      certitude: connus.length ? "partielle" : "absente",
      sources: ["Stocks › inventaires validés, réceptions et pertes"],
      ...(montres.length
        ? {
            tableau: {
              colonnes: ["Produit", "Reste", "Stock voulu", "Valeur HT"],
              nombres: [1, 2, 3],
              lignes: montres
                .slice(0, LIGNES_MAX)
                .map(({ s, r }) => [
                  avecSite(d, s.name, r.item.name),
                  quantiteFr(r.levelQuantity!, r.item.unit),
                  r.targetStock ? nb(r.targetStock) : "—",
                  r.value ? formatEUR(r.value.round()) : "—",
                ]),
              ...reste(montres.length, "produits"),
            },
          }
        : {}),
      aSavoir: [
        ...(connus.length ? ["Quantités estimées depuis le dernier inventaire : un comptage reste plus sûr."] : []),
        ...nonLus(d),
      ],
      liens: [lienSite(d, "/stocks", "Voir le stock")],
    });
  }
  const ruptures = bas.filter(({ r }) => r.status === "rupture").length;
  const valeurs = connus.filter(({ r }) => r.value);
  const total = valeurs.length ? Money.sum(valeurs.map(({ r }) => r.value!)).round() : null;
  return blocChiffres("stock", d, null, {
    texte: !connus.length
      ? "Aucun inventaire validé : je ne connais pas votre stock."
      : total && /(?<= |^)(?:vaut|valeur|argent|euros?|montant)(?= |$)/.test(d.texte)
        ? `${d.periode && d.periode.entiere.to < d.today ? `Je ne garde pas la valeur du stock d'une période passée (${minuscule(d.periode.dit)}) : voici celle d'aujourd'hui. ` : ""}Votre stock vaut environ ${formatEUR(total)} HT.`
        : bas.length
          ? `${pluriel(bas.length, "produit")} à recommander, dont ${ruptures} en rupture.`
          : "Aucun produit suivi n'est sous son minimum.",
    chiffres: total
      ? [
          {
            figure: chiffre({
              key: "ialtair.stock_valeur",
              label: "Valeur du stock HT",
              value: total.toFixed(),
              unit: "EUR",
              formula: "Quantité estimée depuis le dernier inventaire × coût unitaire",
              sources: ["Stocks › inventaires validés, réceptions et pertes"],
              period: { from: d.today, to: d.today },
              status: "estimated",
              isDemo: d.isDemo,
              warnings:
                valeurs.length < connus.length
                  ? [
                      `${pluriel(connus.length - valeurs.length, "produit")} sans prix, non ${accord(connus.length - valeurs.length, "compté")}.`,
                    ]
                  : [],
            }),
          },
        ]
      : [],
    certitude: connus.length ? "partielle" : "absente",
    sources: ["Stocks › inventaires validés, réceptions et pertes"],
    ...(bas.length
      ? {
          tableau: {
            colonnes: ["Produit", "Reste", "Minimum", "À commander"],
            nombres: [1, 2, 3],
            lignes: bas
              .slice(0, LIGNES_MAX)
              .map(({ s, r }) => [
                avecSite(d, s.name, r.item.name),
                quantiteFr(r.levelQuantity!, r.item.unit),
                r.minStock ? nb(r.minStock) : "—",
                r.toOrder?.gt(0) ? quantiteFr(r.toOrder, r.item.unit) : "—",
              ]),
            ...reste(bas.length, "produits"),
          },
        }
      : {}),
    aSavoir: [
      ...(connus.length ? ["Quantités estimées depuis le dernier inventaire : un comptage reste plus sûr."] : []),
      ...nonLus(d),
    ],
    liens: [
      lienSite(d, "/stocks", "Voir le stock"),
      ...(connus.length ? [] : [lienSite(d, "/stocks/inventaires", "Faire un inventaire")]),
    ],
  });
};

/** « Quel dessert mettre en avant ? » : la famille de la carte, au pluriel. */
const familleDeCarte = (texte: string): string | null => {
  const m = /(?<= |^)(entree|dessert|boisson|vin|cocktail|biere)s?(?= |$)/.exec(texte)?.[1];
  return m ? `${m.replace("entree", "entrée").replace("biere", "bière")}s` : null;
};

export const plats: Reponseur = async (d) => {
  // « Quel plat mettre en avant demain ? » : rien n'est encore vendu demain, donc les ventes récentes.
  const aVenir = !!d.periode && d.periode.entiere.from >= d.today;
  const p = aVenir ? lirePeriode("4 dernieres semaines", d.today)! : periodeDe(d, "plats");
  const m = await menuEngineering(d.ctx, d.ids, p.period);
  const nom = platDemande(d.texte);
  const famille = nom ? null : familleDeCarte(d.texte);
  const items = m.groups
    .flatMap((g) =>
      famille && correspond(g.label, famille)
        ? g.items
        : g.items.filter((i) => !famille || correspond(i.label, famille)),
    )
    .filter((i) => i.unitMargin && i.totalMargin && (!nom || correspond(i.label, nom)));
  const sansFiche = nom ? m.notAnalysed.filter((x) => correspond(x.label, nom)) : [];
  const pires = /moins|perd|retirer|supprimer|enlever/.test(d.texte);
  const tries = [...items].sort((a, b) =>
    pires ? a.unitMargin!.compare(b.unitMargin!) : b.totalMargin!.compare(a.totalMargin!),
  );
  const tete = tries[0];
  const nomQ = (c: string | null) => MENU_QUADRANTS.find((q) => q.code === c)?.label ?? "—";
  return blocChiffres("plats", d, p, {
    ...(nom ? { titre: `Marge : ${nom}` } : famille ? { titre: `Rentabilité des plats : ${famille}` } : {}),
    texte: nom
      ? tete
        ? `${tete.label} : ${formatEUR(tete.unitMargin!)} de marge par portion, ${formatEUR(tete.totalMargin!)} sur la période pour ${nb(tete.quantity)} vendus.`
        : sansFiche.length
          ? `« ${sansFiche[0]!.label} » est vendu, mais n'est pas relié à une fiche technique avec un coût : sa marge n'est pas connue.`
          : `Aucun plat vendu sur cette période ne porte le nom « ${nom} ».`
      : tete
        ? pires
          ? `${famille ? "Celui" : "Le plat"} qui laisse le moins de marge : ${tete.label}, ${formatEUR(tete.unitMargin!)} par portion.`
          : `${famille ? "Celui" : "Le plat"} qui rapporte le plus : ${tete.label}, ${formatEUR(tete.totalMargin!)} de marge sur la période.`
        : m.hasSales && famille
          ? `Je ne peux pas classer vos ${famille} : aucun produit vendu de cette famille n'est relié à une fiche technique avec un coût.`
          : m.hasSales
            ? "Aucun plat vendu n'est relié à une fiche technique avec un coût : je ne peux pas classer votre carte."
            : "Aucune vente par plat sur cette période.",
    chiffres: [],
    certitude: tete ? ((nom ? sansFiche : m.notAnalysed).length ? "partielle" : "sure") : "absente",
    sources: m.coverage.sources,
    ...(tete
      ? {
          tableau: {
            colonnes: ["Plat", "Vendus", "Marge par portion", "Marge totale", "Classement"],
            nombres: [1, 2, 3],
            lignes: tries
              .slice(0, LIGNES_MAX)
              .map((i) => [
                i.label,
                nb(i.quantity),
                formatEUR(i.unitMargin!),
                formatEUR(i.totalMargin!),
                nomQ(i.quadrant),
              ]),
            ...reste(tries.length, "plats"),
          },
        }
      : {}),
    aSavoir: [
      ...(aVenir ? ["Ce jour n'est pas encore vendu : j'ai pris vos ventes des 4 dernières semaines."] : []),
      "Marge sur le coût matière seulement : le temps de préparation et les salaires ne sont pas comptés.",
      ...(!nom && m.notAnalysed.length
        ? [
            `${pluriel(m.notAnalysed.length, "produit vendu sans fiche reliée", "produits vendus sans fiche reliée")} : non classés.`,
          ]
        : []),
    ],
    liens: [
      lienPeriode(d, "/menus", "Voir la carte", null),
      ...(m.notAnalysed.length ? [{ href: "/menus/correspondances", label: "Relier ventes et fiches" }] : []),
    ],
  });
};
