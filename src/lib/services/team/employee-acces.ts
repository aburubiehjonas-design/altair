import { noticeAccountChange } from "@/lib/services/account/security-alerts";
import { closeInvites } from "@/lib/services/account/close-invites";
import { randomBytes } from "node:crypto";
import { eq, and, isNull, desc, ne, sql } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { userColumns } from "@/lib/db/user-columns";
import {
  type AccessContext,
  assertPermission,
  type Permission,
  hasPermission,
  effectivePermissions,
  PermissionDeniedError,
  canAccessEstablishment,
} from "@/lib/auth/permissions";
import { isErasedEmail } from "@/lib/services/account/account-erasure";
import { writeAudit } from "@/lib/services/core/audit";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { validatePasswordPolicy, insertUser, hashPassword, hashToken } from "@/lib/services/core/auth";
import { hasMembershipOutside, assertAttachable } from "@/lib/services/account/password-reset";
import { teamMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { surveillerAppareils } from "@/lib/services/account/tablets-arret";
import { tellAccessClosed } from "@/lib/services/team/depart-annonce";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { forgetPushAfterPassword } from "@/lib/services/core/notification-appareils";
import { appInstallMail, invitationMail } from "@/lib/mail/messages";
import { appsForPart, partLabel, addedParts } from "@/lib/team/app-install";
import {
  partsOfMembership,
  type AccessPart,
  partsOfKind,
  normalizeParts,
  accessForParts,
  partsFingerprint,
  describeParts,
} from "@/lib/team/access-parts";
import { loadEmployeeFor, SpaceError, INVITE_DAYS, isUuid } from "@/lib/services/team/employee-commun";

/* ── Accès salarié (compte et invitation) ──────────────────────────────── */

export async function employeeAccess(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) return { linked: false as const, email: e.email };
  const [u0] = await dbx
    .select({
      email: schema.users.email,
      lastLoginAt: schema.users.lastLoginAt,
      disabledAt: schema.users.disabledAt,
      createdBy: schema.users.createdByOrganizationId,
      passwordChangedAt: schema.users.passwordChangedAt,
      passwordMustChange: schema.users.passwordMustChange,
    })
    .from(schema.users)
    .where(eq(schema.users.id, e.userId));
  // Compte supprimé par le salarié lui-même (ADR-418) : un nouvel accès peut être ouvert.
  if (u0 && isErasedEmail(u0.email)) return { linked: false as const, email: e.email };
  // Compte partagé créé par une autre organisation : sa dernière connexion et son état ne regardent pas cette organisation.
  const shared =
    !!u0 && u0.createdBy !== ctx.organizationId && (await hasMembershipOutside(dbx, e.userId, ctx.organizationId));
  const u = u0 && shared ? { ...u0, lastLoginAt: null, disabledAt: null } : u0;
  const [m] = await dbx
    .select({
      role: schema.memberships.role,
      permissionsAdded: schema.memberships.permissionsAdded,
      permissionsRemoved: schema.memberships.permissionsRemoved,
    })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, e.userId), eq(schema.memberships.organizationId, ctx.organizationId)));
  const [inv] = await dbx
    .select({ expiresAt: schema.accountInvites.expiresAt })
    .from(schema.accountInvites)
    .where(
      and(
        eq(schema.accountInvites.userId, e.userId),
        eq(schema.accountInvites.organizationId, ctx.organizationId),
        isNull(schema.accountInvites.usedAt),
      ),
    )
    .orderBy(desc(schema.accountInvites.createdAt))
    .limit(1);
  const fiche = e.email?.trim().toLowerCase() ?? null;
  return {
    linked: true as const,
    email: u?.email ?? e.email,
    lastLoginAt: u?.lastLoginAt ?? null,
    role: m?.role ?? null,
    parts: m ? partsOfMembership(m) : null,
    active: !!m && !u?.disabledAt,
    /** Son propre accès : ni le retirer ni y changer son mot de passe depuis la fiche (C11-177). */
    mine: e.userId === ctx.userId,
    /** Accès qui donne plus de droits que ceux du responsable : aucun bouton, le service le refuserait (C11-177). */
    outOfReach:
      !!m &&
      isAccessKind(m.role) &&
      [...effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved)].some((p) => !hasPermission(ctx, p)),
    /** Fin de la dernière invitation jamais ouverte, dépassée ou non : l'écran dit quand il faut la renvoyer (C07-069). */
    inviteUntil: inv?.expiresAt ?? null,
    shared,
    /** L'e-mail de la fiche a changé depuis : ouvrir l'accès crée un compte à cette adresse (tour 95). */
    newAccountFor:
      fiche && u0 && fiche !== u0.email.toLowerCase() && !(m && (shared || !isAccessKind(m.role) || dejaServi(u0)))
        ? fiche
        : null,
  };
}

