/**
 * Acomptes et saisies sur salaire (v0.267), repris dans l'export du mois pour la ou le comptable.
 * - Acompte : demandé par le salarié depuis son app (« demande ») ou saisi par la direction (accepté d'office) ; la
 *   direction l'accepte ou le refuse. Un acompte porte sur un mois.
 * - Saisie sur salaire : montant retenu chaque mois sur une période (créancier, référence), saisi par la direction.
 * Montants individuels : droit « team.sensitive » (direction, comptable) ; audit de chaque écriture. ALTAIR ne calcule
 * pas la quotité saisissable : le montant vient de l'acte de saisie transmis par le greffe ou le créancier.
 */
import { anneeInvraisemblable, anneePlausible } from "@/lib/team/date-plausible";
import { deNom } from "@/lib/format/lieu";
import { addMonths, monthName } from "@/lib/team/transport";
import { toDecimal } from "@/lib/finance/decimal";
import { deMois } from "@/lib/home/dates";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { pointerMail } from "@/lib/mail/messages";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { contractDates, myEmployee } from "@/lib/services/team/my-employee";
import { monthAfterContract } from "@/lib/team/hr";
import { payExceededBy } from "@/lib/team/salary";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { assertPeriodOpen, closedMonthsIn, monthBounds, monthLabel } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";

export class PayrollDeductionError extends DomainError {}

/**
 * Mois verrouillé (C02-053) : le montant est déjà parti chez la comptable, il ne change plus sans déverrouiller.
 * `monthTo` null = ligne qui court « jusqu'à nouvel ordre ».
 */
const assertMonthsOpen = (
  dbx: Pick<DB, "select">,
  r: { organizationId: string; establishmentId: string; monthFrom: string; monthTo: string | null },
) =>
  assertPeriodOpen(
    dbx,
    r.organizationId,
    r.establishmentId,
    { from: `${r.monthFrom}-01`, to: r.monthTo ? monthBounds(r.monthTo).to : "9999-12-31" },
    (m) => new PayrollDeductionError(m),
  );
const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
const month = z.string().regex(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/, "Mois au format AAAA-MM");
const amount = z
  .string()
  .trim()
  .transform((v) => typedNumber(v))
  .refine(
    (v) => /^\d{1,6}(\.\d{1,2})?$/.test(v) && Number(v.replace(".", "")) > 0,
    "Montant : nombre positif en € (ex. 300 ou 152,40)",
  );
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const deductionSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    employeeId: z.string().uuid("Salarié obligatoire"),
    kind: z.enum(["acompte", "saisie"]),
    monthFrom: month.superRefine(anneePlausible({ avant: 3, apres: 1 })),
    monthTo: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(v), "Mois de fin au format AAAA-MM")
      .superRefine(anneePlausible({ apres: 10 })),
    amount,
    creditor: optText(160),
    note: optText(500),
    /** Acompte déjà remis : date du versement. Vide : accordé, à verser depuis RH › Acomptes. */
    paidOn: optText(10)
      .refine(
        (v) => v === null || isCalendarDay(v),
        "Date de versement incomplète : choisissez le jour, le mois et l'année.",
      )
      .superRefine(anneePlausible({ avant: 3, apres: 1 })),
  })
  .superRefine((d, ctx) => {
    if (d.kind === "saisie" && !d.creditor)
      ctx.addIssue({
        code: "custom",
        path: ["creditor"],
        message: "Créancier ou organisme obligatoire (ex. Trésor public, greffe)",
      });
    if (d.monthTo && d.monthTo < d.monthFrom)
      ctx.addIssue({ code: "custom", path: ["monthTo"], message: "Le mois de fin précède le mois de début" });
  })
  .transform((d) => ({
    ...d,
    monthTo: d.kind === "acompte" ? d.monthFrom : d.monthTo,
    creditor: d.kind === "acompte" ? null : d.creditor,
    paidOn: d.kind === "acompte" ? d.paidOn : null,
  }));

export const advanceRequestSchema = z.object({ month, amount, note: optText(500) });

