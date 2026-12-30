/**
 * Programme de fidélité (v0.109) : une récompense toutes les N visites honorées, par établissement.
 * Les visites viennent des réservations « arrivée » ou « terminée » ; un ajustement manuel (visite sans réservation,
 * correction) est borné, motivé et tracé ; la remise d'une récompense retire N visites du solde.
 * Rien n'est envoyé au client ; aucune valeur monétaire n'est attribuée aux récompenses.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { anyUuid } from "@/lib/db/uuid-list";
import { allFor } from "@/lib/db/concurrency";
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  LOYALTY_HISTORY_MAX,
  MAX_ADJUSTMENT,
  MAX_VISITS_PER_REWARD,
  MIN_VISITS_PER_REWARD,
  VISIT_STATUSES,
  loyaltyState,
  type LoyaltyState,
} from "@/lib/loyalty/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { loadCustomer } from "@/lib/services/reservations/customers-commun";
import { visitNotStamped } from "@/lib/services/reservations/visits";
import { requireEstablishment, resolveEstablishmentScope } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export class LoyaltyError extends DomainError {}
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de départ incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date de départ incomplète : choisissez le jour, le mois et l'année.");

export const programSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  active: z.boolean(),
  visitsPerReward: z.coerce
    .number({ message: "Nombre de visites obligatoire" })
    .int("Nombre de visites entier")
    .min(MIN_VISITS_PER_REWARD, `${MIN_VISITS_PER_REWARD} visites au moins`)
    .max(MAX_VISITS_PER_REWARD, `${MAX_VISITS_PER_REWARD} visites au plus`),
  rewardLabel: z.string().trim().min(3, "Décrivez la récompense").max(80, "Récompense : 80 caractères au plus"),
  startsOn: isoDate,
});
export type ProgramInput = z.input<typeof programSchema>;

export const adjustmentSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  customerId: z.string().uuid("Client introuvable"),
  visits: z.coerce
    .number({ message: "Nombre de visites obligatoire" })
    .int("Nombre de visites entier")
    .min(-MAX_ADJUSTMENT, `Ajustement de ${MAX_ADJUSTMENT} visites au plus`)
    .max(MAX_ADJUSTMENT, `Ajustement de ${MAX_ADJUSTMENT} visites au plus`)
    .refine((v) => v !== 0, "Ajustement nul"),
  reason: z.string().trim().min(3, "Motif obligatoire").max(120, "Motif : 120 caractères au plus"),
});
export type AdjustmentInput = z.input<typeof adjustmentSchema>;

export type Program = typeof schema.loyaltyPrograms.$inferSelect;

export async function getProgram(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<Program | null> {
  assertPermission(ctx, "customers.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const lp = schema.loyaltyPrograms;
  const [row] = await dbx
    .select()
    .from(lp)
    .where(and(eq(lp.organizationId, ctx.organizationId), eq(lp.establishmentId, establishmentId)));
  return row ?? null;
}

export const saveProgram = recommenceSiDoublon(saveProgramUneFois);
async function saveProgramUneFois(ctx: AccessContext, input: ProgramInput, dbx: DB = defaultDb): Promise<Program> {
  assertPermission(ctx, "customers.manage");
  const v = programSchema.parse(input);
  await requireEstablishment(ctx, v.establishmentId, dbx);
  const before = await getProgram(ctx, v.establishmentId, dbx);
  const lp = schema.loyaltyPrograms;
  const values = {
    active: v.active,
    visitsPerReward: v.visitsPerReward,
    rewardLabel: v.rewardLabel,
    startsOn: v.startsOn,
    updatedBy: ctx.userId,
    updatedAt: new Date(),
  };
  const row = await dbx.transaction(async (tx) => {
    const [row] = before
      ? await tx.update(lp).set(values).where(eq(lp.id, before.id)).returning()
      : await tx
          .insert(lp)
          .values({ organizationId: ctx.organizationId, establishmentId: v.establishmentId, ...values })
          .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "loyalty.program.update" : "loyalty.program.create",
      entityType: "loyalty_program",
      entityId: row!.id,
      before: before
        ? {
            active: before.active,
            visitsPerReward: before.visitsPerReward,
            rewardLabel: before.rewardLabel,
            startsOn: before.startsOn,
          }
        : undefined,
      after: { active: v.active, visitsPerReward: v.visitsPerReward, rewardLabel: v.rewardLabel, startsOn: v.startsOn },
    });
    return row;
  });
  return row!;
}

/** Ce que le client lit sur sa carte a-t-il changé ? */
export const programVisiblyChanged = (a: Program | null, b: Program) =>
  !!a &&
  (a.active !== b.active ||
    a.visitsPerReward !== b.visitsPerReward ||
    a.rewardLabel !== b.rewardLabel ||
    a.startsOn !== b.startsOn);

