/**
 * Admin ALTAIR › Clients › Coûts (audit 360° chantier 14, C14-020) : ce que coûte ALTAIR chaque mois, par poste et par
 * restaurant, et ce que les restaurants consomment. Les montants sont saisis d'après les factures (aucun fournisseur
 * n'est interrogé) : c'est un suivi, la comptabilité officielle reste Pennylane. Super-administrateur seulement ; chaque
 * ajout, arrêt ou suppression est écrit au journal.
 */
import { uneLigne } from "@/lib/platform/texte";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { parseAmount } from "@/lib/bank/statement";
import { montantsDuFichier } from "@/lib/format/milliers";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { addDays, dayFr } from "@/lib/billing/calendar";
import { FinancialInputError, toDecimal } from "@/lib/finance/decimal";
import type { Money } from "@/lib/finance/money";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import {
  COST_CATEGORY_CODES,
  activeOn,
  costPerRestaurant,
  monthTotal,
  monthlyCost,
  monthlyRate,
  nextRenewal,
} from "@/lib/platform/costs";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { addMonths, usageReel } from "@/lib/services/platform/data-room";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { todayParis } from "@/lib/web/scope";

type Meta = { ip: string | null };
const C = schema.platformCosts;

export type PlatformCosts = {
  lines: {
    id: string;
    label: string;
    category: string;
    amount: string;
    period: "mois" | "an";
    startedOn: string;
    endedOn: string | null;
    active: boolean;
    monthly: Money;
    /** Prochain paiement d'un coût annuel. */
    renewsOn: string | null;
  }[];
  month: string;
  /** Total du mois en cours ; null : aucun coût enregistré. */
  total: Money | null;
  /** Douze mois au rythme d'aujourd'hui (coûts arrêtés exclus). */
  yearly: Money | null;
  restaurants: number;
  perRestaurant: Money | null;
  /** 12 derniers mois, du plus ancien au plus récent. */
  months: { month: string; total: Money | null }[];
  /** Restaurants qui consomment le plus sur 30 jours : actions enregistrées et e-mails envoyés. */
  usage: { id: string; name: string; actions: number; emails: number }[];
};

const isOver = (c: { endedOn: string | null }, day: string) => c.endedOn !== null && c.endedOn < day;

export async function platformCosts(
  adminUserId: string,
  today: string = todayParis(),
  dbx: DB = defaultDb,
): Promise<PlatformCosts> {
  await assertPlatformAdmin(adminUserId, dbx);
  return withoutTenant(async () => {
    const real = sql`o.is_demo = false AND o.is_test = false AND o.deleted_at IS NULL AND o.name <> ${PURGED_SIGNUP_NAME}`;
    const [rows, open, usage] = await Promise.all([
      dbx.select().from(C).orderBy(desc(C.startedOn), C.label),
      dbx.execute(sql`SELECT count(*)::int AS n FROM organizations o WHERE ${real} AND o.suspended_at IS NULL`),
      dbx.execute(sql`
        SELECT o.id, o.name, coalesce(a.n, 0)::int AS actions, coalesce(m.n, 0)::int AS emails
        FROM organizations o
        LEFT JOIN (SELECT organization_id, count(*) AS n FROM audit_log
          WHERE created_at > now() - interval '30 days' AND ${usageReel("audit_log")} GROUP BY 1) a ON a.organization_id = o.id
        LEFT JOIN (SELECT organization_id, count(*) AS n FROM email_outbox
          WHERE status = 'envoye' AND created_at > now() - interval '30 days' GROUP BY 1) m ON m.organization_id = o.id
        WHERE ${real} AND coalesce(a.n, 0) + coalesce(m.n, 0) > 0
        ORDER BY coalesce(a.n, 0) + coalesce(m.n, 0) DESC, o.name LIMIT 10`),
    ]);
    const month = today.slice(0, 7);
    const restaurants = Number((open.rows[0] as { n?: unknown } | undefined)?.n ?? 0);
    const total = monthTotal(rows, month);
    return {
      // Ce qui se paie encore d'abord : chaque nouveau prix laisse une ligne arrêtée (C14-217).
      lines: [...rows]
        .sort((a, b) => Number(isOver(a, today)) - Number(isOver(b, today)))
        .map((r) => ({
          id: r.id,
          label: r.label,
          category: r.category,
          amount: r.amount,
          period: r.period === "an" ? "an" : "mois",
          startedOn: r.startedOn,
          endedOn: r.endedOn,
          active: activeOn(r, today),
          monthly: monthlyCost(r),
          renewsOn: nextRenewal(r, today),
        })),
      month,
      total,
      yearly: monthlyRate(rows, today)?.mul(12) ?? null,
      restaurants,
      perRestaurant: costPerRestaurant(total, restaurants),
      months: Array.from({ length: 12 }, (_, i) => addMonths(month, i - 11)).map((m) => ({
        month: m,
        total: monthTotal(rows, m),
      })),
      usage: usage.rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        actions: Number(r.actions),
        emails: Number(r.emails),
      })),
    };
  });
}

