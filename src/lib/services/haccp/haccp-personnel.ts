/**
 * HACCP › Personnel (v0.387, lot D) : qui est formé à l'hygiène, attestations en photo, rappels de recyclage choisis par le
 * restaurant, et règles d'hygiène signées à l'écran par chaque salarié (tablette, téléphone ou ordinateur).
 *
 * Les formations restent celles du module Équipe (employee_trainings, catégorie « hygiene ») et l'attestation est rangée
 * dans les documents du salarié : rien n'est saisi deux fois. Ici, un responsable HACCP (haccp.manage) peut les ajouter
 * sans avoir les droits RH ; l'équipe (haccp.record, tablette comprise) fait signer les règles.
 */
import { cleNom } from "@/lib/format/sans-accent";
import { rangerParNom } from "@/lib/format/ordre";
import { allFor } from "@/lib/db/concurrency";
import { openFileData, sealFileData } from "@/lib/team/file-crypt";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import {
  HYGIENE_PROOFS,
  HYGIENE_RULES,
  HYGIENE_RULES_VERSION,
  hygieneProofOf,
  hygieneRulesText,
  personnelStatus,
  renewalDate,
  type StaffRow,
} from "@/lib/haccp/personnel";
import { DrawnSignatureError, parseDrawnSignature } from "@/lib/documents/drawn-signature";
import { todayParis } from "@/lib/web/scope";
import { MAX_FILE_BYTES, sniffMime } from "@/lib/services/team/employee-commun";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";
import { anneeDouteuse } from "@/lib/format/date-lointaine";

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Prêté par un autre restaurant : au planning ici aujourd'hui, ou hier (service fini après minuit). */
const enRenfortIci = (ctx: AccessContext, establishmentId: string, today: string) =>
  sql`EXISTS (SELECT 1 FROM shifts s WHERE s.employee_id = "employees"."id" AND s.organization_id = ${ctx.organizationId} AND s.establishment_id = ${establishmentId} AND s.date BETWEEN ${today}::date - 1 AND ${today}::date)`;

/**
 * C01-281 : salariés prêtés, au planning ici, qui n'ont pas signé la version actuelle des règles. Leur signature vaut dans tous
 * les restaurants de la société. Liste à part : ils ne comptent pas dans l'effectif ni la formation de cet établissement.
 */
export async function renfortsASigner(
  ctx: AccessContext,
  establishmentId: string,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees;
  const rows = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        ne(E.establishmentId, establishmentId),
        isNull(E.archivedAt),
        enRenfortIci(ctx, establishmentId, today),
        sql`NOT EXISTS (SELECT 1 FROM hygiene_rule_signatures h WHERE h.employee_id = "employees"."id" AND h.organization_id = ${ctx.organizationId} AND h.rules_version = ${HYGIENE_RULES_VERSION})`,
      ),
    )
    .orderBy(asc(E.lastName), asc(E.firstName));
  return rangerParNom(
    rows,
    (r) => r.lastName,
    (r) => r.firstName,
  ).map((r) => ({ employeeId: r.id, name: `${r.firstName} ${r.lastName}`.trim() }));
}

/** Personnes retirées depuis moins d'un an : un retrait par erreur, ou un saisonnier qui revient (tour 161). */
export async function personnesRetirees(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees;
  const rows = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, archivedAt: E.archivedAt })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        gte(E.archivedAt, sql`now() - interval '1 year'`),
      ),
    )
    .orderBy(desc(E.archivedAt))
    .limit(30);
  return rows.map((r) => ({
    employeeId: r.id,
    name: `${r.firstName} ${r.lastName}`.trim(),
    archivedAt: r.archivedAt!,
  }));
}

/**
 * Ajout d'une personne déjà connue sous le même prénom et le même nom (tour 161). En poste : deux boutons identiques sur la
 * tablette. Retirée depuis peu : une seconde fiche perdrait son attestation et sa signature des règles. Rend la phrase à dire.
 */
export async function personneDejaConnue(
  ctx: AccessContext,
  p: { establishmentId: string; firstName: string; birthName: string },
  dbx: DB = defaultDb,
): Promise<string | null> {
  assertPermission(ctx, "team.manage");
  const cle = cleNom(`${p.firstName} ${p.birthName}`);
  if (!cle || !p.firstName.trim() || !p.birthName.trim() || !isUuid(p.establishmentId)) return null;
  await requireEstablishment(ctx, p.establishmentId, dbx);
  const E = schema.employees;
  const enPoste = await dbx
    .select({ firstName: E.firstName, lastName: E.lastName })
    .from(E)
    .where(
      and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, p.establishmentId), isNull(E.archivedAt)),
    );
  const autre = "Si c'est une autre personne, ajoutez son deuxième prénom.";
  const ici = enPoste.map((r) => `${r.firstName} ${r.lastName}`.trim()).find((n) => cleNom(n) === cle);
  if (ici) return `${ici} est déjà dans l'équipe. ${autre}`;
  const partie = (await personnesRetirees(ctx, p.establishmentId, dbx)).find((r) => cleNom(r.name) === cle);
  return partie
    ? `${partie.name} a déjà travaillé ici : touchez « Remettre » dans « Personnes retirées », son attestation et sa signature reviennent avec. ${autre}`
    : null;
}

