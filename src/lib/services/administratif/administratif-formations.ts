/**
 * Administratif › Registre de sécurité (audit 360°, chantier 06, tour 44) : secouristes et formations à la sécurité. La table
 * existait et des formations SST ou incendie pouvaient y dormir, sans aucune page depuis le retrait des modules masqués
 * (v0.747). Ce sont les formations du salarié (employee_trainings), comme celle à l'hygiène tenue dans HACCP. Les noms sont
 * réservés à la gestion de la conformité ; les rappels et le registre en PDF ne donnent que des nombres.
 */
import { parAffichage } from "@/lib/cache/par-affichage";
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { SAFETY_TRAININGS, safetyTrainingLabel, trainingRenewal, type SafetyTraining } from "@/lib/admin/safety";
import { REGISTER_REMINDER_DAYS } from "@/lib/admin/registers";
import { dueState } from "@/lib/business-docs/rules";
import { DomainError, NotFoundError } from "@/lib/errors";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { isCalendarDay } from "@/lib/format/date-heure";
import { cleNom } from "@/lib/format/sans-accent";
import { leftOn } from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

const T = schema.employeeTrainings,
  E = schema.employees;
const CODES = SAFETY_TRAININGS.map((t) => t.code) as [SafetyTraining, ...SafetyTraining[]];
const uuid = z.string().uuid();

/** Une formation en remplace une autre de même nature ; seules les « autres » se distinguent par leur nom. */
const sameAs = (r: { employeeId: string; category: string; title: string }) =>
  `${r.employeeId}|${r.category}${r.category === "securite" ? `|${cleNom(r.title) || r.title.trim()}` : ""}`;

async function rowsOf(organizationId: string, establishmentId: string, dbx: DB) {
  // Rappels, secouristes, arrivées : quatorze lectures identiques sur un seul accueil (C06-418).
  const rows = await parAffichage(dbx, ["formations sécurité", organizationId, establishmentId], async () =>
    dbx
      .select({
        id: T.id,
        employeeId: T.employeeId,
        firstName: E.firstName,
        lastName: E.lastName,
        category: T.category,
        title: T.title,
        provider: T.provider,
        status: T.status,
        doneOn: T.doneOn,
        validUntil: T.validUntil,
      })
      .from(T)
      .innerJoin(E, eq(E.id, T.employeeId))
      .where(
        and(
          eq(T.organizationId, organizationId),
          eq(E.establishmentId, establishmentId),
          isNull(E.archivedAt),
          inArray(T.category, CODES),
          inArray(T.status, ["realisee", "annulee"]),
        ),
      )
      .orderBy(desc(T.doneOn), desc(T.createdAt), asc(T.id)),
  );
  // Date de fin enregistrée avec une année mal tapée : le renouvellement connu prend sa place, sinon plus aucun rappel (C06-353).
  return rows.map((r) => {
    const usual =
      r.doneOn && yearTooFar(r.doneOn, r.validUntil) ? trainingRenewal(r.category as SafetyTraining, r.doneOn) : null;
    return usual ? { ...r, validUntil: usual } : r;
  });
}

/** Formations encore valables de référence : la plus récente de chaque nature, par salarié. */
function latest<R extends { employeeId: string; category: string; title: string; status: string }>(rows: readonly R[]) {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (r.status !== "realisee" || seen.has(sameAs(r))) return false;
    seen.add(sameAs(r));
    return true;
  });
}

/**
 * Salariés dont le contrat est fini sans autre à venir, avec leur dernier jour (C06-202). La fiche reste souvent active après un
 * CDD : ses formations comptaient encore, et l'accueil demandait de renouveler celle de quelqu'un qui est parti.
 * Même règle pour les équipements de protection remis. L'appelant a vérifié les droits.
 */
export async function departedEmployees(organizationId: string, ids: readonly string[], today: string, dbx: DB) {
  const C = schema.employeeContracts;
  const people = [...new Set(ids)].sort();
  if (!people.length) return new Map<string, string>();
  const rows = await parAffichage(dbx, ["contrats de", organizationId, ...people], async () =>
    dbx
      .select({ employeeId: C.employeeId, startDate: C.startDate, endDate: C.endDate, endReason: C.endReason })
      .from(C)
      .where(and(eq(C.organizationId, organizationId), inArray(C.employeeId, people))),
  );
  return new Map(
    people.flatMap((id) => {
      const last = leftOn(
        rows.filter((x) => x.employeeId === id),
        today,
      );
      return last ? [[id, last] as const] : [];
    }),
  );
}

