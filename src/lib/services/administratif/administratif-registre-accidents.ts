/** Registre des accidents bénins : inscription, correction, annulation, effacement au terme de la durée légale. */
import { and, eq, desc, gte, lt, lte, ne, or, asc, inArray, isNotNull, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { ACCIDENT_ERASED, accidentsKeptFrom } from "@/lib/admin/accidents";
import { relatedTo } from "@/lib/admin/corrections";
import { isCalendarDay } from "@/lib/format/date-heure";
import { NotFoundError } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { employeeTransfers } from "@/lib/services/team/employee-homes";
import { addDays } from "@/lib/team/planning";
import { parisTime } from "@/lib/ops/rules";
import { todayParis } from "@/lib/web/scope";
import {
  uuid,
  opt,
  must,
  A,
  type Tx,
  SafetyError,
  fr,
  nameKey,
} from "@/lib/services/administratif/administratif-registre-commun";

/* ───────────── Accidents bénins ───────────── */

const accidentSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  employeeId: z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || uuid.safeParse(v).success, "Salarié invalide."),
  personName: opt(160, "Nom"),
  occurredOn: z
    .string()
    .refine(isCalendarDay, "Date de l'accident incomplète : choisissez le jour, le mois et l'année."),
  occurredTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure de l'accident incomplète : écrivez-la comme 14:30."),
  place: must(160, "Lieu"),
  circumstances: must(1000, "Circonstances"),
  injury: must(500, "Blessure"),
  care: opt(500, "Soins"),
  caregiver: opt(160, "Personne qui a soigné"),
  witness: opt(160, "Témoin"),
});

export async function listAccidents(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb, limit = 500) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await dbx
    .select()
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.establishmentId, establishmentId)))
    .orderBy(desc(A.recordNo))
    .limit(limit);
  return rows.filter((a) => !isErased(a));
}

/** Le texte est chiffré en base : une ligne effacée se reconnaît une fois lue. */
const isErased = (a: { personName: string }) => a.personName === ACCIDENT_ERASED;
const GONE = "Cet accident a été effacé après 5 ans de conservation.";

/** Accidents dont les cinq années de conservation sont passées et qui ne sont pas encore effacés. */
async function expiredAccidents(organizationId: string, establishmentId: string, today: string, dbx: DB | Tx) {
  const rows = await dbx
    .select({ id: A.id, recordNo: A.recordNo, personName: A.personName })
    .from(A)
    .where(
      and(
        eq(A.organizationId, organizationId),
        eq(A.establishmentId, establishmentId),
        lt(A.occurredOn, accidentsKeptFrom(today)),
      ),
    )
    .orderBy(asc(A.recordNo));
  return rows.filter((a) => !isErased(a));
}
export async function accidentsToErase(ctx: AccessContext, establishmentId: string, today: string, dbx: DB) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await expiredAccidents(ctx.organizationId, establishmentId, today, dbx)).length;
}

/**
 * Efface les accidents dont la conservation est finie (C06-161) : personne, lieu, récit, blessure, soins et témoin. Le numéro et
 * la date restent, pour que la suite des numéros ne se répète jamais. À la demande d'une personne, jamais tout seul.
 */
export async function eraseOldAccidents(
  ctx: AccessContext,
  establishmentId: string,
  today: string = todayParis(),
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(establishmentId).success) throw new NotFoundError("Établissement introuvable.");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    await lockAccidents(establishmentId, tx);
    const rows = await expiredAccidents(ctx.organizationId, establishmentId, today, tx);
    if (!rows.length) throw new SafetyError("Aucun accident à effacer : tous se gardent encore.");
    await tx
      .update(A)
      .set({
        employeeId: null,
        personName: ACCIDENT_ERASED,
        occurredTime: "00:00",
        place: ACCIDENT_ERASED,
        circumstances: ACCIDENT_ERASED,
        injury: ACCIDENT_ERASED,
        care: null,
        caregiver: null,
        witness: null,
      })
      .where(
        inArray(
          A.id,
          rows.map((r) => r.id),
        ),
      );
    // Le motif d'une annulation peut citer la blessure ; il est obligatoire sur une ligne annulée.
    await tx
      .update(A)
      .set({ cancelReason: ACCIDENT_ERASED })
      .where(
        and(
          inArray(
            A.id,
            rows.map((r) => r.id),
          ),
          isNotNull(A.cancelledAt),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.erase",
      entityType: "establishment",
      entityId: establishmentId,
      after: { recordNos: rows.map((r) => r.recordNo), before: accidentsKeptFrom(today) },
    });
    return rows.length;
  });
}