/** Compte que son titulaire a déjà ouvert : connecté au moins une fois, ou mot de passe choisi par lui. */
const dejaServi = (u: { lastLoginAt: Date | null; passwordChangedAt: Date | null; passwordMustChange: boolean }) =>
  !!u.lastLoginAt || (!!u.passwordChangedAt && !u.passwordMustChange);

/**
 * Ouvre l'accès du salarié : compte (créé si besoin, rôle « Employé » limité à son établissement), lien avec la fiche,
 * et lien d'invitation valable 7 jours pour choisir son mot de passe. Un compte existant qui s'est déjà connecté
 * n'obtient jamais de lien (il garde son mot de passe) : impossible de prendre la main sur le compte d'un autre.
 * Un compte d'une autre organisation n'est jamais rattaché (refus) : la personne n'a rien accepté.
 */
export const EMPLOYEE_ACCESS_KINDS = ["staff", "cuisine", "rh"] as const;
export type EmployeeAccessKind = (typeof EMPLOYEE_ACCESS_KINDS)[number];
const isAccessKind = (k: string): k is EmployeeAccessKind => (EMPLOYEE_ACCESS_KINDS as readonly string[]).includes(k);

/** On ne donne pas plus de droits qu'on en a : un responsable sans données sensibles n'ouvre pas un accès RH. */
function assertCanGive(ctx: AccessContext, perms: Iterable<Permission>) {
  for (const p of perms)
    if (!hasPermission(ctx, p))
      throw new SpaceError(
        "Cet accès donne des droits que vous n'avez pas vous-même : demandez au propriétaire ou à la direction.",
      );
}

/** Cases d'accès demandées : liste de cases, ou ancien type unique (staff / cuisine / rh). */
function resolveParts(input: EmployeeAccessKind | readonly string[]): AccessPart[] {
  const parts = typeof input === "string" ? (isAccessKind(input) ? partsOfKind(input) : []) : normalizeParts(input);
  if (!parts.length)
    throw new SpaceError(
      typeof input === "string"
        ? "Type d'accès invalide."
        : "Cochez au moins un module : HACCP, Mon planning, Pointeuse, Commande, Marketing ou RH et planning.",
    );
  return parts;
}

/**
 * Un e-mail par accès ajouté (v0.256) : lien de l'application du module à installer sur le téléphone. Rien sans boîte
 * d'envoi active. Renvoie le nombre d'e-mails mis en file.
 */
async function queueAppInstallMails(
  tx: DB,
  ctx: AccessContext,
  to: { email: string; firstName: string },
  parts: readonly AccessPart[],
  password: "invitation" | "fixed" | "existing",
): Promise<number> {
  if (!parts.length) return 0;
  const cfg = await teamMailConfig(ctx.organizationId, tx);
  if (!cfg) return 0;
  const [org] = await tx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  let n = 0;
  for (const p of parts) {
    const apps = appsForPart(p).map((a) => ({ name: a.name, link: `${cfg.appUrl}${a.path}` }));
    if (
      await enqueueMail(
        tx,
        ctx.organizationId,
        {
          kind: "app_install",
          to: to.email,
          ...appInstallMail({
            firstName: to.firstName,
            organization: org?.name ?? "",
            access: partLabel(p),
            apps,
            password,
            sender: cfg.senderName,
          }),
        },
        cfg,
      )
    )
      n++;
  }
  return n;
}

