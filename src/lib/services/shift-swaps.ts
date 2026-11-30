/**
 * Échanges de shift entre salariés (v0.101, application salarié).
 * 1. Le salarié propose, depuis son planning publié, de donner un de ses shifts à venir à un collègue du même
 *    établissement (cession), ou de l'échanger contre un shift à venir de ce collègue (échange).
 * 2. Le collègue accepte ou refuse depuis son espace.
 * 3. Un responsable (team.manage) valide ou refuse ; le planning ne change qu'à cette validation, après une dernière
 *    vérification : shifts inchangés depuis la demande, pas encore validés, à venir, et aucun chevauchement créé.
 * Le salarié ne voit que ses propres demandes ; la direction filtre par organisation et établissement. Tout est audité.
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, mondayOf } from "@/lib/team/planning";
import { shiftSnapshot, swapOverlap, SWAP_HORIZON_DAYS } from "@/lib/team/swaps";
import { writeAudit } from "./audit";
import { requireEstablishment } from "./scope";
import { activeMailConfig, enqueueMail } from "./mail";
import { shiftSwapMail } from "@/lib/mail/messages";

export class SwapError extends Error {}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Shift = typeof schema.shifts.$inferSelect;
type Employee = typeof schema.employees.$inferSelect;

const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const todayParis = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const name = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();
const describe = (s: { date: string; startTime: string; endTime: string }) => `${frDate(s.date)} ${s.startTime.slice(0, 5)} – ${s.endTime.slice(0, 5)}`;
const frDate = (d: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${d}T12:00:00Z`));

export const SWAP_STATUS_LABEL: Record<string, string> = {
  attente_collegue: "En attente du collègue", attente_responsable: "En attente du responsable", acceptee: "Validé", refusee: "Refusé", annulee: "Annulé", expiree: "Expiré",
};
const OPEN = ["attente_collegue", "attente_responsable"] as const;

/** Fiches actives du compte connecté (un salarié peut travailler dans plusieurs établissements). */
async function myFiches(ctx: AccessContext, dbx: DB | Tx) {
  assertPermission(ctx, "self.view");
  return dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId), eq(schema.employees.userId, ctx.userId), isNull(schema.employees.archivedAt)));
}

async function isPublished(dbx: DB | Tx, establishmentId: string, date: string) {
  const [w] = await dbx.select({ p: schema.planningWeeks.publishedAt }).from(schema.planningWeeks)
    .where(and(eq(schema.planningWeeks.establishmentId, establishmentId), eq(schema.planningWeeks.weekStart, mondayOf(date))));
  return !!w?.p;
}

/** Shift du salarié connecté qu'il peut proposer : à lui, à venir, publié, pas encore validé. */
async function ownShift(ctx: AccessContext, shiftId: string, dbx: DB | Tx) {
  if (!isUuid(shiftId)) throw new SwapError("Shift introuvable.");
  const fiches = await myFiches(ctx, dbx);
  const [s] = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.organizationId, ctx.organizationId)));
  const me = s ? fiches.find((f) => f.id === s.employeeId) : undefined;
  if (!s || !me) throw new SwapError("Ce shift n'est pas le vôtre.");
  if (s.date < todayParis()) throw new SwapError("Ce shift est passé.");
  if (s.validatedAt) throw new SwapError("Ce shift est déjà validé.");
  if (!(await isPublished(dbx, s.establishmentId, s.date))) throw new SwapError("Ce planning n'est pas encore publié.");
  return { s, me };
}

/**
 * Pour un de mes shifts : collègues du même établissement qui peuvent répondre (compte relié à leur fiche),
 * leurs shifts à venir publiés (pour un échange) et s'ils travaillent déjà en même temps.
 */