const isoDay = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/, "Date invalide.")
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "Date invalide.");
const costSchema = z.object({
  label: z
    .string()
    .transform(uneLigne)
    .pipe(z.string().min(2, "Donnez un nom à ce coût.").max(80, "80 caractères au plus pour le nom.")),
  category: z.enum(COST_CATEGORY_CODES, "Choisissez un type de coût."),
  amount: z.string().trim().min(1, "Indiquez le montant payé.").max(30, "Montant invalide."),
  period: z.enum(["mois", "an"], "Choisissez « par mois » ou « par an »."),
  startedOn: isoDay,
});

/** Montant TTC tapé, vérifié. */
function costAmount(raw: string): string {
  let amount: string;
  try {
    // « 1.250 » : mille deux cent cinquante ou un euro vingt-cinq ? Refusé, comme dans les imports (C19-248).
    amount = parseAmount(montantsDuFichier([raw])(raw));
  } catch (e) {
    if (e instanceof FinancialInputError)
      throw new PlatformActionError("Montant invalide : écrivez par exemple 12,50.");
    throw e;
  }
  if (amount.startsWith("-") || amount.replace(/\..*/, "").length > 7)
    throw new PlatformActionError("Montant invalide : entre 0 et 9 999 999 €.");
  return amount;
}

export async function addPlatformCost(
  adminUserId: string,
  input: { label: string; category: string; amount: string; period: string; startedOn: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ id: string }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const p = costSchema.safeParse(input);
  if (!p.success) throw new PlatformActionError(p.error.issues[0]?.message ?? "Saisie invalide.");
  const amount = costAmount(p.data.amount);
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const saisie = { ...p.data, amount, createdBy: adminUserId };
      const deja = await dejaSaisi(tx, C, "cout-altair", { ...saisie, endedOn: null });
      if (deja) return { id: deja.id };
      const [row] = await tx.insert(C).values(saisie).returning({ id: C.id });
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.cost_add",
        entityType: "platform_cost",
        entityId: row!.id,
        after: { ...p.data, amount, name: p.data.label },
        ip: meta.ip,
      });
      return { id: row!.id };
    }),
  );
}

async function load(tx: Pick<DB, "select">, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw new PlatformActionError("Coût introuvable.", { code: "introuvable" });
  const [row] = await tx.select().from(C).where(eq(C.id, id)).for("no key update");
  if (!row) throw new PlatformActionError("Coût introuvable.", { code: "introuvable" });
  return row;
}

/**
 * Arrête un coût à une date (abonnement résilié, prix changé) : les mois passés gardent leur montant. Sur un coût
 * déjà arrêté, corrige la date ; vide, le remet en cours (C14-062). */