/** Compteurs bruts par client d'un établissement (clients non anonymisés), éventuellement limités à certains clients. */
async function counts(organizationId: string, program: Program, today: string, customerIds: string[] | null, dbx: DB) {
  const r = schema.reservations,
    le = schema.loyaltyEvents,
    c = schema.customers;
  const onlyCustomers = (col: typeof r.customerId | typeof le.customerId) =>
    customerIds ? (customerIds.length ? inArray(col, customerIds) : sql`false`) : undefined;
  const [visits, events] = await allFor(dbx, [
    () =>
      dbx
        .select({ customerId: r.customerId, n: sql<number>`count(*)::int` })
        .from(r)
        .innerJoin(c, eq(c.id, r.customerId))
        .where(
          and(
            eq(r.organizationId, organizationId),
            eq(r.establishmentId, program.establishmentId),
            inArray(r.status, [...VISIT_STATUSES]),
            gte(r.day, program.startsOn),
            lte(r.day, today),
            isNull(c.anonymizedAt),
            visitNotStamped,
            onlyCustomers(r.customerId),
          ),
        )
        .groupBy(r.customerId),
    () =>
      dbx
        .select({
          customerId: le.customerId,
          adjustments: sql<number>`coalesce(sum(${le.visits}) filter (where ${le.kind} = 'ajustement'), 0)::int`,
          consumed: sql<number>`coalesce(-sum(${le.visits}) filter (where ${le.kind} = 'recompense'), 0)::int`,
          rewards: sql<number>`count(*) filter (where ${le.kind} = 'recompense')::int`,
          before: sql<number>`coalesce(sum(${le.visits}) filter (where (${le.createdAt} at time zone 'Europe/Paris')::date < ${program.startsOn}::date), 0)::int`,
        })
        .from(le)
        .innerJoin(c, eq(c.id, le.customerId))
        .where(
          and(
            eq(le.organizationId, organizationId),
            eq(le.establishmentId, program.establishmentId),
            isNull(c.anonymizedAt),
            onlyCustomers(le.customerId),
          ),
        )
        .groupBy(le.customerId),
  ]);
  const m = new Map<string, { visits: number; adjustments: number; consumed: number; rewards: number }>();
  for (const v of visits)
    if (v.customerId) m.set(v.customerId, { visits: v.n, adjustments: 0, consumed: 0, rewards: 0 });
  for (const e of events) {
    const x = m.get(e.customerId) ?? { visits: 0, adjustments: 0, consumed: 0, rewards: 0 };
    // Date de départ avancée (« nouvelle saison ») : les visites d'avant ne comptent plus, mais les récompenses déjà
    // remises avec elles restaient à rembourser, et le client repartait avec une dette invisible (C04-156).
    const debt = Math.max(0, -e.before);
    m.set(e.customerId, { ...x, adjustments: e.adjustments, consumed: e.consumed - debt, rewards: e.rewards });
  }
  return m;
}

/** Compteurs et état d'un seul client (carte de fidélité, v0.571). */
export async function customerCounts(
  organizationId: string,
  program: Program,
  customerId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  const x = (await counts(organizationId, program, today, [customerId], dbx)).get(customerId) ?? {
    visits: 0,
    adjustments: 0,
    consumed: 0,
    rewards: 0,
  };
  return { ...x, state: loyaltyState(x, program.visitsPerReward) };
}

/**
 * Récompenses disponibles par client pour un établissement (programme actif), utilisé par les segments de campagne.
 * Sans programme actif : carte vide.
 */
export async function loyaltyStatesFor(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  /** Seulement ces clients (liste des réservations) ; null : tous. */
  customerIds: string[] | null = null,
): Promise<{ program: Program; states: Map<string, LoyaltyState> } | null> {
  const lp = schema.loyaltyPrograms;
  const [program] = await dbx
    .select()
    .from(lp)
    .where(and(eq(lp.organizationId, organizationId), eq(lp.establishmentId, establishmentId), eq(lp.active, true)));
  if (!program) return null;
  const m = await counts(organizationId, program, today, customerIds, dbx);
  return {
    program,
    states: new Map([...m.entries()].map(([id, x]) => [id, loyaltyState(x, program.visitsPerReward)])),
  };
}