export async function swapOptions(ctx: AccessContext, shiftId: string, dbx: DB = defaultDb) {
  const { s, me } = await ownShift(ctx, shiftId, dbx);
  const colleagues = await dbx.select().from(schema.employees).where(and(eq(schema.employees.organizationId, ctx.organizationId),
    eq(schema.employees.establishmentId, s.establishmentId), isNull(schema.employees.archivedAt), isNotNull(schema.employees.userId), ne(schema.employees.id, me.id)))
    .orderBy(asc(schema.employees.team), asc(sql`lower(${schema.employees.firstName})`));
  const ids = colleagues.map((c) => c.id);
  const until = addDays(todayParis(), SWAP_HORIZON_DAYS);
  const theirs = ids.length ? await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.organizationId, ctx.organizationId), eq(schema.shifts.establishmentId, s.establishmentId),
    inArray(schema.shifts.employeeId, ids), gte(schema.shifts.date, todayParis()), sql`${schema.shifts.date} <= ${until}`, isNull(schema.shifts.validatedAt)))
    .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)) : [];
  const published = new Map<string, boolean>();
  for (const d of new Set(theirs.map((x) => mondayOf(x.date)))) published.set(d, await isPublished(dbx, s.establishmentId, d));
  const sameDay = theirs.filter((x) => x.date === s.date);
  return {
    shift: { id: s.id, date: s.date, startTime: s.startTime.slice(0, 5), endTime: s.endTime.slice(0, 5), team: s.team, label: describe(s) },
    colleagues: colleagues.map((c) => ({
      id: c.id, name: name(c), team: c.team,
      busy: sameDay.some((x) => x.employeeId === c.id && swapOverlap(x, s)),
      shifts: theirs.filter((x) => x.employeeId === c.id && published.get(mondayOf(x.date)) && x.id !== s.id)
        .map((x) => ({ id: x.id, date: x.date, label: describe(x) })),
    })),
  };
}

export const proposeSchema = z.object({
  shiftId: z.string().uuid("Shift introuvable"),
  toEmployeeId: z.string().uuid("Choisissez un collègue"),
  counterShiftId: z.string().optional().nullable().transform((v) => v || null).refine((v) => v === null || isUuid(v), "Shift du collègue invalide"),
  message: z.string().trim().max(300).optional().nullable().transform((v) => v || null),
});

/** Propose une cession ou un échange ; le collègue est prévenu (e-mail si la boîte d'envoi est configurée). */
export async function proposeSwap(ctx: AccessContext, input: z.input<typeof proposeSchema>, dbx: DB = defaultDb) {
  const v = proposeSchema.parse(input);
  const { s, me } = await ownShift(ctx, v.shiftId, dbx);
  const [to] = await dbx.select().from(schema.employees).where(and(eq(schema.employees.id, v.toEmployeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!to || to.id === me.id || to.establishmentId !== s.establishmentId || to.archivedAt) throw new SwapError("Choisissez un collègue de votre établissement.");
  if (!to.userId) throw new SwapError("Ce collègue n'a pas encore accès à ALTAIR : il ne pourrait pas répondre.");
  let counter: Shift | null = null;
  if (v.counterShiftId) {
    const [c] = await dbx.select().from(schema.shifts).where(and(eq(schema.shifts.id, v.counterShiftId), eq(schema.shifts.organizationId, ctx.organizationId)));
    if (!c || c.employeeId !== to.id) throw new SwapError("Ce shift n'est pas celui de ce collègue.");
    if (c.date < todayParis() || c.validatedAt) throw new SwapError("Le shift du collègue doit être à venir.");
    if (!(await isPublished(dbx, c.establishmentId, c.date))) throw new SwapError("Le planning de ce shift n'est pas encore publié.");
    counter = c;
  }
  const open = await dbx.select({ id: schema.shiftSwaps.id }).from(schema.shiftSwaps)
    .where(and(eq(schema.shiftSwaps.organizationId, ctx.organizationId), inArray(schema.shiftSwaps.status, [...OPEN]),
      or(eq(schema.shiftSwaps.shiftId, s.id), eq(schema.shiftSwaps.counterShiftId, s.id), ...(counter ? [eq(schema.shiftSwaps.shiftId, counter.id), eq(schema.shiftSwaps.counterShiftId, counter.id)] : []))));
  if (open.length) throw new SwapError("Un échange est déjà en cours pour ce shift : attendez la réponse ou annulez-le.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx.insert(schema.shiftSwaps).values({
      organizationId: ctx.organizationId, establishmentId: s.establishmentId, shiftId: s.id, fromEmployeeId: me.id, toEmployeeId: to.id,
      counterShiftId: counter?.id ?? null, shiftSnapshot: shiftSnapshot(s), counterSnapshot: counter ? shiftSnapshot(counter) : null,
      message: v.message, createdBy: ctx.userId,
    }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift_swap.propose", entityType: "shift_swap", entityId: row!.id,
      after: { shiftId: s.id, toEmployeeId: to.id, counterShiftId: counter?.id ?? null } });
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (cfg && to.email) await enqueueMail(tx, ctx.organizationId, { kind: "echange_shift", to: to.email, ...shiftSwapMail({ step: "ask", firstName: to.firstName, from: name(me), give: describe(s), take: counter ? describe(counter) : null, message: v.message, link: `${cfg.appUrl}/moi/echanges`, sender: cfg.senderName }) }, cfg);
    return row!;
  });
}

