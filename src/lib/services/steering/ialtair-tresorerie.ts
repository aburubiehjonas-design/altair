import { Money, formatEUR, type Figure, toDecimal } from "@/lib/finance";
import { hasPermission } from "@/lib/auth/permissions";
import { dureeSansVente } from "@/lib/ialtair/autonomie";
import { accord, pluriel } from "@/lib/format/pluriel";
import { monthOf, addDaysIso } from "@/lib/reports/period";
import { lirePeriode, type PeriodeLue, periodeTexte } from "@/lib/ialtair/periode";
import { fournisseursDemandes, chezQui } from "@/lib/ialtair/filtres";
import { type Bloc, valeur, avertissements, chiffre } from "@/lib/ialtair/reponse";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { profitability } from "@/lib/services/finance/forecast";
import { payables, payableTotals, unreadPayables } from "@/lib/services/finance/payables";
import { bankMoves, lastStatement } from "@/lib/services/finance/bank-periode";
import { parisDate } from "@/lib/team/clock";
import { CASH_HORIZONS, cashPosition } from "@/lib/services/finance/cash-position";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import {
  type Demande,
  blocChiffres,
  LIGNES_MAX,
  lienSite,
  avecSite,
  moisFini,
  absent,
  type Reponseur,
  avecNomsProches,
} from "@/lib/services/steering/ialtair-commun";
import { normaliser } from "@/lib/ialtair/texte";
import { frDate } from "@/lib/services/steering/ialtair-finance-commun";

/* ───────── Banque et factures ───────── */

/** « Virements reçus hier », « prélèvements du mois » : les opérations de la banque, et non le solde. */
export const MOUVEMENTS =
  /(?<= |^)(?:virements?|prelevements?|versements?|mouvements?|operations?|entrees?|sorties?|argent sorti|(?:recu|entre|arrive) (?:\w+ ){0,3}(?:en banque|sur (?:le|mon) compte))(?= |$)/;
/** « Prélèvements de l'URSSAF » : les opérations dont le libellé le dit. */
const ORGANISMES = [
  { question: /(?<= |^)urssaf(?= |$)/, libelle: /urssaf/i, dit: "à l'URSSAF" },
  { question: /(?<= |^)impots?(?= |$)/, libelle: /dgfip|imp[oô]t|\bsie\b/i, dit: "aux impôts" },
];
/** « Remises de carte de novembre » : ce que la banque a versé pour les cartes, et non les remises faites aux clients. */
const REMISES_CARTE = /(?<= |^)remises? cartes?(?= |$)/;
const A_CLASSER = /(?<= |^)(?:a classer|(?:non|pas(?: encore)?) classees?|sans categorie)(?= |$)/;
/** « Le dernier virement reçu » : cette opération, et non le total du mois. */
const DERNIERE = /(?<= |^)derni(?:er|ere) (?:virement|prelevement|versement|mouvement|operation|remise)(?= |$)/;
const LIENS_BANQUE = {
  pennylane: { href: "/banque/mouvements?voir=toutes", label: "Voir les opérations" },
  releves: { href: "/banque/operations", label: "Voir les opérations" },
};
const SOURCES_BANQUE = {
  pennylane: "Opérations bancaires lues dans Pennylane",
  releves: "Banque › opérations des relevés importés",
};

const lireMouvements = (d: Demande, period: { from: string; to: string }) =>
  Promise.all(d.sites.map(async (s) => ({ s, t: await bankMoves(d.ctx, s.id, period) })));
type Lus = Awaited<ReturnType<typeof lireMouvements>>;
const aPlat = (lus: Lus) =>
  lus.flatMap(({ s, t }) => t.moves.map((r) => ({ s, r, montant: Money.of(r.amount), source: t.source })));

const tableauMouvements = (d: Demande, lignes: ReturnType<typeof aPlat>) =>
  lignes.length
    ? {
        tableau: {
          colonnes: ["Date", "Montant", "Libellé", ...(d.sites.length > 1 ? ["Établissement"] : [])],
          nombres: [1],
          lignes: lignes
            .slice(0, LIGNES_MAX)
            .map(({ s, r, montant }) => [
              frDate(r.date),
              formatEUR(montant),
              r.label,
              ...(d.sites.length > 1 ? [s.name] : []),
            ]),
          ...(lignes.length > LIGNES_MAX ? { reste: `${lignes.length - LIGNES_MAX} autres opérations.` } : {}),
        },
      }
    : {};
const origine = (d: Demande, lus: Lus) => {
  const sources = [...new Set(lus.filter(({ t }) => t.moves.length).map(({ t }) => t.source))];
  return {
    sources: (sources.length ? sources : [lus[0]!.t.source]).map((x) => SOURCES_BANQUE[x]),
    liens: (sources.length ? sources : [lus[0]!.t.source]).map((x) =>
      lienSite(d, LIENS_BANQUE[x].href, LIENS_BANQUE[x].label),
    ),
  };
};

