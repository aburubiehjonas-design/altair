/**
 * Chiffres du comptable (Finance lot 4, v0.455) : balance comptable lue dans Pennylane (GET /trial_balance, lecture
 * seule), soldes intermédiaires de gestion (SIG) de la période et de la même période un an plus tôt, puis comparés aux
 * estimations ALTAIR (caisse, achats, inventaires, planning). Une société Pennylane n'est lue qu'une fois, même si
 * plusieurs établissements partagent son jeton. Droit « finance.view », établissements contrôlés, organisation filtrée ;
 * aucune écriture (ni dans ALTAIR ni dans Pennylane), donc aucun audit.
 */
import { hash } from "node:crypto";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { and, eq } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { openPennylaneToken } from "@/lib/pennylane/token";
import { PennylaneError, type Fetcher } from "@/lib/pennylane/client";
import { readTrialBalance } from "@/lib/pennylane/trial-balance";
import {
  Money,
  balanceGap,
  comparisonPeriod,
  computeSig,
  fiscalYearToDate,
  loansFromBalance,
  type Figure,
  type LoansSummary,
  type Period,
  type Sig,
  type TrialBalanceLine,
} from "@/lib/finance";
import { PENNYLANE_PROVIDER, connection, type PennylaneConfig } from "@/lib/services/finance/pennylane-commun";
import { salesArrivals } from "@/lib/services/finance/forecast";
import type { LateSales, SalesHole } from "@/lib/home/late-sales";
import { todayParis } from "@/lib/web/scope";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { requireEstablishment } from "@/lib/services/core/scope";
import { TtlCache } from "@/lib/cache/ttl";

/** Cache court en mémoire (10 min) : la page se recharge sans redemander la balance à Pennylane. */
const CACHE_MS = 10 * 60 * 1000;
const cache = new TtlCache<TrialBalanceLine[]>(CACHE_MS, 100); // audit F-25 : entrées expirées retirées, taille bornée

export interface AccountingCompany {
  name: string;
  establishments: number;
  error: string | null;
  accounts: number;
  /** Écart entre débits et crédits de la balance de la période ; null si elle tombe juste (C19-260). */
  gap: string | null;
}
export interface AccountingCompare {
  key: string;
  label: string;
  accountant: string;
  altair: string | null;
  diff: string | null;
}
export interface AccountingView {
  period: Period;
  previousPeriod: Period;
  previousPeriod2: Period;
  connected: boolean;
  companies: AccountingCompany[];
  sig: Sig | null;
  sigPrevious: Sig | null;
  sigPrevious2: Sig | null;
  compare: AccountingCompare[];
  /** Établissements comptés des deux côtés (reliés à Pennylane et lus sans erreur) ; les autres sont laissés hors de la comparaison. */
  compareEstablishments: number;
  notLinked: number;
  /**
   * C19-067 : autres restaurants des mêmes sociétés, présents dans la balance du comptable mais pas du côté ALTAIR (une
   * société Pennylane se relie à un seul établissement). L'écart affiché contient alors leurs ventes et leurs charges.
   */
  sharedBooks: number;
  /** C19-143 : ventes pas toutes reçues dans ALTAIR sur la période, qui créent un faux écart avec le comptable. */
  sales: { late: LateSales[]; holes: SalesHole[] };
}

/**
 * Restaurants présents dans la balance lue sans être comparés : même société (au sens légal) sans Pennylane à eux, ou reliés
 * à la même société Pennylane. Seul leur nombre sort d'ici : l'utilisateur n'a pas forcément accès à ces restaurants.
 */