async function loadSwap(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new SwapError("Échange introuvable.");
  const [r] = await dbx.select().from(schema.shiftSwaps).where(and(eq(schema.shiftSwaps.id, id), eq(schema.shiftSwaps.organizationId, ctx.organizationId)));
  if (!r) throw new SwapError("Échange introuvable.");
  return r;
}

/** Réponse du collègue : accepter transmet au responsable, refuser clôt la demande. */
export async function answerSwap(ctx: AccessContext, id: string, accept: boolean, dbx: DB = defaultDb) {
  const fiches = await myFiches(ctx, dbx);
  const r = await loadSwap(ctx, id, dbx);
  if (!fiches.some((f) => f.id === r.toEmployeeId)) throw new SwapError("Cette demande ne vous est pas adressée.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx.update(schema.shiftSwaps).set({ status: accept ? "attente_responsable" : "refusee", colleagueAnsweredAt: new Date() })
      .where(and(eq(schema.shiftSwaps.id, id), eq(schema.shiftSwaps.status, "attente_collegue"))).returning();
    if (!done) throw new SwapError("Cette demande n'attend plus votre réponse.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: accept ? "shift_swap.colleague_accept" : "shift_swap.colleague_refuse", entityType: "shift_swap", entityId: id });
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (!cfg) return;
    const people = await tx.select().from(schema.employees).where(inArray(schema.employees.id, [r.fromEmployeeId, r.toEmployeeId]));
    const from = people.find((p) => p.id === r.fromEmployeeId), to = people.find((p) => p.id === r.toEmployeeId);
    if (!from || !to) return;
    if (accept) {
      await enqueueMail(tx, ctx.organizationId, { kind: "echange_shift", to: cfg.address, ...shiftSwapMail({ step: "manager", firstName: "", from: name(from), to: name(to), give: snapshotLabel(r.shiftSnapshot), take: r.counterSnapshot ? snapshotLabel(r.counterSnapshot) : null, message: r.message, link: `${cfg.appUrl}/equipe/demandes`, sender: cfg.senderName }) }, cfg);
    } else if (from.email) {
      await enqueueMail(tx, ctx.organizationId, { kind: "echange_shift", to: from.email, ...shiftSwapMail({ step: "refused", firstName: from.firstName, from: name(to), give: snapshotLabel(r.shiftSnapshot), take: null, message: null, link: `${cfg.appUrl}/moi/echanges`, sender: cfg.senderName }) }, cfg);
    }
  });
}

/** Le demandeur retire sa demande tant qu'elle n'est pas tranchée. */
export async function cancelSwap(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const fiches = await myFiches(ctx, dbx);
  const r = await loadSwap(ctx, id, dbx);
  if (!fiches.some((f) => f.id === r.fromEmployeeId)) throw new SwapError("Seul le demandeur peut annuler.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx.update(schema.shiftSwaps).set({ status: "annulee" }).where(and(eq(schema.shiftSwaps.id, id), inArray(schema.shiftSwaps.status, [...OPEN]))).returning();
    if (!done) throw new SwapError("Cette demande est déjà tranchée.");
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift_swap.cancel", entityType: "shift_swap", entityId: id });
  });
}

