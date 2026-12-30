/**
 * Réponses d'IA.LTAIR sur une partie des achats ou du stock : un fournisseur (« et chez Metro ? »), une famille (« dépensé en
 * viande »), un produit (« il me reste du beurre ? »). Ce qui ne se retrouve pas est dit, sans donner le total à la place.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { Money, formatEUR, toDecimal, type Period } from "@/lib/finance";
import { suggestedPrice } from "@/lib/finance/recipe-graph";
import { addDaysIso } from "@/lib/reports/period";
import { JOURS_FR, lirePeriode, periodeTexte, rangJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { accord, pluriel } from "@/lib/format/pluriel";
import {
  achatDemande,
  chezQui,
  estFamille,
  fournisseursDemandes,
  ligneCorrespond,
  quantiteACommander,
  stockDemande,
} from "@/lib/ialtair/filtres";
import { borneEcrite } from "@/lib/ialtair/bornes";
import { conditionFournisseur, correspond, motsPropres } from "@/lib/ialtair/precision";
import { normaliser } from "@/lib/ialtair/texte";
import { chiffre, evolution, minuscule, valeur, type Bloc } from "@/lib/ialtair/reponse";
import { listExpiryLots } from "@/lib/services/haccp/stock-expiry";
import { allergenMatrix } from "@/lib/services/haccp/allergen-matrix";
import { ALLERGENS } from "@/lib/recipes/allergens";
import { DEFAULT_TARGET_MARGIN_PCT, listRecipes } from "@/lib/services/purchasing/recipes-lecture";
import { listInvoices } from "@/lib/services/purchasing/purchases";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { purchaseLinesOf } from "@/lib/services/purchasing/purchases-analyse";
import { signed } from "@/lib/services/purchasing/purchases-commun";
import { organizationPriceRises } from "@/lib/services/purchasing/price-rises";
import { LOSS_REASONS } from "@/lib/services/purchasing/products-commun";
import { listLosses } from "@/lib/services/purchasing/stocks-pertes";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import {
  LIGNES_MAX,
  SITES_MAX,
  avecNomsProches,
  blocChiffres,
  lienPeriode,
  lienSite,
  nombreFr,
  periodeDAvant,
  periodeDe,
  quantiteFr,
  references,
  type Demande,
  borneDite,
  dansLaBorne,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
const SOURCES = ["Achats › factures fournisseurs"];

export interface Filtre {
  fournisseurs: string[];
  /** Fournisseur écrit mais absent de la liste. */
  inconnu: string | null;
  mot: string | null;
  /** Nom de fournisseur mal écrit, repris sur la liste. */
  lus?: Demande["lus"];
}
/** Fournisseur et produit nommés dans la question ; `null` si elle porte sur tous les achats. */
export async function filtreAchats(d: Demande): Promise<Filtre | null> {
  const lu = achatDemande(d.texte);
  const tous = await listSuppliers(d.ctx, { includeArchived: true });
  const noms = [...new Set(tous.map((s) => s.name))];
  // Un nom propre peut avoir été « corrigé » : il est aussi cherché tel qu'il a été écrit.
  const trouver = (texte: string, ecrit: string) => [
    ...new Set([...fournisseursDemandes(ecrit, noms), ...fournisseursDemandes(texte, noms)]),
  ];
  let fournisseurs = trouver(d.texte, d.ecrit);
  let lus: Filtre["lus"];
  // « Achats metro nov » se relit « achats chez metro en novembre » : le nom n'est alors que dans la phrase relue.
  const chezLui = chezQui(d.ecrit) ?? chezQui(d.texte);
  const absent = fournisseurs.length ? null : chezLui;
  // « Chez la cremrie » : le seul fournisseur qui s'écrit presque ainsi.
  const proche = absent ? avecNomsProches(d, absent, noms) : null;
  if (proche) {
    fournisseurs = trouver(proche.texte, proche.ecrit);
    lus = proche.lus;
  }
  // « Et Metro ? » : le nom du fournisseur n'est pas aussi un produit à chercher chez lui.
  const mot = lu && fournisseurs.some((n) => correspond(n, lu)) ? null : lu;
  const inconnu = fournisseurs.length ? null : chezLui;
  return mot || fournisseurs.length || inconnu ? { fournisseurs, inconnu, mot, ...(lus ? { lus } : {}) } : null;
}
/** « Metro ou Metro Nanterre » : les noms retenus, écrits comme dans la liste des fournisseurs. */
export const nomsDe = (f: Filtre) =>
  f.fournisseurs.length > 2 ? `${f.fournisseurs.length} fournisseurs` : f.fournisseurs.join(" et ");

export function fournisseurInconnu(
  sujet: "achats" | "a_payer" | "livraisons" | "hausses",
  d: Demande,
  nom: string,
): Bloc {
  // « Combien j'ai payé Karim en novembre ? » : peut-être une personne de l'équipe, dont la paie reste dans sa fiche.
  const personne = /(?<= |^)(?:paye|verse|donne)(?= |$)/.test(d.ecrit)
    ? " Si c'est une personne de l'équipe, sa paie est dans sa fiche, ouverte aux comptes qui en ont le droit."
    : "";
  return blocChiffres(sujet, d, null, {
    texte: `Je ne trouve pas de fournisseur « ${nom} » dans votre liste : je préfère ne pas donner ${sujet === "hausses" ? "les prix des autres" : "le total"} à la place.${personne}`,
    portee: null,
    chiffres: [],
    certitude: "absente",
    sources: [],
    liens: [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }],
  });
}

/** « Combien j'ai perdu en gaspillage ? » : les pertes notées dans le stock, par motif. */
export async function pertes(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "achats");
  const { total, unvalued, byReason } = await listLosses(d.ctx, d.ids, p.period);
  const n = byReason.reduce((t, r) => t + r.count, 0);
  return blocChiffres("stock", d, p, {
    titre: "Pertes et gaspillage",
    texte: n
      ? `${formatEUR(total)} HT de pertes notées, en ${pluriel(n, "saisie")}.`
      : "Aucune perte n'a été notée sur cette période : cela ne veut pas dire qu'il n'y en a pas eu.",
    chiffres: [],
    certitude: n ? "partielle" : "absente",
    sources: ["Stocks › pertes"],
    ...(n
      ? {
          tableau: {
            colonnes: ["Motif", "Valeur HT", "Saisies"],
            nombres: [1, 2],
            lignes: byReason.map((r) => [
              LOSS_REASONS.find((x) => x.code === r.reason)?.label ?? r.reason,
              formatEUR(r.value),
              String(r.count),
            ]),
          },
        }
      : {}),
    aSavoir: [
      ...(n ? ["Seules les pertes saisies sont comptées."] : []),
      ...(unvalued ? [`${pluriel(unvalued, "perte")} sans prix connu : non comptée dans le total.`] : []),
    ],
    liens: [lienSite(d, "/stocks/pertes", "Voir les pertes")],
  });
}