/** Un accident se note dans les jours qui suivent : au-delà d'un an, la personne prêtée s'écrit à la main. */
const GUEST_DAYS = 365;

/**
 * Personnes hors de l'équipe actuelle à qui un accident a pu arriver ici. D'abord celles sorties des effectifs depuis moins d'un
 * an (`here`) : la fiche est archivée dans la nuit qui suit la fin du contrat, un accident du dernier jour noté le lendemain ne
 * trouvait plus personne (C06-386).
 *
 * Ensuite les salariés d'un autre restaurant qui ont travaillé ici : prêtés au planning, ou mutés depuis (C06-383). Leur accident s'inscrit
 * au registre du lieu où il est arrivé, mais la liste et le contrôle ne connaissaient que l'équipe actuelle : il fallait écrire
 * le nom à la main, et l'accident manquait ensuite au dossier du salarié.
 */
export async function guestStaff(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees,
    S = schema.shifts;
  const moved = (await employeeTransfers(ctx.organizationId, dbx))
    .filter((t) => t.from === establishmentId)
    .map((t) => t.employeeId);
  const lent = dbx
    .select({ id: S.employeeId })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        isNotNull(S.employeeId),
        gte(S.date, addDays(today, -GUEST_DAYS)),
        lte(S.date, today),
      ),
    );
  return dbx
    .select({
      id: E.id,
      first: E.firstName,
      last: E.lastName,
      here: sql<boolean>`${E.establishmentId} = ${establishmentId}::uuid`,
    })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        or(isNull(E.archivedAt), gte(E.archivedAt, new Date(`${addDays(today, -GUEST_DAYS)}T00:00:00Z`))),
        or(
          and(eq(E.establishmentId, establishmentId), isNotNull(E.archivedAt)),
          and(
            ne(E.establishmentId, establishmentId),
            or(inArray(E.id, lent), moved.length ? inArray(E.id, moved) : undefined),
          ),
        ),
      ),
    )
    .orderBy(asc(E.lastName), asc(E.firstName));
}

/** Saisie contrôlée d'un accident : date et heure passées, une personne et une seule. */
async function readAccident(
  ctx: AccessContext,
  input: z.input<typeof accidentSchema>,
  today: string,
  now: Date,
  dbx: DB,
  /** Salarié déjà sur la ligne corrigée : il a pu changer d'établissement depuis l'accident (C06-110). */
  known: string | null = null,
  /** Date déjà sur la ligne corrigée. */
  knownDay: string | null = null,
) {
  const d = accidentSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.occurredOn > today) throw new SafetyError("La date de l'accident ne peut pas être dans le futur.");
  // « 2016 » pour « 2026 » : à peine noté, l'accident était proposé à l'effacement définitif (C06-359).
  if (d.occurredOn < accidentsKeptFrom(today) && d.occurredOn !== knownDay)
    throw new SafetyError(
      `Vérifiez l'année : le ${fr(d.occurredOn)} a plus de 5 ans, un accident aussi ancien ne se garde plus au registre.`,
    );
  if (d.occurredOn === todayParis(now) && d.occurredTime > parisTime(now))
    throw new SafetyError("L'heure de l'accident n'est pas encore passée.");
  // Le nom écrit était remplacé sans rien dire par celui du salarié choisi (C06-074).
  if (d.employeeId && d.personName)
    throw new SafetyError("Choisissez un salarié ou écrivez un autre nom, pas les deux.");
  let personName = d.personName;
  if (d.employeeId) {
    const E = schema.employees;
    const [mine] = await dbx
      .select({ first: E.firstName, last: E.lastName })
      .from(E)
      .where(
        and(
          eq(E.id, d.employeeId),
          eq(E.organizationId, ctx.organizationId),
          d.employeeId === known ? undefined : eq(E.establishmentId, d.establishmentId),
        ),
      );
    const e = mine ?? (await guestStaff(ctx, d.establishmentId, today, dbx)).find((x) => x.id === d.employeeId);
    if (!e) throw new NotFoundError("Salarié introuvable dans cet établissement.");
    personName = `${e.first} ${e.last}`;
  }
  if (!personName) throw new SafetyError("Indiquez la personne blessée.");
  return { ...d, personName };
}