export interface LoyaltyMember {
  customerId: string;
  firstName: string | null;
  lastName: string;
  vip: boolean;
  visits: number;
  adjustments: number;
  rewards: number;
  state: LoyaltyState;
}

/** Tableau du programme : membres (une carte, une visite ou un mouvement), récompenses disponibles d'abord. */
export async function loyaltyOverview(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.view");
  const program = await getProgram(ctx, establishmentId, dbx);
  if (!program) return { program: null, members: [] as LoyaltyMember[], totals: null };
  const m = await counts(ctx.organizationId, program, today, null, dbx);
  const lc = schema.loyaltyCards;
  const cards = await dbx
    .select({ customerId: lc.customerId })
    .from(lc)
    .innerJoin(schema.customers, eq(schema.customers.id, lc.customerId))
    .where(
      and(
        eq(lc.organizationId, ctx.organizationId),
        eq(lc.establishmentId, establishmentId),
        isNull(schema.customers.anonymizedAt),
      ),
    );
  // Inscrit par le QR mais pas encore tamponné : il a sa carte, il est membre (C04-265).
  for (const { customerId } of cards)
    if (!m.has(customerId)) m.set(customerId, { visits: 0, adjustments: 0, consumed: 0, rewards: 0 });
  const ids = [...m.keys()];
  const people = ids.length
    ? await dbx
        .select({
          id: schema.customers.id,
          firstName: schema.customers.firstName,
          lastName: schema.customers.lastName,
          vip: schema.customers.vip,
        })
        .from(schema.customers)
        .where(and(eq(schema.customers.organizationId, ctx.organizationId), anyUuid(schema.customers.id, ids)))
    : [];
  const members: LoyaltyMember[] = people
    .map((p) => {
      const x = m.get(p.id)!;
      return {
        customerId: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        vip: p.vip,
        visits: x.visits,
        adjustments: x.adjustments,
        rewards: x.rewards,
        state: loyaltyState(x, program.visitsPerReward),
      };
    })
    .sort(
      (a, b) =>
        b.state.available - a.state.available ||
        b.state.progress - a.state.progress ||
        a.lastName.localeCompare(b.lastName, "fr"),
    );
  const le = schema.loyaltyEvents;
  const [recent] = await dbx
    .select({ n: sql<number>`count(*)::int` })
    .from(le)
    .where(
      and(
        eq(le.organizationId, ctx.organizationId),
        eq(le.establishmentId, establishmentId),
        eq(le.kind, "recompense"),
        sql`${le.createdAt} >= now() - interval '30 days'`,
      ),
    );
  return {
    program,
    members,
    totals: {
      members: members.length,
      rewardsAvailable: members.reduce((s, x) => s + x.state.available, 0),
      oneVisitAway: members.filter((x) => x.state.available === 0 && x.state.toNext === 1).length,
      rewardsLast30Days: recent?.n ?? 0,
    },
  };
}