const ENSEIGNES = new Set(["metro", "transgourmet", "pomona", "sysco", "promocash", "davigel", "brake"]);
/** « Ma dernière facture chez Metro », « factures de plus de 500 euros » : les factures elles-mêmes. */
export async function factures(d: Demande): Promise<Bloc> {
  const filtre = await filtreAchats(d);
  if (filtre?.inconnu) return fournisseurInconnu("achats", d, filtre.inconnu);
  if (filtre?.lus) d = { ...d, lus: filtre.lus };
  const demandes = new Set(filtre?.fournisseurs);
  // « La facture de la boucherie » : le mot peut être un métier, il est cherché dans les noms de fournisseurs.
  const cite = /(?<= |^)factures? (?:de la|de l|du|des|de) ([a-z]\w{2,})/.exec(d.ecrit)?.[1] ?? "";
  // « Factures de Metro » : l'enseigne est un mot connu, elle n'en désigne pas moins un fournisseur.
  const nomme = demandes.size ? null : ENSEIGNES.has(cite) ? cite : motsPropres(cite)[0];
  if (nomme) {
    for (const s of await listSuppliers(d.ctx, { includeArchived: true }))
      if (correspond(s.name, nomme)) demandes.add(s.name);
    if (!demandes.size) return fournisseurInconnu("achats", d, nomme);
  }
  const moyenne = /(?<= |^)moyenn?e?s?(?= |$)/.test(d.texte);
  const recente = /(?<= |^)(?:dernieres?|recentes?)(?= |$)/.test(d.texte);
  // « Ma dernière facture » : sans période écrite, elle peut dater de plusieurs mois.
  const an = { from: addDaysIso(d.today, -365), to: d.today };
  const p: PeriodeLue =
    d.periode || !recente
      ? periodeDe(d, "achats")
      : { nature: "plage", period: an, entiere: an, enCours: false, dit: "les douze derniers mois", parDefaut: false };
  const borne = borneEcrite(d.texte);
  const petite = /(?<= |^)petites?(?= |$)/.test(d.texte);
  const grosse = /(?<= |^)(?:grosses?|cheres?|elevees?)(?= |$)/.test(d.texte);
  // Un avoir diminue le total des achats ; il n'est jamais « la plus grosse facture » ni « la dernière » (C19-110).
  const estAvoir = (x: { inv: { kind: string } }) => x.inv.kind === "credit_note";
  const sansAvoirs = recente || grosse || petite || !!borne || moyenne;
  const lues = (await listInvoices(d.ctx, d.ids, p.period)).filter(
    (x) =>
      !(sansAvoirs && estAvoir(x)) &&
      (!demandes.size || demandes.has(x.supplierName)) &&
      (!borne || dansLaBorne(Money.of(x.inv.totalTtc).amount, borne)),
  );
  const avoirs = lues.filter(estAvoir).length;
  const montantDe = (x: (typeof lues)[number], cle: "totalHt" | "totalTtc") => signed(x.inv.kind, x.inv[cle]);
  if (grosse || petite)
    // Le HT est annoncé en premier : c'est lui qui classe (CA15-139).
    lues.sort((a, b) => Money.of(b.inv.totalHt).compare(Money.of(a.inv.totalHt)) * (petite ? -1 : 1));
  const une = lues[0];
  const decrire = (x: (typeof lues)[number]) =>
    `${x.supplierName}, le ${frDate(x.inv.invoiceDate)}, ${formatEUR(Money.of(x.inv.totalHt))} HT (${formatEUR(Money.of(x.inv.totalTtc))} TTC)`;
  const chez = demandes.size ? ` chez ${nomsDe({ fournisseurs: [...demandes], inconnu: null, mot: null })}` : "";
  const montant = borne ? ` ${borneDite(borne)} TTC` : "";
  return blocChiffres("achats", d, p, {
    titre: "Factures d'achat",
    texte: !une
      ? `Aucune facture d'achat${montant}${chez} sur cette période.`
      : moyenne
        ? `${formatEUR(
            Money.sum(lues.map((x) => Money.of(x.inv.totalHt)))
              .div(lues.length)
              .round(),
          )} HT par facture en moyenne${chez}, sur ${pluriel(lues.length, "facture")}.`
        : recente || grosse || petite
          ? `${recente ? "La plus récente" : petite ? "La plus petite" : "La plus grosse"} : ${decrire(une)}.`
          : `${pluriel(lues.length - avoirs, "facture")}${montant}${avoirs ? ` et ${pluriel(avoirs, "avoir")}` : ""}${chez}, pour ${formatEUR(Money.sum(lues.map((x) => montantDe(x, "totalHt"))))} HT${avoirs ? ", avoirs déduits" : ""}.`,
    chiffres: [],
    certitude: une ? "sure" : "absente",
    sources: ["Achats › factures"],
    ...(lues.length > 1
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Date", "HT", "TTC"],
            nombres: [2, 3],
            lignes: lues
              .slice(0, LIGNES_MAX)
              .map((x) => [
                estAvoir(x) ? `${x.supplierName} (avoir)` : x.supplierName,
                frDate(x.inv.invoiceDate),
                formatEUR(montantDe(x, "totalHt")),
                formatEUR(montantDe(x, "totalTtc")),
              ]),
            ...(lues.length > LIGNES_MAX ? { reste: `${lues.length - LIGNES_MAX} autres factures.` } : {}),
          },
        }
      : {}),
    liens: [
      ...(une && (recente || grosse || petite)
        ? [{ href: `/achats/factures/${une.inv.id}`, label: "Ouvrir cette facture" }]
        : []),
      lienPeriode(d, "/achats/factures", "Voir les factures", p),
    ],
  });
}

/** « Combien de TVA j'ai récupéré sur mes achats ? » : celle des factures enregistrées, avoirs retirés. */
export async function tvaAchats(d: Demande): Promise<Bloc> {
  const p = periodeDe(d, "achats");
  const lues = await listInvoices(d.ctx, d.ids, p.period);
  const total = Money.sum(lues.map((x) => signed(x.inv.kind, x.inv.totalVat)));
  return blocChiffres("achats", d, p, {
    titre: "TVA sur vos achats",
    texte: lues.length
      ? `${formatEUR(total)} de TVA sur ${pluriel(lues.length, "facture")} de fournisseurs.`
      : "Aucune facture d'achat sur cette période.",
    chiffres: [],
    certitude: lues.length ? "partielle" : "absente",
    sources: SOURCES,
    aSavoir: lues.length
      ? [
          "Ce n'est pas forcément la TVA que vous récupérez : certains achats n'y donnent pas droit, et le loyer ou l'énergie n'y sont pas toujours. La TVA à déclarer se lit dans Pennylane.",
        ]
      : [],
    liens: [lienPeriode(d, "/achats/factures", "Voir les factures", p)],
  });
}

