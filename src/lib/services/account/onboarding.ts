/**
 * Embauche en quelques champs, le salarié complète sa fiche (audit RH R-13, v0.436).
 *
 * - `quickHire` : le responsable saisit seulement ce qui fait le contrat (prénom, nom, poste, type de contrat, heures,
 *   date d'entrée, taux horaire) et l'e-mail ; l'équipe et la classification HCR viennent du poste. Avec un e-mail, l'accès
 *   « Mon planning » est ouvert tout de suite (lien d'invitation, comme depuis la fiche).
 * - `completeMyFile` : depuis Mon espace › Moi, le salarié remplit lui-même ce qui MANQUE sur sa fiche (naissance,
 *   nationalité, adresse, contact d'urgence, sécurité sociale, IBAN). Jamais d'écrasement : un champ déjà rempli se corrige
 *   par le responsable. Seule exception : le code postal et la ville suivent la rue quand c'est elle qui manquait. NIR et IBAN vérifiés puis chiffrés comme à la saisie du responsable. Les responsables de
 *   l'établissement sont prévenus (« fiche complétée, à vérifier ») et tout est inscrit au journal.
 */
import { birthDateError, contactInputError } from "@/lib/contact";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { hcrPosition } from "@/lib/team/hr";
import { TeamError, employeeSchema, sealSensitive } from "@/lib/services/team/team-commun";
import { createEmployee } from "@/lib/services/team/team";
import { SpaceError, todayParis } from "@/lib/services/team/employee-commun";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { myEmployee } from "@/lib/services/team/my-employee";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";

export const quickHireSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  firstName: z.string().trim().min(1, "Prénom obligatoire").max(80),
  birthName: z.string().trim().min(1, "Nom obligatoire").max(80),
  position: z.string().trim().min(2, "Poste obligatoire").max(80),
  kind: z.string(),
  startDate: z.string(),
  endDate: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null),
  weeklyHours: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null),
  hourlyRateGross: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null),
  email: z
    .string()
    .trim()
    .max(160)
    .optional()
    .nullable()
    .transform((v) => v || null),
  sendAccess: z
    .union([z.boolean(), z.literal("on"), z.literal("")])
    .optional()
    .transform((v) => v === true || v === "on"),
});

/** Crée le salarié et son contrat ; ouvre son accès Mon planning si un e-mail est donné et la case cochée. */
export async function quickHire(ctx: AccessContext, input: z.input<typeof quickHireSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  const v = quickHireSchema.parse(input);
  // Dirigeant non salarié (19/12) : équipe Direction, ni heures ni taux.
  const boss = v.kind === "dirigeant";
  const pole = boss ? "Direction" : (hcrPosition(v.position)?.pole ?? "Salle");
  const employee = await createEmployee(
    ctx,
    {
      establishmentId: v.establishmentId,
      team: pole,
      firstName: v.firstName,
      birthName: v.birthName,
      email: v.email,
      contract: {
        kind: v.kind as never,
        startDate: v.startDate,
        endDate: v.endDate,
        position: v.position,
        weeklyHours: boss ? null : v.weeklyHours,
        hourlyRateGross: boss ? null : v.hourlyRateGross,
      },
    },
    dbx,
  );
  let access: { invited: boolean; emailed: boolean; token: string | null; error: string | null } | null = null;
  if (v.email && v.sendAccess) {
    // Le salarié est créé quoi qu'il arrive : un accès refusé (droits, compte d'une autre organisation) se règle ensuite sur la fiche.
    try {
      const r = await grantEmployeeAccess(ctx, employee.id, dbx, ["planning"]);
      access = { invited: !!r.token, emailed: r.emailed, token: r.token, error: null };
    } catch (e) {
      if (!(e instanceof SpaceError)) console.error("[embauche] accès non créé", e);
      const error = e instanceof SpaceError ? e.message : "L'accès n'a pas pu être créé. Réessayez depuis sa fiche.";
      access = { invited: false, emailed: false, token: null, error };
    }
  }
  return { employee, access };
}

