/**
 * Banque et trésorerie (lot 7, étape 1).
 * - Comptes bancaires par établissement (solde d'ouverture daté, seuil d'alerte), sans connexion directe à la banque.
 * - Import des relevés CSV/OFX : doublons ignorés (empreinte de ligne), classement automatique par règles,
 *   rapprochement automatique avec une facture fournisseur quand il n'y a qu'un candidat sûr.
 * - Prévision de trésorerie : solde actuel + factures fournisseurs à payer + flux prévus + encaissements estimés.
 *   Le solde vient des relevés (donnée réelle non validée) ; la prévision est toujours une donnée prévisionnelle.
 */
import { eq, and, isNull, asc, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { isBankCategory, categorize, DEFAULT_RULES } from "@/lib/bank/rules";
import { statementGap } from "@/lib/bank/closing-balance";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment, requireAllEstablishments } from "@/lib/services/core/scope";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import { amountStr, isoDate, loadAccount, BankError, isUuid } from "@/lib/services/finance/bank-commun";

export const accountSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom du compte obligatoire").max(80),
  bankName: z
    .string()
    .trim()
    .max(80)
    .optional()
    .nullable()
    .transform((v) => v || null),
  ibanLast4: z
    .string()
    .trim()
    .toUpperCase()
    .optional()
    .nullable()
    .transform((v) => (v ? v.replace(/\s/g, "").slice(-4) : null))
    .refine((v) => v === null || /^[0-9A-Z]{4}$/.test(v), "4 derniers caractères de l'IBAN"),
  openingBalance: amountStr(true),
  openingDate: isoDate,
  alertThreshold: amountStr(true).default("0"),
});

export async function saveAccount(
  ctx: AccessContext,
  id: string | null,
  input: z.input<typeof accountSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const d = accountSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    if (id) {
      const before = await loadAccount(ctx, id, tx);
      if (before.establishmentId !== d.establishmentId) throw new BankError("Un compte ne change pas d'établissement.");
      const [row] = await tx.update(schema.bankAccounts).set(d).where(eq(schema.bankAccounts.id, id)).returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "bank_account.update",
        entityType: "bank_account",
        entityId: id,
        before,
        after: row,
      });
      return row!;
    }
    const nouveau = { ...d, organizationId: ctx.organizationId, createdBy: ctx.userId };
    // Envoyé deux fois, le même compte était créé deux fois et son solde comptait double (C19-506).
    const deja = await dejaSaisi(tx, schema.bankAccounts, `compte:${ctx.organizationId}`, {
      ...nouveau,
      archivedAt: null,
    });
    if (deja) return deja;
    const [row] = await tx.insert(schema.bankAccounts).values(nouveau).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_account.create",
      entityType: "bank_account",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

export async function setAccountArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const a = await loadAccount(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.bankAccounts)
      .set({ archivedAt: archived ? new Date() : null })
      .where(eq(schema.bankAccounts.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "bank_account.archive" : "bank_account.restore",
      entityType: "bank_account",
      entityId: id,
      before: { archivedAt: a.archivedAt },
    });
  });
}

