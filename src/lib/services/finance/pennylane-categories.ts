/**
 * Catégories Pennylane → postes ALTAIR (v0.139, FIN-PENNY-001 à 003) : liste des catégories lues dans Pennylane avec
 * leur poste ALTAIR (automatique par nom, ou choisi à la main en secours), montants des 12 derniers mois, factures
 * « Non catégorisé » signalées. Rien n'est jamais écrit dans Pennylane.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays } from "@/lib/finance";
import {
  SPREAD_MONTHS,
  categoryKey,
  isCategoryTarget,
  isUncategorized,
  signedSupplierHt,
  splitByCategories,
  suggestTarget,
  supplierInvoiceHt,
  type CategoryTarget,
  type PennylaneCategoryLink,
} from "@/lib/pennylane/categories";
import { requireAllEstablishments, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";

export class PennylaneCategoryError extends DomainError {}

export interface CategoryRow {
  key: string;
  label: string;
  /** Poste retenu (choix manuel, sinon automatique) ; null = à ranger. */
  target: CategoryTarget | null;
  origin: "manual" | "auto" | "none";
  suggested: CategoryTarget | null;
  /** Étalement des factures de la catégorie, en mois (1 = mois de la facture). */
  spread: number;
  uncategorized: boolean;
  invoices: number;
  invoicesHt: string;
  transactions: number;
  /** Montant signé des transactions bancaires (sorties négatives). */
  transactionsAmount: string;
}

export interface UnsortedInvoice {
  id: string;
  date: string;
  number: string | null;
  supplier: string | null;
  amountHt: string | null;
  reason: string;
}

export interface CategoriesOverview {
  rows: CategoryRow[];
  /** Les plus récentes d'abord, 200 au plus ; `unsortedCount` et `unsortedHt` comptent toutes les factures. */
  unsorted: UnsortedInvoice[];
  unsortedCount: number;
  unsortedHt: string;
  notRead: number;
  invoicesRead: number;
  connected: boolean;
  since: string;
}

export async function pennylaneCategoriesOverview(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<CategoriesOverview> {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const since = addDays(today, -365);
  const R = schema.pennylaneRecords,
    M = schema.pennylaneCategoryMappings,
    C = schema.integrationConnections,
    S = schema.pennylaneCategorySpreads;
  if (!establishmentIds.length)
    return {
      rows: [],
      unsorted: [],
      unsortedCount: 0,
      unsortedHt: "0.00",
      notRead: 0,
      invoicesRead: 0,
      connected: false,
      since,
    };
  const [records, maps, conns, spreadRows] = await Promise.all([
    dbx
      .select({
        id: R.id,
        kind: R.kind,
        date: R.date,
        number: R.number,
        thirdParty: R.thirdParty,
        amount: R.amount,
        raw: R.raw,
        categories: R.categories,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          inArray(R.establishmentId, establishmentIds),
          inArray(R.kind, ["supplier_invoice", "transaction"]),
          gte(R.date, since),
          // Pièce retirée de Pennylane : hors des charges, donc hors de cette page aussi (C19-207).
          sql`${R.raw}->>'archived_at' IS NULL`,
        ),
      )
      .orderBy(desc(R.date)),
    dbx
      .select({ key: M.categoryKey, label: M.label, target: M.target })
      .from(M)
      .where(eq(M.organizationId, ctx.organizationId)),
    dbx
      .select({ id: C.id })
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.provider, "pennylane"),
          inArray(C.establishmentId, establishmentIds),
        ),
      ),
    dbx.select({ key: S.categoryKey, months: S.months }).from(S).where(eq(S.organizationId, ctx.organizationId)),
  ]);
  const spreadOf = new Map(spreadRows.map((x) => [x.key, x.months]));
  const manual = new Map(
    maps.map((m) => [m.key, { label: m.label, target: isCategoryTarget(m.target) ? m.target : null }]),
  );
  const mapping = new Map([...manual].map(([k, v]) => [k, v.target]));
  const rows = new Map<string, CategoryRow & { ht: Money; tx: Money }>();
  const row = (l: PennylaneCategoryLink) => {
    const key = categoryKey(l.label);
    let r = rows.get(key);
    if (!r) {
      const m = manual.get(key);
      const suggested = suggestTarget(l.label);
      r = {
        key,
        label: l.label,
        target: m ? m.target : suggested,
        origin: m ? "manual" : suggested ? "auto" : "none",
        suggested,
        spread: spreadOf.get(key) ?? 1,
        uncategorized: isUncategorized(l.label),
        invoices: 0,
        invoicesHt: "0",
        transactions: 0,
        transactionsAmount: "0",
        ht: Money.zero(),
        tx: Money.zero(),
      };
      rows.set(key, r);
    }
    return r;
  };
  const unsorted: UnsortedInvoice[] = [];
  let unsortedHt = Money.zero(),
    notRead = 0,
    invoicesRead = 0;
  for (const rec of records) {
    const raw = (rec.raw ?? {}) as Record<string, unknown>;
    if (rec.kind === "transaction") {
      for (const l of rec.categories ?? []) {
        const r = row(l);
        r.transactions++;
        if (rec.amount) r.tx = r.tx.add(Money.of(rec.amount).mul(l.weight ?? "1"));
      }
      continue;
    }
    if (rec.categories === null) {
      notRead++;
      continue;
    }
    invoicesRead++;
    // Un avoir se déduit, comme dans le résultat, même quand Pennylane l'écrit en positif (C19-208).
    const read = supplierInvoiceHt(raw);
    const ht = read && signedSupplierHt(raw, read);
    if (ht) {
      const split = splitByCategories(Money.of(ht), rec.categories, mapping);
      rec.categories.forEach((l) => {
        row(l).invoices++;
      });
      for (const p of [...split.parts, ...split.unsorted]) {
        const k = categoryKey(p.label);
        const r = rows.get(k);
        if (r) r.ht = r.ht.add(p.amountHt);
      }
      const bad = split.unsorted.reduce((a, u) => a.add(u.amountHt), Money.zero());
      if (!bad.isZero()) {
        unsortedHt = unsortedHt.add(bad);
        unsorted.push({
          id: rec.id,
          date: rec.date!,
          number: rec.number,
          supplier: rec.thirdParty,
          amountHt: bad.toFixed(),
          reason: split.unsorted
            .map((u) =>
              u.reason === "no_category"
                ? "sans catégorie"
                : u.reason === "uncategorized"
                  ? `« ${u.label} »`
                  : `« ${u.label} » à ranger`,
            )
            .join(", "),
        });
      }
    } else {
      rec.categories.forEach((l) => {
        row(l).invoices++;
      });
      unsorted.push({
        id: rec.id,
        date: rec.date!,
        number: rec.number,
        supplier: rec.thirdParty,
        amountHt: null,
        reason: "montant HT illisible",
      });
    }
  }
  const out = [...rows.values()]
    .map(({ ht, tx, ...r }) => ({ ...r, invoicesHt: ht.toFixed(), transactionsAmount: tx.round().toFixed() }))
    .sort(
      (a, b) =>
        Number(b.uncategorized) - Number(a.uncategorized) ||
        (a.target === null ? -1 : 0) - (b.target === null ? -1 : 0) ||
        Money.of(b.invoicesHt).compare(Money.of(a.invoicesHt)) ||
        a.label.localeCompare(b.label, "fr"),
    );
  return {
    rows: out,
    unsorted: unsorted.slice(0, 200),
    unsortedCount: unsorted.length,
    unsortedHt: unsortedHt.toFixed(),
    notRead,
    invoicesRead,
    connected: conns.length > 0,
    since,
  };
}