/** Saisie directe par la direction : acompte accordé ou saisie sur salaire, actifs aussitôt. */
export async function createDeduction(ctx: AccessContext, input: z.input<typeof deductionSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  const d = deductionSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const [emp] = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.id, d.employeeId),
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.establishmentId, d.establishmentId),
      ),
    );
  if (!emp) throw new PayrollDeductionError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
  await assertMonthsOpen(dbx, { ...d, organizationId: ctx.organizationId });
  return dbx.transaction(async (tx) => {
    const saisie = { organizationId: ctx.organizationId, ...d, status: "accepte", createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, schema.payrollDeductions, `retenue:${d.employeeId}`, saisie);
    if (deja) return deja;
    const [row] = await tx
      .insert(schema.payrollDeductions)
      .values({
        ...saisie,
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        paidBy: d.paidOn ? ctx.userId : null,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `payroll.${d.kind}.create`,
      entityType: "employee",
      entityId: d.employeeId,
      establishmentId: d.establishmentId,
      after: row,
    });
    return row!;
  });
}

/** Demande d'acompte par le salarié depuis son app : la direction de son établissement est prévenue. */
export async function requestAdvance(
  ctx: AccessContext,
  input: z.input<typeof advanceRequestSchema>,
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new PayrollDeductionError(m));
  const me = await myEmployee(ctx, dbx);
  if (!me || me.archivedAt)
    throw new PayrollDeductionError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
  const v = advanceRequestSchema.parse(input);
  const { from, to } = monthBounds(v.month);
  if ((await closedMonthsIn(dbx, ctx.organizationId, me.establishmentId, from, to)).length)
    throw new PayrollDeductionError(
      `La paie ${deMois(monthLabel(v.month).toLowerCase())} est déjà terminée : choisissez le mois suivant.`,
    );
  // Aucun salaire n'est versé pour un mois commencé après la fin du contrat : rien sur quoi retenir l'acompte.
  const ended = monthAfterContract(await contractDates(ctx.organizationId, me.id, dbx), from, to);
  if (ended)
    throw new PayrollDeductionError(
      `Votre contrat ${ended < jourParis() ? "s'est terminé" : "se termine"} le ${ended.split("-").reverse().join("/")} : pas d'acompte sur la paie ${deMois(monthLabel(v.month).toLowerCase())}.`,
    );
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `retenue:${me.id}`);
    const open = await tx
      .select({ id: schema.payrollDeductions.id })
      .from(schema.payrollDeductions)
      .where(
        and(
          eq(schema.payrollDeductions.employeeId, me.id),
          eq(schema.payrollDeductions.kind, "acompte"),
          eq(schema.payrollDeductions.status, "demande"),
          eq(schema.payrollDeductions.monthFrom, v.month),
        ),
      );
    if (open.length)
      throw new PayrollDeductionError(
        "Vous avez déjà demandé un acompte pour ce mois. Attendez la réponse de votre responsable.",
      );
    const [row] = await tx
      .insert(schema.payrollDeductions)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: me.establishmentId,
        employeeId: me.id,
        kind: "acompte",
        monthFrom: v.month,
        monthTo: v.month,
        amount: v.amount,
        note: v.note,
        status: "demande",
        requestedByEmployee: true,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.acompte.request",
      entityType: "employee",
      entityId: me.id,
      establishmentId: me.establishmentId,
      after: { id: row!.id, month: v.month, amount: v.amount },
    });
    const managers = await membersWith(tx, ctx.organizationId, "team.sensitive", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "acompte_demande",
      ...advanceNotice(me, v.amount, v.month),
      href: "/rh/acomptes",
      establishmentId: me.establishmentId,
      emailSansTelephone: true,
      email: advanceAskedMail(me),
    });
    return row!;
  });
}

/**
 * Le salarié retire sa demande tant qu'elle attend une réponse (montant ou mois mal choisi) : la ligne disparaît, le
 * journal la garde. Sans ce geste, la demande erronée bloquait toute nouvelle demande pour le même mois.
 */