/** « Quelles opérations sont à classer ? » : celles que ni vous, ni une règle, ni Pennylane n'ont classées. */
async function operationsAClasser(d: Demande): Promise<Bloc> {
  const lus = await lireMouvements(d, d.periode?.period ?? { from: "2000-01-01", to: d.today });
  // Pennylane se classe tout seul au fil des lectures : la page Trésorerie n'en montre que les 90 derniers jours.
  const depuis = d.periode ? "" : addDaysIso(d.today, -90);
  const lignes = aPlat(lus)
    .filter((x) => x.r.category === null && (x.source === "releves" || x.r.date >= depuis))
    .sort((a, b) => b.r.date.localeCompare(a.r.date));
  const connues = lus.some(({ t }) => t.moves.length);
  return blocChiffres("tresorerie", d, d.periode, {
    titre: "Opérations à classer",
    texte: lignes.length
      ? `${pluriel(lignes.length, "opération")} à classer : ${formatEUR(Money.sum(lignes.filter((x) => !x.montant.isNegative()).map((x) => x.montant)))} reçus et ${formatEUR(Money.sum(lignes.filter((x) => x.montant.isNegative()).map((x) => x.montant)).negate())} sortis.`
      : connues
        ? "Toutes les opérations connues sont classées."
        : "Aucune opération bancaire n'est connue.",
    chiffres: [],
    certitude: connues ? "sure" : "absente",
    ...tableauMouvements(d, lignes),
    aSavoir: lignes.length
      ? [
          "Une règle classe toutes les opérations qui portent le même mot : Finance › Trésorerie › Comptes et règles, « Règles de classement ».",
        ]
      : [],
    ...origine(d, lus),
    ...(lignes.some((x) => x.source === "releves")
      ? { liens: [lienSite(d, "/banque/operations?c=a_classer", "Classer ces opérations")] }
      : {}),
  });
}

/** « Quel est le dernier relevé importé ? » */
export const DERNIER_RELEVE =
  /(?<= |^)derniers? (?:releves?|imports?)(?: de compte)?(?: bancaires?| de (?:la |ma )?banque)?(?: importes?| recus?| charges?)?$/;
async function dernierReleve(d: Demande): Promise<Bloc> {
  const lus = await Promise.all(d.sites.map(async (s) => ({ s, r: await lastStatement(d.ctx, s.id) })));
  const connus = lus.filter((x) => x.r);
  const jours = (r: NonNullable<(typeof lus)[number]["r"]>) =>
    r.from && r.to ? `, opérations du ${frDate(r.from)} au ${frDate(r.to)}` : "";
  return blocChiffres("tresorerie", d, null, {
    titre: "Dernier relevé importé",
    texte: connus.length
      ? connus
          .map(({ s, r }) =>
            avecSite(d, s.name, `${r!.account}, importé le ${frDate(parisDate(r!.at))}${jours(r!)} (${r!.fileName}).`),
          )
          .join(" ")
      : "Aucun relevé bancaire n'a été importé.",
    chiffres: [],
    certitude: connus.length ? "sure" : "absente",
    sources: ["Banque › relevés importés"],
    aSavoir: [
      "Quand Pennylane est relié, les opérations arrivent toutes seules : importer un relevé n'est qu'un secours.",
    ],
    liens: [lienSite(d, "/banque/import", "Importer un relevé")],
  });
}

async function mouvements(d: Demande): Promise<Bloc> {
  // La dernière opération peut dater d'avant ce mois : elle se cherche sur un an.
  const derniere = DERNIERE.test(d.texte);
  const lue = d.periode ?? lirePeriode(derniere ? "365 derniers jours" : "ce mois", d.today)!;
  const p = derniere && !d.periode ? { ...lue, period: { ...lue.period, to: d.today } } : lue;
  const organisme = ORGANISMES.find((x) => x.question.test(d.texte));
  const lus = await lireMouvements(d, p.period);
  const toutes = aPlat(lus);
  const cartes = REMISES_CARTE.test(d.texte);
  const operations = organisme
    ? toutes.filter((x) => organisme.libelle.test(x.r.label))
    : cartes
      ? toutes.filter((x) => x.r.category === "ventes_cb" && !x.montant.isNegative())
      : toutes;
  const n = operations.length;
  const recu = Money.sum(operations.filter((x) => !x.montant.isNegative()).map((x) => x.montant)),
    sorti = Money.sum(operations.filter((x) => x.montant.isNegative()).map((x) => x.montant)).negate();
  // Le sens demandé seulement ; sans précision, les deux.
  const entrant =
      !cartes &&
      !(organisme && !/(?<= |^)(?:recus?|rembourses?|remboursements?)(?= |$)/.test(d.texte)) &&
      /(?<= |^)(?:recus?|entrants?|entrees?|encaisses?|entre|arrives?|versements?|rembourses?|remboursements?)(?= |$)/.test(
        d.texte,
      ),
    sortant =
      !entrant && (!!organisme || /(?<= |^)(?:sortants?|sortie?s?|partie?s?|emis|prelevements?)(?= |$)/.test(d.texte));
  const lignes = operations
    .filter(({ montant }) => (entrant ? !montant.isNegative() : sortant ? montant.isNegative() : true))
    .sort((a, b) => b.r.date.localeCompare(a.r.date));
  // « Quel est le plus gros virement reçu ? » : cette opération, et les plus grosses d'abord.
  const taille = (m: Money) => (m.isNegative() ? m.negate() : m);
  const grosse = /(?<= |^)plus (?:gros|grosse|grand|grande)s?(?= |$)/.test(d.texte) && lignes.length > 0;
  if (grosse) lignes.sort((a, b) => taille(b.montant).compare(taille(a.montant)));
  const seule = derniere ? lignes[0] : undefined;
  const enTete = grosse
    ? `La plus grosse opération : ${formatEUR(taille(lignes[0]!.montant))}, le ${frDate(lignes[0]!.r.date)} (${lignes[0]!.r.label}). `
    : "";
  // Un virement entre deux comptes de la maison sort de l'un et entre sur l'autre.
  const internes = lignes.filter((x) => x.r.category === "virement_interne");
  const dernier = toutes
    .map((x) => x.r.date)
    .sort()
    .at(-1);
  const etrangeres = lus.reduce((k, x) => k + x.t.foreign, 0);
  return blocChiffres("tresorerie", d, p, {
    titre: organisme
      ? `Versé ${organisme.dit}`
      : cartes
        ? "Remises de carte en banque"
        : entrant
          ? "Argent reçu en banque"
          : sortant
            ? "Argent sorti de la banque"
            : "Mouvements bancaires",
    texte: !toutes.length
      ? "Aucune opération bancaire n'est connue sur cette période."
      : seule
        ? `${formatEUR(taille(seule.montant))} ${seule.montant.isNegative() ? "sortis" : "reçus"} le ${frDate(seule.r.date)} (${seule.r.label}).`
        : organisme && !lignes.length
          ? `Aucune opération bancaire ${entrant ? "reçue" : "versée"} ${organisme.dit} n'est connue sur cette période.`
          : cartes
            ? lignes.length
              ? `${enTete}${formatEUR(recu)} de remises de carte, en ${pluriel(lignes.length, "opération")}.`
              : "Aucune remise de carte n'est reconnue en banque sur cette période."
            : entrant
              ? `${enTete}${formatEUR(recu)} reçus en banque.`
              : organisme
                ? `${enTete}${formatEUR(sorti)} versés ${organisme.dit}, en ${pluriel(lignes.length, "opération")}.`
                : sortant
                  ? `${enTete}${formatEUR(sorti)} sortis de la banque.`
                  : `${enTete}${formatEUR(recu)} reçus et ${formatEUR(sorti)} sortis de la banque.`,
    chiffres: [],
    certitude: n ? "partielle" : "absente",
    ...tableauMouvements(d, lignes),
    aSavoir: [
      organisme
        ? "Je compte les opérations dont le libellé cite cet organisme."
        : cartes
          ? "Je compte les opérations classées « Encaissements carte », commission de la banque déjà retirée si elle la prend sur la remise."
          : "Toutes les opérations sont comptées : remises de carte, espèces déposées, virements et prélèvements.",
      ...(internes.length
        ? [
            `Dont ${pluriel(internes.length, "virement")} entre vos comptes, pour ${formatEUR(Money.sum(internes.map((x) => taille(x.montant))))}.`,
          ]
        : []),
      ...(etrangeres
        ? [`${pluriel(etrangeres, "opération")} en devise étrangère, non ${accord(etrangeres, "comptée")}.`]
        : []),
      ...(dernier && dernier < p.period.to
        ? [`Dernière opération connue sur la période : le ${frDate(dernier)}.`]
        : []),
    ],
    ...origine(d, lus),
  });
}

