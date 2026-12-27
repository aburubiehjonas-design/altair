/**
 * Analyse de la clientèle (v0.110) : fidélisation, fréquence, non-venues, habitués à faire revenir, meilleurs clients,
 * calculés automatiquement sur les réservations rattachées aux fiches, croisés avec les ventes importées
 * (part des couverts identifiés, valeur estimée) quand la personne a le droit de voir la finance.
 */
import { and, between, eq, gte, inArray, isNull, isNotNull, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { assertPermission, type AccessContext, canReadResult } from "@/lib/auth/permissions";
import { Money, type Figure } from "@/lib/finance";
import {
  averageDaysFigure,
  countFigure,
  eurFigure,
  missingFigure,
  percentFigure,
  type FigureOpts,
} from "@/lib/reports/closing";
import {
  ANALYSIS_DAYS,
  analyzeClients,
  shiftDay,
  type ClientAnalysis,
  type CustomerStats,
} from "@/lib/customers/analytics";
import { INACTIVE_DAYS } from "@/lib/marketing/rules";
import { awaitedForGroup } from "@/lib/services/marketing/lead-clients";
import { stampVisits } from "@/lib/services/reservations/visits";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";

const lastDayOf = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
/** Habitués à faire revenir montrés à l'écran ; leur nombre exact est rendu à part. */
export const AT_RISK_SHOWN = 50;
const RESA = "Réservations rattachées aux fiches clients — ALTAIR Réservations";
const SALES = "Ventes importées (CSV) — module ALTAIR Ventes ; Cashpad reste la caisse officielle";

type Visite = Awaited<ReturnType<typeof visites>>[number];
type Note = (formula: string, extra?: Partial<FigureOpts>) => FigureOpts;
type Periode = { from: string; to: string };
const r = schema.reservations,
  c = schema.customers;

/** Réservations rattachées à une fiche, jusqu'à aujourd'hui. */
const visites = (org: string, ids: string[], today: string, dbx: DB) =>
  dbx
    .select({
      customerId: r.customerId,
      establishmentId: r.establishmentId,
      day: r.day,
      status: r.status,
      covers: r.covers,
    })
    .from(r)
    .innerJoin(c, eq(c.id, r.customerId))
    .where(
      and(
        eq(r.organizationId, org),
        inArray(r.establishmentId, ids),
        isNotNull(r.customerId),
        isNull(c.anonymizedAt),
        lte(r.day, today),
      ),
    );

const chiffres = (a: ClientAnalysis, o: Note): Record<string, Figure> => ({
  active: countFigure(
    "clients.active",
    "Clients venus sur 12 mois",
    a.activeClients,
    o("clients distincts avec au moins une réservation honorée (arrivée ou terminée) sur 365 jours"),
  ),
  new: countFigure(
    "clients.new",
    "Nouveaux clients",
    a.newClients,
    o("clients dont la première visite honorée tombe dans les 365 derniers jours"),
  ),
  returning: percentFigure(
    "clients.returning_rate",
    "Taux de retour",
    a.returningClients,
    a.activeClients,
    o("clients venus au moins 2 fois ÷ clients venus × 100, sur 365 jours", {
      missingReason: "Aucun client venu sur la période.",
    }),
  ),
  frequency: averageDaysFigure(
    "clients.visits_per_client",
    "Visites par client",
    a.visitsPerActive,
    o("moyenne des visites honorées par client venu, sur 365 jours", {
      missingReason: "Aucun client venu sur la période.",
    }),
  ),
  gap: averageDaysFigure(
    "clients.days_between_visits",
    "Jours entre deux visites",
    a.gapsDays,
    o("moyenne des jours entre deux visites consécutives d'un même client, sur 365 jours", {
      missingReason: "Aucun client venu deux fois sur la période.",
    }),
  ),
  noShow: percentFigure(
    "clients.no_show_rate",
    "Taux de non-venue",
    a.noShowsInWindow,
    a.noShowsInWindow + a.honoredInWindow,
    o("non-venues ÷ (non-venues + réservations honorées) × 100, clients identifiés, 365 jours", {
      missingReason: "Aucune réservation sur la période.",
    }),
  ),
});

/** Couverts identifiés et chiffre estimé : réservations croisées avec les ventes. */
async function chiffresVentes(
  ctx: AccessContext,
  ids: string[],
  rows: readonly Visite[],
  coversInWindow: number,
  period: Periode,
  today: string,
  o: Note,
  dbx: DB,
) {
  const res = await getOperatingResult(ctx, ids, period, dbx, { sansSalaires: true });
  const salesCovers = res.covers.value === null ? null : Number(res.covers.value);
  const both: Partial<FigureOpts> = { sources: [RESA, SALES], evidence: res.covers.evidence };
  // Mêmes jours des deux côtés (C19-150) : une caisse reliée depuis un mois ne se compare pas à douze mois de réservations.
  const S = schema.salesEntries;
  const counted = await dbx
    .selectDistinct({ establishmentId: S.establishmentId, day: S.businessDate })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.establishmentId, ids),
        between(S.businessDate, period.from, period.to),
        isNotNull(S.covers),
      ),
    );
  const countedDays = new Set(counted.map((x) => `${x.establishmentId}|${x.day}`));
  const known = analyzeClients(
    rows.flatMap((x) =>
      countedDays.has(`${x.establishmentId}|${x.day}`)
        ? [{ customerId: x.customerId!, day: x.day, status: x.status, covers: x.covers }]
        : [],
    ),
    today,
  ).coversInWindow;
  const identified =
    salesCovers === null || salesCovers === 0
      ? missingFigure(
          "clients.identified_covers",
          "Couverts identifiés",
          "percent",
          "Aucun couvert dans les ventes importées sur 12 mois.",
          o("couverts des réservations honorées rattachées à une fiche ÷ couverts des ventes importées × 100", both),
        )
      : percentFigure(
          "clients.identified_covers",
          "Couverts identifiés",
          Math.min(known, salesCovers),
          salesCovers,
          o(
            "couverts des réservations honorées rattachées à une fiche ÷ couverts des ventes importées × 100, sur les jours où les ventes ont des couverts (plafonné à 100)",
            { ...both, reliability: res.covers.reliability === "high" ? "medium" : "low" },
          ),
        );
  const value =
    res.averageTicketTtc.value === null
      ? missingFigure(
          "clients.identified_value",
          "Chiffre estimé des clients identifiés",
          "EUR",
          "Panier moyen par couvert indisponible (ventes sans couverts sur la période).",
          o("couverts servis aux clients identifiés × panier moyen TTC par couvert", both),
        )
      : eurFigure(
          "clients.identified_value",
          "Chiffre estimé des clients identifiés",
          Money.of(res.averageTicketTtc.value).mul(String(coversInWindow)),
          o(
            "couverts servis aux clients identifiés × panier moyen TTC par couvert de la période (estimation, pas un chiffre comptable)",
            { ...both, evidence: [...(res.averageTicketTtc.evidence ?? [])] },
          ),
        );
  return { identified, value };
}