export async function cancelMyAdvance(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new PayrollDeductionError(m));
  const me = await myEmployee(ctx, dbx);
  if (!me) throw new PayrollDeductionError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
  if (!isUuid(id)) throw new PayrollDeductionError("Demande introuvable.", { code: "introuvable" });
  const T = schema.payrollDeductions;
  await dbx.transaction(async (tx) => {
    const [r] = await tx
      .delete(T)
      .where(
        and(
          eq(T.id, id),
          eq(T.organizationId, ctx.organizationId),
          eq(T.employeeId, me.id),
          eq(T.kind, "acompte"),
          eq(T.status, "demande"),
          eq(T.requestedByEmployee, true),
        ),
      )
      .returning();
    if (!r) {
      const [now] = await tx
        .select({ status: T.status })
        .from(T)
        .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId), eq(T.employeeId, me.id)));
      // Déjà retirée, réponse perdue par une coupure de réseau (tour 172) : la ligne n'existe plus, c'est ce qui est demandé.
      if (!now) return;
      throw new PayrollDeductionError(
        "Votre responsable a déjà répondu à cette demande : elle ne peut plus être retirée.",
      );
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.acompte.cancel",
      entityType: "employee",
      entityId: me.id,
      establishmentId: r.establishmentId,
      before: r,
    });
    await settleNotifications(tx, ctx.organizationId, {
      kinds: ["acompte_demande"],
      ...advanceNotice(me, r.amount, r.monthFrom),
    });
  });
}

/** Demandes et acomptes du salarié connecté (les 24 derniers). */
export async function myAdvances(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return [];
  return dbx
    .select()
    .from(schema.payrollDeductions)
    .where(and(eq(schema.payrollDeductions.employeeId, me.id), eq(schema.payrollDeductions.kind, "acompte")))
    .orderBy(sql`${schema.payrollDeductions.status} = 'demande' DESC`, desc(schema.payrollDeductions.createdAt))
    .limit(100);
}

/** Alerte d'une demande d'acompte : même texte à l'envoi et quand elle est traitée. */
export function advanceNotice(e: { firstName: string; lastName: string }, amount: string, month: string) {
  return {
    title: `Demande d'acompte : ${e.firstName} ${e.lastName}`,
    body: `${fmtAmount(amount)} sur la paie ${deMois(monthName(month))}`,
  };
}

/** Pour qui n'a relié aucun téléphone (C16-339) : le montant et le motif restent dans ALTAIR. */
const advanceMail = pointerMail(
  "Votre acompte : du nouveau",
  "Votre responsable a mis à jour votre acompte. La réponse est dans votre espace.",
);

/** Demande reçue par la direction (C16-342) : sans boîte ni téléphone relié, elle attendait dans la cloche. */
export const advanceAskedMail = (e: { firstName: string; lastName: string }) =>
  pointerMail(
    `Demande d'acompte ${deNom(`${e.firstName} ${e.lastName}`)}`,
    `${e.firstName} ${e.lastName} attend votre réponse à sa demande d'acompte. Le montant est dans ALTAIR.`,
  );

/** Réponse à une demande : même texte à l'envoi et quand une annonce plus récente la remplace. */
const decisionNotice = (amount: string, month: string, accept: boolean, note: string | null) => ({
  title: `Demande d'acompte ${accept ? "acceptée" : "refusée"}`,
  body: `${fmtAmount(amount)} sur la paie ${deMois(monthName(month))}${note ? ` · ${note}` : ""}`,
});