/** Salarié actif de l'établissement, sinon refus (un autre établissement ou une autre organisation ne passent pas). */
async function staffMember(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  dbx: DB,
  /** Jour donné : un salarié prêté, au planning ici, est accepté aussi. */
  renfortLe?: string,
) {
  if (!isUuid(employeeId)) throw new HaccpError("Choisissez le salarié.");
  const E = schema.employees;
  const [e] = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName })
    .from(E)
    .where(
      and(
        eq(E.id, employeeId),
        eq(E.organizationId, ctx.organizationId),
        renfortLe
          ? or(eq(E.establishmentId, establishmentId), enRenfortIci(ctx, establishmentId, renfortLe))
          : eq(E.establishmentId, establishmentId),
        isNull(E.archivedAt),
      ),
    );
  if (!e) throw new HaccpError("Ce salarié ne fait pas partie de l'équipe de cet établissement.");
  return e;
}

/** Tableau du personnel d'un établissement : formation hygiène (la plus récente), attestation, signature des règles. */
export async function personnelBoard(
  ctx: AccessContext,
  establishmentId: string,
  today = todayParis(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const E = schema.employees,
    T = schema.employeeTrainings,
    S = schema.hygieneRuleSignatures,
    C = schema.employeeContracts;
  const staff = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, team: E.team })
    .from(E)
    .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, establishmentId), isNull(E.archivedAt)))
    .orderBy(E.lastName, E.firstName)
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
  const ids = staff.map((s) => s.id);
  const [trainings, signatures, arrivals] = ids.length
    ? await allFor(dbx, [
        () =>
          dbx
            .select({
              id: T.id,
              employeeId: T.employeeId,
              title: T.title,
              doneOn: T.doneOn,
              validUntil: T.validUntil,
              fileId: T.fileId,
            })
            .from(T)
            .where(
              and(
                eq(T.organizationId, ctx.organizationId),
                inArray(T.employeeId, ids),
                eq(T.category, "hygiene"),
                eq(T.status, "realisee"),
              ),
            )
            .orderBy(desc(T.doneOn), desc(T.createdAt)),
        () =>
          dbx
            .select({ employeeId: S.employeeId, version: S.rulesVersion, signedAt: S.signedAt })
            .from(S)
            .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.employeeId, ids)))
            .orderBy(desc(S.signedAt)),
        // Embauche à venir : un contrat commence plus tard et aucun ne court ce jour-là. Sans contrat saisi, la personne
        // compte comme présente.
        () =>
          dbx
            .select({
              employeeId: C.employeeId,
              on: sql<string>`(min(${C.startDate}) filter (where ${C.startDate} > ${today}::date))::text`,
            })
            .from(C)
            .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids)))
            .groupBy(C.employeeId)
            .having(
              sql`bool_or(${C.startDate} > ${today}::date)
                and not bool_or(${C.startDate} <= ${today}::date and (${C.endDate} is null or ${C.endDate} >= ${today}::date))`,
            ),
      ])
    : [[], [], []];
  // La formation la plus récente compte ; une attestation déposée sur une plus ancienne reste une preuve.
  const lastTraining = new Map<string, (typeof trainings)[number]>(),
    anyFile = new Set<string>();
  for (const t of trainings) {
    if (!lastTraining.has(t.employeeId)) lastTraining.set(t.employeeId, t);
    if (t.fileId) anyFile.add(t.employeeId);
  }
  const lastSignature = new Map<string, (typeof signatures)[number]>();
  for (const s of signatures) if (!lastSignature.has(s.employeeId)) lastSignature.set(s.employeeId, s);
  const arrival = new Map(arrivals.map((a) => [a.employeeId, a.on]));
  const rows: (StaffRow & {
    training: (StaffRow["training"] & { fileTrainingId: string | null }) | null;
    /** Jour d'arrivée, tant qu'il n'est pas passé. */
    arrivesOn: string | null;
  })[] = rangerParNom(
    staff,
    (s) => s.lastName,
    (s) => s.firstName,
  ).map((s) => {
    const t = lastTraining.get(s.id),
      sig = lastSignature.get(s.id);
    const withFile = trainings.find((x) => x.employeeId === s.id && x.fileId);
    return {
      employeeId: s.id,
      name: `${s.firstName} ${s.lastName}`.trim(),
      team: s.team,
      training: t
        ? {
            id: t.id,
            title: t.title,
            doneOn: t.doneOn,
            validUntil: t.validUntil,
            hasFile: anyFile.has(s.id),
            fileTrainingId: withFile?.id ?? null,
          }
        : null,
      signedAt: sig?.signedAt ?? null,
      signedVersion: sig?.version ?? null,
      arrivesOn: arrival.get(s.id) ?? null,
    };
  });
  // C12-176 : une recrue formée qui arrive dans trois semaines ne remplit pas l'obligation d'aujourd'hui.
  const present = rows.filter((r) => !r.arrivesOn);
  return { rows, status: personnelStatus(present, today), version: HYGIENE_RULES_VERSION };
}

const proofSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  employeeId: z.string().min(1, "Choisissez le salarié"),
  proof: z.enum(HYGIENE_PROOFS.map((p) => p.code) as [string, ...string[]]).default("formation_14h"),
  provider: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => v || null),
  doneOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de l'attestation obligatoire")
    .refine(isCalendarDay, "Date de l'attestation obligatoire"),
  /** Rappel de recyclage en années (0 = aucun) ou « date » : la date est alors dans `renewOn` (C01-313, toujours refusé avant). */
  renewYears: z.preprocess((v) => (v === "date" ? 0 : v), z.coerce.number().int().min(0).max(10).default(0)),
  renewOn: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || isCalendarDay(v),
      "Date de rappel incomplète : choisissez le jour, le mois et l'année.",
    ),
});

/**
 * Attestation de formation hygiène (ou dispense) d'un salarié, avec sa photo : enregistrée comme formation « Hygiène
 * alimentaire » du module Équipe, la photo rangée dans ses documents (catégorie « Attestation de formation »).
 */
export async function addHygieneProof(
  ctx: AccessContext,
  input: z.input<typeof proofSchema>,
  file: { fileName: string; bytes: Uint8Array } | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "haccp.manage");
  const d = proofSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const e = await staffMember(ctx, d.establishmentId, d.employeeId, dbx);
  if (d.doneOn > todayParis()) throw new HaccpError("La date de l'attestation est dans le futur.");
  const douteuse = anneeDouteuse(d.doneOn, todayParis()) ?? (d.renewOn ? anneeDouteuse(d.renewOn, todayParis()) : null);
  if (douteuse) throw new HaccpError(douteuse);
  if (input.renewYears === "date" && !d.renewOn) throw new HaccpError("Choisissez la date du rappel de recyclage.");
  const validUntil = d.renewOn ?? renewalDate(d.doneOn, d.renewYears);
  if (validUntil && validUntil <= d.doneOn)
    throw new HaccpError("Le rappel doit tomber après la date de l'attestation.");
  const p = hygieneProofOf(d.proof);
  let mime: string | null = null;
  if (file && file.bytes.length) {
    if (file.bytes.length > MAX_FILE_BYTES) throw new HaccpError("Photo trop lourde : 5 Mo au maximum.");
    mime = sniffMime(file.bytes);
    if (!mime) throw new HaccpError("Format accepté : photo (JPEG, PNG, WebP) ou PDF.");
  }
  return dbx.transaction(async (tx) => {
    let fileId: string | null = null;
    if (file && mime) {
      const fileName = file.fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(-120) || "attestation";
      const [f] = await tx
        .insert(schema.employeeFiles)
        .values({
          organizationId: ctx.organizationId,
          employeeId: e.id,
          category: "formation",
          title: `Attestation : ${p.title}`.slice(0, 120),
          fileName,
          mime,
          size: file.bytes.length,
          data: sealFileData(file.bytes),
          sha256: createHash("sha256").update(file.bytes).digest("hex"),
          visibleToEmployee: true,
          uploadedBy: ctx.userId,
        })
        .returning({ id: schema.employeeFiles.id });
      fileId = f!.id;
    }
    const [row] = await tx
      .insert(schema.employeeTrainings)
      .values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        title: p.title,
        category: "hygiene",
        provider: d.provider,
        status: "realisee",
        doneOn: d.doneOn,
        validUntil,
        hours: p.hours,
        fileId,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.hygiene_training.create",
      entityType: "employee_training",
      entityId: row!.id,
      establishmentId: d.establishmentId,
      after: { employeeId: e.id, proof: d.proof, doneOn: d.doneOn, validUntil, provider: d.provider, fileId },
    });
    return row!;
  });
}