async function fiches(org: string, list: CustomerStats[], dbx: DB) {
  if (!list.length) return [];
  const found = await dbx
    .select({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      vip: c.vip,
      consentEmail: c.consentEmail,
      email: c.email,
      phone: c.phone,
    })
    .from(c)
    .where(
      and(
        eq(c.organizationId, org),
        anyUuid(
          c.id,
          list.map((s) => s.customerId),
        ),
      ),
    );
  const by = new Map(found.map((f) => [f.id, f]));
  return list
    .filter((s) => by.has(s.customerId))
    .map((s) => {
      const p = by.get(s.customerId)!;
      return {
        ...s,
        email: p.email,
        phone: p.phone,
        name: [p.firstName, p.lastName].filter(Boolean).join(" "),
        vip: p.vip,
        reachable: p.consentEmail && !!p.email,
      };
    });
}

/** Clients qui ne sont pas perdus de vue : revenus sans réserver, déjà attendus, ou en discussion pour un groupe. */
async function dejaRevenus(org: string, ids: string[], today: string, dbx: DB) {
  // Venu dernièrement sans réserver, carte tamponnée : il n'est pas perdu de vue (C04-071).
  const sp = stampVisits(dbx, org, ids);
  const lately = await dbx
    .select({ id: sp.customerId })
    .from(sp)
    .where(gte(sp.last, shiftDay(today, -INACTIVE_DAYS)));
  // Table déjà réservée, ou groupe en discussion : il revient. Même règle que la newsletter « Clients à faire revenir » (C04-338).
  const booked = await dbx
    .selectDistinct({ id: r.customerId })
    .from(r)
    .where(
      and(
        eq(r.organizationId, org),
        inArray(r.establishmentId, ids),
        sql`((${r.status} = 'en_attente' and ${r.day} >= ${today}::date) or (${r.status} = 'confirmee' and ${r.day} >= ${today}::date - ${INACTIVE_DAYS}::int))`,
      ),
    );
  const awaited = await Promise.all(ids.map((id) => awaitedForGroup(org, id, today, dbx)));
  const seen = new Set([...lately, ...booked].map((x) => x.id));
  return { seen, awaited };
}