/**
 * Choix manuel du poste ALTAIR d'une catégorie Pennylane (secours) ; « auto » supprime le choix et revient à la
 * correspondance automatique. Droit « budget.manage ». Audit `pennylane.category.map`.
 */
export async function setPennylaneCategoryTarget(
  ctx: AccessContext,
  input: { label: string; target: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  await requireAllEstablishments(ctx, dbx);
  const label = input.label.trim().slice(0, 200);
  if (!label) throw new PennylaneCategoryError("Catégorie introuvable.", { code: "introuvable" });
  if (input.target !== "auto" && input.target !== "none" && !isCategoryTarget(input.target))
    throw new PennylaneCategoryError("Poste ALTAIR inconnu.");
  if (isUncategorized(label) && input.target !== "auto")
    throw new PennylaneCategoryError("« Non catégorisé » ne se range pas : catégorisez ces factures dans Pennylane.");
  const key = categoryKey(label);
  const M = schema.pennylaneCategoryMappings;
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(M)
      .where(and(eq(M.organizationId, ctx.organizationId), eq(M.categoryKey, key)));
    if (input.target === "auto") {
      if (before) await tx.delete(M).where(eq(M.id, before.id));
    } else {
      const target = input.target === "none" ? null : input.target;
      await tx
        .insert(M)
        .values({ organizationId: ctx.organizationId, categoryKey: key, label, target, updatedBy: ctx.userId })
        .onConflictDoUpdate({
          target: [M.organizationId, M.categoryKey],
          set: { label, target, updatedBy: ctx.userId, updatedAt: new Date() },
        });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.category.map",
      entityType: "pennylane_category_mappings",
      entityId: before?.id ?? null,
      before: before ? { label: before.label, target: before.target } : null,
      after: { label, target: input.target },
    });
  });
}

/**
 * Étalement des factures d'une catégorie Pennylane (loyer trimestriel, assurance annuelle…) : 1, 3, 6 ou 12 mois à partir
 * du mois de la facture. Droit « budget.manage ». Audit `pennylane.category.spread` (ancienne et nouvelle valeur).
 */
export async function setPennylaneCategorySpread(
  ctx: AccessContext,
  input: { label: string; months: number },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "budget.manage");
  await requireAllEstablishments(ctx, dbx);
  const label = input.label.trim().slice(0, 200);
  if (!label) throw new PennylaneCategoryError("Catégorie introuvable.", { code: "introuvable" });
  if (!(SPREAD_MONTHS as readonly number[]).includes(input.months))
    throw new PennylaneCategoryError("Étalement invalide : 1, 3, 6 ou 12 mois.");
  const key = categoryKey(label);
  const S = schema.pennylaneCategorySpreads;
  await dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.categoryKey, key)));
    if (input.months === 1) {
      if (before) await tx.delete(S).where(eq(S.id, before.id));
    } else
      await tx
        .insert(S)
        .values({
          organizationId: ctx.organizationId,
          categoryKey: key,
          label,
          months: input.months,
          updatedBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [S.organizationId, S.categoryKey],
          set: { label, months: input.months, updatedBy: ctx.userId, updatedAt: new Date() },
        });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.category.spread",
      entityType: "pennylane_category_spreads",
      entityId: before?.id ?? null,
      before: { label, months: before?.months ?? 1 },
      after: { label, months: input.months },
    });
  });
}
