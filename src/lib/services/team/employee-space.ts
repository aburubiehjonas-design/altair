/**
 * Espace salarié (lot 4, étape 5) : accès du salarié, son planning publié, l'annuaire de l'équipe,
 * son profil, ses fichiers (bulletins, documents) et ses demandes d'absence.
 * Côté salarié, l'accès repose sur le lien fiche ↔ compte (`employees.user_id`) : on ne voit que soi.
 * Côté direction : team.view / team.manage, filtrage organisation et établissement, audit de chaque écriture.
 */
import { eq, desc, and } from "drizzle-orm";
import { CONTACT_FIELDS, type ContactValues, changedContact } from "@/lib/team/contact-shown";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { mask, isActiveOn, contractChains, endAfterAmendments } from "@/lib/team/hr";
import { open } from "@/lib/auth/secret-box";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { myEmployee } from "@/lib/services/team/my-employee";
import { codePostalSerre, contactInputError } from "@/lib/contact";
import { renewedTrialEnds, trialExtension } from "@/lib/services/team/trial-renewals";
import { todayParis, SpaceError, requireMe } from "@/lib/services/team/employee-commun";

/* ── Profil ────────────────────────────────────────────────────────────── */

export async function myProfile(ctx: AccessContext, dbx: DB = defaultDb) {
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  const contracts = await dbx
    .select()
    .from(schema.employeeContracts)
    .where(eq(schema.employeeContracts.employeeId, me.id))
    .orderBy(desc(schema.employeeContracts.startDate));
  const [est] = await dbx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, me.establishmentId));
  const masked = (v: string | null) => {
    if (!v) return null;
    try {
      return mask(open(v));
    } catch {
      return "Illisible";
    }
  };
  const { socialSecurityEnc, ibanEnc, notes: _notes, ...rest } = me;
  const t = todayParis();
  const current = contracts.find((c) => isActiveOn(c, t)) ?? null;
  // L'essai est écrit au contrat d'embauche : un avenant signé pendant l'essai ne le porte pas (C02-191).
  const hire = current
    ? (contractChains(contracts).find((ch) => ch.versions.some((v) => v.id === current.id))?.root ?? current)
    : null;
  const end = current ? endAfterAmendments(contracts, current) : null;
  // Fin d'essai : renouvellement signé (C02-155), puis absences du salarié (C02-239).
  const trialEnd = hire
    ? ((await renewedTrialEnds(ctx.organizationId, [hire], dbx)).get(hire.id) ?? hire.trialEndDate)
    : null;
  const longer = hire && trialEnd ? (await trialExtension(ctx.organizationId, hire, trialEnd, t, dbx)).longer : null;
  return {
    employee: rest,
    establishmentName: est?.name ?? "",
    current,
    /** Date d'embauche : le contrat en cours peut être un avenant, qui commence plus tard (C12-159). */
    hiredOn: hire?.startDate ?? null,
    /** Fin réelle du contrat, avenants à venir compris (C02-189). */
    currentEnd: end?.endDate ?? null,
    nextAmendment: end?.next ?? null,
    trialEndDate: longer?.end ?? trialEnd,
    contracts,
    socialSecurity: masked(socialSecurityEnc),
    iban: masked(ibanEnc),
  };
}

export const selfContactSchema = z.object({
  phone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .transform((v) => v || null),
  addressLine: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => v || null),
  postalCode: z
    .string()
    .trim()
    .max(10)
    .optional()
    .transform((v) => codePostalSerre(v) || null),
  city: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => v || null),
  emergencyContact: z
    .string()
    .trim()
    .max(160)
    .optional()
    .transform((v) => v || null),
  emergencyPhone: z
    .string()
    .trim()
    .max(30)
    .optional()
    .transform((v) => v || null),
});

/** Le salarié met à jour ses coordonnées (téléphone, adresse, contact d'urgence). Le reste se modifie par la direction. */
export async function updateMyContact(
  ctx: AccessContext,
  input: z.input<typeof selfContactSchema>,
  dbx: DB = defaultDb,
  shown: ContactValues | null = null,
) {
  assertNotAssistance((m) => new SpaceError(m));
  const me = await requireMe(ctx, dbx);
  const v = changedContact(selfContactSchema.parse(input), shown);
  if (!Object.keys(v).length) return;
  const wrong = contactInputError({ ...me, ...v }, me);
  if (wrong) throw new SpaceError(wrong);
  const before = {
    phone: me.phone,
    addressLine: me.addressLine,
    postalCode: me.postalCode,
    city: me.city,
    emergencyContact: me.emergencyContact,
    emergencyPhone: me.emergencyPhone,
  };
  await dbx.transaction(async (tx) => {
    const [saved] = await tx
      .update(schema.employees)
      .set({ ...v, updatedAt: new Date() })
      .where(and(eq(schema.employees.id, me.id), eq(schema.employees.organizationId, ctx.organizationId)))
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.self_update",
      entityType: "employee",
      entityId: me.id,
      before,
      after: v,
    });
    // L'adresse va sur les bulletins et les contrats, le téléphone sert à joindre : le responsable l'apprend sans ouvrir la
    // fiche. Ce qui a changé est nommé, jamais la nouvelle valeur ; comparé une fois
    // rangé par la base (« 06 00… » et « +33600… » sont le même numéro).
    const moved = CONTACT_FIELDS.filter((k) => (saved?.[k] ?? null) !== (before[k] ?? null));
    const what = [
      moved.includes("phone") && "téléphone",
      moved.some((k) => k === "addressLine" || k === "postalCode" || k === "city") && "adresse",
      moved.some((k) => k === "emergencyContact" || k === "emergencyPhone") && "personne à prévenir",
    ].filter((x) => x !== false);
    if (!what.length) return;
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "fiche_completee",
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} a changé ses coordonnées`,
      body: `Modifié sur sa fiche : ${what.join(", ")}.`,
      href: `/equipe/${me.id}`,
      email: false,
    });
  });
}