type AccesOuvert =
  | { token: string; expiresAt: Date; emailed: boolean; reason: null; passwordSet?: false }
  | {
      token: null;
      expiresAt: null;
      emailed: false;
      reason: "existing" | "shared_pending" | "password";
      passwordSet?: boolean;
      appMails?: number;
    };

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Fiche = Awaited<ReturnType<typeof loadEmployeeFor>>;
type Compte = Awaited<ReturnType<typeof insertUser>>;
type Membre = typeof schema.memberships.$inferSelect;

/** Compte à relier à la fiche : celui de l'adresse, ou celui dont le salarié se sert déjà. `undefined` : à créer. */
async function compteDeLaFiche(tx: Tx, ctx: AccessContext, e: Fiche, email: string, shown?: string) {
  // Verrou sur le compte : deux organisations ne le reprennent pas en même temps.
  let [u] = await tx
    .select(userColumns)
    .from(schema.users)
    .where(sql`lower(${schema.users.email}) = ${email}`)
    .limit(1)
    .for("no key update");
  if (e.userId && u && e.userId !== u.id) {
    const [old] = await tx
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, e.userId));
    if (old && !isErasedEmail(old.email)) throw new SpaceError("La fiche est déjà reliée à un autre compte.");
  }
  // E-mail de la fiche changé, sans compte à la nouvelle adresse (tour 95). Un accès dont le salarié se sert déjà continue
  // sur son compte : un second compte lui faisait perdre Mon espace. Une invitation partie à une mauvaise adresse est
  // remplacée : l'ancien compte restait membre et son lien ouvrait encore l'accès à qui le recevait.
  let remplace = false;
  if (!u && e.userId) {
    const [old] = await tx
      .select(userColumns)
      .from(schema.users)
      .where(eq(schema.users.id, e.userId))
      .for("no key update");
    const [mo] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (old && mo && !isErasedEmail(old.email)) {
      const ailleurs =
        old.createdByOrganizationId !== ctx.organizationId &&
        (await hasMembershipOutside(tx, old.id, ctx.organizationId));
      if (!isAccessKind(mo.role) || ailleurs || dejaServi(old)) u = old;
      else {
        assertPartsShown(mo, shown);
        assertCanGive(ctx, effectivePermissions(mo.role, mo.permissionsAdded, mo.permissionsRemoved));
        remplace = true;
        await tx.delete(schema.memberships).where(eq(schema.memberships.id, mo.id));
        await closeInvites(tx, old.id, ctx.organizationId);
        await tx
          .delete(schema.sessions)
          .where(and(eq(schema.sessions.userId, old.id), eq(schema.sessions.organizationId, ctx.organizationId)));
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "employee.access_revoke",
          entityType: "employee",
          entityId: e.id,
          after: { userId: old.id, reason: "email_corrige" },
        });
      }
    }
  }
  return { compte: u, remplace };
}

async function refuserSecondeFiche(tx: Tx, ctx: AccessContext, e: Fiche, userId: string) {
  // Mon espace montre une seule fiche par compte : reliée à la fiche d'un second restaurant, la personne perdait le
  // planning du premier (tour 98).
  const E = schema.employees;
  const [autre] = await tx
    .select({ id: E.establishmentId, est: schema.establishments.name })
    .from(E)
    .innerJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.userId, userId),
        ne(E.id, e.id),
        isNull(E.archivedAt),
        e.userId === userId ? sql`false` : undefined,
      ),
    )
    .limit(1);
  if (autre)
    throw new SpaceError(
      `Cet e-mail ouvre déjà l'espace d'une autre fiche${canAccessEstablishment(ctx, autre.id) ? ` (${autre.est})` : ""}. Si c'est la même personne, gardez une seule fiche : dans la même société, elle se planifie en prêt dans l'autre restaurant. Sinon, corrigez l'e-mail de cette fiche.`,
    );
}