const snapshotLabel = (snap: string) => {
  const [date, start, end] = snap.split("|");
  return date && start && end ? describe({ date, startTime: start, endTime: end }) : "shift";
};

/** Mes demandes envoyées et reçues (les 30 dernières). */
export async function mySwaps(ctx: AccessContext, dbx: DB = defaultDb) {
  const fiches = await myFiches(ctx, dbx);
  if (!fiches.length) return { sent: [], received: [] };
  const ids = fiches.map((f) => f.id);
  const rows = await dbx.select().from(schema.shiftSwaps).where(and(eq(schema.shiftSwaps.organizationId, ctx.organizationId),
    or(inArray(schema.shiftSwaps.fromEmployeeId, ids), inArray(schema.shiftSwaps.toEmployeeId, ids)))).orderBy(desc(schema.shiftSwaps.createdAt)).limit(30);
  const people = await peopleOf(dbx, rows);
  const view = (r: typeof rows[number]) => ({
    id: r.id, status: r.status, message: r.message, decisionNote: r.decisionNote, createdAt: r.createdAt,
    from: people.get(r.fromEmployeeId) ?? "", to: people.get(r.toEmployeeId) ?? "",
    give: snapshotLabel(r.shiftSnapshot), take: r.counterSnapshot ? snapshotLabel(r.counterSnapshot) : null,
  });
  return { sent: rows.filter((r) => ids.includes(r.fromEmployeeId)).map(view), received: rows.filter((r) => ids.includes(r.toEmployeeId)).map(view) };
}

async function peopleOf(dbx: DB | Tx, rows: { fromEmployeeId: string; toEmployeeId: string }[]) {
  const ids = [...new Set(rows.flatMap((r) => [r.fromEmployeeId, r.toEmployeeId]))];
  const emps = ids.length ? await dbx.select({ id: schema.employees.id, firstName: schema.employees.firstName, lastName: schema.employees.lastName }).from(schema.employees).where(inArray(schema.employees.id, ids)) : [];
  return new Map(emps.map((e) => [e.id, name(e)]));
}

/** Demandes reçues qui attendent ma réponse (pastille de l'espace salarié). */
export async function mySwapsToAnswer(ctx: AccessContext, dbx: DB = defaultDb) {
  try { assertPermission(ctx, "self.view"); } catch { return 0; }
  const fiches = await myFiches(ctx, dbx);
  if (!fiches.length) return 0;
  const [r] = await dbx.select({ n: sql<number>`count(*)::int` }).from(schema.shiftSwaps)
    .where(and(inArray(schema.shiftSwaps.toEmployeeId, fiches.map((f) => f.id)), eq(schema.shiftSwaps.status, "attente_collegue")));
  return r?.n ?? 0;
}

/** Côté direction : échanges des établissements accessibles, à valider d'abord, puis les 20 derniers tranchés. */
export async function listSwaps(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!allowed.length) return { pending: [], waiting: [], decided: [] };
  const rows = await dbx.select().from(schema.shiftSwaps).where(and(eq(schema.shiftSwaps.organizationId, ctx.organizationId), inArray(schema.shiftSwaps.establishmentId, allowed)))
    .orderBy(desc(schema.shiftSwaps.createdAt)).limit(200);
  const people = await peopleOf(dbx, rows);
  const view = (r: typeof rows[number]) => ({
    id: r.id, status: r.status, message: r.message, decisionNote: r.decisionNote, createdAt: r.createdAt, decidedAt: r.decidedAt,
    from: people.get(r.fromEmployeeId) ?? "", to: people.get(r.toEmployeeId) ?? "",
    give: snapshotLabel(r.shiftSnapshot), take: r.counterSnapshot ? snapshotLabel(r.counterSnapshot) : null,
  });
  return {
    pending: rows.filter((r) => r.status === "attente_responsable").map(view),
    waiting: rows.filter((r) => r.status === "attente_collegue").map(view),
    decided: rows.filter((r) => !OPEN.includes(r.status as (typeof OPEN)[number])).slice(0, 20).map(view),
  };
}