async function siblingsNotCompared(ctx: AccessContext, compared: string[], dbx: DB): Promise<number> {
  if (!compared.length) return 0;
  const e = schema.establishments,
    ic = schema.integrationConnections;
  const rows = await dbx
    .select({ id: e.id, companyId: e.companyId, secret: ic.secretEnc, status: ic.status, config: ic.publicConfig })
    .from(e)
    .leftJoin(
      ic,
      and(eq(ic.establishmentId, e.id), eq(ic.organizationId, ctx.organizationId), eq(ic.provider, PENNYLANE_PROVIDER)),
    )
    .where(eq(e.organizationId, ctx.organizationId));
  const books = (r: (typeof rows)[number]) =>
    r.secret && r.status !== "disabled"
      ? { id: ((r.config ?? {}) as Partial<PennylaneConfig>).companyId ?? null }
      : null;
  const mine = rows.filter((r) => compared.includes(r.id));
  const legal = new Set(mine.map((r) => r.companyId));
  const read = new Set(mine.flatMap((r) => books(r)?.id ?? []));
  return rows.filter((r) => {
    if (compared.includes(r.id)) return false;
    const own = books(r);
    return own ? own.id !== null && read.has(own.id) : legal.has(r.companyId);
  }).length;
}

interface PennylaneCompany {
  name: string;
  secret: string;
  connId: string;
  ids: string[];
}

/** Une société Pennylane = un identifiant de société (sinon l'établissement seul) : son jeton n'est lu qu'une fois. */
async function pennylaneCompanies(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB,
): Promise<PennylaneCompany[]> {
  const groups = new Map<string, PennylaneCompany>();
  for (const id of establishmentIds) {
    const c = await connection(ctx, id, dbx);
    if (!c?.secretEnc || c.status === "disabled") continue;
    const cfg = (c.publicConfig ?? {}) as Partial<PennylaneConfig>;
    const key = cfg.companyId ? `pl:${cfg.companyId}` : `est:${id}`;
    const g = groups.get(key);
    if (g) g.ids.push(id);
    else
      groups.set(key, {
        name: cfg.companyName ?? "Société Pennylane",
        secret: c.secretEnc,
        connId: c.id,
        ids: [id],
      });
  }
  return [...groups.values()];
}

async function readBalance(ctx: AccessContext, g: PennylaneCompany, p: Period, now: number, fetcher?: Fetcher) {
  // Le jeton fait partie de la clé : autre société reliée, la balance de l'ancienne n'est plus servie (C07-212).
  const k = `${ctx.organizationId}:${hash("sha256", g.secret).slice(0, 16)}:${p.from}:${p.to}`;
  const hit = fetcher ? undefined : cache.get(k, now);
  if (hit) return hit;
  const r = await readTrialBalance(openPennylaneToken(g.secret), p, fetcher);
  if (r.truncated) throw new PennylaneError("Balance trop longue : lue en partie seulement.");
  if (!fetcher) cache.set(k, r.lines, now);
  return r.lines;
}

export interface CompanyLoans {
  name: string;
  /** Du premier jour de l'exercice à la fin de la période affichée. */
  period: Period;
  /** Mois de clôture non renseigné : exercice civil supposé, signalé à l'écran. */
  assumedCalendarYear: boolean;
  error: string | null;
  summary: LoansSummary | null;
}

/**
 * Emprunts de chaque société, lus dans la balance de l'exercice en cours (C19-012). Mêmes droits que les chiffres du
 * comptable ; lecture seule, aucune écriture dans ALTAIR ni dans Pennylane.
 */
export async function companyLoans(
  ctx: AccessContext,
  establishmentIds: string[],
  to: string,
  opts: { fetcher?: Fetcher; now?: number } = {},
  dbx: DB = defaultDb,
): Promise<CompanyLoans[]> {
  assertPermission(ctx, "accounting.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const now = opts.now ?? Date.now();
  const out: CompanyLoans[] = [];
  for (const g of await pennylaneCompanies(ctx, establishmentIds, dbx)) {
    const [row] = await dbx
      .select({ calendar: schema.companies.calendarSettings })
      .from(schema.establishments)
      .innerJoin(schema.companies, eq(schema.companies.id, schema.establishments.companyId))
      .where(
        and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, g.ids[0]!)),
      );
    const endMonth = row?.calendar?.fiscalYearEndMonth ?? null;
    const period = fiscalYearToDate(to, endMonth);
    const base = { name: g.name, period, assumedCalendarYear: endMonth === null };
    try {
      const lines = await readBalance(ctx, g, period, now, opts.fetcher);
      out.push({ ...base, error: null, summary: loansFromBalance(lines) });
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      out.push({ ...base, error: e.message, summary: null });
    }
  }
  return out;
}