/**
 * Modules changés depuis sa fiche (C16-296) : des pages apparaissaient ou disparaissaient de son menu sans un mot, alors que le
 * même geste depuis « Équipe et accès » le lui disait. Rien pour celui qui règle son propre accès.
 */
async function direAccesChange(
  tx: Tx,
  ctx: AccessContext,
  userId: string,
  before: readonly AccessPart[],
  after: readonly AccessPart[],
) {
  if (userId === ctx.userId) return;
  const list = (parts: readonly AccessPart[]) => parts.map(partLabel).join(", ");
  const more = after.filter((p) => !before.includes(p)),
    less = before.filter((p) => !after.includes(p));
  if (!more.length && !less.length) return;
  await dispatchNotification(tx, ctx.organizationId, [userId], {
    category: "securite",
    kind: "acces_change",
    title: "Vos accès ont changé",
    body: [
      more.length ? `Ajouté : ${list(more)}.` : "",
      less.length ? `Retiré : ${list(less)}.` : "",
      `Vous ouvrez maintenant : ${list(after)}.`,
    ]
      .filter(Boolean)
      .join(" "),
    href: "/profil",
  });
}

/** Nouveau membre, ou droits changés pour un salarié déjà membre ; un responsable garde son rôle. */
async function enregistrerMembre(
  tx: Tx,
  ctx: AccessContext,
  m: Membre | undefined,
  userId: string,
  establishmentId: string,
  want: ReturnType<typeof accessForParts>,
) {
  if (!m) {
    const [nm] = await tx
      .insert(schema.memberships)
      .values({
        userId,
        organizationId: ctx.organizationId,
        role: want.role,
        allEstablishments: false,
        permissionsAdded: want.added,
        permissionsRemoved: want.removed,
      })
      .returning({ id: schema.memberships.id });
    await tx.insert(schema.membershipEstablishments).values({ membershipId: nm!.id, establishmentId });
  } else if (isAccessKind(m.role)) {
    // Les droits actuels doivent aussi être à la portée de celui qui les change.
    assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    await tx
      .update(schema.memberships)
      .set({ role: want.role, permissionsAdded: want.added, permissionsRemoved: want.removed })
      .where(eq(schema.memberships.id, m.id));
  }
}

/** Mot de passe choisi par le responsable : ses anciens liens d'invitation ne servent plus. */
async function poserMotDePasse(
  tx: Tx,
  ctx: AccessContext,
  user: Compte,
  m: Membre | undefined,
  pw: string,
  created: boolean,
  foreign: boolean,
) {
  // Jamais sur le compte d'un autre : seulement un compte créé ici (ou repris ici) qui n'a d'accès nulle part ailleurs.
  if (!created && !canSetPassword(user, ctx.organizationId, foreign))
    throw new SpaceError(
      "Ce compte existe déjà et se connecte avec son propre mot de passe : laissez le champ « Mot de passe » vide.",
    );
  if (user.id === ctx.userId) throw new SpaceError("Changez votre propre mot de passe depuis votre profil.");
  if (m && !isAccessKind(m.role))
    throw new SpaceError("Ce compte a un rôle de responsable : il change son mot de passe lui-même.");
  await tx
    .update(schema.users)
    .set({
      passwordHash: await hashPassword(pw),
      passwordChangedAt: new Date(),
      passwordMustChange: true,
      failedLoginCount: 0,
      lockedUntil: null,
    })
    .where(eq(schema.users.id, user.id));
  await closeInvites(tx, user.id);
}

