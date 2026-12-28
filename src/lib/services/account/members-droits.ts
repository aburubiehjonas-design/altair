/** Droits personnalisés d'un membre : lecture, modification, fiche de poste et retour aux droits du rôle. */
import { eq } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import {
  PERMISSIONS,
  type Role,
  ROLE_PERMISSIONS,
  type Permission,
  type AccessContext,
  assertPermission,
  ROLE_LABEL,
} from "@/lib/auth/permissions";
import { findProfile, profilePermissions } from "@/lib/auth/job-profiles";
import { withoutOrphans } from "@/lib/auth/permission-catalog";
import { accessGap } from "@/lib/auth/module-roles";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import {
  MemberError,
  loadMember,
  assertAccessShown,
  noticeAccess,
  opensAccess,
  noticeDirectionAccess,
} from "@/lib/services/account/members-commun";

/* ── Accès personnalisés par personne (propriétaire seulement) ─────────── */

const KNOWN = new Set<string>(PERMISSIONS);

/** Ramène des ajouts et retraits au rôle : on n'ajoute que ce que le rôle n'a pas, on ne retire que ce qu'il a. */
export function normalizeCustom(role: Role, added: readonly string[], removed: readonly string[]) {
  const base = new Set<string>(ROLE_PERMISSIONS[role]);
  return {
    added: [...new Set(added)].filter((p) => KNOWN.has(p) && !base.has(p)).sort() as Permission[],
    removed: [...new Set(removed)].filter((p) => KNOWN.has(p) && base.has(p)).sort() as Permission[],
  };
}

/** Accès d'un membre : droits de son rôle et accès ajoutés ou retirés. */
export async function getMemberAccess(ctx: AccessContext, membershipId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner") throw new MemberError("Seul le propriétaire personnalise les accès d'une personne.");
  const m = await loadMember(ctx, membershipId, dbx);
  const role = m.m.role as Role;
  const { base, added, removed } = accessGap(role, m.m.permissionsAdded, m.m.permissionsRemoved);
  return {
    id: m.m.id,
    name: m.displayName,
    email: m.email,
    role,
    roleDefaults: base,
    added,
    removed,
  };
}

/**
 * Le propriétaire fixe les droits exacts d'une personne : `granted` = toutes les cases cochées.
 * On enregistre l'écart avec le rôle (ajouts, retraits) pour qu'un droit ajouté plus tard au rôle reste suivi.
 */
export async function setMemberPermissions(
  ctx: AccessContext,
  membershipId: string,
  granted: readonly string[],
  dbx: DB = defaultDb,
  profile?: { code: string; label: string },
  expectedRole?: string,
  /** `accessFingerprint` de l'accès affiché : une page restée ouverte rendrait les droits retirés entre-temps (C07-070). */
  shown?: string,
) {
  assertNotAssistance((m) => new MemberError(m));
  assertPermission(ctx, "members.manage");
  if (ctx.role !== "owner") throw new MemberError("Seul le propriétaire personnalise les accès d'une personne.");
  return dbx.transaction(async (tx) => {
    const before = await loadMember(ctx, membershipId, tx, true);
    const role = before.m.role as Role;
    // Page ouverte avant un changement de rôle : ses cases décrivent l'ancien rôle et rendraient les droits retirés.
    if (expectedRole && expectedRole !== role)
      throw new MemberError(
        "Le rôle de cette personne vient de changer : rechargez la page avant de régler ses accès.",
      );
    await assertAccessShown(tx, before.m, shown);
    const want = withoutOrphans(granted.filter((p) => KNOWN.has(p)));
    const custom = normalizeCustom(
      role,
      [...want],
      ROLE_PERMISSIONS[role].filter((p) => !want.has(p)),
    );
    await tx
      .update(schema.memberships)
      .set({ permissionsAdded: custom.added, permissionsRemoved: custom.removed })
      .where(eq(schema.memberships.id, membershipId));
    // Les droits sont relus à chaque page : la personne n'a pas besoin de se reconnecter.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "member.permissions",
      entityType: "membership",
      entityId: membershipId,
      before: { added: before.m.permissionsAdded, removed: before.m.permissionsRemoved },
      after: profile ? { ...custom, profile } : custom,
    });
    // Des pages apparaissaient ou disparaissaient de son menu sans un mot (C18-066).
    const same = (x: readonly string[], y: readonly string[]) => [...x].sort().join() === [...y].sort().join();
    if (!same(custom.added, before.m.permissionsAdded) || !same(custom.removed, before.m.permissionsRemoved)) {
      const E = schema.membershipEstablishments;
      const ests = await tx.select({ id: E.establishmentId }).from(E).where(eq(E.membershipId, membershipId));
      await noticeAccess(
        tx,
        ctx,
        before.m.userId,
        "Vos accès ont changé",
        role,
        ests.map((x) => x.id),
        " Le propriétaire a réglé vos droits page par page : vos accès sont dans Mon compte.",
      );
    }
    if (
      opensAccess(role, custom.added, custom.removed) &&
      !opensAccess(role, before.m.permissionsAdded, before.m.permissionsRemoved)
    )
      await noticeDirectionAccess(tx, ctx, before.displayName);
    return custom;
  });
}

/** Applique un profil métier (MET-011) au membre : ses accès deviennent ceux du profil, modifiables ensuite case par case. */
export async function applyJobProfile(ctx: AccessContext, membershipId: string, code: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new MemberError(m));
  const m = await getMemberAccess(ctx, membershipId, dbx);
  const p = findProfile(code);
  if (!p) throw new MemberError("Profil métier inconnu.");
  if (p.role !== m.role)
    throw new MemberError(
      `Ce profil s'applique au rôle « ${ROLE_LABEL[p.role]} ». Changez d'abord le rôle de la personne.`,
    );
  return setMemberPermissions(ctx, membershipId, profilePermissions(p), dbx, { code: p.code, label: p.label }, m.role);
}

/** Revenir aux droits du rôle, ou des modules affichés, sans accès personnalisé. */
export async function resetMemberPermissions(
  ctx: AccessContext,
  membershipId: string,
  dbx: DB = defaultDb,
  /** `accessFingerprint` de l'accès affiché : les modules retirés entre-temps ne reviennent pas. */
  shown?: string,
) {
  assertNotAssistance((m) => new MemberError(m));
  const m = await getMemberAccess(ctx, membershipId, dbx);
  if (!m.roleDefaults.length)
    throw new MemberError("Cette personne n'a plus aucun module complet : choisissez ses modules dans « Accès ».");
  return setMemberPermissions(ctx, membershipId, m.roleDefaults, dbx, undefined, m.role, shown);
}