/** Formations de référence des salariés encore là : ce qui compte pour les rappels, le registre et l'affiche. */
async function counted(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const rows = latest(await rowsOf(organizationId, establishmentId, dbx));
  const left = await departedEmployees(
    organizationId,
    rows.map((r) => r.employeeId),
    today,
    dbx,
  );
  return rows.filter((r) => !left.has(r.employeeId));
}

/** Formations de l'équipe actuelle, la plus récente d'abord ; les annulées en fin de liste. */
export async function safetyTrainings(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rows = await rowsOf(ctx.organizationId, establishmentId, dbx);
  const current = new Set(latest(rows).map((r) => r.id));
  const left = await departedEmployees(
    ctx.organizationId,
    rows.map((r) => r.employeeId),
    today,
    dbx,
  );
  return rows
    .map(({ firstName, lastName, status, ...r }) => ({
      ...r,
      employeeName: `${firstName} ${lastName}`,
      cancelled: status === "annulee",
      /** Remplacée par une plus récente : sa date de fin ne compte plus. */
      replaced: status === "realisee" && !current.has(r.id),
      /** Dernier jour du contrat d'un salarié parti : sa formation ne compte plus et n'est plus rappelée. */
      leftOn: left.get(r.employeeId) ?? null,
      state:
        current.has(r.id) && !left.has(r.employeeId)
          ? dueState(r.validUntil, REGISTER_REMINDER_DAYS, today).state
          : ("none" as const),
    }))
    .sort((a, b) => Number(a.cancelled) - Number(b.cancelled));
}
export type SafetyTrainingRow = Awaited<ReturnType<typeof safetyTrainings>>[number];

/** Dates de renouvellement dépassées ou proches, sans aucun nom. L'appelant a vérifié les droits. */
export async function trainingsDue(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
  within: number = REGISTER_REMINDER_DAYS,
): Promise<string[]> {
  return (await counted(organizationId, establishmentId, today, dbx))
    .flatMap((r) => (r.validUntil ? [r.validUntil] : []))
    .filter((on) => dueState(on, within, today).days! <= within)
    .sort();
}

/** Pour le registre en PDF : nombre de personnes formées à ce jour et date de la dernière formation, par nature. */
export async function trainingsDigest(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const valid = (await counted(organizationId, establishmentId, today, dbx)).filter(
    (r) => !r.validUntil || r.validUntil >= today,
  );
  const by = new Map<string, { category: string; label: string; people: Set<string>; last: string }>();
  for (const r of valid) {
    const label = safetyTrainingLabel(r.category, r.title);
    // « Travail en hauteur » et « travail en  hauteur » : une seule ligne au registre.
    const key = cleNom(label) || label;
    const g = by.get(key) ?? { category: r.category, label, people: new Set<string>(), last: r.doneOn! };
    g.people.add(r.employeeId);
    if (r.doneOn! > g.last) g.last = r.doneOn!;
    by.set(key, g);
  }
  return [...by.values()].map((g) => ({ category: g.category, label: g.label, people: g.people.size, last: g.last }));
}

const aidersOf = async (organizationId: string, establishmentId: string, today: string, dbx: DB) =>
  (await counted(organizationId, establishmentId, today, dbx)).filter(
    (r) => r.category === "sst" && (!r.validUntil || r.validUntil >= today),
  );

/** Les mêmes, par identifiant : pour savoir s'ils sont là (C06-409). */
export const currentFirstAiderIds = async (organizationId: string, establishmentId: string, today: string, dbx: DB) => [
  ...new Set((await aidersOf(organizationId, establishmentId, today, dbx)).map((r) => r.employeeId)),
];

/** Dernière formation à la sécurité notée et non annulée de chaque salarié (C06-408). Les plus récentes viennent d'abord. */
export async function lastTrainings(organizationId: string, establishmentId: string, dbx: DB) {
  const out = new Map<string, string>();
  for (const r of await rowsOf(organizationId, establishmentId, dbx))
    if (r.status === "realisee" && r.doneOn && !out.has(r.employeeId)) out.set(r.employeeId, r.doneOn);
  return out;
}