/** Lien d'invitation neuf ; ceux que cette organisation avait envoyés ne servent plus. */
async function nouveauLien(tx: Tx, ctx: AccessContext, userId: string) {
  await tx
    .update(schema.accountInvites)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(schema.accountInvites.userId, userId),
        eq(schema.accountInvites.organizationId, ctx.organizationId),
        isNull(schema.accountInvites.usedAt),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await tx.insert(schema.accountInvites).values({
    organizationId: ctx.organizationId,
    userId,
    tokenHash: hashToken(token),
    expiresAt,
    createdBy: ctx.userId,
  });
  return { token, expiresAt };
}

/** `false` sans boîte d'envoi : le lien reste à donner à la main. */
async function envoyerInvitation(
  tx: Tx,
  ctx: AccessContext,
  email: string,
  firstName: string,
  { token, expiresAt }: { token: string; expiresAt: Date },
): Promise<boolean> {
  const cfg = await teamMailConfig(ctx.organizationId, tx);
  const [org] = await tx
    .select({ name: schema.organizations.name })
    .from(schema.organizations)
    .where(eq(schema.organizations.id, ctx.organizationId));
  if (!cfg) return false;
  return enqueueMail(
    tx,
    ctx.organizationId,
    {
      kind: "invitation",
      to: email,
      ...invitationMail({
        firstName,
        organization: org?.name ?? "",
        link: `${cfg.appUrl}/bienvenue#jeton=${token}`,
        expiresAt,
        sender: cfg.senderName,
      }),
    },
    cfg,
  );
}