export async function decideAdvance(
  ctx: AccessContext,
  id: string,
  accept: boolean,
  dbx: DB = defaultDb,
  note?: string | null,
) {
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(id)) throw new PayrollDeductionError("Demande introuvable.", { code: "introuvable" });
  const T = schema.payrollDeductions;
  const [r] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r) throw new PayrollDeductionError("Demande introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (accept) await assertMonthsOpen(dbx, r);
  await dbx.transaction(async (tx) => {
    const decisionNote = note?.trim().slice(0, 200) || null;
    const [done] = await tx
      .update(T)
      .set({ status: accept ? "accepte" : "refuse", decidedBy: ctx.userId, decidedAt: new Date(), decisionNote })
      .where(and(eq(T.id, id), eq(T.status, "demande")))
      .returning({ id: T.id });
    if (!done) {
      const [now] = await tx.select().from(T).where(eq(T.id, id));
      if (!now) throw new PayrollDeductionError("Le salarié vient de retirer cette demande.", { code: "conflit" });
      // La même réponse qui repart après une coupure de réseau : déjà enregistrée (tour 172).
      const same = now.status === (accept ? "accepte" : "refuse") && now.decidedBy === ctx.userId;
      if (same && now.decidedAt && Date.now() - now.decidedAt.getTime() < 10 * 60_000) return;
      throw new PayrollDeductionError(`Cette demande a déjà été ${now.status === "refuse" ? "refusée" : "acceptée"}.`, {
        code: "conflit",
      });
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: accept ? "payroll.acompte.accept" : "payroll.acompte.refuse",
      entityType: "employee",
      entityId: r.employeeId,
      establishmentId: r.establishmentId,
      after: { id, decisionNote },
    });
    const [e] = await tx
      .select({
        userId: schema.employees.userId,
        firstName: schema.employees.firstName,
        lastName: schema.employees.lastName,
      })
      .from(schema.employees)
      .where(eq(schema.employees.id, r.employeeId));
    if (e)
      await settleNotifications(tx, ctx.organizationId, {
        kinds: ["acompte_demande"],
        ...advanceNotice(e, r.amount, r.monthFrom),
      });
    if (e?.userId && e.userId !== ctx.userId)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "acompte_reponse",
        ...decisionNotice(r.amount, r.monthFrom, accept, decisionNote),
        href: "/mon-planning/acompte",
        emailSansTelephone: true,
        email: advanceMail,
      });
  });
}

/**
 * Arrête une saisie après un dernier mois retenu (C02-052) : mainlevée, dette soldée, ou montant qui change (on arrête puis
 * on ajoute la nouvelle). Sans ce geste, seul « Supprimer » existait et il effaçait aussi les mois déjà retenus.
 */
export async function endDeduction(ctx: AccessContext, id: string, lastMonth: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(id)) throw new PayrollDeductionError("Saisie introuvable.", { code: "introuvable" });
  const last = month.parse(lastMonth);
  const T = schema.payrollDeductions;
  const [seen] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!seen || seen.kind !== "saisie") throw new PayrollDeductionError("Saisie introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, seen.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [r] = await tx.select().from(T).where(eq(T.id, id)).for("update");
    if (!r) throw new PayrollDeductionError("Saisie introuvable.", { code: "introuvable" });
    if (last < r.monthFrom)
      throw new PayrollDeductionError(
        "Le dernier mois retenu précède le début de la saisie. Pour retirer une ligne saisie par erreur : « Supprimer ».",
      );
    if (r.monthTo && last >= r.monthTo)
      throw new PayrollDeductionError(`Cette saisie s'arrête déjà en ${monthLabel(r.monthTo).toLowerCase()}.`);
    // Seuls les mois retirés changent : arrêter après un mois verrouillé reste possible.
    await assertMonthsOpen(tx, { ...r, monthFrom: nextMonth(last) });
    await tx.update(T).set({ monthTo: last }).where(eq(T.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.saisie.end",
      entityType: "employee",
      entityId: r.employeeId,
      establishmentId: r.establishmentId,
      before: { id, monthTo: r.monthTo },
      after: { id, monthTo: last },
    });
  });
}

/**
 * Supprime une ligne saisie par erreur ou un acompte finalement non remis. `unpaidOnly` : la personne a confirmé « il n'a
 * pas été versé » ; si un collègue a noté le versement entre-temps, rien n'est effacé (C02-123).
 */