export async function accountingView(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { fetcher?: Fetcher; now?: number; today?: string } = {},
  dbx: DB = defaultDb,
): Promise<AccountingView> {
  assertPermission(ctx, "accounting.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  // Mois entiers face à des mois entiers, 29 février compris (C19-261), comme Bénéfice et Pré-bilan.
  const previousPeriod = comparisonPeriod(period, "same_date")!;
  const previousPeriod2 = comparisonPeriod(previousPeriod, "same_date")!;
  const now = opts.now ?? Date.now();

  const groups = await pennylaneCompanies(ctx, establishmentIds, dbx);
  if (!groups.length)
    return {
      period,
      previousPeriod,
      previousPeriod2,
      connected: false,
      companies: [],
      sig: null,
      sigPrevious: null,
      sigPrevious2: null,
      compare: [],
      compareEstablishments: 0,
      notLinked: establishmentIds.length,
      sharedBooks: 0,
      sales: { late: [], holes: [] },
    };

  const read = (g: PennylaneCompany, p: Period) => readBalance(ctx, g, p, now, opts.fetcher);
  // C19-004 : une société illisible sort des deux côtés de la comparaison, sinon ses ventes ALTAIR créent un faux écart.
  const compared: string[] = [];
  const companies: AccountingCompany[] = [];
  const cur: TrialBalanceLine[] = [],
    prev: TrialBalanceLine[] = [],
    prev2: TrialBalanceLine[] = [];
  for (const g of groups) {
    try {
      const [a, b, c] = await Promise.all([read(g, period), read(g, previousPeriod), read(g, previousPeriod2)]);
      cur.push(...a);
      prev.push(...b);
      prev2.push(...c);
      compared.push(...g.ids);
      const gap = balanceGap(a);
      companies.push({
        name: g.name,
        establishments: g.ids.length,
        error: null,
        accounts: a.length,
        gap: gap === "0.00" ? null : gap,
      });
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      companies.push({ name: g.name, establishments: g.ids.length, error: e.message, accounts: 0, gap: null });
    }
  }
  const okCount = companies.filter((c) => !c.error).length;
  const sig = okCount ? computeSig(cur) : null;
  const sigPrevious = okCount && prev.length ? computeSig(prev) : null;
  const sigPrevious2 = okCount && prev2.length ? computeSig(prev2) : null;

  // Estimations ALTAIR des mêmes établissements, mêmes dates : seulement ceux reliés à Pennylane (audit Finance F-09).
  let compare: AccountingCompare[] = [];
  if (sig) {
    const r = await getOperatingResult(ctx, compared, period, dbx, { withBooks: false });
    const val = (f: Figure) => f.value;
    const payroll = r.chargesByCategory.find((c) => c.category === "payroll")?.amountHt ?? null;
    const row = (key: string, label: string, accountant: string, altair: string | null): AccountingCompare => ({
      key,
      label,
      accountant,
      altair: altair === null ? null : Money.of(altair).round().toFixed(),
      diff: altair === null ? null : Money.of(altair).round().sub(Money.of(accountant)).toFixed(),
    });
    compare = [
      row("revenue", "Chiffre d'affaires HT", sig.chiffreAffaires, val(r.revenueHt)),
      row("cogs", "Matières consommées", sig.matieres, val(r.costOfGoods)),
      row("payroll", "Personnel", sig.personnel, payroll),
      row("operating", "Résultat d'exploitation", sig.resultatExploitation, val(r.operatingResult)),
    ];
  }
  return {
    period,
    previousPeriod,
    previousPeriod2,
    connected: true,
    companies,
    sig,
    sigPrevious,
    sigPrevious2,
    compare,
    compareEstablishments: compared.length,
    notLinked: establishmentIds.length - compared.length,
    sharedBooks: await siblingsNotCompared(ctx, compared, dbx),
    sales: await salesArrivals(ctx, sig ? compared : [], period, opts.today ?? todayParis(), dbx),
  };
}