export async function grantEmployeeAccess(
  ctx: AccessContext,
  employeeId: string,
  dbx: DB = defaultDb,
  access: EmployeeAccessKind | readonly string[] = "staff",
  password?: string | null,
  shown?: string,
): Promise<AccesOuvert> {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  // Mot de passe choisi par le responsable (v0.235) : le salarié se connecte tout de suite, sans lien d'invitation.
  const pw = password?.trim() ? password : null;
  if (pw) {
    const policy = validatePasswordPolicy(pw);
    if (policy) throw new SpaceError(policy);
  }
  const want = accessForParts(parts);
  assertCanGive(ctx, want.permissions);
  // Sans isolation : l'adresse peut être celle d'un compte d'une autre organisation, que ce restaurant ne voit pas
  // (C13-218) ; il faut le trouver pour le refuser clairement. Tout le reste est filtré sur ctx.organizationId.
  const ouvrir = async (tx: Tx): Promise<AccesOuvert> => {
    // Fiche verrouillée : accès donné et retiré, ou départ enregistré, au même instant (C13-130).
    const e = await loadEmployeeFor(ctx, employeeId, tx, true);
    if (e.archivedAt) throw new SpaceError("Ce salarié a quitté l'entreprise.");
    if (!e.email) throw new SpaceError("Renseignez d'abord l'e-mail du salarié sur sa fiche.");
    const email = e.email.trim().toLowerCase();
    const { compte, remplace } = await compteDeLaFiche(tx, ctx, e, email, shown);
    let u = compte;
    const created = !u;
    if (!u) {
      u = await insertUser(tx, {
        email,
        displayName: `${e.firstName} ${e.lastName}`,
        createdByOrganizationId: ctx.organizationId,
      });
    }
    const user = u!;
    await refuserSecondeFiche(tx, ctx, e, user.id);
    const repris = pw ? validatePasswordPolicy(pw, user) : null;
    if (repris) throw new SpaceError(repris);
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, user.id), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (!remplace) assertPartsShown(m, shown);
    // Accès ajoutés (un e-mail d'installation chacun, v0.256) : tous pour un nouveau membre, les nouveaux pour un salarié déjà relié.
    const newParts = !m ? parts : isAccessKind(m.role) ? addedParts(partsOfMembership(m) ?? [], parts) : [];
    // Pas encore membre : compte d'une autre organisation refusé ; compte jamais utilisé repris par cette organisation.
    if (!m && !created && (await assertAttachable(tx, user, ctx.organizationId, (msg) => new SpaceError(msg)))) {
      await tx
        .update(schema.users)
        .set({ createdByOrganizationId: ctx.organizationId })
        .where(eq(schema.users.id, user.id));
    }
    await enregistrerMembre(tx, ctx, m, user.id, e.establishmentId, want);
    if (m && isAccessKind(m.role)) await direAccesChange(tx, ctx, user.id, partsOfMembership(m) ?? [], parts);
    await tx
      .update(schema.employees)
      .set({ userId: user.id, updatedAt: new Date() })
      .where(eq(schema.employees.id, e.id));
    // Nouveau lien seulement pour un compte créé ici, ou pour un compte déjà invité (par n'importe quelle organisation) jamais connecté
    // et sans accès à une autre organisation. Un compte jamais invité (ex. le propriétaire créé à l'installation) n'en reçoit pas.
    const [prior] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.accountInvites)
      .where(eq(schema.accountInvites.userId, user.id));
    const foreign = !created && (await hasMembershipOutside(tx, user.id, ctx.organizationId));
    const canInvite = created || (!user.lastLoginAt && (prior?.n ?? 0) > 0 && !foreign);
    if (pw) {
      await poserMotDePasse(tx, ctx, user, m, pw, created, foreign);
      const appMails = await queueAppInstallMails(tx, ctx, { email, firstName: e.firstName }, newParts, "fixed");
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "employee.access_grant",
        entityType: "employee",
        entityId: e.id,
        after: { userId: user.id, created, invite: false, passwordSet: true, kind: want.role, parts, appMails },
      });
      return {
        token: null,
        expiresAt: null,
        emailed: false as const,
        reason: "password" as const,
        passwordSet: true,
        appMails,
      };
    }
    const invite = canInvite ? await nouveauLien(tx, ctx, user.id) : null;
    const emailed = !!invite && (await envoyerInvitation(tx, ctx, email, e.firstName, invite));
    // Sans lien : compte existant (il garde son mot de passe) ou compte partagé jamais activé (« mot de passe oublié »).
    const reason = invite ? null : !user.lastLoginAt && foreign ? ("shared_pending" as const) : ("existing" as const);
    const appMails = await queueAppInstallMails(
      tx,
      ctx,
      { email, firstName: e.firstName },
      newParts,
      invite ? "invitation" : "existing",
    );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_grant",
      entityType: "employee",
      entityId: e.id,
      after: { userId: user.id, created, invite: canInvite, emailed, kind: want.role, parts, reason, appMails },
    });
    return invite
      ? { ...invite, emailed, reason: null }
      : { token: null, expiresAt: null, emailed: false, reason: reason ?? "existing" };
  };
  return withoutTenant(() => dbx.transaction(ouvrir));
}

/** Le responsable peut-il fixer le mot de passe de ce compte ? Compte créé par son organisation, sans accès ailleurs, ni administrateur ALTAIR. */
function canSetPassword(
  user: { createdByOrganizationId: string | null; platformAdmin: boolean; platformPurchasing: boolean },
  organizationId: string,
  foreign: boolean,
) {
  return user.createdByOrganizationId === organizationId && !foreign && !user.platformAdmin && !user.platformPurchasing;
}

/**
 * Nouveau mot de passe choisi par le responsable pour un salarié (oubli, première connexion) : seulement pour un accès
 * salarié créé par cette organisation et sans accès ailleurs. Les sessions ouvertes du salarié sont fermées.
 */