export async function pendingSwapCount(ctx: AccessContext, dbx: DB = defaultDb) {
  if (!hasPermission(ctx.role, "team.view")) return 0;
  const rows = await dbx.select({ est: schema.shiftSwaps.establishmentId }).from(schema.shiftSwaps)
    .where(and(eq(schema.shiftSwaps.organizationId, ctx.organizationId), eq(schema.shiftSwaps.status, "attente_responsable")));
  return rows.filter((r) => canAccessEstablishment(ctx, r.est)).length;
}

/** Pourquoi l'échange ne peut plus se faire tel que demandé, ou null. */
async function staleReason(tx: Tx, r: typeof schema.shiftSwaps.$inferSelect, today: string): Promise<string | null> {
  const load = async (id: string | null) => (id ? (await tx.select().from(schema.shifts).where(eq(schema.shifts.id, id)))[0] ?? null : null);
  const s = await load(r.shiftId);
  if (!s || s.employeeId !== r.fromEmployeeId || shiftSnapshot(s) !== r.shiftSnapshot) return "le shift a été modifié depuis la demande";
  if (s.validatedAt || s.date < today) return "le shift est passé ou déjà validé";
  if (r.counterSnapshot) {
    const c = await load(r.counterShiftId);
    if (!c || c.employeeId !== r.toEmployeeId || shiftSnapshot(c) !== r.counterSnapshot) return "le shift du collègue a été modifié depuis la demande";
    if (c.validatedAt || c.date < today) return "le shift du collègue est passé ou déjà validé";
  }
  return null;
}

/** Chevauchement que l'échange créerait pour `employeeId` le jour du shift reçu, sans compter le shift qu'il cède. */
async function overlapFor(tx: Tx, employeeId: string, incoming: Shift, leaving: string | null) {
  const days = [addDays(incoming.date, -1), incoming.date, addDays(incoming.date, 1)];
  const theirs = await tx.select().from(schema.shifts).where(and(eq(schema.shifts.employeeId, employeeId), inArray(schema.shifts.date, days)));
  return theirs.find((x) => x.id !== leaving && x.id !== incoming.id && swapOverlap(x, incoming)) ?? null;
}

/**
 * Validation par un responsable : revérifie tout puis change le planning (les shifts changent de salarié et d'équipe),
 * marque la semaine publiée « modifiée » et prévient les deux salariés. Refuser garde une trace avec le motif.
 */