/**
 * Secouristes à jour, pour l'affiche des numéros d'urgence (C06-201). Ce sont les seuls noms donnés hors du registre : l'affiche
 * est faite pour que l'équipe sache qui appeler. L'appelant a vérifié les droits.
 */
export async function currentFirstAiders(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const names = (await aidersOf(organizationId, establishmentId, today, dbx)).map(
    (r) => `${r.firstName} ${r.lastName}`,
  );
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, "fr"));
}

const day = (label: string) =>
  z.string().refine(isCalendarDay, `${label} incomplète : choisissez le jour, le mois et l'année.`);
const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus.`)
    .nullish()
    .transform((v) => v || null);
const schemaIn = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  employeeId: z.string().uuid("Choisissez le salarié."),
  category: z.enum(CODES, { error: "Choisissez la formation." }),
  title: text(160, "Nom"),
  provider: text(160, "Organisme"),
  doneOn: day("Date de la formation"),
  validUntil: z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date de renouvellement incomplète."),
});

/** Règles communes à l'ajout et à la correction ; rend la date de renouvellement, proposée pour un secouriste. */
function checked(
  d: { category: SafetyTraining; title: string | null; doneOn: string; validUntil: string | null },
  today: string,
) {
  if (d.doneOn > today) throw new DomainError("La date de la formation ne peut pas être dans le futur.");
  // Un nom écrit sous une formation de la liste serait perdu sans rien dire, comme pour les contrôles (C06-074).
  if (d.category !== "securite" && d.title)
    throw new DomainError("Le nom ne s'écrit que pour « Autre formation à la sécurité ».");
  if (d.category === "securite" && !d.title) throw new DomainError("Écrivez le nom de la formation.");
  const validUntil = d.validUntil ?? trainingRenewal(d.category, d.doneOn);
  if (validUntil && validUntil <= d.doneOn)
    throw new DomainError("La date de renouvellement doit suivre la date de la formation.");
  const far = yearTooFar(d.doneOn, d.validUntil);
  if (far) throw new DomainError(far);
  return validUntil;
}

export async function addSafetyTraining(
  ctx: AccessContext,
  input: z.input<typeof schemaIn>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const d = schemaIn.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const validUntil = checked(d, today);
  const [person] = await dbx
    .select({ id: E.id })
    .from(E)
    .where(
      and(
        eq(E.id, d.employeeId),
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, d.establishmentId),
        isNull(E.archivedAt),
      ),
    );
  if (!person) throw new NotFoundError("Salarié introuvable dans cet établissement.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(T)
      .values({
        organizationId: ctx.organizationId,
        employeeId: person.id,
        category: d.category,
        title: d.title ?? safetyTrainingLabel(d.category),
        provider: d.provider,
        status: "realisee",
        doneOn: d.doneOn,
        validUntil,
        createdBy: ctx.userId,
      })
      .returning({ id: T.id, validUntil: T.validUntil });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_training.add",
      entityType: "employee_training",
      entityId: row!.id,
      establishmentId: d.establishmentId,
      after: { employeeId: person.id, category: d.category, doneOn: d.doneOn, validUntil },
    });
    return row!;
  });
}

/** Salariés dont la même formation, à la même date, était déjà notée (C05-126) : prévenir, sans rien refuser. */
export async function alreadyTrained(
  ctx: AccessContext,
  establishmentId: string,
  written: readonly { id: string }[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!written.length) return [];
  const twin = alias(T, "twin");
  const ids = written.map((x) => x.id);
  const rows = await dbx
    .selectDistinct({ id: E.id, first: E.firstName, last: E.lastName })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .innerJoin(
      twin,
      and(
        eq(twin.organizationId, T.organizationId),
        eq(twin.employeeId, T.employeeId),
        eq(twin.category, T.category),
        eq(twin.title, T.title),
        eq(twin.doneOn, T.doneOn),
        eq(twin.status, "realisee"),
        notInArray(twin.id, ids),
      ),
    )
    .where(and(eq(T.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), inArray(T.id, ids)))
    .orderBy(asc(E.firstName), asc(E.lastName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.first,
        (x) => x.last,
      ),
    );
  return rows.map((x) => `${x.first} ${x.last}`);
}

/** Une session suivie par plusieurs salariés : une ligne chacun, toutes ou aucune (C06-186). */
export async function addSafetySession(
  ctx: AccessContext,
  { employeeIds, ...input }: Omit<z.input<typeof schemaIn>, "employeeId"> & { employeeIds: readonly string[] },
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const people = [...new Set(employeeIds.filter(Boolean))];
  if (!people.length) throw new DomainError("Choisissez le salarié.");
  return dbx.transaction(async (tx) => {
    const rows = [];
    for (const employeeId of people)
      rows.push(await addSafetyTraining(ctx, { ...input, employeeId }, today, tx as unknown as DB));
    return rows;
  });
}

/**
 * Corrige une formation notée avec une erreur (C06-163), sans l'annuler puis la ressaisir : l'attestation, les heures et le coût
 * déjà rangés avec elle restent. Le salarié ne change pas. L'ancienne version est au journal.
 */
export async function updateSafetyTraining(
  ctx: AccessContext,
  id: string,
  input: Omit<z.input<typeof schemaIn>, "establishmentId" | "employeeId">,
  today: string,
  dbx: DB = defaultDb,
): Promise<{ establishmentId: string; validUntil: string | null }> {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Formation introuvable.");
  const d = schemaIn.omit({ establishmentId: true, employeeId: true }).parse(input);
  return dbx.transaction(async (tx) => {
    const [old] = await tx
      .select({
        status: T.status,
        category: T.category,
        title: T.title,
        provider: T.provider,
        doneOn: T.doneOn,
        validUntil: T.validUntil,
        establishmentId: E.establishmentId,
      })
      .from(T)
      .innerJoin(E, eq(E.id, T.employeeId))
      .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId), inArray(T.category, CODES)))
      .for("no key update", { of: T });
    if (!old) throw new NotFoundError("Formation introuvable.");
    await requireEstablishment(ctx, old.establishmentId, tx);
    if (old.status !== "realisee") throw new DomainError("Cette formation est annulée : remettez-la d'abord.");
    // Date proposée par ALTAIR et laissée telle quelle : elle suit la date ou la formation corrigée.
    const proposed = !!old.doneOn && old.validUntil === trainingRenewal(old.category as SafetyTraining, old.doneOn);
    const validUntil = checked(
      { ...d, validUntil: proposed && d.validUntil === old.validUntil ? null : d.validUntil },
      today,
    );
    const next = {
      category: d.category,
      title: d.title ?? safetyTrainingLabel(d.category),
      provider: d.provider,
      doneOn: d.doneOn,
      validUntil,
    };
    // Une formation venue d'ailleurs garde son nom précis (« SST recyclage ») tant que sa nature ne change pas.
    if (d.category === old.category && !d.title) next.title = old.title;
    if ((Object.keys(next) as (keyof typeof next)[]).every((k) => (next[k] ?? null) === (old[k] ?? null)))
      throw new DomainError("Rien n'a changé : modifiez au moins un champ.");
    await tx
      .update(T)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(T.id, id));
    const { status: _s, establishmentId, ...before } = old;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_training.update",
      entityType: "employee_training",
      entityId: id,
      establishmentId,
      before,
      after: next,
    });
    return { establishmentId, validUntil };
  });
}

/** Annule une formation notée par erreur, ou la remet : la ligne n'est jamais effacée. Rend son établissement. */
export async function setSafetyTrainingCancelled(
  ctx: AccessContext,
  id: string,
  cancelled: boolean,
  dbx: DB = defaultDb,
): Promise<string> {
  assertPermission(ctx, "compliance.manage");
  if (!uuid.safeParse(id).success) throw new NotFoundError("Formation introuvable.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: T.status, establishmentId: E.establishmentId })
      .from(T)
      .innerJoin(E, eq(E.id, T.employeeId))
      .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId), inArray(T.category, CODES)))
      .for("no key update", { of: T });
    if (!row) throw new NotFoundError("Formation introuvable.");
    await requireEstablishment(ctx, row.establishmentId, tx);
    const [from, to] = cancelled ? ["realisee", "annulee"] : ["annulee", "realisee"];
    if (row.status !== from)
      throw new DomainError(cancelled ? "Cette formation est déjà annulée." : "Cette formation est déjà au registre.");
    await tx.update(T).set({ status: to, updatedAt: new Date() }).where(eq(T.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: cancelled ? "safety_training.cancel" : "safety_training.restore",
      entityType: "employee_training",
      entityId: id,
      establishmentId: row.establishmentId,
      before: { status: from },
      after: { status: to },
    });
    return row.establishmentId;
  });
}