/** « Liste mes fournisseurs » : les noms, sans les coordonnées. */
export async function fournisseurs(d: Demande): Promise<Bloc> {
  const xs = await listSuppliers(d.ctx);
  return blocChiffres("achats", d, null, {
    titre: "Vos fournisseurs",
    portee: null,
    texte: xs.length
      ? `${pluriel(xs.length, "fournisseur")} dans votre liste.`
      : "Aucun fournisseur n'est encore dans votre liste.",
    points: xs.slice(0, 20).map((s) => s.name),
    chiffres: [],
    certitude: "sure",
    sources: ["Fournisseurs"],
    aSavoir: xs.length > 20 ? [`${xs.length - 20} autres dans la page Fournisseurs.`] : [],
    liens: [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }],
  });
}

/** Sans heure limite connue, l'usage du métier, dit comme un usage (C15-539). */
const USAGE_COMMANDE =
  " En attendant, un usage courant : commandez le frais la veille avant l'heure limite du fournisseur, et l'épicerie et les boissons deux jours avant. Avant un week-end plein, faites livrer le vendredi matin.";

/** « Quel fournisseur livre le samedi ? », « minimum de commande », « délai de paiement » : les conditions de chaque fiche. */
export async function conditions(d: Demande): Promise<Bloc> {
  const quoi = conditionFournisseur(d.texte)!;
  const tous = await listSuppliers(d.ctx);
  const nomme =
    chezQui(d.texte) ??
    fournisseursDemandes(
      d.texte,
      tous.map((s) => s.name),
    )[0] ??
    null;
  const vises = nomme ? tous.filter((s) => s.name === nomme || correspond(s.name, nomme)) : tous;
  const liens = [{ href: "/fournisseurs", label: "Voir mes fournisseurs" }];
  if (nomme && !vises.length)
    return blocChiffres("achats", d, null, {
      titre: "Conditions d'un fournisseur",
      portee: null,
      texte: `Je ne trouve pas de fournisseur « ${nomme} » dans votre liste.`,
      chiffres: [],
      certitude: "absente",
      liens,
    });
  type F = (typeof tous)[number];
  const jours = (s: F) =>
    s.deliveryDays.length
      ? [...s.deliveryDays]
          .sort((a, b) => a - b)
          .map((j) => JOURS_FR[j - 1])
          .join(", ")
      : null;
  const lire: Record<typeof quoi, (s: F) => string | null> = {
    jours,
    minimum: (s) =>
      s.minOrderQuantity && s.minOrderUnit
        ? quantiteFr(s.minOrderQuantity, s.minOrderUnit)
        : s.minOrderHt
          ? `${formatEUR(Money.of(s.minOrderHt))} HT`
          : null,
    delai: (s) =>
      s.paymentTermsDays === null ? null : s.paymentTermsDays ? pluriel(s.paymentTermsDays, "jour") : "À la livraison",
    limite: (s) =>
      s.orderCutoff
        ? `Avant ${s.orderCutoff}${s.leadTimeDays ? `, ${pluriel(s.leadTimeDays, "jour")} avant la livraison` : ""}`
        : null,
  };
  // La période lue passe avant le texte : dans « et le samedi ? », le jour de la question d'avant y est encore écrit.
  const jour =
    quoi !== "jours"
      ? -1
      : d.periode?.nature === "jour"
        ? rangJour(d.periode.entiere.from)
        : JOURS_FR.findIndex((j) => new RegExp(`(?<= |^)${j}s?(?= |$)`).test(d.texte));
  const connus = vises
    .map((s) => ({ s, dit: lire[quoi](s) }))
    .filter((x) => x.dit !== null && (jour < 0 || x.s.deliveryDays.includes(jour + 1)));
  const manque = vises.filter((s) => lire[quoi](s) === null).length;
  const colonne = {
    jours: "Jours de livraison",
    minimum: "Minimum de commande",
    delai: "Délai de paiement",
    limite: "Heure limite",
  }[quoi];
  const seul = connus.length === 1 ? connus[0]! : null;
  return blocChiffres("achats", d, null, {
    titre: colonne,
    portee: null,
    texte: !tous.length
      ? "Aucun fournisseur n'est encore dans votre liste."
      : jour >= 0
        ? connus.length
          ? `${pluriel(connus.length, "fournisseur livre", "fournisseurs livrent")} le ${JOURS_FR[jour]} : ${connus
              .slice(0, 5)
              .map((x) => x.s.name)
              .join(", ")}${connus.length > 5 ? "…" : ""}.`
          : `Aucune fiche ne dit qu'un fournisseur livre le ${JOURS_FR[jour]}.`
        : seul
          ? `${seul.s.name} : ${minuscule(seul.dit!)}.`
          : connus.length
            ? `${pluriel(connus.length, "fournisseur")} avec cette information.`
            : `Cette information n'est écrite dans aucune fiche fournisseur.${quoi === "limite" ? USAGE_COMMANDE : ""}`,
    chiffres: [],
    certitude: connus.length ? (manque ? "partielle" : "sure") : "absente",
    sources: ["Fournisseurs › conditions de commande"],
    ...(connus.length > 1
      ? {
          tableau: {
            colonnes: ["Fournisseur", colonne],
            lignes: connus.slice(0, LIGNES_MAX).map((x) => [x.s.name, x.dit!]),
            ...(connus.length > LIGNES_MAX ? { reste: `${connus.length - LIGNES_MAX} autres fournisseurs.` } : {}),
          },
        }
      : {}),
    aSavoir: manque ? [`${pluriel(manque, "fiche")} sans cette information : complétez-la dans Fournisseurs.`] : [],
    liens,
  });
}