export async function deleteDeduction(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
  { unpaidOnly = false }: { unpaidOnly?: boolean } = {},
) {
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(id)) throw new PayrollDeductionError("Ligne introuvable.", { code: "introuvable" });
  const T = schema.payrollDeductions;
  const [r] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r) throw new PayrollDeductionError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.status === "accepte") await assertMonthsOpen(dbx, r);
  await dbx.transaction(async (tx) => {
    const [gone] = await tx
      .delete(T)
      .where(and(eq(T.id, id), unpaidOnly ? isNull(T.paidOn) : undefined))
      .returning({ id: T.id });
    if (!gone)
      throw new PayrollDeductionError(
        unpaidOnly
          ? "Cet acompte a été noté versé ou supprimé entre-temps : rechargez la page."
          : "Cette ligne a déjà été supprimée.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `payroll.${r.kind}.delete`,
      entityType: "employee",
      entityId: r.employeeId,
      establishmentId: r.establishmentId,
      before: r,
    });
    // Le salarié avait reçu « Demande d'acompte acceptée » : il apprend aussi que l'acompte est annulé.
    if (r.kind !== "acompte" || r.status !== "accepte" || !r.requestedByEmployee) return;
    const [e] = await tx
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, r.employeeId));
    if (!e?.userId) return;
    // « Acceptée » ou « versé » encore non lue : elle dirait le contraire de celle-ci (C16-308).
    await settleAdvance(tx, ctx, e.userId, r);
    if (e.userId !== ctx.userId)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "acompte_reponse",
        title: "Acompte annulé",
        body: `${fmtAmount(r.amount)} sur la paie ${deMois(monthName(r.monthFrom))} : il ne sera pas déduit de votre paie`,
        href: "/mon-planning/acompte",
        emailSansTelephone: true,
        email: advanceMail,
      });
  });
}

/** Alerte d'un acompte versé : même texte à l'envoi et quand le versement est annulé. */
const paidNotice = (amount: string, month: string, paidOn: string) => ({
  title: "Acompte versé",
  body: `${fmtAmount(amount)} sur la paie ${deMois(monthName(month))}, versé le ${paidOn.split("-").reverse().join("/")}`,
});

/** Versement noté par erreur, puis annulé. */
const unpaidNotice = (amount: string, month: string) => ({
  title: "Versement de l'acompte annulé",
  body: `${fmtAmount(amount)} sur la paie ${deMois(monthName(month))} : l'acompte reste accepté, il n'est pas encore versé`,
});

/** Annonces de cet acompte encore non lues (acceptée, versé, versement annulé) : la suivante les remplace. Rend celles du versement. */
async function settleAdvance(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  userId: string,
  r: { amount: string; monthFrom: string; decisionNote: string | null; paidOn: string | null },
): Promise<number> {
  const one = { kinds: ["acompte_reponse"], userIds: [userId] };
  await settleNotifications(tx, ctx.organizationId, {
    ...one,
    ...decisionNotice(r.amount, r.monthFrom, true, r.decisionNote),
  });
  if (!r.paidOn) {
    await settleNotifications(tx, ctx.organizationId, { ...one, ...unpaidNotice(r.amount, r.monthFrom) });
    return 0;
  }
  return settleNotifications(tx, ctx.organizationId, { ...one, ...paidNotice(r.amount, r.monthFrom, r.paidOn) });
}

/**
 * Marque un acompte accepté comme versé (date du versement), ou annule ce marquage (`paidOn` null). Le salarié qui l'avait
 * demandé l'apprend : il n'avait que « acceptée » et devait rouvrir la page pour savoir si l'argent était parti.
 */