/** Fixe ou retire le rappel de recyclage d'une formation hygiène (choix du restaurant, aucune durée légale). */
export async function setHygieneRenewal(
  ctx: AccessContext,
  establishmentId: string,
  trainingId: string,
  validUntil: string | null,
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isUuid(trainingId)) throw new HaccpError("Formation introuvable.", { code: "introuvable" });
  if (validUntil !== null && !isCalendarDay(validUntil))
    throw new HaccpError("Date de rappel incomplète : choisissez le jour, le mois et l'année.");
  const douteuse = validUntil ? anneeDouteuse(validUntil, todayParis()) : null;
  if (douteuse) throw new HaccpError(douteuse);
  const T = schema.employeeTrainings,
    E = schema.employees;
  const [t] = await dbx
    .select({ id: T.id, doneOn: T.doneOn, validUntil: T.validUntil })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .where(
      and(
        eq(T.id, trainingId),
        eq(T.organizationId, ctx.organizationId),
        eq(T.category, "hygiene"),
        eq(E.establishmentId, establishmentId),
      ),
    );
  if (!t) throw new HaccpError("Formation introuvable.", { code: "introuvable" });
  if (validUntil && t.doneOn && validUntil <= t.doneOn)
    throw new HaccpError("Le rappel doit tomber après la date de l'attestation.");
  if (validUntil === t.validUntil) return false;
  await dbx.transaction(async (tx) => {
    await tx.update(T).set({ validUntil, updatedAt: new Date() }).where(eq(T.id, t.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.hygiene_training.renewal",
      entityType: "employee_training",
      entityId: t.id,
      establishmentId,
      before: { validUntil: t.validUntil },
      after: { validUntil },
    });
  });
  return true;
}

/**
 * Le salarié lit les règles d'hygiène et signe au doigt sur l'appareil (tablette HACCP comprise). Le texte signé est
 * gardé avec la signature, l'appareil et l'heure : une preuve qui ne bouge pas si les règles changent ensuite.
 */
export async function signHygieneRules(
  ctx: AccessContext,
  input: { establishmentId: string; employeeId: string; drawing: string; agreed: boolean },
  meta: { ip?: string | null; userAgent?: string | null } = {},
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new HaccpError(m));
  assertPermission(ctx, "haccp.record");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const e = await staffMember(ctx, input.establishmentId, input.employeeId, dbx, todayParis());
  if (!input.agreed) throw new HaccpError("Cochez « J'ai lu et je m'engage à respecter ces règles ».");
  let png: Uint8Array | null;
  try {
    png = parseDrawnSignature(input.drawing);
  } catch (err) {
    if (err instanceof DrawnSignatureError) throw new HaccpError(err.message);
    throw err;
  }
  if (!png) throw new HaccpError("Signez dans le cadre avec le doigt.");
  const ip = meta.ip?.slice(0, 64) ?? null,
    userAgent = meta.userAgent?.slice(0, 300) ?? null;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.hygieneRuleSignatures)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: input.establishmentId,
        employeeId: e.id,
        rulesVersion: HYGIENE_RULES_VERSION,
        rulesText: hygieneRulesText(HYGIENE_RULES),
        signaturePng: Buffer.from(png!),
        userId: ctx.userId,
        ip,
        userAgent,
      })
      .returning({ id: schema.hygieneRuleSignatures.id, signedAt: schema.hygieneRuleSignatures.signedAt });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "haccp.hygiene_rules.sign",
      entityType: "employee",
      entityId: e.id,
      establishmentId: input.establishmentId,
      ip,
      after: { version: HYGIENE_RULES_VERSION, signatureId: row!.id, userAgent },
    });
    return { ...row!, name: `${e.firstName} ${e.lastName}`.trim() };
  });
}

/** Attestation d'une formation hygiène (photo ou PDF), lisible par qui voit l'HACCP de l'établissement. */
export async function hygieneProofFile(ctx: AccessContext, trainingId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(trainingId)) return null;
  const T = schema.employeeTrainings,
    E = schema.employees,
    F = schema.employeeFiles;
  const [r] = await dbx
    .select({ establishmentId: E.establishmentId, mime: F.mime, data: F.data, fileName: F.fileName })
    .from(T)
    .innerJoin(E, eq(E.id, T.employeeId))
    .innerJoin(F, eq(F.id, T.fileId))
    .where(and(eq(T.id, trainingId), eq(T.organizationId, ctx.organizationId), eq(T.category, "hygiene")));
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { mime: r.mime, data: openFileData(r.data), fileName: r.fileName };
}

/** Signature tracée (PNG) de la dernière signature des règles d'un salarié, pour la montrer au contrôleur. */
export async function hygieneSignatureImage(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(employeeId)) return null;
  const S = schema.hygieneRuleSignatures,
    E = schema.employees;
  // L'établissement du salarié, comme le tableau : signé avant une mutation, le lien « Signé » était refusé (C01-152).
  const [r] = await dbx
    .select({ png: S.signaturePng, establishmentId: E.establishmentId })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(and(eq(S.organizationId, ctx.organizationId), eq(S.employeeId, employeeId)))
    .orderBy(desc(S.signedAt))
    .limit(1);
  if (!r) return null;
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r.png;
}