/** « Quels produits ont baissé ? » : le même calcul que les hausses, dans l'autre sens. */
export async function baisses(d: Demande): Promise<Bloc> {
  const { rows, control } = await organizationPriceRises(d.ctx, d.today);
  const xs = rows
    .filter((r) => r.measure.pct && r.measure.reference && r.measure.current && toDecimal(r.measure.pct).lt(0))
    .sort((a, b) => toDecimal(a.measure.pct!).comparedTo(toDecimal(b.measure.pct!)));
  const prix = (v: Parameters<typeof toDecimal>[0]) => formatEUR(Money.of(v));
  const baisse = (r: (typeof xs)[number]) => `−${nombreFr(toDecimal(r.measure.pct!).abs().toDecimalPlaces(1))} %`;
  return blocChiffres("hausses", d, null, {
    titre: "Baisses de prix fournisseurs",
    portee: null,
    texte: xs.length
      ? `${pluriel(xs.length, "produit")} en baisse sur ${control.riseWindowDays} jours. La plus forte : ${xs[0]!.item.name}, ${baisse(xs[0]!)}.`
      : `Aucune baisse de prix connue sur ${control.riseWindowDays} jours.`,
    chiffres: [],
    certitude: rows.some((r) => r.measure.pct) ? "sure" : "absente",
    sources: ["Factures, réceptions et tarifs de vos fournisseurs"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Produit", "Avant", "Maintenant", "Baisse"],
            nombres: [1, 2, 3],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((r) => [r.item.name, prix(r.measure.reference!.price), prix(r.measure.current!.price), baisse(r)]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres produits.` } : {}),
          },
        }
      : {}),
    aSavoir: ["Prix par unité de stock."],
    liens: [{ href: "/achats/prix", label: "Voir les prix" }],
  });
}

/** « Demain », « la semaine prochaine », « avant le 5 janvier » : les jours demandés, sinon ceux du préavis (C01-618). */
export function joursDeDlc(texte: string, today: string): { from: string; to: string } | null {
  const lu = lirePeriode(texte, today, true)?.entiere;
  if (!lu) return null;
  if (/(?<= |^)avant (?!hier)/.test(texte)) return { from: today, to: addDaysIso(lu.from, -1) };
  if (/(?<= |^)(?:d ici|jusqu)(?= |$)/.test(texte)) return { from: today, to: lu.to };
  return { from: lu.from, to: lu.to };
}

/** « Quels produits vont périmer ? » : les lots suivis dans Stocks › Dates limites. */
export async function datesLimites(d: Demande): Promise<Bloc> {
  const jours = joursDeDlc(d.texte, d.today);
  const sites = d.sites.slice(0, SITES_MAX);
  const lus = await Promise.all(sites.map(async (s) => ({ s, r: await listExpiryLots(d.ctx, s.id, d.today) })));
  const suivis = lus.reduce((n, x) => n + x.r.rows.length, 0);
  const xs = lus
    .flatMap(({ s, r }) =>
      r.rows
        .filter(
          (x) =>
            x.state === "perime" ||
            (jours
              ? x.state !== "ecoule_probable" &&
                ((x.lot.expiresOn >= jours.from && x.lot.expiresOn <= jours.to) || x.lot.expiresOn === d.today)
              : x.state === "bientot"),
        )
        .map((x) => ({ s, x })),
    )
    .sort((a, b) => a.x.lot.expiresOn.localeCompare(b.x.lot.expiresOn));
  const perimes = xs.filter(({ x }) => x.state === "perime").length;
  // « Et demain ? » : ce qui est à utiliser aujourd'hui passe avant, et n'est jamais tu.
  const ceJour =
    jours && jours.from > d.today
      ? xs.filter(({ x }) => x.state !== "perime" && x.lot.expiresOn === d.today).length
      : 0;
  const attendus = xs.length - perimes - ceJour;
  const quand = !jours
    ? ""
    : jours.from === jours.to
      ? `le ${frDate(jours.to)}`
      : `du ${frDate(jours.from)} au ${frDate(jours.to)}`;
  return blocChiffres("stock", d, null, {
    titre: "Dates limites",
    texte: !suivis
      ? "Aucune date limite n'est suivie dans le stock : je ne peux pas savoir ce qui va périmer."
      : jours && jours.to >= d.today
        ? [
            `${attendus ? `${pluriel(attendus, "produit arrive", "produits arrivent")} à ${attendus > 1 ? "leur" : "sa"} date limite` : "Aucun produit suivi n'arrive à sa date limite"} ${quand}.`,
            ...(ceJour ? [`${pluriel(ceJour, "produit")} à utiliser aujourd'hui au plus tard.`] : []),
            ...(perimes ? [`${pluriel(perimes, "produit est déjà périmé", "produits sont déjà périmés")}.`] : []),
          ].join(" ")
        : xs.length
          ? `${pluriel(xs.length, "produit")} à surveiller${perimes ? `, dont ${pluriel(perimes, "déjà périmé", "déjà périmés")}` : ""}.`
          : "Aucun produit suivi n'arrive à sa date limite.",
    chiffres: [],
    certitude: suivis ? "partielle" : "absente",
    sources: ["Stocks › dates limites"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Produit", "Date limite", "Reste estimé"],
            nombres: [2],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map(({ s, x }) => [
                sites.length > 1 ? `${s.name} : ${x.item.name}` : x.item.name,
                x.lot.expiresOn.split("-").reverse().join("/"),
                x.remaining ? quantiteFr(x.remaining, x.item.unit) : "Inconnu",
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres produits.` } : {}),
          },
        }
      : {}),
    aSavoir: suivis ? ["Seuls les produits dont la date a été notée sont suivis."] : [],
    liens: [lienSite(d, "/stocks/dates-limites", "Voir les dates limites")],
  });
}

/** « Mes prix sont-ils trop bas ? » : les fiches dont le prix de vente ne garde pas la marge visée. */
export async function prixCarte(d: Demande): Promise<Bloc> {
  const fiches = (await listRecipes(d.ctx)).filter((x) => x.recipe.course !== "preparation");
  const lus = fiches.flatMap(({ recipe: r, cost: c }) => {
    const juste = c.costPerPortion
      ? suggestedPrice(c.costPerPortion, r.targetMarginPct ?? DEFAULT_TARGET_MARGIN_PCT, r.vatRate)?.ttcRounded
      : null;
    return juste && r.sellingPriceTtc ? [{ nom: r.name, prix: Money.of(r.sellingPriceTtc), juste }] : [];
  });
  const bas = lus
    .filter((x) => x.prix.compare(x.juste) < 0)
    .sort((a, b) => b.juste.sub(b.prix).compare(a.juste.sub(a.prix)));
  const reste = fiches.length - lus.length;
  // « Quel est mon plat le plus cher ? » : le prix payé par le client.
  const sens = /(?<= |^)(plus|moins) chers?(?= |$)/.exec(d.texte)?.[1];
  if (sens) {
    const vendus = fiches
      .flatMap(({ recipe: r }) => (r.sellingPriceTtc ? [{ nom: r.name, prix: Money.of(r.sellingPriceTtc) }] : []))
      .sort((a, b) => (sens === "plus" ? b.prix.compare(a.prix) : a.prix.compare(b.prix)));
    return blocChiffres("plats", d, null, {
      titre: "Prix de la carte",
      portee: null,
      texte: vendus.length
        ? `Le ${sens} cher de la carte : ${vendus[0]!.nom}, ${formatEUR(vendus[0]!.prix)} TTC.`
        : "Aucune fiche technique ne porte de prix de vente.",
      chiffres: [],
      certitude: !vendus.length ? "absente" : vendus.length < fiches.length ? "partielle" : "sure",
      sources: ["Fiches techniques"],
      ...(vendus.length > 1
        ? {
            tableau: {
              colonnes: ["Plat", "Prix TTC"],
              nombres: [1],
              lignes: vendus.slice(0, LIGNES_MAX).map((x) => [x.nom, formatEUR(x.prix)]),
              ...(vendus.length > LIGNES_MAX ? { reste: `${vendus.length - LIGNES_MAX} autres plats.` } : {}),
            },
          }
        : {}),
      aSavoir:
        vendus.length < fiches.length
          ? [
              `${pluriel(fiches.length - vendus.length, "fiche")} sans prix de vente : non ${accord(fiches.length - vendus.length, "comptée")}.`,
            ]
          : [],
      liens: [lienPeriode(d, "/menus", "Voir la carte", null)],
    });
  }
  return blocChiffres("plats", d, null, {
    titre: "Prix de la carte",
    portee: null,
    texte: !lus.length
      ? "Je ne peux pas juger vos prix : il faut des fiches techniques avec un coût connu et un prix de vente."
      : bas.length
        ? `${pluriel(bas.length, "prix trop bas", "prix trop bas")} sur ${lus.length} pour garder la marge visée. Le plus loin : ${bas[0]!.nom}, ${formatEUR(bas[0]!.prix)} au lieu de ${formatEUR(bas[0]!.juste)} TTC.`
        : `Vos ${lus.length} prix vérifiés gardent tous la marge visée.`,
    chiffres: [],
    certitude: !lus.length ? "absente" : reste ? "partielle" : "sure",
    sources: ["Fiches techniques", "Derniers prix d'achat"],
    ...(bas.length
      ? {
          tableau: {
            colonnes: ["Plat", "Prix actuel TTC", "Prix pour la marge visée"],
            nombres: [1, 2],
            lignes: bas.slice(0, LIGNES_MAX).map((x) => [x.nom, formatEUR(x.prix), formatEUR(x.juste)]),
            ...(bas.length > LIGNES_MAX ? { reste: `${bas.length - LIGNES_MAX} autres plats.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Je compare à votre coût des marchandises, pas aux prix des restaurants voisins.",
      ...(reste ? [`${pluriel(reste, "fiche")} sans coût ou sans prix de vente : non vérifiées.`] : []),
    ],
    liens: [{ href: "/menus", label: "Voir les fiches" }],
  });
}

/** « Combien coûte ma recette de burger ? », « à combien le vendre » : le coût de la fiche, et le prix qui tient sa marge visée. */
export async function coutRecette(d: Demande): Promise<Bloc> {
  const fiches = (await listRecipes(d.ctx)).filter((x) => x.recipe.course !== "preparation");
  const mots = motsPropres(d.texte).filter(
    (w) =>
      !/^(?:recettes?|fiches?|techniques?|revient|couts?|prix|portions?|vendre|vends?|dois|faut|faire|chers?|cheres?|coute(?:nt)?|produire|preparer)$/.test(
        w,
      ),
  );
  const lus = mots.length ? fiches.filter((x) => mots.every((m) => correspond(x.recipe.name, m))) : fiches;
  if (/(?<= |^)(?:plus|moins) cher/.test(d.texte)) {
    const sens = /moins cher/.test(d.texte) ? 1 : -1;
    const c = (x: (typeof fiches)[number]) => x.cost.costPerPortion;
    lus.sort((a, b) => (c(a) && c(b) ? c(a)!.compare(c(b)!) * sens : c(a) ? -1 : c(b) ? 1 : 0));
  }
  const visee = (x: (typeof fiches)[number]) => x.recipe.targetMarginPct ?? DEFAULT_TARGET_MARGIN_PCT;
  const conseil = (x: (typeof fiches)[number]) =>
    x.cost.costPerPortion
      ? (suggestedPrice(x.cost.costPerPortion, visee(x), x.recipe.vatRate)?.ttcRounded ?? null)
      : null;
  const une = lus.length === 1 ? lus[0]! : null;
  const prix = une && conseil(une);
  return blocChiffres("plats", d, null, {
    titre: une ? `Coût : ${une.recipe.name}` : "Coût des plats",
    portee: null,
    texte: !lus.length
      ? mots.length
        ? `Je ne trouve pas de fiche technique « ${mots.join(" ")} ».`
        : "Vous n'avez pas encore de fiche technique."
      : une
        ? une.cost.costPerPortion
          ? `${une.recipe.name} : ${formatEUR(une.cost.costPerPortion.round())} de marchandises par portion.${prix ? ` Pour garder ${nombreFr(visee(une))} % de marge, il se vend au moins ${formatEUR(prix)} TTC.` : ""}`
          : `Le coût de « ${une.recipe.name} » n'est pas connu : il manque le prix d'un ingrédient.`
        : /(?<= |^)(?:plus|moins) cher/.test(d.texte) && lus[0]!.cost.costPerPortion
          ? `Le plat le ${/moins cher/.test(d.texte) ? "moins" : "plus"} cher à faire : ${lus[0]!.recipe.name}, ${formatEUR(lus[0]!.cost.costPerPortion.round())} de marchandises par portion.`
          : `${pluriel(lus.length, "fiche")}.`,
    chiffres: [],
    certitude: lus.some((x) => x.cost.costPerPortion) ? "sure" : "absente",
    sources: ["Fiches techniques", "Derniers prix d'achat"],
    ...(lus.length > 1
      ? {
          tableau: {
            colonnes: ["Plat", "Coût par portion", "Prix actuel TTC", "Prix pour la marge visée"],
            nombres: [1, 2, 3],
            lignes: lus
              .slice(0, LIGNES_MAX)
              .map((x) => [
                x.recipe.name,
                x.cost.costPerPortion ? formatEUR(x.cost.costPerPortion.round()) : "Inconnu",
                x.recipe.sellingPriceTtc ? formatEUR(Money.of(x.recipe.sellingPriceTtc)) : "—",
                conseil(x) ? formatEUR(conseil(x)!) : "—",
              ]),
            ...(lus.length > LIGNES_MAX ? { reste: `${lus.length - LIGNES_MAX} autres fiches.` } : {}),
          },
        }
      : {}),
    points:
      une?.recipe.sellingPriceTtc && prix
        ? [
            `Votre prix actuel : ${formatEUR(Money.of(une.recipe.sellingPriceTtc))} TTC${Money.of(une.recipe.sellingPriceTtc).compare(prix) < 0 ? ", en dessous." : "."}`,
          ]
        : [],
    aSavoir: ["Marchandises seulement : ni les salaires, ni le loyer."],
    liens: [
      une
        ? { href: `/menus/${une.recipe.id}`, label: "Ouvrir la fiche" }
        : { href: "/menus", label: "Voir les fiches" },
    ],
  });
}

/**
 * « Quels plats sont sans gluten ? » : ce que les fiches déclarent, et ce qui reste à vérifier. Aucune réponse n'affirme qu'un
 * plat est « sans » : une fiche incomplète ou une trace en cuisine rendrait la réponse dangereuse.
 */
function avecAllergene(
  d: Demande,
  vise: (typeof ALLERGENS)[number],
  dishes: Awaited<ReturnType<typeof allergenMatrix>>["dishes"],
): Bloc {
  const etat = (x: (typeof dishes)[number]) =>
    x.contains.includes(vise.code)
      ? "En contient"
      : x.traces.includes(vise.code)
        ? "Traces possibles"
        : x.undeclared.length
          ? "À vérifier : fiche incomplète"
          : "Non déclaré";
  const rang = ["Non déclaré", "À vérifier : fiche incomplète", "Traces possibles", "En contient"];
  const lignes = dishes
    .map((x) => ({ nom: x.name, etat: etat(x) }))
    .sort((a, b) => rang.indexOf(a.etat) - rang.indexOf(b.etat) || a.nom.localeCompare(b.nom));
  const combien = (i: number) => lignes.filter((l) => l.etat === rang[i]).length;
  const n = combien(0);
  // « Quels plats éviter ? », « quels plats contiennent du lait ? » : ceux qui en contiennent d'abord.
  const eviter = /(?<= |^)(?:evit\w*|contien\w*)(?= |$)/.test(d.texte);
  if (eviter) lignes.reverse();
  return blocChiffres("allergenes", d, null, {
    titre: `Allergène : ${vise.label}`,
    texte: eviter
      ? `${pluriel(combien(3), "plat")} sur ${lignes.length} dont la fiche déclare « ${vise.label} ». Attention aussi aux autres : ${combien(2)} avec des traces possibles, ${combien(1)} à vérifier.`
      : `${pluriel(n, "plat")} sur ${lignes.length} dont la fiche complète ne déclare pas « ${vise.label} ». Vérifiez en cuisine avant de répondre à un client allergique.`,
    chiffres: [],
    certitude: "partielle",
    sources: ["Fiches techniques › allergènes"],
    tableau: {
      colonnes: ["Plat", vise.label],
      lignes: lignes.slice(0, 40).map((l) => [l.nom, l.etat]),
      ...(lignes.length > 40 ? { reste: `${lignes.length - 40} autres plats.` } : {}),
    },
    aSavoir: ["« Non déclaré » ne veut pas dire « sans » : un contact en cuisine reste possible."],
    liens: [lienSite(d, "/haccp/allergenes", "Voir les allergènes")],
  });
}

/** « Quels allergènes dans la blanquette ? » : jamais « sans allergène » tant qu'un ingrédient n'est pas vérifié. */
export async function allergenes(d: Demande): Promise<Bloc> {
  const { dishes } = await allergenMatrix(d.ctx);
  const mots = motsPropres(d.texte).filter((w) => !/^(?:allerg|contien|evit|intoler|propos|serv|mang|convien)/.test(w));
  const plats = mots.length ? dishes.filter((x) => mots.some((m) => correspond(x.name, m))) : [];
  const nom = (c: string) => ALLERGENS.find((a) => a.code === c)?.label ?? c;
  const vise = ALLERGENS.find(
    (a) =>
      normaliser(a.label)
        .split(" ")
        .some((m) => m.length > 3 && m !== "fruits" && correspond(d.texte, m)) ||
      (a.code === "lait" && /lactose/.test(d.texte)) ||
      (a.code === "arachides" && /cacahuete/.test(d.texte)) ||
      (a.code === "crustaces" && /crevette/.test(d.texte)) ||
      (a.code === "fruits_coque" &&
        /(?<= |^)(?:noix|noisettes?|amandes?|pistaches?|fruits a coque)(?= |$)/.test(d.texte)),
  );
  if (vise && dishes.length) return avecAllergene(d, vise, dishes);
  // « Quels plats n'ont pas leurs allergènes renseignés ? » cherchait un plat « renseignés » (C01-476).
  if (
    dishes.length &&
    !plats.length &&
    /(?<= |^)(?:renseign\w*|declare\w*|incomplet\w*|manqu\w*)(?= |$)/.test(d.texte)
  ) {
    const xs = dishes.filter((x) => x.undeclared.length);
    return blocChiffres("allergenes", d, null, {
      titre: "Allergènes à vérifier",
      texte: xs.length
        ? `${pluriel(xs.length, "plat")} sur ${dishes.length} avec des ingrédients dont les allergènes ne sont pas vérifiés.`
        : `Les ingrédients de vos ${dishes.length} plats sont tous vérifiés.`,
      chiffres: [],
      certitude: "sure",
      sources: ["Fiches techniques › allergènes"],
      ...(xs.length
        ? {
            tableau: {
              colonnes: ["Plat", "À vérifier"],
              lignes: xs.slice(0, LIGNES_MAX).map((x) => [x.name, pluriel(x.undeclared.length, "ingrédient")]),
              ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres plats.` } : {}),
            },
          }
        : {}),
      aSavoir: xs.length
        ? ["Ne dites jamais « sans allergène » à un client tant qu'un ingrédient reste à vérifier."]
        : [],
      liens: [lienSite(d, "/haccp/allergenes", "Voir les allergènes")],
    });
  }
  const lus = plats.length ? plats : mots.length && dishes.length ? [] : dishes;
  return blocChiffres("allergenes", d, null, {
    texte: !lus.length
      ? mots.length && dishes.length
        ? `Je ne trouve pas « ${mots.join(" ")} » dans les plats de votre carte.`
        : "Aucun plat de votre carte n'a de fiche technique : je ne peux pas vous dire lequel convient. Vérifiez chaque ingrédient avec la cuisine avant de servir."
      : lus.length === 1
        ? `${lus[0]!.name} : ${lus[0]!.contains.length ? lus[0]!.contains.map(nom).join(", ") : "aucun allergène déclaré"}.${lus[0]!.undeclared.length ? " Liste incomplète : des ingrédients ne sont pas vérifiés." : ""}`
        : `${pluriel(lus.length, "plat")} dans votre carte.`,
    chiffres: [],
    certitude: !lus.length ? "absente" : lus.some((x) => x.undeclared.length) ? "partielle" : "sure",
    sources: ["Fiches techniques › allergènes"],
    ...(lus.length
      ? {
          tableau: {
            colonnes: ["Plat", "Contient", "Traces", "À vérifier"],
            lignes: lus
              .slice(0, LIGNES_MAX)
              .map((x) => [
                x.name,
                x.contains.map(nom).join(", ") || "—",
                x.traces.map(nom).join(", ") || "—",
                x.undeclared.length ? pluriel(x.undeclared.length, "ingrédient") : "Non",
              ]),
            ...(lus.length > LIGNES_MAX ? { reste: `${lus.length - LIGNES_MAX} autres plats.` } : {}),
          },
        }
      : {}),
    aSavoir: lus.some((x) => x.undeclared.length)
      ? ["Ne dites jamais « sans allergène » à un client tant qu'un ingrédient reste à vérifier."]
      : [],
    liens: [lienSite(d, "/haccp/allergenes", "Voir les allergènes")],
  });
}

/** « Combien je vais acheter de tomates ? » : les achats ne se prévoient pas, ceux déjà facturés situent. */
const pasDePrevision = (d: Demande) =>
  /(?<= |^)(?:vais|va|allons) acheter(?= |$)/i.test(d.ecrit) ? "Je ne prévois pas vos achats. Pour situer : " : "";

/** Les mêmes achats sur la période d'avant, annoncée ; rien si elle n'a pas de facture non plus. */
async function achatsDAvant(d: Demande, p: PeriodeLue, f: Filtre): Promise<Bloc | null> {
  const avant = periodeDAvant(d, p, "Aucune facture d'achat");
  const b = avant ? await achatsFiltres({ ...d, periode: avant.periode }, f) : null;
  return avant && b && b.certitude !== "absente"
    ? { ...b, repond: avant.repond, texte: `${avant.phrase} ${b.texte}` }
    : null;
}

const BOISSONS = /^(?:boissons?|vins?|bieres?|alcools?|spiritueux|sodas?|softs?|jus|sirops?|cafes?)$/;
const NOURRITURE =
  /^(?:nourriture|alimentaires?|alimentation|viandes?|poissons?|legumes?|fruits?|fromages?|epicerie|cremerie|boulangerie|pains?|volailles?|surgeles?)$/;
const familleDeCharge = (mot: string) => (BOISSONS.test(mot) ? "beverage" : NOURRITURE.test(mot) ? "food" : null);
const estTouteLaFamille = (mot: string) => /^(?:boissons?|nourriture|alimentaires?|alimentation)$/.test(mot);

/** « Mes achats de viande ont augmenté ? » : sans période d'avant, la réponse dit qu'elle ne peut pas comparer. */
const SENS_DEMANDE =
  /(?<= |^)(?:augment|baiss|mont|diminu|hausse|grimp|recul)\w*(?= |$)|(?<= |^)(?:plus|moins) en(?= |$)/;

export async function achatsFiltres(d: Demande, f: Filtre): Promise<Bloc> {
  if (f.inconnu) return fournisseurInconnu("achats", d, f.inconnu);
  const p = periodeDe(d, "achats");
  const c = references(d, p);
  const chez = f.fournisseurs.length ? nomsDe(f) : null;
  const dit = [f.mot ? `« ${f.mot} »` : null, chez ? `chez ${chez}` : null].filter(Boolean).join(" ");
  const lire = async (period: Period) => {
    const tout = await purchaseLinesOf(d.ctx, d.ids, period);
    return {
      tout,
      lignes: tout.filter(
        (l) =>
          (!f.fournisseurs.length || f.fournisseurs.includes(l.supplier)) &&
          (!f.mot ||
            ligneCorrespond({ nom: l.label, famille: l.family, categorie: l.category }, f.mot) ||
            correspond(l.item, f.mot)),
      ),
    };
  };
  type Ligne = Awaited<ReturnType<typeof lire>>["tout"][number];
  const somme = (xs: readonly Ligne[]) => Money.sum(xs.map((l) => signed(l.kind, l.lineHt)));
  const [ici, avant] = await Promise.all([lire(p.period), lire(c.avant)]);
  const figure = (xs: readonly Ligne[], period: Period) =>
    chiffre({
      key: "ialtair.achats_filtres",
      label: `Achats HT ${dit}`,
      value: xs.length ? somme(xs).toFixed() : null,
      unit: "EUR",
      formula: `Somme des lignes HT des factures d'achat ${dit} datées de la période, avoirs déduits`,
      sources: SOURCES,
      period,
      isDemo: d.isDemo,
      reliability: "high",
    });
  const total = figure(ici.lignes, p.period),
    prec = figure(avant.lignes, c.avant);
  const base = { titre: `Achats ${dit}`, liens: [lienPeriode(d, "/achats/factures", "Voir les factures", p)] };
  const famille = f.mot !== null && estFamille(f.mot);
  // Sans facture détaillée, les charges du mois connaissent souvent le total de la famille (CA15-30).
  const poste = !chez && f.mot ? familleDeCharge(f.mot) : null;
  const enCharges =
    !ici.tout.length && poste && hasPermission(d.ctx, "finance.view")
      ? (await getOperatingResult(d.ctx, d.ids, p.period)).chargesByCategory.filter((x) => x.category === poste)
      : [];
  if (enCharges.length)
    return blocChiffres("achats", d, p, {
      ...base,
      texte: `${formatEUR(Money.sum(enCharges.map((x) => Money.of(x.amountHt))))} HT ${poste === "beverage" ? "d'achats de boissons" : "d'achats alimentaires"} dans vos charges. Aucune facture détaillée dans ALTAIR sur cette période${estTouteLaFamille(f.mot!) ? "" : ` : je ne peux pas isoler ${dit}`}.`,
      chiffres: [],
      certitude: "partielle",
      sources: ["Charges saisies — module ALTAIR Finance"],
      liens: [lienPeriode(d, "/finance/charges", "Voir les charges", p)],
    });
  // Les premiers jours du mois, aucune facture n'est encore arrivée : le mois d'avant répond (C19-499).
  const plusTot = ici.tout.length ? null : await achatsDAvant(d, p, f);
  if (plusTot) return plusTot;
  if (!ici.lignes.length)
    return blocChiffres("achats", d, p, {
      ...base,
      texte: ici.tout.length ? `Aucun achat ${dit} sur cette période.` : "Aucune facture d'achat sur cette période.",
      points: ici.tout.length ? [`Tous achats confondus : ${formatEUR(somme(ici.tout))} HT.`] : [],
      chiffres: [],
      certitude: ici.tout.length && !f.mot ? "sure" : ici.tout.length ? "partielle" : "absente",
      sources: SOURCES,
      aSavoir:
        f.mot && ici.tout.length ? [`J'ai cherché « ${f.mot} » dans le nom et la famille des produits facturés.`] : [],
    });
  const parNom = new Map<string, Ligne[]>();
  for (const l of ici.lignes) {
    const nom = l.item ?? l.label;
    parNom.set(nom, [...(parNom.get(nom) ?? []), l]);
  }
  const rangs = [...parNom]
    .map(([nom, xs]) => ({ nom, xs, ht: somme(xs) }))
    .sort((a, b) => b.ht.compare(a.ht) || a.nom.localeCompare(b.nom, "fr"));
  const pieces = (avoir: boolean) =>
    new Set(ici.lignes.filter((l) => (l.kind === "credit_note") === avoir).map((l) => l.invoiceId)).size;
  const [factures, avoirs] = [pieces(false), pieces(true)];
  const e = evolution(total, prec, minuscule(c.avantDit));
  const quantite = (xs: readonly Ligne[]) =>
    new Set(xs.map((l) => l.unit)).size === 1
      ? quantiteFr(
          xs.reduce((n, l) => (l.kind === "credit_note" ? n.minus(l.quantity) : n.plus(l.quantity)), toDecimal("0")),
          xs[0]!.unit,
        )
      : "—";
  const part = somme(ici.tout);
  const vendeurs = [...new Set(ici.lignes.map((l) => l.supplier))];
  return blocChiffres("achats", d, p, {
    ...base,
    texte: `${pasDePrevision(d)}${valeur(total)} HT ${f.mot ? `d'achats ${dit}` : `d'achats chez ${chez}`}, en ${pluriel(factures, "facture")}${avoirs ? ` et ${pluriel(avoirs, "avoir")}` : ""}.`,
    points: [
      // « Qui est mon fournisseur de viande ? » : son nom est la réponse.
      ...(!f.fournisseurs.length && vendeurs.length <= 5 ? [`Chez ${vendeurs.join(", ")}.`] : []),
      ...(part.amount.gt(0)
        ? [
            `C'est ${nombreFr(toDecimal(total.value!).div(part.amount).times(100).toDecimalPlaces(1))} % de vos achats HT de la période (${formatEUR(part)}).`,
          ]
        : []),
      ...(e
        ? [`Achats ${e}.`]
        : (d.contre || SENS_DEMANDE.test(d.ecrit)) && !avant.lignes.length
          ? [`Rien à comparer : aucun achat ${dit} n'est facturé (${periodeTexte(c.avant)}).`]
          : []),
    ],
    chiffres: [{ figure: total, avant: prec, avantDit: c.avantDit, baisseBonne: true }],
    certitude: f.mot ? "partielle" : "sure",
    tableau: {
      colonnes: ["Produit", "Quantité", "Achats HT"],
      nombres: [1, 2],
      lignes: rangs.slice(0, LIGNES_MAX).map((r) => [r.nom, quantite(r.xs), formatEUR(r.ht)]),
      ...(rangs.length > LIGNES_MAX ? { reste: `${rangs.length - LIGNES_MAX} autres produits.` } : {}),
    },
    aSavoir: f.mot
      ? [
          famille
            ? `J'ai reconnu les produits « ${f.mot} » à leur nom et à leur famille : la liste ci-dessus montre ce qui est compté.`
            : `Compté : les lignes de facture dont le produit contient « ${f.mot} ».`,
        ]
      : [],
  });
}

/** Noms des produits achetés, pour reprendre un nom mal écrit. */
export const nomsDuCatalogue = async (d: Demande): Promise<string[]> =>
  (
    await db
      .select({ name: schema.purchaseItems.name })
      .from(schema.purchaseItems)
      .where(
        and(eq(schema.purchaseItems.organizationId, d.ctx.organizationId), isNull(schema.purchaseItems.archivedAt)),
      )
  ).map((x) => x.name);

const ETATS = { rupture: "En rupture", sous_minimum: "Sous le minimum" } as Partial<Record<string, string>>;

/** « Il me reste du beurre ? » : la quantité de ce produit, ou l'aveu qu'il n'est pas suivi. `null` si aucun produit n'est nommé. */
export async function stockDuProduit(d: Demande): Promise<Bloc | null> {
  const mot = stockDemande(d.texte);
  if (!mot) return null;
  const lus = d.sites.slice(0, SITES_MAX);
  const tous = (
    await Promise.all(
      lus.map(async (s) =>
        (await stockLevels(d.ctx, s.id, { asOf: d.today }))
          .filter((r) => ligneCorrespond({ nom: r.item.name, famille: r.item.family, categorie: r.item.category }, mot))
          .map((r) => ({ s, r })),
      ),
    )
  ).flat();
  const base = {
    titre: `Stock : ${mot}`,
    chiffres: [],
    sources: ["Stocks › inventaires validés, réceptions et pertes"],
  };
  if (!tous.length) {
    const proche = avecNomsProches(d, mot, await nomsDuCatalogue(d));
    if (proche) return stockDuProduit(proche);
  }
  const connus = tous.filter(({ r }) => r.levelQuantity !== null);
  const nomme = ({ s, r }: (typeof tous)[number]) => (lus.length > 1 ? `${s.name} : ${r.item.name}` : r.item.name);
  if (!connus.length)
    return blocChiffres("stock", d, null, {
      ...base,
      texte: tous.length
        ? `« ${mot} » est dans votre catalogue, mais je ne connais pas son stock : il n'a jamais été compté dans un inventaire validé.`
        : `Je ne trouve pas « ${mot} » dans vos produits suivis en stock.`,
      certitude: "absente",
      liens: [
        lienSite(d, "/stocks", "Voir le stock"),
        ...(tous.length ? [lienSite(d, "/stocks/inventaires", "Faire un inventaire")] : []),
      ],
    });
  const rangs = [...connus].sort(
    (a, b) => Number(!!ETATS[b.r.status]) - Number(!!ETATS[a.r.status]) || nomme(a).localeCompare(nomme(b), "fr"),
  );
  const dit = ({ r }: (typeof tous)[number]) => quantiteFr(r.levelQuantity!, r.item.unit);
  const seul = rangs.length === 1 ? rangs[0]! : null;
  const bas = rangs.filter(({ r }) => ETATS[r.status]).length;
  // « Ça vaut combien ? » : la valeur de ce produit, et non celle de tout le stock (CA15-185).
  const estimes = connus.filter(({ r }) => r.value);
  const valeur = !/(?<= |^)(?:vaut|valent|valeur|argent|euros?|montant)(?= |$)/.test(d.texte)
    ? ""
    : estimes.length
      ? ` Valeur estimée : ${formatEUR(Money.sum(estimes.map(({ r }) => r.value!)).round())} HT${estimes.length < connus.length ? `, sans ${pluriel(connus.length - estimes.length, "produit")} dont le prix manque` : ""}.`
      : " Donnée manquante pour sa valeur : son prix d'achat n'est pas connu.";
  return blocChiffres("stock", d, null, {
    ...base,
    texte: `${/(?<= |^)(?:combien de (?:jours|temps)|jusqu a quand|tenir|durer)(?= |$)/.test(d.texte) ? "Je ne calcule pas combien de temps ce stock va durer : ALTAIR connaît ce qui reste, pas ce que vous utilisez chaque jour. " : ""}${quantiteACommander(d.texte) ? "Je ne calcule pas la quantité à commander : elle dépend de vos ventes à venir. " : ""}${
      seul
        ? `${nomme(seul)} : il reste environ ${dit(seul)}.${valeur}${ETATS[seul.r.status] ? ` ${ETATS[seul.r.status]}.` : ""}`
        : `${pluriel(rangs.length, "produit trouvé", "produits trouvés")} pour « ${mot} »${bas ? `, dont ${bas} à recommander` : ""}.${valeur}`
    }`,
    certitude: "partielle",
    tableau: {
      colonnes: ["Produit", "Reste", "Minimum", "État"],
      nombres: [1, 2],
      lignes: rangs
        .slice(0, LIGNES_MAX)
        .map((x) => [
          nomme(x),
          dit(x),
          x.r.minStock ? nombreFr(x.r.minStock) : "—",
          ETATS[x.r.status] ?? (x.r.minStock ? "Au-dessus du minimum" : "Pas de minimum fixé"),
        ]),
      ...(rangs.length > LIGNES_MAX ? { reste: `${rangs.length - LIGNES_MAX} autres produits.` } : {}),
    },
    aSavoir: [
      "Quantités estimées depuis le dernier inventaire : un comptage reste plus sûr.",
      ...(d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : []),
    ],
    liens: [
      seul
        ? { href: `/stocks/produits/${seul.r.item.id}`, label: `Fiche ${seul.r.item.name}` }
        : lienSite(d, "/stocks", "Voir le stock"),
    ],
  });
}