export async function setEmployeePassword(
  ctx: AccessContext,
  employeeId: string,
  password: string,
  dbx: DB = defaultDb,
): Promise<{ mailOrganizationId: string | null }> {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const policy = validatePasswordPolicy(password);
  if (policy) throw new SpaceError(policy);
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
  if (e.userId === ctx.userId) throw new SpaceError("Changez votre propre mot de passe depuis votre profil.");
  return dbx.transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)));
    if (!m) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
    if (!isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : il change son mot de passe lui-même.");
    assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    const [u] = await tx
      .select(userColumns)
      .from(schema.users)
      .where(eq(schema.users.id, e.userId!))
      .for("no key update");
    const foreign = await hasMembershipOutside(tx, e.userId!, ctx.organizationId);
    if (!u || !canSetPassword(u, ctx.organizationId, foreign))
      throw new SpaceError(
        "Ce compte a aussi un accès ailleurs : la personne change son mot de passe elle-même (« mot de passe oublié »).",
      );
    const repris = validatePasswordPolicy(password, u);
    if (repris) throw new SpaceError(repris);
    await tx
      .update(schema.users)
      .set({
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        // RHP-05 (v0.597) : le responsable connaît ce mot de passe ; le salarié en choisit un à lui avant de signer.
        passwordMustChange: true,
        failedLoginCount: 0,
        lockedUntil: null,
      })
      .where(eq(schema.users.id, u.id));
    await closeInvites(tx, u.id);
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, u.id));
    await tx.delete(schema.mfaChallenges).where(eq(schema.mfaChallenges.userId, u.id));
    await forgetPushAfterPassword(u.id, null, tx as unknown as DB);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.password_set",
      entityType: "employee",
      entityId: e.id,
      after: { userId: u.id },
    });
    // Déconnecté de partout sans un mot, le salarié croyait à une panne ; et lui seul peut dire qu'il n'a rien demandé (C16-262).
    return {
      mailOrganizationId: await noticeAccountChange(tx, u.id, { kind: "mot_de_passe" }, { parResponsable: true }),
    };
  });
}

/** Page restée ouverte : l'enregistrer rendrait un module, ou l'accès entier, qu'un autre responsable vient de retirer. */
function assertPartsShown(m: Parameters<typeof partsOfMembership>[0] | undefined, shown?: string) {
  if (shown && shown !== partsFingerprint(m ? partsOfMembership(m) : null))
    throw new SpaceError(
      "L'accès de ce salarié vient de changer : rechargez la page avant de l'enregistrer. Rien n'a été modifié.",
    );
}

