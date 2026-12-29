/**
 * Équipe (lot 4, étape 1) : fiches salariés, contrats et avenants, registre unique du personnel.
 * Chaque fonction : permission, filtrage organization_id, contrôle d'établissement, audit pour toute écriture.
 * NIR et IBAN sont chiffrés au repos (AES-256-GCM) et ne sont lisibles qu'avec la permission team.sensitive.
 */
import { deNom } from "@/lib/format/lieu";
import { fusionner } from "@/lib/web/saisie-fusion";
import { and, eq, gt, max, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { open } from "@/lib/auth/secret-box";
import { normalizeNir, normalizeIban } from "@/lib/team/hr";
import { writeAudit } from "@/lib/services/core/audit";
import { followEmployeeAddress } from "@/lib/services/core/mail-adresse-corrigee";
import { noticeIbanChange } from "@/lib/services/account/security-alerts";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { inAssistance } from "@/lib/services/core/assistance-guard";
import { requireEstablishment } from "@/lib/services/core/scope";
import { sendWeeksToNewAddress } from "@/lib/services/team/planning-notices";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { todayParis } from "@/lib/web/scope";
import {
  contractSchema,
  type EmployeeInput,
  type ContractInput,
  checkContractYear,
  checkFicheContact,
  employeeSchema,
  TeamError,
  NEXT_DUE_REFUSED,
  HR_SENSITIVE_REFUSED,
  sealSensitive,
  withWorkPermits,
  loadEmployee,
  seesHrSensitive,
  withoutHrSensitive,
} from "@/lib/services/team/team-commun";
import { suivreEquipe } from "@/lib/services/team/team-contrats";

/** La fiche déjà créée porte-t-elle exactement ce qui vient d'être envoyé (fiche, contrat, données chiffrées) ? */
async function memeEmbauche(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  deja: typeof schema.employees.$inferSelect,
  envoi: {
    fields: Omit<Partial<typeof schema.employees.$inferInsert>, "lastName"> & { lastName: string | null };
    contract: z.output<typeof contractSchema> | null;
    socialSecurity: string | undefined;
    iban: string | undefined;
    nextDue: string | null | undefined;
  },
) {
  const sujet = `employees:${deja.organizationId}`;
  const donnees = <T extends object>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  const { team, ...reste } = envoi.fields;
  const fiche = {
    ...donnees(reste),
    lastName: reste.lastName ?? reste.birthName,
    id: deja.id,
    medicalVisitNextDue: envoi.nextDue || null,
    // Avec un contrat, l'équipe est déduite du poste aussitôt la fiche créée : elle ne se compare pas.
    ...(envoi.contract ? {} : { team }),
  };
  if (!(await dejaSaisi(tx, schema.employees, sujet, fiche))) return false;
  const clair = (chiffre: string | null) => (chiffre ? open(chiffre) : null);
  const nir = envoi.socialSecurity?.trim() ? normalizeNir(envoi.socialSecurity) : null;
  const iban = envoi.iban?.trim() ? normalizeIban(envoi.iban) : null;
  if (clair(deja.socialSecurityEnc) !== nir || clair(deja.ibanEnc) !== iban) return false;
  if (!envoi.contract) return true;
  const contrat = { ...donnees(envoi.contract), employeeId: deja.id };
  return !!(await dejaSaisi(tx, schema.employeeContracts, sujet, contrat));
}

export async function createEmployee(
  ctx: AccessContext,
  input: EmployeeInput & { contract?: ContractInput },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const data = employeeSchema.parse(input);
  checkFicheContact(data);
  const contract = input.contract ? contractSchema.parse(input.contract) : null;
  if (contract) checkContractYear(contract);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  if ((data.socialSecurity || data.iban) && !hasPermission(ctx, "team.sensitive"))
    throw new TeamError("Votre rôle ne permet pas de saisir le NIR ou l'IBAN.");
  if (data.medicalVisitNextDue !== undefined && !hasPermission(ctx, "team.sensitive"))
    throw new TeamError(NEXT_DUE_REFUSED);
  if (
    !hasPermission(ctx, "team.sensitive") &&
    (data.workPermitType ||
      data.workPermitNumber ||
      data.workPermitExpiry ||
      data.medicalVisitDate ||
      data.workPermits?.length)
  )
    throw new TeamError(HR_SENSITIVE_REFUSED);
  const nir = sealSensitive("nir", data.socialSecurity),
    iban = sealSensitive("iban", data.iban);
  const { socialSecurity: _s, iban: _i, medicalVisitNextDue: nextDue, ...rawFields } = data;
  const fields = withWorkPermits(rawFields);
  return dbx
    .transaction(async (tx) => {
      const deja = await dejaSaisi(tx, schema.employees, `employees:${ctx.organizationId}`, {
        organizationId: ctx.organizationId,
        establishmentId: fields.establishmentId,
        firstName: fields.firstName,
        birthName: fields.birthName,
        lastName: fields.lastName ?? fields.birthName,
        birthDate: fields.birthDate,
        email: fields.email,
        phone: fields.phone,
      });
      if (deja) {
        // Renvoyée avec une correction (C12-034) : la dire « créée » perdrait le nouveau taux, l'adresse ou l'IBAN.
        if (!(await memeEmbauche(tx, deja, { fields, contract, socialSecurity: _s, iban: _i, nextDue })))
          throw new TeamError(
            `La fiche ${deNom(deja.firstName)} ${deja.lastName} vient d'être créée avec d'autres informations. Ouvrez-la dans Équipe pour la corriger.`,
          );
        return deja;
      }
      const [m] = await tx
        .select({ n: max(schema.employees.registryNumber) })
        .from(schema.employees)
        .where(eq(schema.employees.organizationId, ctx.organizationId));
      const [row] = await tx
        .insert(schema.employees)
        .values({
          ...fields,
          lastName: fields.lastName ?? fields.birthName,
          organizationId: ctx.organizationId,
          registryNumber: (m?.n ?? 0) + 1,
          socialSecurityEnc: nir ?? null,
          ibanEnc: iban ?? null,
          medicalVisitNextDue: nextDue || null,
        })
        .returning();
      if (contract)
        await tx
          .insert(schema.employeeContracts)
          .values({ ...contract, organizationId: ctx.organizationId, employeeId: row!.id, createdBy: ctx.userId });
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "employee.create",
        entityType: "employee",
        entityId: row!.id,
        after: {
          ...row,
          socialSecurityEnc: row!.socialSecurityEnc ? "[chiffré]" : null,
          ibanEnc: row!.ibanEnc ? "[chiffré]" : null,
          contract,
        },
      });
      return row!;
    })
    .then(async (r) => {
      await suivreEquipe({ organizationId: ctx.organizationId, employeeId: r.id, userId: ctx.userId }, dbx);
      return r;
    });
}

