/**
 * Alertes de sécurité après une connexion refusée (audit sécurité S-02 et S-10, v0.533).
 *
 * - Compte visé : au-delà de ACCOUNT_GLOBAL_MAX_FAILURES échecs en une heure, toutes adresses IP confondues, le titulaire
 *   reçoit une alerte (cloche + e-mail, sujet « Sécurité du compte »), une seule fois par fenêtre.
 * - Rafale sur la plateforme : au-delà de PLATFORM_BURST_FAILURES échecs de connexion en 10 minutes sur tout ALTAIR, les
 *   administrateurs de la plateforme reçoivent un e-mail par la boîte d'envoi d'ALTAIR, au plus un par heure.
 *
 * Ces alertes ne bloquent jamais la réponse de la page de connexion : une erreur est seulement journalisée. Aucun mot de passe
 * ni identifiant tapé n'apparaît dans les messages.
 */
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail } from "@/lib/services/core/mail";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { platformMail } from "@/lib/services/platform/platform-settings";
import {
  ACCOUNT_GLOBAL_MAX_FAILURES,
  ACCOUNT_GLOBAL_WINDOW_MINUTES,
  PLATFORM_BURST_FAILURES,
  PLATFORM_BURST_MINUTES,
} from "@/lib/services/core/auth";

/** Alerte au titulaire d'un compte visé par des essais de mot de passe. Rend l'organisation dont la boîte doit envoyer. */
async function alertAccountTargetedUnscoped(userId: string, dbx: DB = defaultDb): Promise<string | null> {
  return dbx.transaction(async (tx) => {
    const [m] = await tx
      .select({ org: schema.memberships.organizationId })
      .from(schema.memberships)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.memberships.organizationId))
      .where(and(eq(schema.memberships.userId, userId), isNull(schema.organizations.suspendedAt)))
      .orderBy(asc(schema.memberships.createdAt))
      .limit(1);
    await writeAudit(tx, {
      organizationId: m?.org ?? null,
      userId,
      action: "auth.account_targeted",
      entityType: "user",
      entityId: userId,
      after: { failures: ACCOUNT_GLOBAL_MAX_FAILURES, minutes: ACCOUNT_GLOBAL_WINDOW_MINUTES },
    });
    if (!m) return null;
    const r = await dispatchNotification(tx, m.org, [userId], {
      category: "securite",
      kind: "essais_mot_de_passe",
      title: "Nombreux essais de mot de passe sur votre compte",
      body: `${ACCOUNT_GLOBAL_MAX_FAILURES} mots de passe faux en moins d'une heure, depuis d'autres appareils. Votre compte reste ouvert sur vos appareils habituels. Si ce n'était pas vous, changez votre mot de passe dans Mon profil.`,
      href: "/profil",
      email: ({ firstName, cfg }) => ({
        subject: "Essais de mot de passe sur votre compte ALTAIR",
        text: [
          `Bonjour ${firstName},`,
          "",
          `Quelqu'un a essayé ${ACCOUNT_GLOBAL_MAX_FAILURES} mots de passe faux sur votre compte ALTAIR en moins d'une heure.`,
          "Par précaution, seuls vos appareils habituels peuvent se connecter pendant un moment. Vous n'avez rien à faire si c'était vous.",
          "",
          "Si ce n'était pas vous, choisissez un mot de passe plus long dans Mon profil :",
          `${cfg.appUrl}/profil`,
          "",
          "ALTAIR ne vous demandera jamais votre mot de passe par e-mail.",
          "",
          cfg.senderName,
        ].join("\n"),
      }),
    });
    return r.email ? m.org : null;
  });
}

/** E-mail aux administrateurs de la plateforme lors d'une rafale d'échecs de connexion (au plus un par heure). */
async function alertPlatformBurstUnscoped(dbx: DB = defaultDb, now = new Date()): Promise<string | null> {
  const [recent] = await dbx
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.action, "auth.login_burst"),
        gt(schema.auditLog.createdAt, new Date(now.getTime() - 3_600_000)),
      ),
    )
    .limit(1);
  if (recent) return null;
  const admins = await dbx
    .select({ email: schema.users.email })
    .from(schema.users)
    .where(and(eq(schema.users.platformAdmin, true), isNull(schema.users.disabledAt)));
  await writeAudit(dbx, {
    organizationId: null,
    userId: null,
    action: "auth.login_burst",
    entityType: "platform",
    entityId: null,
    after: { failures: PLATFORM_BURST_FAILURES, minutes: PLATFORM_BURST_MINUTES },
  });
  const box = await platformMail(dbx);
  if (!box || !admins.length) return null;
  const when = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);
  let n = 0;
  for (const a of admins)
    if (
      await enqueueMail(
        dbx,
        box.organizationId,
        {
          kind: "alerte_securite",
          to: a.email,
          subject: "Alerte ALTAIR : rafale d'échecs de connexion",
          text: [
            "Bonjour,",
            "",
            `Plus de ${PLATFORM_BURST_FAILURES} connexions refusées en ${PLATFORM_BURST_MINUTES} minutes sur ALTAIR (${when}).`,
            "Les blocages automatiques sont actifs (par adresse IP et par compte). Détail : Admin ALTAIR › Journal, actions « auth.failed » et « auth.protected ».",
            "",
            "Si cela continue, prévenez l'hébergeur ou demandez un filtrage au niveau du serveur.",
            "",
            "ALTAIR",
          ].join("\n"),
        },
        box.cfg,
      )
    )
      n++;
  return n ? box.organizationId : null;
}

/** Sans isolation (ADR-180) : le compte visé et la boîte de la plateforme ne sont liés à aucune organisation de la requête. */
export const alertAccountTargeted = (...a: Parameters<typeof alertAccountTargetedUnscoped>) =>
  withoutTenant(() => alertAccountTargetedUnscoped(...a));
export const alertPlatformBurst = (...a: Parameters<typeof alertPlatformBurstUnscoped>) =>
  withoutTenant(() => alertPlatformBurstUnscoped(...a));