const lockAccidents = (establishmentId: string, tx: Tx) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`accidents:${establishmentId}`}, 0))`);

export async function lastRecordNo(establishmentId: string, dbx: DB | Tx): Promise<number> {
  const [last] = await dbx
    .select({ n: sql<number>`coalesce(max(${A.recordNo}), 0)::int` })
    .from(A)
    .where(eq(A.establishmentId, establishmentId));
  return last?.n ?? 0;
}

/** Un numéro par restaurant, sans trou ni doublon même si deux personnes enregistrent en même temps. */
async function insertAccident(
  ctx: AccessContext,
  d: Awaited<ReturnType<typeof readAccident>>,
  tx: Tx,
  corrects?: number,
) {
  await lockAccidents(d.establishmentId, tx);
  const [row] = await tx
    .insert(A)
    .values({
      ...d,
      organizationId: ctx.organizationId,
      recordNo: (await lastRecordNo(d.establishmentId, tx)) + 1,
      createdBy: ctx.userId,
    })
    .returning();
  // Aucun récit ni nom dans le journal : ce sont des données de santé.
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: corrects ? "accident.correct" : "accident.add",
    entityType: "accident_record",
    entityId: row!.id,
    after: { recordNo: row!.recordNo, occurredOn: d.occurredOn, ...(corrects ? { corrects } : {}) },
  });
  return row!;
}

export async function addAccident(
  ctx: AccessContext,
  input: z.input<typeof accidentSchema>,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "compliance.manage");
  const d = await readAccident(ctx, input, today, now, dbx);
  return dbx.transaction((tx) => insertAccident(ctx, d, tx));
}

/**
 * Un collègue a déjà noté cette personne ce jour-là : le registre portait deux numéros pour un même accident, sans un mot
 * (C06-221). Le nom est chiffré en base : il se compare une fois lu.
 */
export async function sameAccident(
  ctx: AccessContext,
  row: { id: string; establishmentId: string; employeeId: string | null; personName: string; occurredOn: string },
  dbx: DB = defaultDb,
): Promise<number | null> {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, row.establishmentId, dbx);
  const there = await dbx
    .select({ id: A.id, no: A.recordNo, employeeId: A.employeeId, personName: A.personName })
    .from(A)
    .where(
      and(
        eq(A.organizationId, ctx.organizationId),
        eq(A.establishmentId, row.establishmentId),
        eq(A.occurredOn, row.occurredOn),
        isNull(A.cancelledAt),
      ),
    )
    .orderBy(asc(A.recordNo));
  const same = there.find(
    (x) =>
      x.id !== row.id &&
      // Deux salariés choisis dans la liste : deux homonymes ne sont pas la même personne.
      (row.employeeId && x.employeeId
        ? x.employeeId === row.employeeId
        : nameKey(x.personName) === nameKey(row.personName)),
  );
  return same?.no ?? null;
}

const CORRECTED = /^Corrigé, voir le n° (\d+)$/;
const ACCIDENT_FIELDS = [
  "personName",
  "occurredOn",
  "occurredTime",
  "place",
  "circumstances",
  "injury",
  "care",
  "caregiver",
  "witness",
] as const;

/**
 * Corrige un accident sans l'écraser : la ligne corrigée prend un nouveau numéro, l'ancienne reste, annulée, et dit où
 * lire la suite. Avant, une faute de frappe obligeait à annuler puis à tout ressaisir (C06-087).
 */
export async function correctAccident(
  ctx: AccessContext,
  id: string,
  input: Omit<z.input<typeof accidentSchema>, "establishmentId">,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [old] = await dbx
    .select()
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!old) throw new NotFoundError("Accident introuvable.");
  await requireEstablishment(ctx, old.establishmentId, dbx);
  if (isErased(old)) throw new SafetyError(GONE);
  if (old.cancelledAt) throw new SafetyError("Cette ligne est annulée : elle ne se corrige plus.");
  const d = await readAccident(
    ctx,
    { ...input, establishmentId: old.establishmentId },
    today,
    now,
    dbx,
    old.employeeId,
    old.occurredOn,
  );
  if (ACCIDENT_FIELDS.every((k) => (d[k] ?? null) === (old[k] ?? null)) && d.employeeId === old.employeeId)
    throw new SafetyError("Rien n'a changé : modifiez au moins un champ.");
  return dbx.transaction(async (tx) => {
    const row = await insertAccident(ctx, d, tx, old.recordNo);
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: now, cancelledBy: ctx.userId, cancelReason: `Corrigé, voir le n° ${row.recordNo}` })
      .where(and(eq(A.id, id), isNull(A.cancelledAt)))
      .returning({ id: A.id });
    // Corrigé ou annulé ailleurs pendant ce temps : le nouveau numéro est abandonné avec la transaction.
    if (!done) throw new SafetyError("Cette ligne vient d'être annulée ou corrigée : rechargez la page.");
    return row;
  });
}

export async function cancelAccident(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const why = reason.trim().slice(0, 300);
  if (why.length < 3) throw new SafetyError("Indiquez le motif de l'annulation.");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [row] = await dbx
    .select({ establishmentId: A.establishmentId, recordNo: A.recordNo, personName: A.personName })
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Accident introuvable.");
  if (isErased(row)) throw new SafetyError(GONE);
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why })
      .where(and(eq(A.id, id), isNull(A.cancelledAt)))
      .returning({ id: A.id });
    if (!done) throw new SafetyError("Cette ligne est déjà annulée.");
    // Le motif peut citer la blessure : il reste sur la ligne, chiffré, jamais dans le journal.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.cancel",
      entityType: "accident_record",
      entityId: id,
      after: { recordNo: row.recordNo },
    });
  });
}

/**
 * Numéro encore actif parmi les versions d'un même accident, corrigé une ou plusieurs fois. Le motif de l'ancienne ligne dit
 * la suite ; le journal garde le lien quand cette ligne a été remise puis annulée autrement.
 */
async function activeVersion(ctx: AccessContext, establishmentId: string, recordNo: number, tx: Tx) {
  const L = schema.auditLog;
  const rows = await tx
    .select({ id: A.id, no: A.recordNo, cancelledAt: A.cancelledAt, reason: A.cancelReason })
    .from(A)
    .where(and(eq(A.organizationId, ctx.organizationId), eq(A.establishmentId, establishmentId)));
  const logged = await tx
    .select({ no: sql<number>`(${L.after}->>'recordNo')::int`, corrects: sql<number>`(${L.after}->>'corrects')::int` })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        eq(L.action, "accident.correct"),
        inArray(
          L.entityId,
          rows.map((x) => x.id),
        ),
      ),
    );
  const links = [
    ...rows.flatMap((x) => {
      const next = x.reason?.match(CORRECTED)?.[1];
      return next ? [[x.no, Number(next)] as const] : [];
    }),
    ...logged.map((x) => [x.no, x.corrects] as const),
  ];
  const family = relatedTo(recordNo, links);
  return rows.find((x) => x.no !== recordNo && family.has(x.no) && !x.cancelledAt)?.no ?? null;
}

/** Remet un accident annulé par erreur, avec son numéro et son récit d'origine (C06-075). Rend la ligne remise. */
export async function restoreAccident(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Accident introuvable.");
  const [row] = await dbx
    .select({
      id: A.id,
      establishmentId: A.establishmentId,
      recordNo: A.recordNo,
      employeeId: A.employeeId,
      personName: A.personName,
      occurredOn: A.occurredOn,
    })
    .from(A)
    .where(and(eq(A.id, id), eq(A.organizationId, ctx.organizationId)));
  if (!row) throw new NotFoundError("Accident introuvable.");
  if (isErased(row)) throw new SafetyError(GONE);
  await requireEstablishment(ctx, row.establishmentId, dbx);
  await dbx.transaction(async (tx) => {
    await lockAccidents(row.establishmentId, tx);
    // Une autre version du même accident est au registre : la remettre le compterait deux fois (C06-109).
    const active = await activeVersion(ctx, row.establishmentId, row.recordNo, tx);
    if (active) throw new SafetyError(`Cet accident est déjà au registre, corrigé sous le n° ${active}.`);
    const [done] = await tx
      .update(A)
      .set({ cancelledAt: null, cancelledBy: null, cancelReason: null })
      .where(and(eq(A.id, id), isNotNull(A.cancelledAt)))
      .returning({ id: A.id });
    if (!done) throw new SafetyError("Cette ligne n'est pas annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "accident.restore",
      entityType: "accident_record",
      entityId: id,
      after: { recordNo: row.recordNo },
    });
  });
  return row;
}