/** Ce qui est arrivé à l'IBAN : le formulaire renvoie toujours le numéro, rechiffré à chaque fois. null : rien n'a changé. */
function ibanChange(before: string | null, next: string | null | undefined): "ajouté" | "changé" | "retiré" | null {
  if (next === undefined || (!before && !next)) return null;
  if (!before) return "ajouté";
  if (!next) return "retiré";
  try {
    return open(before) === open(next) ? null : "changé";
  } catch {
    return "changé"; // ancien numéro illisible : prévenir plutôt que se taire
  }
}

/**
 * `etablissementVu` : l'établissement affiché à l'ouverture de la fiche. Transféré depuis par quelqu'un d'autre, le salarié
 * reste où il est si la liste n'a pas été touchée ; une fiche restée ouverte annulait le transfert (C12-069).
 * `inchanges` : cases non touchées ; elles gardent ce que le salarié ou un collègue y a mis entre-temps (C12-077).
 */
export async function updateEmployee(
  ctx: AccessContext,
  id: string,
  input: EmployeeInput,
  dbx: DB = defaultDb,
  etablissementVu?: string | null,
  inchanges: ReadonlySet<string> = new Set(),
) {
  assertPermission(ctx, "team.manage");
  const vu = await loadEmployee(ctx, id, dbx);
  if (!vu) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
  const saved = await dbx.transaction(async (tx) => {
    // Fiche tenue : deux changements d'établissement passent l'un après l'autre, chacun depuis l'établissement réel, et les
    // cases non touchées gardent ce qu'un collègue vient d'enregistrer (C12-100).
    const [before] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("no key update");
    if (!before) throw new TeamError("Salarié introuvable.", { code: "introuvable" });
    const data = employeeSchema.parse(fusionner(input, before as Partial<EmployeeInput>, inchanges));
    checkFicheContact(data, before);
    await requireEstablishment(ctx, data.establishmentId, tx as unknown as DB);
    // En assistance, les champs sensibles ne sont ni montrés ni réécrits par le formulaire (valeurs conservées, AA-05).
    const sensitive = seesHrSensitive(ctx);
    if (inAssistance()) {
      data.socialSecurity = undefined;
      data.iban = undefined;
      data.medicalVisitNextDue = undefined;
    }
    if (!sensitive && (data.socialSecurity !== undefined || data.iban !== undefined))
      throw new TeamError("Votre rôle ne permet pas de modifier le NIR ou l'IBAN.");
    if (!sensitive && data.medicalVisitNextDue !== undefined) throw new TeamError(NEXT_DUE_REFUSED);
    const nir = sealSensitive("nir", data.socialSecurity),
      iban = sealSensitive("iban", data.iban);
    const { socialSecurity: _s, iban: _i, medicalVisitNextDue: nextDue, ...all } = data;
    // Sans team.sensitive, titre de séjour et dernière visite ne sont ni lus ni écrits : les valeurs enregistrées sont conservées.
    const fields = sensitive ? withWorkPermits(all) : withoutHrSensitive(all);
    const now = before.establishmentId;
    const seen = etablissementVu || vu.establishmentId;
    const movedSince = seen !== now && data.establishmentId !== now;
    if (movedSince && data.establishmentId !== seen)
      throw new TeamError(
        "Ce salarié vient de changer d'établissement. Rien n'est enregistré : rechargez la page, puis choisissez l'établissement.",
        { code: "conflit" },
      );
    if (movedSince) {
      await requireEstablishment(ctx, now, tx as unknown as DB);
      fields.establishmentId = now;
    }
    // Changer l'établissement ici vaut mutation à la date du jour (C02-033) : sans cela, le registre du personnel oubliait
    // l'ancien établissement et « Mon espace » était refusé au salarié.
    const access =
      fields.establishmentId === now
        ? null
        : await moveEmployee(tx, ctx, before, fields.establishmentId, todayParis(), (m) => new TeamError(m));
    const [row] = await tx
      .update(schema.employees)
      .set({
        ...fields,
        lastName: fields.lastName ?? fields.birthName,
        updatedAt: new Date(),
        ...(nir !== undefined ? { socialSecurityEnc: nir } : {}),
        ...(iban !== undefined ? { ibanEnc: iban } : {}),
        ...(nextDue !== undefined ? { medicalVisitNextDue: nextDue || null } : {}),
      })
      .where(eq(schema.employees.id, id))
      .returning();
    await followEmployeeAddress(tx, before, row!.email);
    const change = ibanChange(before.ibanEnc, iban);
    if (change) await noticeIbanChange(tx, before, change);
    const redact = (r: typeof before) => ({
      ...r,
      socialSecurityEnc: r.socialSecurityEnc ? "[chiffré]" : null,
      ibanEnc: r.ibanEnc ? "[chiffré]" : null,
    });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.update",
      entityType: "employee",
      entityId: id,
      before: redact(before),
      after: redact(row!),
    });
    const readdressed = before.email?.trim().toLowerCase() !== row!.email?.trim().toLowerCase();
    return { row: row!, readdressed, more: { movedAccess: access, movedSince } };
  });
  return {
    ...saved.row,
    ...saved.more,
    resent: await resendToNewAddress(ctx, saved.row, dbx),
    // La fiche est enregistrée : un envoi raté ne la fait pas passer pour refusée.
    weeksSent: saved.readdressed
      ? await sendWeeksToNewAddress(saved.row, new Date(), dbx).catch((err: unknown) => {
          console.error("[planning] envoi à la nouvelle adresse", err);
          return 0;
        })
      : 0,
  };
}

/**
 * Adresse corrigée (C16-335) : le document à signer repart à la nouvelle. L'ancien lien, resté chez un inconnu quand l'adresse
 * était mal tapée, ne s'ouvre plus. Rend le nombre de documents renvoyés ; sans boîte d'envoi, « Renvoyer » reste à faire.
 */
async function resendToNewAddress(ctx: AccessContext, e: { id: string; email: string | null }, dbx: DB) {
  const to = e.email?.trim().toLowerCase();
  if (!to) return 0;
  const R = schema.signatureRequests;
  const stale = await dbx
    .select({ id: R.id })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.employeeId, e.id),
        eq(R.status, "en_attente"),
        gt(R.expiresAt, new Date()),
        sql`lower(${R.signerEmail}) <> ${to}`,
      ),
    );
  if (!stale.length) return 0;
  const { resendSignature } = await import("@/lib/services/team/signatures");
  let n = 0;
  for (const r of stale)
    await resendSignature(ctx, r.id, dbx).then(
      () => n++,
      (err: unknown) => console.error("[signature] renvoi à la nouvelle adresse", err),
    );
  return n;
}
