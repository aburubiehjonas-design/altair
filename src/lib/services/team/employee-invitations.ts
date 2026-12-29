import { and, eq, sql, isNull } from "drizzle-orm";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { userColumns } from "@/lib/db/user-columns";
import { writeAudit } from "@/lib/services/core/audit";
import { validatePasswordPolicy, hashToken, hashPassword, createVerifiedSession } from "@/lib/services/core/auth";
import { SpaceError } from "@/lib/services/team/employee-commun";

type InviteRow = typeof schema.accountInvites.$inferSelect;

/**
 * Accès propre à une autre organisation. Les accès ouverts par un groupe d'établissements d'Admin ALTAIR (`viaGroup`)
 * ne comptent pas : le gérant d'un groupe a un accès dans chaque compte client du groupe, et son lien d'invitation
 * doit lui permettre de choisir son mot de passe (v0.530).
 */
async function hasOwnMembershipOutside(dbx: DB, userId: string, organizationId: string) {
  const [r] = await dbx
    .select({ id: schema.memberships.id })
    .from(schema.memberships)
    .where(
      and(
        eq(schema.memberships.userId, userId),
        sql`${schema.memberships.organizationId} <> ${organizationId}`,
        eq(schema.memberships.viaGroup, false),
      ),
    )
    .limit(1);
  return !!r;
}

/**
 * Lien d'invitation encore utilisable (v0.530) : non expiré, et soit jamais utilisé, soit seulement remplacé par un lien
 * plus récent encore ouvert pour le même compte et la même organisation (accès renvoyé ou modules changés avant le premier
 * clic). Le salarié qui ouvre le premier e-mail reçu n'arrive plus sur une impasse. Un lien annulé par un retrait d'accès,
 * un mot de passe fixé par le responsable ou une première connexion reste refusé : aucun lien ouvert ne subsiste alors.
 */
async function inviteUsable(dbx: DB, inv: InviteRow) {
  if (inv.purpose !== "invite" || inv.expiresAt < new Date()) return false;
  if (!inv.usedAt) return true;
  const [open] = await dbx
    .select({ id: schema.accountInvites.id })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, inv.userId),
        eq(schema.accountInvites.organizationId, inv.organizationId),
        eq(schema.accountInvites.purpose, "invite"),
        isNull(schema.accountInvites.usedAt),
        sql`${schema.accountInvites.expiresAt} > now()`,
      ),
    )
    .limit(1);
  return !!open;
}

/** Page publique /bienvenue : le jeton reçu permet de choisir son mot de passe une seule fois, puis ouvre une session. */
export async function acceptInvite(
  token: string,
  password: string,
  meta: { ip: string | null; userAgent: string | null },
  dbx: DB = defaultDb,
) {
  const policy = validatePasswordPolicy(password);
  if (policy) throw new SpaceError(policy);
  const [inv] = await dbx
    .select()
    .from(schema.accountInvites)
    .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
    .limit(1);
  if (!inv || !(await inviteUsable(dbx, inv)))
    throw new SpaceError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  const [u] = await dbx.select(userColumns).from(schema.users).where(eq(schema.users.id, inv.userId));
  if (!u || u.disabledAt || u.lastLoginAt)
    throw new SpaceError("Ce lien n'est plus valable. Demandez-en un nouveau à votre responsable.");
  const adresse = validatePasswordPolicy(password, u);
  if (adresse) throw new SpaceError(adresse);
  // Le compte a rejoint une autre organisation depuis l'invitation : ce lien ne peut plus fixer son mot de passe.
  if (await hasOwnMembershipOutside(dbx, u.id, inv.organizationId))
    throw new SpaceError("Ce lien n'est plus valable : utilisez « mot de passe oublié » sur la page de connexion.");
  const passwordHash = await hashPassword(password);
  await dbx.transaction(async (tx) => {
    // Verrou sur le compte : deux liens du même salarié ouverts en même temps ne fixent pas deux mots de passe.
    const [locked] = await tx
      .select({ lastLoginAt: schema.users.lastLoginAt })
      .from(schema.users)
      .where(eq(schema.users.id, u.id))
      .for("no key update");
    if (!locked || locked.lastLoginAt) throw new SpaceError("Ce lien a déjà été utilisé.");
    // Tous les liens d'invitation de ce compte dans cette organisation sont utilisés d'un coup (le cliqué et ses remplaçants).
    const used = await tx
      .update(schema.accountInvites)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(schema.accountInvites.userId, u.id),
          eq(schema.accountInvites.organizationId, inv.organizationId),
          eq(schema.accountInvites.purpose, "invite"),
          isNull(schema.accountInvites.usedAt),
        ),
      )
      .returning({ id: schema.accountInvites.id });
    if (!used.length) throw new SpaceError("Ce lien a déjà été utilisé.");
    await tx
      .update(schema.users)
      .set({ passwordHash, passwordChangedAt: new Date(), passwordMustChange: false })
      .where(eq(schema.users.id, u.id));
    await writeAudit(tx, {
      organizationId: inv.organizationId,
      userId: u.id,
      action: "auth.invite_accept",
      entityType: "user",
      entityId: u.id,
      ip: meta.ip,
    });
  });
  const session = await createVerifiedSession({ id: u.id, passwordHash }, meta, dbx).catch((e: unknown) => {
    // Lien déjà utilisé, mot de passe déjà gardé : recommencer serait refusé, il faut se connecter (C12-355).
    console.error("[invitation] connexion après l'activation", e);
    throw new SpaceError("Votre compte est activé. Connectez-vous avec le mot de passe que vous venez de choisir.");
  });
  if (!session)
    throw new SpaceError("Votre mot de passe vient d'être changé ailleurs. Connectez-vous avec le nouveau.");
  return session;
}

export async function inviteInfo(token: string, dbx: DB = defaultDb) {
  const r = await inviteLinkStatus(token, dbx);
  return r.status === "ok" ? r.info : null;
}

/**
 * État d'un lien /bienvenue, pour ne jamais laisser une impasse (v0.530) : `ok` (choisir son mot de passe), `active`
 * (le compte est déjà créé : direction la page de connexion), `expired` (lien périmé ou annulé), `invalid` (lien inconnu).
 */
export async function inviteLinkStatus(
  token: string,
  dbx: DB = defaultDb,
): Promise<
  | { status: "ok"; info: { name: string; email: string; organization: string } }
  | { status: "active" | "expired" | "invalid" }
> {
  const [inv] = await dbx
    .select({
      inv: schema.accountInvites,
      name: schema.users.displayName,
      email: schema.users.email,
      lastLoginAt: schema.users.lastLoginAt,
      disabledAt: schema.users.disabledAt,
      org: schema.organizations.name,
    })
    .from(schema.accountInvites)
    .innerJoin(schema.users, eq(schema.users.id, schema.accountInvites.userId))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.accountInvites.organizationId))
    .where(eq(schema.accountInvites.tokenHash, hashToken(token)))
    .limit(1);
  if (!inv || inv.inv.purpose !== "invite" || inv.disabledAt) return { status: "invalid" };
  // Compte déjà utilisé (premier mot de passe choisi, ou accès ailleurs) : il se connecte normalement.
  if (inv.lastLoginAt || (await hasOwnMembershipOutside(dbx, inv.inv.userId, inv.inv.organizationId)))
    return { status: "active" };
  if (!(await inviteUsable(dbx, inv.inv))) return { status: "expired" };
  return { status: "ok", info: { name: inv.name, email: inv.email, organization: inv.org } };
}