/** « Combien de temps je peux tenir sans vendre ? » (C19-174). */
const TENIR =
  /(?<= |^)tenir (?:\w+ ){0,4}(?:avec|sans) (?:\w+ ){0,3}(?:argent|tresorerie|vendre|ventes?|rentrees?|recettes?|clients?)(?= |$)/;

/** « Assez pour tenir 2 mois ? », « assez d'argent pour les 6 prochaines semaines ? », sans payer quelque chose de précis. */
const prevuPour = (texte: string) =>
  /(?<= |^)(?:tenir|assez)(?= )/.test(texte) &&
  !TENIR.test(texte) &&
  !/(?<= |^)(?:payer|verser|regler|couvrir|acheter|investir|financer|salaires?|payes?|paies?|loyers?|tva|factures?)(?= |$)/.test(
    texte,
  );

/** Solde ÷ charges d'un mois hors marchandises (moyenne des 3 derniers mois entiers), établissement par établissement. */
async function autonomie(d: Demande, soldes: readonly { id: string; nom: string; solde: string }[]) {
  const mois = [1, 2, 3].reduce<PeriodeLue["period"][]>(
    (xs) => [monthOf(addDaysIso(xs[0]?.from ?? `${d.today.slice(0, 7)}-01`, -1)), ...xs],
    [],
  );
  return Promise.all(
    soldes.map(async (s) => {
      const rs = await Promise.all(mois.map((m) => getOperatingResult(d.ctx, [s.id], m)));
      const parMois = rs.map((r) =>
        r.chargesHt.value === null || r.payrollChargesHt.value === null
          ? null
          : Money.of(r.chargesHt.value).sub(Money.of(r.costOfGoods.value ?? "0")),
      );
      return dureeSansVente(s.nom, s.solde, parMois);
    }),
  );
}

/** « Combien d'argent va sortir la semaine prochaine ? » : ce que la page Trésorerie prévoit de payer, jour par jour. */
export const SORTIES_PREVUES =
  /(?<= |^)(?:(?:argent|sous) (?:\w+ ){0,3}(?:sort|sorte|sortir|partir|sortira|partira)|(?:sorties?|depenses?) (?:d argent |de tresorerie |bancaires? )?(?:prevues?|a venir)|sorties? d argent|prochaines? sorties?|(?:sort|sortir|sortira|partir) (?:d argent|de la banque|du compte))(?= |$)/;
/** « Qu'est-ce qui va rentrer en banque ? » : les encaissements prévus par la même page. */
export const RENTREES_PREVUES =
  /(?<= |^)(?:(?:argent|sous) (?:\w+ ){0,3}(?:rentrer|rentrera)|(?:rentrees?|entrees?|encaissements?) (?:d argent |de tresorerie |bancaires? )?(?:prevue?s?|a venir)|(?:va|vont) rentrer (?:d argent|en banque|sur (?:le|mon) compte)|rentrera (?:en banque|sur (?:le|mon) compte))(?= |$)/;