export async function stopPlatformCost(
  adminUserId: string,
  id: string,
  endedOn: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ changed: boolean }> {
  await assertPlatformAdmin(adminUserId, dbx);
  const end = endedOn || null;
  if (end && !isoDay.safeParse(end).success) throw new PlatformActionError("Date de fin invalide.");
  const changed = await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const c = await load(tx, id);
      if (!end && !c.endedOn) throw new PlatformActionError("Indiquez le dernier jour payé.");
      if (end === c.endedOn) return false;
      if (end && end < c.startedOn) throw new PlatformActionError("La fin ne peut pas être avant le début.");
      await tx.update(C).set({ endedOn: end }).where(eq(C.id, c.id));
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: end ? "platform.cost_stop" : "platform.cost_resume",
        entityType: "platform_cost",
        entityId: c.id,
        before: { endedOn: c.endedOn },
        after: { endedOn: end, name: c.label },
        ip: meta.ip,
      });
      return true;
    }),
  );
  return { changed };
}

/**
 * Change le prix d'un coût en cours à partir d'une date (C14-216) : l'ancienne ligne s'arrête la veille, la nouvelle la
 * suit, dans la même transaction. Avant, il fallait arrêter puis tout retaper, avec un trou ou un jour en double au passage.
 */
export async function changePlatformCostPrice(
  adminUserId: string,
  id: string,
  input: { amount: string; from: string },
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<{ changed: boolean }> {
  await assertPlatformAdmin(adminUserId, dbx);
  if (!isoDay.safeParse(input.from).success) throw new PlatformActionError("Date du nouveau prix invalide.");
  const amount = costAmount(costSchema.shape.amount.safeParse(input.amount).data ?? "");
  const lastDay = addDays(input.from, -1);
  const changed = await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const c = await load(tx, id);
      const same = { label: c.label, category: c.category, period: c.period };
      if (c.endedOn) {
        // Réponse perdue puis renvoi : le nouveau prix est déjà là, rien n'est ajouté une deuxième fois.
        const [next] = await tx
          .select({ id: C.id })
          .from(C)
          .where(
            and(
              eq(C.label, c.label),
              eq(C.category, c.category),
              eq(C.period, c.period),
              eq(C.startedOn, input.from),
              eq(C.amount, amount),
            ),
          );
        if (c.endedOn === lastDay && next) return false;
        throw new PlatformActionError("Ce coût est déjà arrêté : rechargez la page.");
      }
      if (toDecimal(c.amount).eq(toDecimal(amount))) return false;
      if (input.from <= c.startedOn)
        throw new PlatformActionError(
          `Ce coût commence le ${dayFr(c.startedOn)} : choisissez un jour après. Prix mal saisi dès le départ ? Supprimez la ligne et ajoutez-la de nouveau.`,
        );
      await tx.update(C).set({ endedOn: lastDay }).where(eq(C.id, c.id));
      const [row] = await tx
        .insert(C)
        .values({ ...same, amount, startedOn: input.from, createdBy: adminUserId })
        .returning({ id: C.id });
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.cost_price",
        entityType: "platform_cost",
        entityId: row!.id,
        before: { name: c.label, amount: c.amount, period: c.period, endedOn: lastDay },
        after: { name: c.label, amount, period: c.period, startedOn: input.from },
        ip: meta.ip,
      });
      return true;
    }),
  );
  return { changed };
}

/** Supprime une ligne saisie par erreur (elle disparaît aussi des mois passés) ; son contenu reste au journal. */
export async function deletePlatformCost(
  adminUserId: string,
  id: string,
  meta: Meta = { ip: null },
  dbx: DB = defaultDb,
): Promise<void> {
  await assertPlatformAdmin(adminUserId, dbx);
  await withoutTenant(() =>
    dbx.transaction(async (tx) => {
      const c = await load(tx, id);
      await tx.delete(C).where(eq(C.id, c.id));
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.cost_delete",
        entityType: "platform_cost",
        entityId: c.id,
        before: {
          name: c.label,
          category: c.category,
          amount: c.amount,
          period: c.period,
          startedOn: c.startedOn,
          endedOn: c.endedOn,
        },
        ip: meta.ip,
      });
    }),
  );
}
