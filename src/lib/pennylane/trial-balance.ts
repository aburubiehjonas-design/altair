/**
 * Balance comptable Pennylane (GET /trial_balance, lecture seule) et chiffre d'affaires du comptable mois par mois.
 * Vraies données (18/12/2026) : sans fichier de caisse, le chiffre d'affaires vient des comptes 70 saisis par le comptable.
 */
import { MAX_PAGES, PAGE_SIZE, PennylaneError, pennylaneGet, type Fetcher } from "@/lib/pennylane/client";
import {
  computeSig,
  parseTrialBalanceLine,
  payrollAccounts,
  type BooksPayrollMonth,
  type Period,
  type TrialBalanceLine,
} from "@/lib/finance";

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
      const row = o && typeof o === "object" ? (o as Record<string, unknown>) : {};
      const l = parseTrialBalanceLine(row);
      if (l) lines.push(l);
      // C19-260 : un compte écarté en silence faussait le résultat. Sans montant lisible, aucun chiffre n'est donné.
      else {
        const known = parseTrialBalanceLine({ ...row, debits: "0", credits: "0" });
        if (known)
          throw new PennylaneError(`Montant illisible au compte ${known.number.slice(0, 20)} : chiffres non calculés.`);
      }
    }
    cursor = typeof body.next_cursor === "string" && body.next_cursor ? body.next_cursor : null;
    if (!(body.has_more && cursor)) return { lines, truncated: false };
  }
  return { lines, truncated: true };
}

/** Mois (AAAA-MM) relus à chaque lecture : le comptable saisit souvent le mois précédent en retard. */
export const BOOKS_RECENT_MONTHS = 3;
/** Premier remplissage : 36 mois, pour comparer à N-1 et N-2. */
export const BOOKS_FIRST_MONTHS = 36;
/**
 * Audit Finance FI-17 (v0.599) : une fois par semaine, 15 mois sont relus (exercice en cours et précédent), pour qu'une
 * correction du comptable sur un mois plus ancien (écritures de clôture) arrive aussi dans ALTAIR.
 */
export const BOOKS_WEEKLY_MONTHS = 15;
export const BOOKS_WEEKLY_DAYS = 7;

/** Nombre de mois à relire : 36 la première fois, 15 si la dernière relecture large a plus d'une semaine, sinon 3. */
export function booksMonthsToRead(hasData: boolean, wideAt: string | null | undefined, today: string): number {
  if (!hasData) return BOOKS_FIRST_MONTHS;
  if (!wideAt || !/^\d{4}-\d{2}-\d{2}$/.test(wideAt)) return BOOKS_WEEKLY_MONTHS;
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${wideAt}T00:00:00Z`)) / 86_400_000;
  return days >= BOOKS_WEEKLY_DAYS ? BOOKS_WEEKLY_MONTHS : BOOKS_RECENT_MONTHS;
}

const monthStart = (m: string) => `${m}-01`;
function monthEnd(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo, 0));
  return d.toISOString().slice(0, 10);
}
/** Les `n` derniers mois jusqu'au mois de `today` inclus, du plus récent au plus ancien. */
export function lastMonths(today: string, n: number): string[] {
  let [y, m] = today.slice(0, 7).split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m--;
    if (m === 0) {
      m = 12;
      y--;
    }
  }
  return out;
}

/**
 * Chiffre d'affaires HT du comptable (comptes 70 de la balance) pour chaque mois demandé. Un mois sans vente saisie vaut
 * null (le comptable n'a pas encore passé le mois). S'arrête à la première erreur (jeton sans « Balance générale ») et la
 * renvoie, avec ce qui a déjà été lu.
 */
export async function readBooksRevenue(
  token: string,
  months: readonly string[],
  fetcher?: Fetcher,
): Promise<{
  months: Record<string, string | null>;
  /** Salaires et charges du comptable (comptes 64) du même mois, lus dans la même balance (20/12/2026). */
  payroll: Record<string, BooksPayrollMonth | null>;
  error: string | null;
}> {
  const out: Record<string, string | null> = {};
  const payroll: Record<string, BooksPayrollMonth | null> = {};
  const zero = (v: string) => /^-?0(\.0+)?$/.test(v);
  for (const m of months) {
    try {
      const { lines, truncated } = await readTrialBalance(token, { from: monthStart(m), to: monthEnd(m) }, fetcher);
      if (truncated) throw new PennylaneError("Balance trop longue : lue en partie seulement.");
      const ca = computeSig(lines).chiffreAffaires;
      out[m] = ca && !zero(ca) ? ca : null;
      const p = payrollAccounts(lines);
      payroll[m] = zero(p.total) ? null : p;
    } catch (e) {
      return { months: out, payroll, error: e instanceof Error ? e.message : "Erreur de lecture de la balance." };
    }
  }
  return { months: out, payroll, error: null };
}