async function rentreesPrevues(d: Demande): Promise<Bloc | null> {
  if (d.periode && d.periode.entiere.to < d.today) return null;
  const bornes = d.periode?.entiere ?? { from: d.today, to: addDaysIso(d.today, 29) };
  const from = bornes.from < d.today ? d.today : bornes.from;
  const horizon = CASH_HORIZONS.find((h) => addDaysIso(d.today, h - 1) >= bornes.to);
  const portee = `${periodeTexte({ from, to: bornes.to })} · ${d.sites.length > 1 ? "tous les établissements" : d.sites[0]!.name}`;
  const liens = [lienSite(d, "/banque/previsions", "Voir la prévision")];
  if (!horizon)
    return blocChiffres("tresorerie", d, null, {
      titre: "Rentrées d'argent prévues",
      texte: `Je ne prévois pas les rentrées au-delà de 90 jours : pas de chiffre pour le ${frDate(bornes.to)}.`,
      chiffres: [],
      certitude: "absente",
      liens,
    });
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const dedans = (x: { date: string; amount: string }) =>
    x.date >= from && x.date <= bornes.to && Money.of(x.amount).amount.gt(0);
  const ventesDe = lus
    .map(({ s, t }) => ({ s, montant: Money.sum(t.salesFlows.filter(dedans).map((x) => Money.of(x.amount))) }))
    .filter((x) => x.montant.amount.gt(0));
  const autres = lus
    .flatMap(({ s, t }) => t.due.filter((x) => !x.overdue && dedans(x)).map((x) => ({ s, x })))
    .sort((a, b) => a.x.date.localeCompare(b.x.date));
  const total = Money.sum([...ventesDe.map((x) => x.montant), ...autres.map(({ x }) => Money.of(x.amount))]);
  const muets = lus.filter(({ s, t }) => t.salesFlows.length === 0 && !autres.some((x) => x.s.id === s.id));
  return blocChiffres("tresorerie", d, null, {
    titre: "Rentrées d'argent prévues",
    portee,
    texte: total.isZero()
      ? "Je ne connais aucune rentrée d'argent à venir sur ces jours."
      : `Environ ${formatEUR(total)} à recevoir${!ventesDe.length ? "" : autres.length ? `, dont ${formatEUR(Money.sum(ventesDe.map((x) => x.montant)))} de ventes estimées` : ", en encaissements de ventes estimés"}.${muets.length ? ` Sans ${muets.map(({ s }) => s.name).join(", ")} : je ne connais pas ses rentrées à venir.` : ""}`,
    chiffres: [],
    certitude: total.isZero() ? "absente" : "partielle",
    sources: ["Banque › prévisions"],
    ...(total.isZero()
      ? {}
      : {
          tableau: {
            colonnes: ["Date", "Rentrée", "Montant"],
            nombres: [2],
            lignes: [
              ...ventesDe.map(({ s, montant }) => [
                "Chaque jour",
                avecSite(d, s.name, "Encaissements de ventes estimés"),
                formatEUR(montant),
              ]),
              ...autres
                .slice(0, LIGNES_MAX)
                .map(({ s, x }) => [frDate(x.date), avecSite(d, s.name, x.label), formatEUR(Money.of(x.amount))]),
            ],
          },
        }),
    aSavoir: [
      "C'est une prévision : la moyenne de vos encaissements récents, les factures de vos clients à leur échéance et les mouvements prévus.",
      ...new Set(muets.map(({ s, t }) => avecSite(d, s.name, t.salesNote))),
    ],
    liens,
  });
}
async function sortiesPrevues(d: Demande): Promise<Bloc | null> {
  // Une période passée se lit dans les mouvements de la banque.
  // « Ce qui sortira en janvier » : le mois à venir, et non le dernier passé.
  const lue = /(?<= |^)sortira(?= |$)/.test(d.texte) ? (lirePeriode(d.texte, d.today, true) ?? d.periode) : d.periode;
  if (lue && lue.entiere.to < d.today) return null;
  const bornes = lue?.entiere ?? { from: d.today, to: addDaysIso(d.today, 29) };
  const from = bornes.from < d.today ? d.today : bornes.from;
  const horizon = CASH_HORIZONS.find((h) => addDaysIso(d.today, h - 1) >= bornes.to);
  if (!horizon)
    return blocChiffres("tresorerie", d, null, {
      titre: "Sorties d'argent prévues",
      texte: `Je ne prévois pas les sorties au-delà de 90 jours : pas de chiffre pour le ${frDate(bornes.to)}.`,
      chiffres: [],
      certitude: "absente",
      liens: [lienSite(d, "/banque/previsions", "Voir la prévision")],
    });
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const sorties = lus.flatMap(({ s, t }) =>
    t.due.filter((x) => Money.of(x.amount).isNegative()).map((x) => ({ s, x, montant: Money.of(x.amount).negate() })),
  );
  const dedans = sorties
    .filter(({ x }) => !x.overdue && x.date >= from && x.date <= bornes.to)
    .sort((a, b) => a.x.date.localeCompare(b.x.date) || b.montant.compare(a.montant));
  const plusGrosse = [...dedans].sort((a, b) => b.montant.compare(a.montant))[0]!;
  const retard = sorties.filter(({ x }) => x.overdue);
  const manques = [...new Set(lus.flatMap(({ t }) => t.missingOutflows))];
  return blocChiffres("tresorerie", d, null, {
    titre: "Sorties d'argent prévues",
    portee: `${periodeTexte({ from, to: bornes.to })} · ${d.sites.length > 1 ? "tous les établissements" : d.sites[0]!.name}`,
    texte: dedans.length
      ? `Environ ${formatEUR(Money.sum(dedans.map((x) => x.montant)))} à sortir, en ${pluriel(dedans.length, "paiement")}.${dedans.length > 1 ? ` Le plus gros : ${plusGrosse.x.label}, ${formatEUR(plusGrosse.montant)}.` : ""}`
      : "Je ne connais aucun paiement à venir sur ces jours.",
    points: retard.length
      ? [
          `En plus, ${formatEUR(Money.sum(retard.map((x) => x.montant)))} déjà en retard, en ${pluriel(retard.length, "facture")}.`,
        ]
      : [],
    chiffres: [],
    certitude: dedans.length ? "partielle" : "absente",
    sources: ["Banque › prévisions"],
    ...(dedans.length
      ? {
          tableau: {
            colonnes: ["Date", "Paiement", "Montant"],
            nombres: [2],
            lignes: dedans
              .slice(0, LIGNES_MAX)
              .map(({ s, x, montant }) => [frDate(x.date), avecSite(d, s.name, x.label), formatEUR(montant)]),
            ...(dedans.length > LIGNES_MAX ? { reste: `${dedans.length - LIGNES_MAX} autres paiements.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "C'est une prévision : factures fournisseurs à leur échéance, mouvements prévus, TVA estimée et sorties habituelles.",
      ...(manques.length ? [`Sans montant connu, donc non compté : ${manques.join(", ")}.`] : []),
    ],
    liens: [lienSite(d, "/banque/previsions", "Voir la prévision")],
  });
}

/** Rien si le dernier mois fini n'a pas de salaires connus : le solde seul est alors donné. */
const APRES_LES_SALAIRES =
  /(?<= |^)(?:reste|restera|resterait|restait)(?= ).*(?<= )(?:apres|une fois|moins)(?= ).*(?<= )(?:salaires?|payes?|paies?|equipe)(?= |$)/;

async function salairesFaceAuSolde(d: Demande, ids: string[], solde: Figure): Promise<string> {
  const p = moisFini(d);
  const { result } = await profitability(d.ctx, ids, p.period, {});
  const f = result.payrollChargesHt;
  if (absent(f) || absent(solde) || !toDecimal(f.value!).gt(0)) return "";
  const couvre = Money.of(solde.value!).compare(Money.of(f.value!)) >= 0;
  // « Combien il me reste sur le compte après les salaires ? » : la soustraction demandée (C15-963).
  if (APRES_LES_SALAIRES.test(d.texte)) {
    const reste = Money.of(solde.value!).sub(Money.of(f.value!));
    return `Il resterait environ ${formatEUR(reste)} après un mois de salaires et cotisations comme ${p.dit} (${valeur(f)}). `;
  }
  return `${couvre ? "Oui, le solde du jour suffit" : "Non, le solde du jour ne suffit pas"} pour un mois de salaires et cotisations comme ${p.dit} (${valeur(f)}). `;
}

const APRES_LES_FACTURES = /(?<= |^)apres toutes mes factures(?= |$)/;
/** « Combien il me reste si je paie toutes mes factures ? » : le solde moins le total de la page À payer (C19-400). */
async function facturesFaceAuSolde(d: Demande, ids: string[], solde: Figure) {
  const [liste, manques] = await Promise.all([payables(d.ctx, ids, d.today), unreadPayables(d.ctx, ids)]);
  const t = payableTotals(liste);
  const n = liste.filter((x) => x.decision === "pay" && !x.onItsWay).length;
  const aSavoir = [
    ...manques,
    ...(t.heldCount
      ? [`${pluriel(t.heldCount, "facture")} en attente (${formatEUR(t.held)} TTC) : non comptées dans ce total.`]
      : []),
  ];
  const texte = n
    ? `Il resterait ${formatEUR(Money.of(solde.value!).sub(t.total))} après avoir payé ${formatEUR(t.total)} TTC pour ${pluriel(n, "facture")}. `
    : manques.length
      ? "Je ne peux pas compter toutes vos factures : certaines n'ont pas été lues en entier. "
      : "Pennylane ne me donne aucune facture à payer : le solde reste le même. ";
  return { texte, aSavoir };
}

/** « Combien d'argent est sorti ce mois-ci ? » : ce qui est déjà parti, et non ce qui reste à payer (C15-946). */
function dejaSorti(d: Demande) {
  return (
    /(?<= |^)(?:est|sont|a) (?:deja )?(?:sortie?s?|partie?s?)(?= |$)/.test(normaliser(`${d.ecrit} ${d.texte}`)) &&
    !!d.periode &&
    d.periode.entiere.from <= d.today
  );
}

/** Jusqu'où regarder : la durée ou la date dites, sinon la prévision de la page. */
function jusquOu(d: Demande) {
  // « Dans 30 jours » est la prévision de la page elle-même : un jour plus loin, la réponse la contredisait (C19-163).
  // « Assez pour tenir 2 mois ? » : une durée sans « dans » dit aussi jusqu'où regarder (C19-355).
  const duree = /(?<= |^)(?:tenir|assez) (?:\w+ ){0,4}?(\d{1,2} (?:jours?|semaines?|mois))(?= |$)/.exec(d.texte)?.[1];
  const dite = (duree ? lirePeriode(`dans ${duree}`, d.today) : null) ?? d.periode;
  const demandee = dite && dite.entiere.to > d.today ? dite.entiere.to : null;
  const rond = CASH_HORIZONS.find((h) => demandee === addDaysIso(d.today, h));
  const visee = rond ? null : demandee;
  // « Quand serai-je à découvert ? » sans date : aussi loin que la prévision le sait, et non 30 jours seulement (C19-332).
  const quandSousZero = !demandee && /^quand .*(?<= )decouvert(?= |$)/.test(d.texte);
  const horizon =
    rond ?? (quandSousZero ? 90 : (CASH_HORIZONS.find((h) => !visee || addDaysIso(d.today, h - 1) >= visee) ?? 90));
  return { demandee, rond, visee, horizon };
}

type Compte = { s: { id: string; name: string }; t: Awaited<ReturnType<typeof cashPosition>> };

/** Ce qu'il resterait après une dépense, ou le premier jour à découvert ; vide si la question n'en parle pas. */
function decisionDite(
  texte: string,
  { connus, fin, horizon, manquants }: { connus: Compte[]; fin: Figure; horizon: number; manquants: number },
) {
  // « Est-ce que je peux me verser 3 000 € ? » : ce qu'il resterait, sans décider à sa place (CA15-36).
  const retire =
    /(?<= |^)(?:(?:me |nous )(?:verser?|prendre|payer|sortir|retirer)|achet\w*|depenser?|investir|mettre|financer) (?:\w+ ){0,6}?(\d{3,7})(?= |$)/.exec(
      texte,
    )?.[1];
  const reste = retire && fin.value !== null ? Money.of(fin.value).sub(Money.of(retire)) : null;
  // « Quand serai-je à découvert ? » : le premier jour prévu sous zéro.
  const decouvert = /(?<= |^)decouvert(?= |$)/.test(texte)
    ? connus.map((x) => ({ s: x.s, jour: x.t.series.find((j) => Money.of(j.balance).isNegative())?.date ?? null }))
    : [];
  const sousZero = decouvert.filter((x) => x.jour);
  return reste
    ? `Je ne peux pas décider pour vous. Avec ${formatEUR(Money.of(retire!))} de moins, il resterait environ ${formatEUR(reste)} dans ${horizon} jours. `
    : decouvert.length
      ? sousZero.length
        ? `${sousZero.map((x) => `${x.s.name} passerait sous zéro le ${frDate(x.jour!)}`).join(", ")}. `
        : `Aucun découvert prévu dans les ${horizon} jours${manquants ? ", sur les comptes connus" : ""}. `
      : "";
}

/** « Assez pour tenir 2 mois ? » : le premier jour prévu sous zéro d'ici là, ou aucun (C19-355). */
function suffitDit(connus: Compte[], jusqua: string | null, tropLoin: boolean) {
  if (!jusqua) return tropLoin ? "Je ne peux pas le dire : ma prévision s'arrête à 90 jours. " : "";
  const manque = connus.flatMap((x) => {
    const jour = x.t.series.find((j) => j.date <= jusqua && Money.of(j.balance).isNegative())?.date;
    return jour ? [`${x.s.name} passerait sous zéro le ${frDate(jour)}`] : [];
  });
  return manque.length
    ? `Non, d'après la prévision : ${manque.join(", ")}. `
    : `Oui, d'après la prévision : aucun compte connu ne passe sous zéro d'ici le ${frDate(jusqua)}. `;
}

/** Le solde face aux charges, aux salaires et aux factures, selon la question. */
async function faceAuSolde(d: Demande, connus: Compte[], solde: Figure) {
  const tenir =
    TENIR.test(d.texte) && hasPermission(d.ctx, "finance.view")
      ? await autonomie(
          d,
          connus.map((x) => ({ id: x.s.id, nom: x.s.name, solde: x.t.figures.balance.value! })),
        )
      : [];
  // « Assez pour payer les salaires ? » : le solde face aux salaires du dernier mois fini.
  const paie =
    (APRES_LES_SALAIRES.test(d.texte) ||
      /(?<= |^)(?:assez|payer|verser|regler|couvr\w*)(?= ).*(?<= )(?:salaires?|payes?|paies?|equipe)(?= |$)/.test(
        d.texte,
      )) &&
    hasPermission(d.ctx, "finance.view")
      ? await salairesFaceAuSolde(
          d,
          connus.map((x) => x.s.id),
          solde,
        )
      : "";
  const factures =
    APRES_LES_FACTURES.test(d.texte) && !absent(solde) && hasPermission(d.ctx, "finance.view")
      ? await facturesFaceAuSolde(
          d,
          connus.map((x) => x.s.id),
          solde,
        )
      : null;
  return { tenir, paie, factures };
}

/** « Combien j'avais en banque le 1er décembre ? » : la réponse commence par dire que ce n'est pas ce jour-là (C15-906). */
function dUnJourPasse(d: Demande) {
  return (
    !!d.periode &&
    d.periode.entiere.to < d.today &&
    !/(?<= |^)(?:compte rendu|point|bilan|resume|journee|semaine a ete|assez|payer|regler|verser)(?= |$)/.test(d.texte)
  );
}

export const tresorerie: Reponseur = async (d) => {
  if (DERNIER_RELEVE.test(d.texte)) return dernierReleve(d);
  if (/(?<= |^)operations?(?= |$)/.test(d.texte) && A_CLASSER.test(d.texte)) return operationsAClasser(d);
  if (RENTREES_PREVUES.test(d.texte)) {
    const b = await rentreesPrevues(d);
    if (b) return b;
  }
  if (dejaSorti(d)) return mouvements(d);
  if (SORTIES_PREVUES.test(d.texte)) {
    const b = await sortiesPrevues(d);
    if (b) return b;
  }
  if (MOUVEMENTS.test(d.texte) && !(d.periode && d.periode.entiere.from > d.today)) return mouvements(d);
  // La position de la page Trésorerie : Pennylane d'abord, relevés importés en secours.
  // « À la fin du mois » : le solde prévu ce jour-là, en plus de la prévision de la page.
  const { demandee, rond, visee, horizon } = jusquOu(d);
  const lus = await Promise.all(
    d.sites.map(async (s) => ({ s, t: await cashPosition(d.ctx, s.id, d.today, horizon) })),
  );
  const connus = lus.filter(({ t }) => t.figures.balance.value !== null);
  if (!connus.length)
    return blocChiffres("tresorerie", d, null, {
      texte: lus.some(({ t }) => t.connected)
        ? "Pennylane est relié, mais il ne me donne aucun solde bancaire."
        : "Aucun compte bancaire n'est relié : je ne connais pas votre solde.",
      chiffres: [],
      certitude: "absente",
      aSavoir: avertissements(lus.map(({ t }) => t.figures.balance)),
      liens: [{ href: "/banque", label: "Relier la banque" }],
    });
  const seul = connus.length === 1 ? connus[0]! : null;
  const somme = (cle: "balance" | "end", label: string) =>
    seul
      ? seul.t.figures[cle]
      : chiffre({
          key: `ialtair.${cle}`,
          label,
          value: Money.sum(connus.map((x) => Money.of(x.t.figures[cle].value ?? "0"))).toFixed(),
          unit: "EUR",
          formula: "Somme des comptes de chaque établissement",
          sources: connus[0]!.t.figures[cle].sources,
          period: connus[0]!.t.figures[cle].period,
          status: cle === "end" ? "forecast" : "real_unvalidated",
          isDemo: d.isDemo,
          warnings: connus.flatMap((x) => x.t.figures[cle].warnings.map((w) => `${x.s.name} : ${w}`)),
        });
  const solde = somme("balance", "Solde bancaire"),
    fin = somme("end", `Solde prévu dans ${horizon} jours`);
  const ceJour = connus.map((x) => x.t.series.find((j) => j.date === visee)?.balance ?? null);
  const prevu = visee && ceJour.every((b) => b !== null) ? Money.sum(ceJour.map((b) => Money.of(b!))) : null;
  const alertes = connus.filter((x) => x.t.breach);
  const manquants = d.sites.length - connus.length;
  const decision = decisionDite(d.texte, { connus, fin, horizon, manquants });
  const suffit = !prevuPour(d.texte) ? "" : suffitDit(connus, rond || prevu ? demandee : null, !!visee && !prevu);
  const { tenir, paie, factures } = await faceAuSolde(d, connus, solde);
  const passe = !paie && !decision && dUnJourPasse(d);
  return blocChiffres("tresorerie", d, null, {
    texte: `${passe ? "Je ne garde pas les soldes passés : voici celui d'aujourd'hui. " : ""}${factures?.texte ?? ""}${paie}${decision}${suffit}${tenir.length ? `${tenir.join(" ")} ` : ""}${valeur(solde)} en banque. ${prevu ? `Solde prévu le ${frDate(visee!)} : ${formatEUR(prevu)}.` : `Solde prévu dans ${horizon} jours : ${valeur(fin)}.`}`,
    points: alertes.map(
      (x) =>
        `${x.s.name} passerait sous son seuil d'alerte (${formatEUR(Money.of(x.t.threshold))}) le ${frDate(x.t.breach!.date)}.`,
    ),
    chiffres: [{ figure: solde }, { figure: fin }],
    ...(manquants || passe || factures?.aSavoir.length ? { certitude: "partielle" as const } : {}),
    aSavoir: [
      ...(factures?.aSavoir ?? []),
      ...(/(?<= |^)(?:salaires?|payes?|paies?)(?= |$)/.test(d.texte)
        ? [
            "Le solde prévu compte vos sorties habituelles, dont les salaires quand la banque ou vos charges les montrent.",
          ]
        : []),
      ...(tenir.length
        ? [
            "Durée estimée : charges HT moyennes des 3 derniers mois entiers, sans compter les factures déjà en attente.",
          ]
        : []),
      ...(manquants ? [`${pluriel(manquants, "établissement")} sans solde bancaire connu.`] : []),
      ...(visee && !prevu
        ? [`Je ne prévois pas le solde au-delà de 90 jours : pas de chiffre pour le ${frDate(visee)}.`]
        : []),
      ...solde.warnings.slice(0, 2),
      "La prévision compte les factures à payer et à encaisser, les mouvements prévus, la TVA estimée, les ventes attendues et les sorties habituelles.",
      ...fin.warnings.slice(0, 2),
    ],
    liens: [lienSite(d, "/banque/previsions", "Voir la prévision"), lienSite(d, "/banque", "Voir la banque")],
  });
};

/** Noms de la liste des fournisseurs, pour reprendre un nom mal écrit ; rien sans le droit de la lire. */
const fournisseursConnus = async (d: Demande) =>
  hasPermission(d.ctx, "purchases.view")
    ? (await listSuppliers(d.ctx, { includeArchived: true })).map((x) => x.name)
    : [];

const BORNES = { retard: "En retard", semaine: "Sous 7 jours", plus_tard: "Plus tard", sans_echeance: "Sans échéance" };

/** « du 21 au 27 décembre 2026 », « le lundi 28 décembre 2026 », « en décembre 2026 », « en 2026 ». */
function quandDit(p: PeriodeLue["period"]): string {
  const dit = periodeTexte(p);
  return dit.startsWith("du ") ? dit : p.from === p.to ? `le ${dit}` : `en ${dit.replace("année ", "")}`;
}

export const aPayer: Reponseur = async (d) => {
  // « Combien je dois à Metro ? » : les factures de ce fournisseur seulement. Pennylane peut l'écrire autrement que nos fiches.
  const toutes = await payables(d.ctx, d.ids, d.today);
  const nommes = [...new Set(toutes.flatMap((x) => (x.supplier ? [x.supplier] : [])))];
  const chez = [...new Set([...fournisseursDemandes(d.ecrit, nommes), ...fournisseursDemandes(d.texte, nommes)])];
  const inconnu = chez.length ? null : (chezQui(d.ecrit) ?? chezQui(d.texte));
  const proche = inconnu ? avecNomsProches(d, inconnu, [...nommes, ...(await fournisseursConnus(d))]) : null;
  if (proche) return aPayer(proche);
  const liste = chez.length ? toutes.filter((x) => x.supplier && chez.includes(x.supplier)) : inconnu ? [] : toutes;
  const t = payableTotals(liste);
  const manques = chez.length || inconnu ? [] : await unreadPayables(d.ctx, d.ids);
  // Des factures sans aucun montant, et rien d'autre à payer : la phrase le dit, « aucune facture » serait faux (C19-372).
  const sansMontant = manques.find((x) => x.includes("sans montant lu"));
  const horizon: PeriodeLue["period"] = { from: d.today, to: d.today };
  const f = (key: string, label: string, m: Money, formula: string) =>
    chiffre({
      key: `ialtair.a_payer_${key}`,
      label,
      value: m.toFixed(),
      unit: "EUR",
      formula,
      sources: ["Factures fournisseurs lues dans Pennylane"],
      period: horizon,
      isDemo: d.isDemo,
      reliability: "high",
    });
  const aRegler = liste
    .filter((x) => x.decision === "pay" && !x.onItsWay)
    .sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  // « Cette semaine », « ce mois-ci » : ce qui tombe dans la période, retards à part, en plus du total.
  const quand = d.periode && d.periode.entiere.to >= d.today ? d.periode : null;
  const dedans = quand
    ? aRegler.filter(
        (x) => x.dueDate && x.dueDate >= d.today && x.dueDate <= quand.entiere.to && x.dueDate >= quand.entiere.from,
      )
    : [];
  // La réponse demandée d'abord : « la semaine prochaine » donnait le même total que « cette semaine » (C19-359).
  const lePeriode = quand ? quandDit(quand.entiere) : "";
  const echues =
    quand && aRegler.length
      ? dedans.length
        ? `À échéance ${lePeriode} : ${formatEUR(Money.sum(dedans.map((x) => x.remainingTtc)))} TTC en ${pluriel(dedans.length, "facture")}, hors retards. En tout, `
        : `Aucune facture n'arrive à échéance ${lePeriode}, hors retards. En tout, `
      : "";
  return blocChiffres("a_payer", d, null, {
    titre: chez.length ? `Factures à payer : ${chez.join(" et ")}` : "Factures à payer",
    certitude: !liste.length ? "absente" : manques.length ? "partielle" : "sure",
    texte: aRegler.length
      ? `${echues}${formatEUR(t.total)} TTC à payer en ${pluriel(aRegler.length, "facture")}${t.lateCount ? `, dont ${formatEUR(t.late)} en retard` : ", aucune en retard"}.`
      : inconnu
        ? `Aucune facture à payer au nom de « ${inconnu} » n'est connue.`
        : sansMontant
          ? `Je ne peux pas donner de total : ${sansMontant.split(" : ")[0]!}.`
          : "Pennylane ne me donne aucune facture à payer.",
    chiffres: aRegler.length
      ? [
          { figure: f("total", "Total à payer TTC", t.total, "Somme des restes à payer TTC des factures à régler") },
          { figure: f("retard", "En retard", t.late, "Factures dont l'échéance est passée") },
          { figure: f("semaine", "À payer sous 7 jours", t.week, "Factures dont l'échéance tombe dans les 7 jours") },
        ]
      : [],
    ...(aRegler.length
      ? {
          tableau: {
            colonnes: ["Fournisseur", "Échéance", "Reste TTC", "État"],
            nombres: [2],
            lignes: aRegler
              .slice(0, LIGNES_MAX)
              .map((x) => [
                x.supplier ?? "Fournisseur inconnu",
                x.dueDate ? frDate(x.dueDate) : "Non précisée",
                formatEUR(x.remainingTtc),
                BORNES[x.bucket],
              ]),
            ...(aRegler.length > LIGNES_MAX ? { reste: `${aRegler.length - LIGNES_MAX} autres factures.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(aRegler.length ? manques : manques.filter((x) => x !== sansMontant)),
      ...(t.heldCount
        ? [`${pluriel(t.heldCount, "facture mise", "factures mises")} de côté : ${formatEUR(t.held)}, non comptés.`]
        : []),
      ...(liste.length || sansMontant
        ? []
        : ["Les factures à payer viennent de Pennylane : vérifiez qu'il est relié."]),
      "Je ne paie rien : le règlement se fait depuis votre banque ou Pennylane.",
    ],
    liens: [lienSite(d, "/finance/a-payer", "Voir les factures à payer")],
  });
};