export async function decideSwap(ctx: AccessContext, id: string, accept: boolean, note?: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const r = await loadSwap(ctx, id, dbx);
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.status !== "attente_responsable") throw new SwapError(r.status === "attente_collegue" ? "Le collègue n'a pas encore accepté." : "Cet échange est déjà tranché.");
  const decisionNote = note?.trim().slice(0, 500) || null;
  return dbx.transaction(async (tx) => {
    const [locked] = await tx.select().from(schema.shiftSwaps).where(and(eq(schema.shiftSwaps.id, id), eq(schema.shiftSwaps.status, "attente_responsable"))).for("update");
    if (!locked) throw new SwapError("Cet échange est déjà tranché.");
    const people = await tx.select().from(schema.employees).where(inArray(schema.employees.id, [r.fromEmployeeId, r.toEmployeeId]));
    const from = people.find((p) => p.id === r.fromEmployeeId) as Employee | undefined, to = people.find((p) => p.id === r.toEmployeeId) as Employee | undefined;
    if (accept) {
      if (!from || !to || from.archivedAt || to.archivedAt) throw new SwapError("Un des deux salariés n'est plus dans les effectifs.");
      const stale = await staleReason(tx, r, todayParis());
      if (stale) throw new SwapError(`Échange impossible : ${stale}. Refusez-le ; le salarié peut en proposer un nouveau.`);
      const [s] = await tx.select().from(schema.shifts).where(eq(schema.shifts.id, r.shiftId!));
      const c = r.counterShiftId ? (await tx.select().from(schema.shifts).where(eq(schema.shifts.id, r.counterShiftId)))[0] ?? null : null;
      const clashTo = await overlapFor(tx, to.id, s!, c?.id ?? null);
      if (clashTo) throw new SwapError(`${to.firstName} travaille déjà ${describe(clashTo)} : l'échange créerait un chevauchement.`);
      if (c) {
        const clashFrom = await overlapFor(tx, from.id, c, s!.id);
        if (clashFrom) throw new SwapError(`${from.firstName} travaille déjà ${describe(clashFrom)} : l'échange créerait un chevauchement.`);
      }
      await tx.update(schema.shifts).set({ employeeId: to.id, team: to.team, updatedAt: new Date() }).where(eq(schema.shifts.id, s!.id));
      if (c) await tx.update(schema.shifts).set({ employeeId: from.id, team: from.team, updatedAt: new Date() }).where(eq(schema.shifts.id, c.id));
      for (const d of new Set([s!.date, ...(c ? [c.date] : [])])) {
        await tx.update(schema.planningWeeks).set({ changedAt: new Date() }).where(and(eq(schema.planningWeeks.establishmentId, r.establishmentId),
          eq(schema.planningWeeks.weekStart, mondayOf(d)), sql`${schema.planningWeeks.publishedAt} is not null`));
      }
      await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "shift.swap", entityType: "shift", entityId: s!.id,
        before: { employeeId: from.id, counter: c ? { id: c.id, employeeId: to.id } : null }, after: { employeeId: to.id, counter: c ? { id: c.id, employeeId: from.id } : null, swapId: id } });
    }
    await tx.update(schema.shiftSwaps).set({ status: accept ? "acceptee" : "refusee", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote }).where(eq(schema.shiftSwaps.id, id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: accept ? "shift_swap.accept" : "shift_swap.refuse", entityType: "shift_swap", entityId: id, after: { note: decisionNote } });
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (cfg) {
      for (const p of [from, to]) {
        if (!p?.email) continue;
        await enqueueMail(tx, ctx.organizationId, { kind: "echange_shift", to: p.email, ...shiftSwapMail({ step: accept ? "accepted" : "refused_manager", firstName: p.firstName, from: from ? name(from) : "", to: to ? name(to) : "", give: snapshotLabel(r.shiftSnapshot), take: r.counterSnapshot ? snapshotLabel(r.counterSnapshot) : null, message: decisionNote, link: `${cfg.appUrl}/moi`, sender: cfg.senderName }) }, cfg);
      }
    }
    return { accepted: accept };
  });
}

/** Planificateur : les demandes ouvertes dont un shift est passé, supprimé ou modifié passent « expirée ». */
export async function expireStaleSwaps(today: string, dbx: DB = defaultDb) {
  const rows = await dbx.select().from(schema.shiftSwaps).where(inArray(schema.shiftSwaps.status, [...OPEN])).limit(500);
  let n = 0;
  for (const r of rows) {
    const stale = await dbx.transaction(async (tx) => {
      const why = await staleReason(tx, r, today);
      if (!why) return false;
      const [done] = await tx.update(schema.shiftSwaps).set({ status: "expiree", decisionNote: why.charAt(0).toUpperCase() + why.slice(1) })
        .where(and(eq(schema.shiftSwaps.id, r.id), inArray(schema.shiftSwaps.status, [...OPEN]))).returning({ id: schema.shiftSwaps.id });
      if (done) await writeAudit(tx, { organizationId: r.organizationId, userId: null, action: "shift_swap.expire", entityType: "shift_swap", entityId: r.id, after: { reason: why } });
      return !!done;
    });
    if (stale) n++;
  }
  return n;
}