export async function markAdvancePaid(ctx: AccessContext, id: string, paidOn: string | null, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.sensitive");
  if (!isUuid(id)) throw new PayrollDeductionError("Acompte introuvable.", { code: "introuvable" });
  if (paidOn !== null && !isCalendarDay(paidOn))
    throw new PayrollDeductionError("Date de versement incomplète : choisissez le jour, le mois et l'année.");
  const annee = anneeInvraisemblable(paidOn, { avant: 3, apres: 1 });
  if (annee) throw new PayrollDeductionError(annee);
  const T = schema.payrollDeductions;
  const [r] = await dbx
    .select()
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r || r.kind !== "acompte") throw new PayrollDeductionError("Acompte introuvable.", { code: "introuvable" });
  if (r.status !== "accepte") throw new PayrollDeductionError("Seul un acompte accepté peut être marqué versé.");
  await requireEstablishment(ctx, r.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(T)
      .set({ paidOn, paidBy: paidOn ? ctx.userId : null })
      .where(and(eq(T.id, id), eq(T.status, "accepte")))
      .returning({ id: T.id });
    if (!done) throw new PayrollDeductionError("Seul un acompte accepté peut être marqué versé.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: paidOn ? "payroll.acompte.paid" : "payroll.acompte.unpaid",
      entityType: "employee",
      entityId: r.employeeId,
      establishmentId: r.establishmentId,
      before: { paidOn: r.paidOn },
      after: { id, paidOn },
    });
    if (!r.requestedByEmployee || r.paidOn === paidOn) return;
    const [e] = await tx
      .select({ userId: schema.employees.userId })
      .from(schema.employees)
      .where(eq(schema.employees.id, r.employeeId));
    if (!e?.userId || e.userId === ctx.userId) return;
    // Versement annulé ou date reprise : l'annonce précédente ne reste pas « à lire ».
    const unread = await settleAdvance(tx, ctx, e.userId, r);
    if (paidOn)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "acompte_reponse",
        ...paidNotice(r.amount, r.monthFrom, paidOn),
        href: "/mon-planning/acompte",
        emailSansTelephone: true,
        email: advanceMail,
      });
    // Déjà lue : le salarié attend l'argent. Il apprend que le versement est annulé (C16-308).
    else if (!unread)
      await dispatchNotification(tx, ctx.organizationId, [e.userId], {
        category: "absences",
        kind: "acompte_reponse",
        ...unpaidNotice(r.amount, r.monthFrom),
        href: "/mon-planning/acompte",
        emailSansTelephone: true,
        email: advanceMail,
      });
  });
}

/**
 * Acomptes déjà accordés à la même personne sur le mois de sa demande : la direction répondait sans le voir et pouvait
 * accorder deux fois (C02-184). Clé : identifiant de la demande ; absent si rien n'est accordé.
 */
async function grantedSameMonth(
  ctx: AccessContext,
  pending: readonly { id: string; employeeId: string; monthFrom: string }[],
  dbx: DB,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!pending.length) return out;
  const T = schema.payrollDeductions;
  const granted = await dbx
    .select({ employeeId: T.employeeId, month: T.monthFrom, amount: T.amount })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        inArray(T.employeeId, [...new Set(pending.map((p) => p.employeeId))]),
        eq(T.kind, "acompte"),
        eq(T.status, "accepte"),
      ),
    );
  for (const p of pending) {
    const same = granted.filter((g) => g.employeeId === p.employeeId && g.month === p.monthFrom);
    if (same.length) out.set(p.id, same.reduce((t, g) => t.plus(g.amount), toDecimal("0")).toFixed(2));
  }
  return out;
}

/** Mention à côté du montant, la même dans RH › Acomptes et dans la préparation de paie. */
export const abovePayNote = (pay: string) =>
  `Plus que son salaire brut du mois (${fmtAmount(pay).replaceAll(" ", "\u00a0")}) : vérifiez le montant`;

/**
 * Acomptes du mois plus élevés que le salaire brut du contrat, à revoir avant de les verser (C02-309). Clé : ligne de l'acompte,
 * à verser ou récente ; valeur : le salaire dépassé.
 */
async function abovePay(ctx: AccessContext, lines: readonly (typeof schema.payrollDeductions.$inferSelect)[], dbx: DB) {
  const out = new Map<string, string>();
  const rows = lines.filter((r) => r.kind === "acompte");
  // Versé : signalé encore sur le mois en cours et le précédent, tant que la paie peut être corrigée.
  const recent = addMonths(jourParis().slice(0, 7), -1);
  const open = rows.filter((r) => r.status !== "refuse" && (!r.paidOn || r.monthFrom >= recent));
  if (!open.length) return out;
  const C = schema.employeeContracts;
  const contracts = await dbx
    .select({
      employeeId: C.employeeId,
      startDate: C.startDate,
      endDate: C.endDate,
      monthlyGross: C.monthlyGross,
      hourlyRateGross: C.hourlyRateGross,
      weeklyHours: C.weeklyHours,
    })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, [...new Set(open.map((r) => r.employeeId))])),
    );
  for (const r of open) {
    const { from, to } = monthBounds(r.monthFrom);
    const total = rows
      .filter((x) => x.employeeId === r.employeeId && x.monthFrom === r.monthFrom)
      .filter((x) => x.id === r.id || x.status === "accepte")
      .reduce((t, x) => t.plus(x.amount), toDecimal("0"));
    const pay = payExceededBy(
      total.toFixed(2),
      contracts.filter((c) => c.employeeId === r.employeeId && c.startDate <= to && (!c.endDate || c.endDate >= from)),
    );
    if (pay) out.set(r.id, pay);
  }
  return out;
}