/** Change les modules d'un salarié déjà relié (HACCP, Mon planning, Pointeuse, Commande, Marketing, RH et planning), seuls ou cumulés. */
export async function setEmployeeAccessParts(
  ctx: AccessContext,
  employeeId: string,
  access: EmployeeAccessKind | readonly string[],
  dbx: DB = defaultDb,
  shown?: string,
) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  const want = accessForParts(parts);
  assertCanGive(ctx, want.permissions);
  const e = await loadEmployeeFor(ctx, employeeId, dbx);
  if (!e.userId) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
  return dbx.transaction(async (tx) => {
    // Verrou : la personne devenue responsable au même instant n'est pas ramenée à « Employé » (C07-072).
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (!m) throw new SpaceError("Ce salarié n'a pas encore d'accès.");
    if (!isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : modifiez-le depuis l'administration.");
    assertPartsShown(m, shown);
    // Retirer un accès RH demande aussi d'avoir ces droits.
    assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    const before = partsOfMembership(m) ?? [];
    if (m.role === want.role && same(m.permissionsAdded, want.added) && same(m.permissionsRemoved, want.removed))
      return parts;
    const direAppareils = await surveillerAppareils(tx, ctx.organizationId, e.userId!);
    await tx
      .update(schema.memberships)
      .set({ role: want.role, permissionsAdded: want.added, permissionsRemoved: want.removed })
      .where(eq(schema.memberships.id, m.id));
    await direAppareils();
    await direAccesChange(tx, ctx, e.userId!, before, parts);
    const [u] = await tx.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, e.userId!));
    const appMails = u
      ? await queueAppInstallMails(
          tx,
          ctx,
          { email: u.email, firstName: e.firstName },
          addedParts(before, parts),
          "existing",
        )
      : 0;
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_kind",
      entityType: "employee",
      entityId: e.id,
      before: { role: m.role, parts: before },
      after: { role: want.role, parts, added: want.added, removed: want.removed, appMails },
    });
    return parts;
  });
}
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** Ancien nom (un seul type d'accès). */
export const setEmployeeAccessKind = (
  ctx: AccessContext,
  employeeId: string,
  kind: EmployeeAccessKind,
  dbx: DB = defaultDb,
) => setEmployeeAccessParts(ctx, employeeId, kind, dbx);

/**
 * Ouvre l'accès de plusieurs salariés d'un coup, avec les mêmes cases. Chaque salarié est traité séparément :
 * un refus (pas d'e-mail, déjà parti, compte d'une autre organisation) n'empêche pas les autres.
 */
export async function grantEmployeeAccessBulk(
  ctx: AccessContext,
  employeeIds: readonly string[],
  access: readonly string[],
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  const parts = resolveParts(access);
  assertCanGive(ctx, accessForParts(parts).permissions);
  const ids = [...new Set(employeeIds)].filter(isUuid).slice(0, 200);
  if (!ids.length) throw new SpaceError("Cochez au moins un salarié dans la liste.");
  const results: {
    employeeId: string;
    name: string;
    ok: boolean;
    token: string | null;
    emailed: boolean;
    reason: string | null;
    error: string | null;
  }[] = [];
  for (const id of ids) {
    let name = "";
    try {
      const e = await loadEmployeeFor(ctx, id, dbx);
      name = `${e.firstName} ${e.lastName}`.trim();
      const r = await grantEmployeeAccess(ctx, id, dbx, parts);
      results.push({
        employeeId: id,
        name,
        ok: true,
        token: r.token,
        emailed: r.emailed,
        reason: r.reason,
        error: null,
      });
    } catch (err) {
      if (!(err instanceof SpaceError) && !(err instanceof PermissionDeniedError)) throw err;
      results.push({
        employeeId: id,
        name: name || "Salarié",
        ok: false,
        token: null,
        emailed: false,
        reason: null,
        error: err.message,
      });
    }
  }
  return { parts, label: describeParts(parts), results };
}

/** Retire l'accès : membre « Employé » supprimé de l'organisation, sessions fermées. Un responsable garde son rôle (à gérer dans l'administration). */
export async function revokeEmployeeAccess(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertNotAssistance((m) => new SpaceError(m));
  assertPermission(ctx, "team.manage");
  await dbx.transaction(async (tx) => {
    // Fiche verrouillée : un accès donné au même instant est vu, donc bien retiré (C13-130).
    const e = await loadEmployeeFor(ctx, employeeId, tx, true);
    if (!e.userId) throw new SpaceError("Ce salarié n'a pas d'accès.");
    if (e.userId === ctx.userId) throw new SpaceError("Vous ne pouvez pas retirer votre propre accès.");
    const [m] = await tx
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, e.userId!), eq(schema.memberships.organizationId, ctx.organizationId)))
      .for("update");
    if (m && !isAccessKind(m.role))
      throw new SpaceError("Ce compte a un rôle de responsable : modifiez-le depuis l'administration.");
    if (m && isAccessKind(m.role))
      assertCanGive(ctx, effectivePermissions(m.role, m.permissionsAdded, m.permissionsRemoved));
    if (m) {
      await tellAccessClosed(tx, ctx.organizationId, { id: e.id, userId: e.userId }, true);
      const direAppareils = await surveillerAppareils(tx, ctx.organizationId, e.userId);
      await tx.delete(schema.memberships).where(eq(schema.memberships.id, m.id));
      await direAppareils();
    }
    await closeInvites(tx, e.userId!, ctx.organizationId);
    await tx
      .delete(schema.sessions)
      .where(and(eq(schema.sessions.userId, e.userId!), eq(schema.sessions.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "employee.access_revoke",
      entityType: "employee",
      entityId: e.id,
      after: { userId: e.userId },
    });
  });
}
