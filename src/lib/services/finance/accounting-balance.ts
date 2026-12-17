/**
 * Chiffres du comptable (Finance lot 4, v0.455) : balance comptable lue dans Pennylane (GET /trial_balance, lecture
 * seule), soldes intermédiaires de gestion (SIG) de la période et de la même période un an plus tôt, puis comparés aux
 * estimations ALTAIR (caisse, achats, inventaires, planning). Une société Pennylane n'est lue qu'une fois, même si
 * plusieurs établissements partagent son jeton. Droit « finance.view », établissements contrôlés, organisation filtrée ;
 * aucune écriture (ni dans ALTAIR ni dans Pennylane), donc aucun audit.
 */
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { open } from "@/lib/auth/secret-box";
import { MAX_PAGES, PAGE_SIZE, PennylaneError, pennylaneGet, type Fetcher } from "@/lib/pennylane/client";
import {
  Money,
  addMonthsClamped,
  computeSig,
  parseTrialBalanceLine,
  type Figure,
  type Period,
  type Sig,
  type TrialBalanceLine,
} from "@/lib/finance";
import { connection, type PennylaneConfig } from "@/lib/services/finance/pennylane";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { requireEstablishment } from "@/lib/services/core/scope";
import { TtlCache } from "@/lib/cache/ttl";

/** Toutes les pages de la balance d'une période (pagination par curseur, seule documentée par Pennylane, lue le 15/12/2026). */
export async function readTrialBalance(
  token: string,
  period: Period,
  fetcher?: Fetcher,
): Promise<{ lines: TrialBalanceLine[]; truncated: boolean }> {
  const lines: TrialBalanceLine[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MAX_PAGES; n++) {
    const body = (await pennylaneGet(
      token,
      "/trial_balance",
      {
        period_start: period.from,
        period_end: period.to,
        limit: String(PAGE_SIZE),
        ...(cursor ? { cursor } : {}),
      },
      fetcher,
    )) as { items?: unknown; has_more?: unknown; next_cursor?: unknown };
    if (!Array.isArray(body?.items)) throw new PennylaneError("Format de balance inattendu (champ « items » absent).");
    for (const o of body.items) {
      const l = o && typeof o === "object" ? parseTrialBalanceLine(o as Record<string, unknown>) : null;
      if (l) lines.push(l);
    }
    cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
    if (!(body.has_more && cursor)) return { lines, truncated: false };
  }
  return { lines, truncated: true };
}

/** Cache court en mémoire (10 min) : la page se recharge sans redemander la balance à Pennylane. */
const CACHE_MS = 10 * 60 * 1000;
const cache = new TtlCache<TrialBalanceLine[]>(CACHE_MS, 100); // audit F-25 : entrées expirées retirées, taille bornée

export interface AccountingCompany {
  name: string;
  establishments: number;
  error: string | null;
  accounts: number;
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
  /** Établissements comptés des deux côtés (reliés à Pennylane) ; les autres sont laissés hors de la comparaison. */
  compareEstablishments: number;
  notLinked: number;
}

export async function accountingView(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  opts: { fetcher?: Fetcher; now?: number } = {},
  dbx: DB = defaultDb,
): Promise<AccountingView> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const previousPeriod: Period = { from: addMonthsClamped(period.from, -12), to: addMonthsClamped(period.to, -12) };
  const previousPeriod2: Period = { from: addMonthsClamped(period.from, -24), to: addMonthsClamped(period.to, -24) };
  const now = opts.now ?? Date.now();

  // Une société Pennylane = un identifiant de société (sinon l'établissement seul).
  const groups = new Map<string, { name: string; secret: string; connId: string; establishments: number }>();
  const linked: string[] = [];
  for (const id of establishmentIds) {
    const c = await connection(ctx, id, dbx);
    if (!c?.secretEnc || c.status === "disabled") continue;
    const cfg = (c.publicConfig ?? {}) as Partial<PennylaneConfig>;
    const key = cfg.companyId ? `pl:${cfg.companyId}` : `est:${id}`;
    linked.push(id);
    const g = groups.get(key);
    if (g) g.establishments++;
    else
      groups.set(key, {
        name: cfg.companyName ?? "Société Pennylane",
        secret: c.secretEnc,
        connId: c.id,
        establishments: 1,
      });
  }
  if (!groups.size)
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
    };

  const read = async (g: { secret: string; connId: string }, p: Period) => {
    const k = `${ctx.organizationId}:${g.connId}:${p.from}:${p.to}`;
    const hit = opts.fetcher ? undefined : cache.get(k, now);
    if (hit) return hit;
    const r = await readTrialBalance(open(g.secret), p, opts.fetcher);
    if (r.truncated) throw new PennylaneError("Balance trop longue : lue en partie seulement.");
    if (!opts.fetcher) cache.set(k, r.lines, now);
    return r.lines;
  };
  const companies: AccountingCompany[] = [];
  const cur: TrialBalanceLine[] = [],
    prev: TrialBalanceLine[] = [],
    prev2: TrialBalanceLine[] = [];
  for (const g of groups.values()) {
    try {
      const [a, b, c] = await Promise.all([read(g, period), read(g, previousPeriod), read(g, previousPeriod2)]);
      cur.push(...a);
      prev.push(...b);
      prev2.push(...c);
      companies.push({ name: g.name, establishments: g.establishments, error: null, accounts: a.length });
    } catch (e) {
      if (!(e instanceof PennylaneError)) throw e;
      companies.push({ name: g.name, establishments: g.establishments, error: e.message, accounts: 0 });
    }
  }
  const okCount = companies.filter((c) => !c.error).length;
  const sig = okCount ? computeSig(cur) : null;
  const sigPrevious = okCount && prev.length ? computeSig(prev) : null;
  const sigPrevious2 = okCount && prev2.length ? computeSig(prev2) : null;

  // Estimations ALTAIR des mêmes établissements, mêmes dates : seulement ceux reliés à Pennylane (audit Finance F-09).
  let compare: AccountingCompare[] = [];
  if (sig) {
    const r = await getOperatingResult(ctx, linked, period, dbx);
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
    compareEstablishments: linked.length,
    notLinked: establishmentIds.length - linked.length,
  };
}