export type AdvanceFilter = "a_traiter" | "acceptes" | "verses" | "refuses" | "tous";
/** Acomptes d'un établissement (onglet RH › Acomptes) : demandes, accordés, versés, refusés ; `month` filtre le mois concerné. */
export async function listAdvances(
  ctx: AccessContext,
  establishmentId: string,
  opts: { filter?: AdvanceFilter; month?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  const T = schema.payrollDeductions,
    E = schema.employees;
  const rows = await dbx
    .select({ d: T, firstName: E.firstName, lastName: E.lastName })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        eq(T.kind, "acompte"),
        ...(opts.month ? [eq(T.monthFrom, opts.month)] : []),
      ),
    )
    .orderBy(desc(T.createdAt))
    // Trié et filtré ensuite : un plafond bas cacherait une demande ancienne encore à traiter.
    .limit(5000);
  const f = opts.filter ?? "tous";
  const keep = (r: (typeof rows)[number]) =>
    f === "tous" ||
    (f === "a_traiter"
      ? r.d.status === "demande"
      : f === "refuses"
        ? r.d.status === "refuse"
        : f === "verses"
          ? r.d.status === "accepte" && !!r.d.paidOn
          : r.d.status === "accepte" && !r.d.paidOn);
  const rank = (r: (typeof rows)[number]) =>
    r.d.status === "demande" ? 0 : r.d.status === "accepte" && !r.d.paidOn ? 1 : 2;
  const waiting = rows.filter((r) => r.d.status === "demande");
  const granted = await grantedSameMonth(
    ctx,
    waiting.map((r) => r.d),
    dbx,
  );
  const over = await abovePay(
    ctx,
    rows.map((r) => r.d),
    dbx,
  );
  return {
    rows: rows
      .filter(keep)
      .sort((a, b) => rank(a) - rank(b))
      .map((r) => ({ ...r, granted: granted.get(r.d.id) ?? null, abovePay: over.get(r.d.id) ?? null })),
    pending: waiting.length,
  };
}

/** Nombre de demandes d'acompte en attente (pastille de l'onglet). */
export async function pendingAdvanceCount(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  if (!canAccessEstablishment(ctx, establishmentId)) return 0;
  const T = schema.payrollDeductions;
  const rows = await dbx
    .select({ id: T.id })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        eq(T.kind, "acompte"),
        eq(T.status, "demande"),
      ),
    );
  return rows.length;
}

/** Demandes d'acompte en attente, par restaurant (accueil « À faire »). */
export async function pendingAdvancesByPlace(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  dbx: DB = defaultDb,
): Promise<{ establishmentId: string; n: number }[]> {
  assertPermission(ctx, "team.sensitive");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!allowed.length) return [];
  const T = schema.payrollDeductions;
  return dbx
    .select({ establishmentId: T.establishmentId, n: sql<number>`count(*)::int` })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        inArray(T.establishmentId, allowed),
        eq(T.kind, "acompte"),
        eq(T.status, "demande"),
      ),
    )
    .groupBy(T.establishmentId);
}