/** Champs que le salarié peut remplir lui-même (seulement s'ils sont vides). */
export const SELF_FILL_FIELDS = [
  "birthDate",
  "birthPlace",
  "nationality",
  "addressLine",
  "postalCode",
  "city",
  "emergencyContact",
  "emergencyPhone",
  "socialSecurity",
  "iban",
] as const;
export type SelfFillField = (typeof SELF_FILL_FIELDS)[number];

const selfFillSchema = employeeSchema
  .pick({
    birthDate: true,
    birthPlace: true,
    nationality: true,
    addressLine: true,
    postalCode: true,
    city: true,
    emergencyContact: true,
    emergencyPhone: true,
  })
  .partial()
  .extend({ socialSecurity: z.string().optional(), iban: z.string().optional() });

/** Ce qui manque encore sur la fiche du salarié connecté (null : compte sans fiche). */
export async function myMissingFields(ctx: AccessContext, dbx: DB = defaultDb): Promise<SelfFillField[] | null> {
  const me = await myEmployee(ctx, dbx);
  if (!me) return null;
  return SELF_FILL_FIELDS.filter((f) =>
    f === "socialSecurity" ? !me.socialSecurityEnc : f === "iban" ? !me.ibanEnc : !me[f],
  );
}

/** Le salarié complète sa fiche : seuls les champs encore vides sont écrits. Renvoie la liste des champs remplis. */
export async function completeMyFile(ctx: AccessContext, input: z.input<typeof selfFillSchema>, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new TeamError(m));
  assertPermission(ctx, "self.view");
  const mine = await myEmployee(ctx, dbx);
  if (!mine) throw new TeamError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
  const v = selfFillSchema.parse(input);
  return dbx.transaction(async (tx) => {
    // Fiche relue et tenue : ce que le responsable enregistre au même moment n'est jamais écrasé.
    const [me] = await tx
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.id, mine.id), eq(schema.employees.organizationId, ctx.organizationId)))
      .for("update");
    if (!me || me.archivedAt) throw new TeamError("Votre fiche est close : adressez-vous à votre responsable.");
    // Rue ajoutée sur une fiche qui a déjà une ville : les trois vont ensemble, sinon la rue d'une ville portait l'autre.
    const street = !!v.addressLine && !me.addressLine;
    const free = (f: "postalCode" | "city") => !me[f] || (street && v[f] !== me[f]);
    const wrong =
      (me.birthDate ? null : birthDateError(v.birthDate, todayParis())) ??
      contactInputError(
        { ...v, postalCode: free("postalCode") ? v.postalCode : null },
        { phone: me.phone, postalCode: me.postalCode },
      );
    if (wrong) throw new TeamError(wrong);
    const set: Record<string, unknown> = {};
    const filled: string[] = [];
    for (const f of [
      "birthDate",
      "birthPlace",
      "nationality",
      "addressLine",
      "postalCode",
      "city",
      "emergencyContact",
      "emergencyPhone",
    ] as const) {
      const val = v[f];
      if (val && (f === "postalCode" || f === "city" ? free(f) : !me[f])) {
        set[f] = val;
        filled.push(f);
      }
    }
    if (v.socialSecurity?.trim() && !me.socialSecurityEnc) {
      set.socialSecurityEnc = sealSensitive("nir", v.socialSecurity);
      filled.push("socialSecurity");
    }
    if (v.iban?.trim() && !me.ibanEnc) {
      set.ibanEnc = sealSensitive("iban", v.iban);
      filled.push("iban");
    }
    if (!filled.length) throw new TeamError("Rien de nouveau à enregistrer : remplissez au moins un champ vide.");
    await tx
      .update(schema.employees)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(schema.employees.id, me.id), eq(schema.employees.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.self_complete",
      entityType: "employee",
      entityId: me.id,
      after: { fields: filled },
    });
    const managers = await membersWith(tx, ctx.organizationId, "team.manage", me.establishmentId, ctx.userId);
    await dispatchNotification(tx, ctx.organizationId, managers, {
      category: "absences",
      kind: "fiche_completee",
      title: `${me.firstName} ${(me.lastName || me.birthName).toUpperCase()} a complété sa fiche`,
      body: "Vérifiez les informations ajoutées (naissance, adresse, sécurité sociale, IBAN).",
      href: `/equipe/${me.id}`,
      email: false,
    });
    return filled;
  });
}