/** Carte de fidélité d'un client : un bloc par établissement accessible qui a un programme. */
export async function customerLoyalty(ctx: AccessContext, customerId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.view");
  const customer = await loadCustomer(ctx, customerId, dbx).catch(() => {
    throw new LoyaltyError("Client introuvable.", { code: "introuvable" });
  });
  const ests = await resolveEstablishmentScope(ctx, "all", dbx);
  if (!ests.length || customer.anonymizedAt) return [];
  const lp = schema.loyaltyPrograms,
    le = schema.loyaltyEvents;
  const programs = await dbx
    .select({ p: lp, establishment: schema.establishments.name })
    .from(lp)
    .innerJoin(schema.establishments, eq(schema.establishments.id, lp.establishmentId))
    .where(and(eq(lp.organizationId, ctx.organizationId), inArray(lp.establishmentId, ests)))
    .orderBy(schema.establishments.name)
    .then((l) => rangerParNom(l, (x) => x.establishment));
  const out = [];
  for (const { p, establishment } of programs) {
    const x = (await counts(ctx.organizationId, p, today, [customerId], dbx)).get(customerId) ?? {
      visits: 0,
      adjustments: 0,
      consumed: 0,
      rewards: 0,
    };
    const history = await dbx
      .select({
        id: le.id,
        kind: le.kind,
        visits: le.visits,
        label: le.label,
        createdAt: le.createdAt,
        by: schema.users.displayName,
      })
      .from(le)
      .leftJoin(schema.users, eq(schema.users.id, le.createdBy))
      .where(
        and(
          eq(le.organizationId, ctx.organizationId),
          eq(le.establishmentId, p.establishmentId),
          eq(le.customerId, customerId),
        ),
      )
      .orderBy(desc(le.createdAt))
      .limit(LOYALTY_HISTORY_MAX);
    const [card] = await dbx
      .select({ code: schema.loyaltyCards.code })
      .from(schema.loyaltyCards)
      .where(
        and(
          eq(schema.loyaltyCards.organizationId, ctx.organizationId),
          eq(schema.loyaltyCards.establishmentId, p.establishmentId),
          eq(schema.loyaltyCards.customerId, customerId),
        ),
      );
    out.push({
      program: p,
      establishment,
      /** Numéro de la carte de fidélité du client (v0.571), null s'il n'en a pas. */
      card: card?.code ?? null,
      visits: x.visits,
      adjustments: x.adjustments,
      rewards: x.rewards,
      state: loyaltyState(x, p.visitsPerReward),
      history,
    });
  }
  return out;
}

async function activeProgramFor(ctx: AccessContext, establishmentId: string, tx: DB) {
  await requireEstablishment(ctx, establishmentId, tx);
  const lp = schema.loyaltyPrograms;
  // Verrou sur le programme : deux remises simultanées ne peuvent pas consommer la même récompense.
  const [p] = await tx
    .select()
    .from(lp)
    .where(and(eq(lp.organizationId, ctx.organizationId), eq(lp.establishmentId, establishmentId)))
    .for("update");
  if (!p) throw new LoyaltyError("Aucun programme de fidélité dans cet établissement.");
  if (!p.active) throw new LoyaltyError("Programme de fidélité en pause : réactivez-le pour enregistrer un mouvement.");
  return p;
}

/**
 * Client d'un mouvement de fidélité. Un client inscrit par la carte de fidélité n'a souvent aucune réservation : pour un
 * accès limité à certains établissements, sa carte dans l'établissement du mouvement (déjà vérifié) suffit (bug du
 * 22/12/2026 : « Client introuvable » au premier tampon scanné depuis l'appli Marketing).
 */
async function customerFor(ctx: AccessContext, customerId: string, establishmentId: string, tx: DB) {
  const introuvable = () => new LoyaltyError("Client introuvable.", { code: "introuvable" });
  const c = await loadCustomer(ctx, customerId, tx).catch(async () => {
    const lc = schema.loyaltyCards,
      cu = schema.customers;
    const [row] = await tx
      .select({ customer: cu })
      .from(lc)
      .innerJoin(cu, eq(cu.id, lc.customerId))
      .where(
        and(
          eq(lc.organizationId, ctx.organizationId),
          eq(lc.establishmentId, establishmentId),
          eq(lc.customerId, customerId),
          eq(cu.organizationId, ctx.organizationId),
        ),
      )
      .limit(1);
    if (!row) throw introuvable();
    return row.customer;
  });
  if (c.anonymizedAt) throw new LoyaltyError("Fiche anonymisée : plus de mouvement de fidélité possible.");
  return c;
}

/** Remise d'une récompense : retire N visites du solde, refusée sans récompense disponible. */
export async function redeemReward(
  ctx: AccessContext,
  input: { establishmentId: string; customerId: string },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "customers.manage");
  return redeemRewardChecked(ctx, input, today, dbx);
}

/**
 * Remise sans contrôle de droit : seulement après celui de l'appelant (carte scannée par l'équipe Marketing, v0.654.2 :
 * `loyalty-cards.ts`, `canStampCards`). Le reste (établissement, programme actif, solde) est contrôlé ici.
 */