/** Acomptes et saisies d'un établissement : demandes en attente, puis lignes actives sur `monthIso` ou à venir. */
export async function listDeductions(
  ctx: AccessContext,
  establishmentId: string,
  monthIso: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  const T = schema.payrollDeductions,
    E = schema.employees;
  const rows = await dbx
    .select({ d: T, firstName: E.firstName, lastName: E.lastName })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.establishmentId, establishmentId),
        or(eq(T.status, "demande"), isNull(T.monthTo), gte(T.monthTo, monthIso)),
      ),
    )
    .orderBy(asc(T.monthFrom), asc(E.lastName));
  const waiting = rows.filter((r) => r.d.status === "demande");
  const granted = await grantedSameMonth(
    ctx,
    waiting.map((r) => r.d),
    dbx,
  );
  const over = await abovePay(
    ctx,
    rows.map((r) => r.d),
    dbx,
  );
  return {
    pending: waiting.map((r) => ({ ...r, granted: granted.get(r.d.id) ?? null, abovePay: over.get(r.d.id) ?? null })),
    active: rows.filter((r) => r.d.status === "accepte").map((r) => ({ ...r, abovePay: over.get(r.d.id) ?? null })),
  };
}

/**
 * Mutation dans le même compte (C02-033) : l'export du mois se fait par restaurant, donc une saisie ou un acompte resté au
 * restaurant de départ disparaissait de la paie. À partir du mois `month`, les lignes passent au restaurant d'arrivée ; une
 * saisie déjà commencée est coupée en deux pour que les mois passés restent où ils ont été payés.
 * À appeler dans la transaction du transfert (droits et établissements déjà vérifiés). Renvoie le nombre de lignes suivies.
 */
export async function moveDeductions(
  tx: Pick<DB, "select" | "insert" | "update">,
  input: { organizationId: string; employeeId: string; from: string; to: string; month: string },
): Promise<number> {
  const T = schema.payrollDeductions;
  const rows = await tx
    .select()
    .from(T)
    .where(
      and(
        eq(T.organizationId, input.organizationId),
        eq(T.employeeId, input.employeeId),
        eq(T.establishmentId, input.from),
        or(isNull(T.monthTo), gte(T.monthTo, input.month)),
      ),
    );
  const [y, m] = input.month.split("-").map(Number) as [number, number];
  const before = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  for (const r of rows) {
    if (r.monthFrom >= input.month) {
      await tx.update(T).set({ establishmentId: input.to }).where(eq(T.id, r.id));
      continue;
    }
    const { id: _id, createdAt: _c, ...rest } = r;
    await tx.update(T).set({ monthTo: before }).where(eq(T.id, r.id));
    await tx.insert(T).values({ ...rest, establishmentId: input.to, monthFrom: input.month });
  }
  return rows.length;
}

/** Totaux acceptés du mois par salarié, pour l'export comptable (montants en chaîne décimale exacte, sans flottant). */
export async function monthDeductions(
  ctx: AccessContext,
  establishmentIds: string[],
  monthIso: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.sensitive");
  const allowed = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  const out = new Map<string, { acompte: bigint; saisie: bigint }>();
  if (!allowed.length) return out;
  const T = schema.payrollDeductions;
  const rows = await dbx
    .select()
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        inArray(T.establishmentId, allowed),
        eq(T.status, "accepte"),
        lte(T.monthFrom, monthIso),
        or(isNull(T.monthTo), gte(T.monthTo, monthIso)),
      ),
    );
  // Centimes entiers (BigInt) : aucun flottant dans le cumul.
  const cents = (v: string) => {
    const [i, f = ""] = v.split(".");
    return BigInt(i!) * 100n + BigInt((f + "00").slice(0, 2));
  };
  for (const r of rows) {
    const cur = out.get(r.employeeId) ?? { acompte: 0n, saisie: 0n };
    cur[r.kind as "acompte" | "saisie"] += cents(r.amount);
    out.set(r.employeeId, cur);
  }
  return out;
}

/** « 300 € », « 152,40 € » à partir d'un montant décimal en chaîne (« 300.0000 »), sans flottant. */
export const fmtAmount = (v: string) => {
  const [i, f = ""] = v.split(".");
  const dec = f.replace(/0+$/, "");
  return `${i!.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}${dec ? `,${dec.padEnd(2, "0").slice(0, 2)}` : ""} €`;
};

/** « 1 234,50 € » à partir de centimes. */
export const fmtCents = (c: bigint) => {
  if (!c) return "";
  const e = (c / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " "),
    f = (c % 100n).toString().padStart(2, "0");
  return `${e},${f} €`;
};