const parMois = (a: ClientAnalysis, today: string, period: Periode, o: Note) =>
  a.monthly.map((m) => {
    const mp = {
      from: `${m.month}-01` < period.from ? period.from : `${m.month}-01`,
      to: m.month === today.slice(0, 7) ? today : lastDayOf(m.month),
    };
    const mo = (formula: string): FigureOpts => ({ ...o(formula), period: mp });
    return {
      month: m.month,
      newClients: countFigure(
        `clients.month.new.${m.month}`,
        "Nouveaux",
        m.newClients,
        mo("clients dont la première visite honorée tombe dans le mois"),
      ),
      returningClients: countFigure(
        `clients.month.returning.${m.month}`,
        "De retour",
        m.returningClients,
        mo("clients venus dans le mois et déjà venus avant"),
      ),
      visits: countFigure(
        `clients.month.visits.${m.month}`,
        "Visites",
        m.visits,
        mo("réservations honorées rattachées à une fiche dans le mois"),
      ),
    };
  });

export async function customerAnalysis(
  ctx: AccessContext,
  selection: string | "all",
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "customers.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  const [org] = await dbx
    .select({ isDemo: schema.organizations.isDemo })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  const rows = ids.length ? await visites(ctx.organizationId, ids, today, dbx) : [];
  const a = analyzeClients(
    rows.map((x) => ({ customerId: x.customerId!, day: x.day, status: x.status, covers: x.covers })),
    today,
    { atRiskN: Infinity },
  );
  const period = { from: a.window.from, to: a.window.to };
  const o = (formula: string, extra: Partial<FigureOpts> = {}): FigureOpts => ({
    period,
    formula,
    sources: [RESA],
    isDemo: !!org?.isDemo,
    status: "estimated",
    reliability: "medium",
    warnings: [
      "Seuls les clients dont la réservation est rattachée à une fiche sont comptés (clients sans réservation non identifiés).",
    ],
    ...extra,
  });

  const figures = chiffres(a, o);

  // Liaison avec les ventes : seulement pour qui voit la finance (le CA ne doit pas fuiter par cette page).
  if (canReadResult(ctx) && ids.length) {
    Object.assign(figures, await chiffresVentes(ctx, ids, rows, a.coversInWindow, period, today, o, dbx));
  }

  const people = (list: CustomerStats[]) => fiches(ctx.organizationId, list, dbx);
  const { seen, awaited } = a.atRisk.length
    ? await dejaRevenus(ctx.organizationId, ids, today, dbx)
    : { seen: new Set<string | null>(), awaited: [] };
  const [away, best] = await Promise.all([people(a.atRisk.filter((s) => !seen.has(s.customerId))), people(a.top)]);
  /** Coordonnées lues pour le rapprochement seulement : l'écran n'en a pas besoin. */
  const shown = ({ email: _e, phone: _p, ...s }: (typeof away)[number]) => s;
  // Coupé après les exclusions : 50 habitués déjà attendus vidaient la liste alors que d'autres ne viennent plus (C12-304).
  const gone = away.filter((s) => !awaited.some((is) => is({ ...s, id: s.customerId })));
  const atRisk = gone.slice(0, AT_RISK_SHOWN).map(shown);
  const top = best.map(shown);
  const monthly = parMois(a, today, period, o);
  return {
    period,
    days: ANALYSIS_DAYS,
    figures,
    monthly,
    regulars: a.regulars,
    atRisk,
    atRiskTotal: gone.length,
    top,
    isDemo: !!org?.isDemo,
  };
}