/** Comptes d'un établissement avec solde (ouverture + opérations depuis la date d'ouverture), dernier import, opérations à classer. */
export async function listAccounts(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const a = schema.bankAccounts,
    t = schema.bankTransactions;
  const rows = await dbx
    .select()
    .from(a)
    .where(
      and(
        eq(a.organizationId, ctx.organizationId),
        eq(a.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(a.archivedAt),
      ),
    )
    .orderBy(asc(a.createdAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  // Dernier jour de chaque compte en une seule lecture. Cherché pour chaque opération, il coûtait 10 s par page au bout d'un an
  // de relevés (vitesse, tour 96) ; en sous-requête, autant juste après un gros import, avant que la base se soit réorganisée.
  const ranked = dbx
    .select({
      accountId: t.accountId,
      amount: t.amount,
      balanceAfter: t.balanceAfter,
      dayRank: sql<number>`rank() over (partition by ${t.accountId} order by ${t.bookingDate} desc)`.as("day_rank"),
    })
    .from(t)
    .where(inArray(t.accountId, ids))
    .as("ranked");
  const [sums, imports, lastDay] = await Promise.all([
    dbx
      .select({
        accountId: t.accountId,
        total: sql<string>`coalesce(sum(${t.amount}) filter (where ${t.bookingDate} >= ${a.openingDate}), 0)::text`,
        count: sql<number>`count(*)::int`,
        toClassify: sql<number>`count(*) filter (where ${t.category} is null)::int`,
        last: sql<string | null>`max(${t.bookingDate})`,
      })
      .from(t)
      .innerJoin(a, eq(a.id, t.accountId))
      .where(inArray(t.accountId, ids))
      .groupBy(t.accountId),
    dbx
      .select({ accountId: schema.bankImports.accountId, at: sql<Date>`max(${schema.bankImports.createdAt})` })
      .from(schema.bankImports)
      .where(inArray(schema.bankImports.accountId, ids))
      .groupBy(schema.bankImports.accountId),
    // Opérations du dernier jour lu, pour le contrôle avec le solde du relevé.
    dbx
      .select({ accountId: ranked.accountId, amount: ranked.amount, balanceAfter: ranked.balanceAfter })
      .from(ranked)
      .where(eq(ranked.dayRank, 1)),
  ]);
  return rows.map((r) => {
    const s = sums.find((x) => x.accountId === r.id);
    const balance = Money.of(r.openingBalance)
      .add(Money.of(s?.total ?? "0"))
      .toFixed();
    return {
      account: r,
      balance,
      transactions: s?.count ?? 0,
      toClassify: s?.toClassify ?? 0,
      lastOperation: s?.last ?? null,
      lastImport: (() => {
        const v = imports.find((x) => x.accountId === r.id)?.at;
        return v ? new Date(v) : null;
      })(),
      statementGap: statementGap(
        lastDay.filter((x) => x.accountId === r.id),
        balance,
      ),
    };
  });
}

/* ───────── Règles ───────── */

export const ruleSchema = z.object({
  keyword: z.string().trim().min(2, "Mot du libellé : 2 caractères au moins").max(60),
  direction: z.enum(["in", "out", "any"]).default("any"),
  category: z.string().refine(isBankCategory, "Catégorie invalide"),
});

export async function listRules(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.view");
  return dbx
    .select()
    .from(schema.bankRules)
    .where(eq(schema.bankRules.organizationId, ctx.organizationId))
    .orderBy(asc(schema.bankRules.keyword));
}

/** Classe les opérations encore « à classer » que ces règles reconnaissent, dans les restaurants de l'utilisateur. */
async function classifyPending(
  tx: DB,
  ctx: AccessContext,
  rules: { keyword: string; direction: string; category: string }[],
) {
  const t = schema.bankTransactions;
  const pending = await tx
    .select({ id: t.id, label: t.label, amount: t.amount, establishmentId: t.establishmentId })
    .from(t)
    .where(and(eq(t.organizationId, ctx.organizationId), isNull(t.category)));
  const byCategory = new Map<string, string[]>();
  for (const p of pending) {
    if (ctx.establishmentIds !== null && !ctx.establishmentIds.includes(p.establishmentId)) continue;
    const c = categorize(p.label, p.amount, rules);
    if (!c) continue;
    const ids = byCategory.get(c);
    if (ids) ids.push(p.id);
    else byCategory.set(c, [p.id]);
  }
  let applied = 0;
  for (const [category, ids] of byCategory) {
    applied += ids.length;
    for (let i = 0; i < ids.length; i += 1000)
      await tx
        .update(t)
        .set({ category, categorySource: "rule" })
        .where(and(eq(t.organizationId, ctx.organizationId), inArray(t.id, ids.slice(i, i + 1000))));
  }
  return applied;
}

export const addRule = recommenceSiDoublon(addRuleUneFois);
async function addRuleUneFois(
  ctx: AccessContext,
  input: z.input<typeof ruleSchema>,
  opts: { applyToExisting?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  const d = ruleSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const r = schema.bankRules;
    const [existing] = await tx
      .select({ id: r.id, category: r.category })
      .from(r)
      .where(
        and(
          eq(r.organizationId, ctx.organizationId),
          sql`lower(${r.keyword}) = lower(${d.keyword})`,
          eq(r.direction, d.direction),
        ),
      );
    // Ajouter une règle est permis à tous ; changer le classement d'une règle qui existe touche les autres restaurants.
    if (existing && existing.category !== d.category) await requireAllEstablishments(ctx, tx as unknown as DB);
    const [row] = existing
      ? await tx.update(r).set({ category: d.category }).where(eq(r.id, existing.id)).returning()
      : await tx
          .insert(r)
          .values({ organizationId: ctx.organizationId, ...d, createdBy: ctx.userId })
          .returning();
    let applied = 0;
    if (opts.applyToExisting) {
      applied = await classifyPending(tx as unknown as DB, ctx, [d]);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.save",
      entityType: "bank_rule",
      entityId: row!.id,
      after: { ...row, applied },
    });
    return { rule: row!, applied };
  });
}

export async function removeRule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(id)) throw new BankError("Règle introuvable.", { code: "introuvable" });
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    const [r] = await tx
      .delete(schema.bankRules)
      .where(and(eq(schema.bankRules.id, id), eq(schema.bankRules.organizationId, ctx.organizationId)))
      .returning();
    if (!r) throw new BankError("Règle introuvable.", { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.delete",
      entityType: "bank_rule",
      entityId: id,
      before: r,
    });
  });
}

/** Règles courantes (sans écraser celles qui existent), appliquées aux opérations encore à classer (C19-324). */
export async function createDefaultRules(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "bank.manage");
  const rows = await dbx.transaction(async (tx) => {
    const rows = await tx
      .insert(schema.bankRules)
      .values(DEFAULT_RULES.map((r) => ({ ...r, organizationId: ctx.organizationId, createdBy: ctx.userId })))
      .onConflictDoNothing()
      .returning({ id: schema.bankRules.id });
    const all = await tx.select().from(schema.bankRules).where(eq(schema.bankRules.organizationId, ctx.organizationId));
    const applied = await classifyPending(tx as unknown as DB, ctx, all);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "bank_rule.defaults",
      entityType: "bank_rule",
      entityId: null,
      after: { count: rows.length, applied },
    });
    return rows;
  });
  return rows.length;
}