export async function redeemRewardChecked(
  ctx: AccessContext,
  input: { establishmentId: string; customerId: string },
  today: string,
  dbx: DB = defaultDb,
) {
  const v = z
    .object({
      establishmentId: z.string().uuid("Établissement obligatoire"),
      customerId: z.string().uuid("Client introuvable"),
    })
    .parse(input);
  return dbx.transaction(async (t) => {
    const tx = t;
    // Solde relu sous verrou : deux remises en même temps ne donnent jamais deux récompenses pour une seule gagnée.
    await unSeulGeste(tx, `fidelite:${v.customerId}`);
    const p = await activeProgramFor(ctx, v.establishmentId, tx);
    await customerFor(ctx, v.customerId, v.establishmentId, tx);
    const x = (await counts(ctx.organizationId, p, today, [v.customerId], tx)).get(v.customerId) ?? {
      visits: 0,
      adjustments: 0,
      consumed: 0,
      rewards: 0,
    };
    const st = loyaltyState(x, p.visitsPerReward);
    if (st.available < 1) throw new LoyaltyError(`Pas encore de récompense : ${pluriel(st.toNext, "visite")} à venir.`);
    // Bouton touché de nouveau après une coupure : la première remise était passée, une deuxième récompense partait (C04-068).
    const remise = { organizationId: ctx.organizationId, establishmentId: v.establishmentId, customerId: v.customerId };
    if (await dejaSaisi(tx, schema.loyaltyEvents, `fidelite:${v.customerId}`, { ...remise, kind: "recompense" }))
      throw new LoyaltyError(
        "Récompense déjà remise il y a moins d'une minute. Pour en remettre une deuxième, patientez une minute.",
      );
    const [row] = await tx
      .insert(schema.loyaltyEvents)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: v.establishmentId,
        customerId: v.customerId,
        kind: "recompense",
        visits: -p.visitsPerReward,
        label: p.rewardLabel,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loyalty.redeem",
      entityType: "customer",
      entityId: v.customerId,
      after: { establishmentId: v.establishmentId, reward: p.rewardLabel, visits: p.visitsPerReward },
    });
    return {
      event: row!,
      remaining: loyaltyState({ ...x, consumed: x.consumed + p.visitsPerReward }, p.visitsPerReward),
    };
  });
}

/** Ajustement manuel motivé ; le solde ne peut pas devenir négatif. */
export async function adjustLoyalty(ctx: AccessContext, input: AdjustmentInput, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  return adjustLoyaltyChecked(ctx, input, today, dbx, true);
}

/** Ajustement sans contrôle de droit : seulement pour le tampon d'une carte, après `canStampCards` (v0.654.2). */
export async function adjustLoyaltyChecked(
  ctx: AccessContext,
  input: AdjustmentInput,
  today: string,
  dbx: DB = defaultDb,
  /** Correction saisie dans la fiche client : envoyée deux fois, elle ne compte qu'une fois. */
  uneFois = false,
) {
  const v = adjustmentSchema.parse(input);
  return dbx.transaction(async (t) => {
    const tx = t;
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId: v.establishmentId,
      customerId: v.customerId,
      kind: "ajustement",
      visits: v.visits,
      label: v.reason,
      createdBy: ctx.userId,
    };
    await unSeulGeste(tx, `fidelite:${v.customerId}`);
    const deja =
      uneFois &&
      (await dejaSaisi(tx, schema.loyaltyEvents, `fidelite:${v.customerId}`, saisie, {
        organizationId: ctx.organizationId,
        customerId: v.customerId,
      }));
    const p = await activeProgramFor(ctx, v.establishmentId, tx);
    await customerFor(ctx, v.customerId, v.establishmentId, tx);
    const x = (await counts(ctx.organizationId, p, today, [v.customerId], tx)).get(v.customerId) ?? {
      visits: 0,
      adjustments: 0,
      consumed: 0,
      rewards: 0,
    };
    if (deja) return loyaltyState(x, p.visitsPerReward);
    const next = { ...x, adjustments: x.adjustments + v.visits };
    // Seul un retrait est refusé : un tampon ajouté à un solde négatif (venue corrigée après une récompense) passe.
    if (v.visits < 0 && next.visits + next.adjustments - next.consumed < 0)
      throw new LoyaltyError("Le solde de visites ne peut pas devenir négatif.");
    await tx.insert(schema.loyaltyEvents).values(saisie);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "loyalty.adjust",
      entityType: "customer",
      entityId: v.customerId,
      after: { establishmentId: v.establishmentId, visits: v.visits, reason: v.reason },
    });
    return loyaltyState(next, p.visitsPerReward);
  });
}
