/**
 * Profils d'accès de l'organisation (V2 §9) : modèles modifiables (« Responsable de salle », « Second de cuisine »…)
 * qui partent d'un rôle et fixent la liste exacte des droits et, au besoin, les services couverts.
 * Seul le propriétaire les crée, les modifie et les applique (comme les accès personnalisés).
 * Les profils métier livrés avec ALTAIR (job-profiles.ts) se copient ici en un clic pour être modifiés.
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PERMISSIONS, ROLES, ROLE_LABEL, ROLE_PERMISSIONS, assertPermission, type AccessContext, type Permission, type Role } from "@/lib/auth/permissions";
import { JOB_PROFILES, profilePermissions } from "@/lib/auth/job-profiles";
import { writeAudit } from "./audit";
import { MemberError, getMemberAccess, setMemberPermissions, setMemberTeams } from "./members";

export class AccessProfileError extends Error {}

const KNOWN = new Set<string>(PERMISSIONS);
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function ownerOnly(ctx: AccessContext) {
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner") throw new AccessProfileError("Seul le propriétaire gère les profils d'accès.");
}

const profileSchema = z.object({
  name: z.string().trim().min(2, "Nom du profil : 2 caractères au moins.").max(60, "60 caractères au maximum."),
  role: z.enum(ROLES, { message: "Rôle inconnu." }).refine((r) => r !== "owner", "Le propriétaire a toujours tous les droits : pas de profil pour ce rôle."),
  permissions: z.array(z.string()).default([]),
  teams: z.array(z.string()).default([]),
  description: z.string().trim().max(300).nullish().transform((v) => v || null),
});
export type AccessProfileInput = z.input<typeof profileSchema>;

const cleanTeams = (teams: readonly string[]) => [...new Map(teams.map((t) => t.trim()).filter(Boolean).map((t) => [t.toLocaleLowerCase("fr"), t.slice(0, 40)])).values()].slice(0, 20).sort();

export async function listAccessProfiles(ctx: AccessContext, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  return dbx.select().from(schema.accessProfiles).where(eq(schema.accessProfiles.organizationId, ctx.organizationId)).orderBy(asc(schema.accessProfiles.name));
}

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new AccessProfileError("Profil introuvable.");
  const [p] = await dbx.select().from(schema.accessProfiles).where(and(eq(schema.accessProfiles.id, id), eq(schema.accessProfiles.organizationId, ctx.organizationId)));
  if (!p) throw new AccessProfileError("Profil introuvable.");
  return p;
}

export async function getAccessProfile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  return load(ctx, id, dbx);
}

/** Crée (id null) ou modifie un profil. Les membres qui l'ont déjà reçu gardent leurs droits : réappliquez-le pour les mettre à jour. */
export async function saveAccessProfile(ctx: AccessContext, id: string | null, input: AccessProfileInput, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  const v = profileSchema.parse(input);
  const permissions = [...new Set(v.permissions.filter((p) => KNOWN.has(p)))].sort();
  const teams = cleanTeams(v.teams);
  const before = id ? await load(ctx, id, dbx) : null;
  const [dup] = await dbx.select({ id: schema.accessProfiles.id }).from(schema.accessProfiles)
    .where(and(eq(schema.accessProfiles.organizationId, ctx.organizationId), eq(schema.accessProfiles.name, v.name)));
  if (dup && dup.id !== id) throw new AccessProfileError(`Un profil s'appelle déjà « ${v.name} ».`);
  return dbx.transaction(async (tx) => {
    const values = { name: v.name, role: v.role, permissions, teams, description: v.description, updatedAt: new Date() };
    const [row] = before
      ? await tx.update(schema.accessProfiles).set(values).where(eq(schema.accessProfiles.id, before.id)).returning()
      : await tx.insert(schema.accessProfiles).values({ ...values, organizationId: ctx.organizationId, createdBy: ctx.userId }).returning();
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: before ? "access_profile.update" : "access_profile.create", entityType: "access_profile", entityId: row!.id,
      before: before ? { name: before.name, role: before.role, permissions: before.permissions, teams: before.teams } : undefined, after: { name: v.name, role: v.role, permissions, teams } });
    return row!;
  });
}

export async function deleteAccessProfile(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  const p = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(schema.accessProfiles).where(eq(schema.accessProfiles.id, p.id));
    await writeAudit(tx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "access_profile.delete", entityType: "access_profile", entityId: p.id, before: { name: p.name, role: p.role } });
  });
}

/**
 * Modèles de départ : un profil par rôle (droits du rôle) et par profil métier livré, copiés dans l'organisation pour être modifiés.
 * Un profil du même nom déjà présent est laissé tel quel.
 */
export function predefinedProfiles(): { name: string; role: Role; permissions: Permission[]; description: string }[] {
  const roles = (ROLES.filter((r) => r !== "owner" && r !== "cuisine") as Role[])
    .map((r) => ({ name: ROLE_LABEL[r], role: r, permissions: [...ROLE_PERMISSIONS[r]].sort(), description: `Droits par défaut du rôle « ${ROLE_LABEL[r]} ».` }));
  const jobs = JOB_PROFILES.map((p) => ({ name: p.label, role: p.role, permissions: profilePermissions(p), description: p.hint.length > 300 ? `${p.hint.slice(0, 297)}…` : p.hint }));
  return [...roles, ...jobs];
}

export async function installPredefinedProfiles(ctx: AccessContext, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  const existing = new Set((await listAccessProfiles(ctx, dbx)).map((p) => p.name));
  let created = 0;
  for (const p of predefinedProfiles()) {
    if (existing.has(p.name)) continue;
    await saveAccessProfile(ctx, null, p, dbx);
    created++;
  }
  return { created };
}

/** Applique un profil à un membre de ce rôle : droits exacts et services du profil ; modifiables ensuite case par case. */
export async function applyAccessProfile(ctx: AccessContext, membershipId: string, profileId: string, dbx: DB = defaultDb) {
  ownerOnly(ctx);
  const p = await load(ctx, profileId, dbx);
  const m = await getMemberAccess(ctx, membershipId, dbx);
  if (p.role !== m.role) throw new MemberError(`Ce profil s'applique au rôle « ${ROLE_LABEL[p.role as Role]} ». Changez d'abord le rôle de la personne.`);
  const custom = await setMemberPermissions(ctx, membershipId, p.permissions, dbx, { code: `profil:${p.id}`, label: p.name });
  if (m.role !== "admin") await setMemberTeams(ctx, membershipId, p.teams, dbx);
  return custom;
}
