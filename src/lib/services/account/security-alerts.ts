/**
 * Alertes de sécurité après une connexion refusée (audit sécurité S-02 et S-10, v0.533).
 *
 * - Compte visé : au-delà de ACCOUNT_GLOBAL_MAX_FAILURES échecs en une heure, toutes adresses IP confondues, le titulaire
 *   reçoit une alerte (cloche + e-mail, sujet « Sécurité du compte »), une seule fois par fenêtre.
 * - Rafale sur la plateforme : au-delà de PLATFORM_BURST_FAILURES échecs de connexion en 10 minutes sur tout ALTAIR, les
 *   administrateurs de la plateforme reçoivent un e-mail par la boîte d'envoi d'ALTAIR, au plus un par heure.
 *
 * - Compte modifié (audit 360° du 23/12/2026) : mot de passe, e-mail ou nom d'utilisateur changé, le titulaire est prévenu ; pour
 *   un changement d'e-mail, à l'ANCIENNE adresse.
 *
 * Ces alertes ne bloquent jamais la réponse de la page de connexion : une erreur est seulement journalisée. Aucun mot de passe
 * ni identifiant tapé n'apparaît dans les messages.
 */
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { societeDuCompte } from "@/lib/services/core/access";
import { writeAudit } from "@/lib/services/core/audit";
import { enqueueMail, platformMail, teamMailConfig } from "@/lib/services/core/mail";
import { ibanChangeMail } from "@/lib/mail/messages";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { depuisAppareil } from "@/lib/services/account/login-devices";
import {
  ACCOUNT_GLOBAL_MAX_FAILURES,
  ACCOUNT_GLOBAL_WINDOW_MINUTES,
  PLATFORM_BURST_FAILURES,
  PLATFORM_BURST_MINUTES,
} from "@/lib/services/core/auth";
import { dateFr } from "@/lib/format/premier-du-mois";

/** Alerte au titulaire d'un compte visé par des essais de mot de passe. Rend l'organisation dont la boîte doit envoyer. */
async function alertAccountTargetedUnscoped(userId: string, dbx: DB = defaultDb): Promise<string | null> {
  return dbx.transaction(async (tx) => {
    const org = await societeDuCompte(userId, tx);
    await writeAudit(tx, {
      organizationId: org,
      userId,
      action: "auth.account_targeted",
      entityType: "user",
      entityId: userId,
      after: { failures: ACCOUNT_GLOBAL_MAX_FAILURES, minutes: ACCOUNT_GLOBAL_WINDOW_MINUTES },
    });
    if (!org) return null;
    const r = await dispatchNotification(tx, org, [userId], {
      category: "securite",
      kind: "essais_mot_de_passe",
      title: "Nombreux essais de mot de passe sur votre compte",
      body: `${ACCOUNT_GLOBAL_MAX_FAILURES} mots de passe faux en moins d'une heure, depuis d'autres appareils. Votre compte reste ouvert sur vos appareils habituels. Si ce n'était pas vous, changez votre mot de passe dans Mon compte.`,
      href: "/profil",
      email: ({ firstName, cfg }) => ({
        subject: "Essais de mot de passe sur votre compte ALTAIR",
        text: [
          `Bonjour ${firstName},`,
          "",
          `Quelqu'un a essayé ${ACCOUNT_GLOBAL_MAX_FAILURES} mots de passe faux sur votre compte ALTAIR en moins d'une heure.`,
          "Par précaution, seuls vos appareils habituels peuvent se connecter pendant un moment. Vous n'avez rien à faire si c'était vous.",
          "",
          "Si ce n'était pas vous, choisissez un mot de passe plus long dans Mon compte :",
          `${cfg.appUrl}/profil`,
          "",
          "ALTAIR ne vous demandera jamais votre mot de passe par e-mail.",
          "",
          cfg.senderName,
        ].join("\n"),
      }),
    });
    return r.email ? org : null;
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Codes de l'application d'authentification (compte ALTAIR seulement) : les retirer en silence ouvrait la voie à un intrus (C18-078). */
type ChangementDeCode = "code_active" | "code_retire" | "codes_secours" | "secours_utilise";
export type AccountChange =
  { kind: "mot_de_passe" | "identifiant" | ChangementDeCode } | { kind: "email"; newEmail: string };

/**
 * Prévient le titulaire que son compte vient de changer (cloche, e-mail et téléphone selon ses préférences). Dans la
 * transaction du changement, sans isolation (l'organisation d'envoi peut ne pas être celle ouverte). Rend l'organisation dont la
 * boîte doit envoyer l'e-mail, ou null.
 */
export async function noticeAccountChange(
  tx: Tx,
  userId: string,
  change: AccountChange,
  /**
   * `parResponsable` : mot de passe choisi par un responsable du restaurant, pas par la personne (C16-262).
   * `parAltair` : e-mail corrigé par l'administration ALTAIR (C14-261).
   */
  meta: { ip: string | null; userAgent: string | null } | { parResponsable: true } | { parAltair: true },
  now = new Date(),
): Promise<string | null> {
  const org = await societeDuCompte(userId, tx);
  if (!org) return null;
  const when = dateFr({
    timeZone: "Europe/Paris",
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);
  const what = {
    mot_de_passe: "Votre mot de passe a été changé",
    identifiant: "Votre nom d'utilisateur a été changé",
    email: "Votre e-mail de connexion a été changé",
    code_active: "La double authentification a été activée sur votre compte",
    code_retire: "La double authentification a été désactivée sur votre compte",
    codes_secours: "Vos codes de secours ont été remplacés",
    secours_utilise: "Un code de secours a servi à ouvrir votre compte",
  }[change.kind];
  // Nouvelle adresse masquée : l'alerte part à l'ancienne boîte, qui n'est peut-être plus celle de la personne.
  const detail =
    change.kind === "email" ? ` Nouvelle adresse : ${change.newEmail.replace(/^(.).*(@.*)$/, "$1…$2")}.` : "";
  const boss = "parResponsable" in meta;
  const altair = "parAltair" in meta;
  const from = boss
    ? "par un responsable de votre restaurant"
    : altair
      ? "par l'équipe ALTAIR, à la demande de votre restaurant"
      : depuisAppareil(meta.userAgent);
  const doubt = boss ? "Si vous ne l'aviez pas demandé" : "Si ce n'était pas vous";
  const r = await dispatchNotification(tx, org, [userId], {
    category: "securite",
    kind: `compte_${change.kind}`,
    title: what,
    body: `Le ${when}, ${from}.${detail} ${boss ? "Demandez-lui le nouveau, vous en choisirez un à vous en vous connectant." : "Si ce n'était pas vous, prévenez tout de suite le responsable de votre restaurant."}`,
    href: "/profil",
    emailToujours: true,
    email: ({ firstName, cfg }) => ({
      subject: `${what} (ALTAIR)`,
      text: [
        `Bonjour ${firstName},`,
        "",
        `${what} le ${when}, ${from}.${detail}`,
        "",
        boss
          ? "Demandez-lui ce mot de passe : vous en choisirez un à vous en vous connectant."
          : altair
            ? "Si vous l'avez demandé, il n'y a rien à faire."
            : "Si c'était vous, il n'y a rien à faire.",
        ...(change.kind === "email"
          ? ["Si ce n'était pas vous, prévenez tout de suite le responsable de votre restaurant ou l'équipe ALTAIR."]
          : [`${doubt}, choisissez tout de suite un nouveau mot de passe ici :`, `${cfg.appUrl}/mot-de-passe-oublie`]),
        "",
        "ALTAIR ne vous demandera jamais votre mot de passe par e-mail.",
        "",
        cfg.senderName,
      ].join("\n"),
    }),
  });
  return r.email ? org : null;
}

/**
 * Prévient le salarié que l'IBAN de sa fiche vient de changer (C13-059) : détourner un salaire commence par là, et lui seul
 * sait si c'est le bon compte. Sans accès à ALTAIR, l'e-mail part à l'adresse qu'il avait AVANT ce changement.
 */
export async function noticeIbanChange(
  tx: Tx,
  employee: { organizationId: string; userId: string | null; email: string | null; firstName: string },
  change: "ajouté" | "changé" | "retiré",
): Promise<void> {
  const what = `L'IBAN de votre fiche salarié a été ${change}`;
  if (employee.userId) {
    const r = await dispatchNotification(tx, employee.organizationId, [employee.userId], {
      category: "securite",
      kind: "iban_modifie",
      title: what,
      body: `${change === "retiré" ? "Votre salaire n'a plus de compte où être versé" : "Votre salaire est versé sur ce compte"}. Si vous ne l'avez pas demandé, prévenez tout de suite votre responsable.`,
      href: "/mon-planning/moi",
      // Comme pour le mot de passe : couper ce sujet ne doit pas suffire à détourner un salaire sans bruit (C18-049).
      emailToujours: true,
      email: ({ firstName, cfg }) => ibanChangeMail({ firstName, what, sender: cfg.senderName }),
    });
    if (r.inApp) return;
  }
  const cfg = employee.email ? await teamMailConfig(employee.organizationId, tx, "securite") : null;
  if (cfg)
    await enqueueMail(
      tx,
      employee.organizationId,
      {
        kind: "alerte_securite",
        to: employee.email!,
        security: true,
        ...ibanChangeMail({ firstName: employee.firstName, what, sender: cfg.senderName }),
      },
      cfg,
    );
}

/** E-mail aux administrateurs de la plateforme lors d'une rafale d'échecs de connexion (au plus un par heure). */
async function alertPlatformBurstUnscoped(dbx: DB = defaultDb, now = new Date()): Promise<string | null> {
  return dbx.transaction(async (tx) => {
    // Une rafale, ce sont des dizaines de refus à la même seconde : un seul prévient (C12-068), les autres repartent tout de suite.
    const lock = await tx.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext('altair:auth.login_burst')) as ok`,
    );
    if (!lock.rows[0]?.ok) return null;
    const [recent] = await tx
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
    const admins = await tx
      .select({ email: schema.users.email })
      .from(schema.users)
      .where(and(eq(schema.users.platformAdmin, true), isNull(schema.users.disabledAt)));
    await writeAudit(tx, {
      organizationId: null,
      userId: null,
      action: "auth.login_burst",
      entityType: "platform",
      entityId: null,
      after: { failures: PLATFORM_BURST_FAILURES, minutes: PLATFORM_BURST_MINUTES },
    });
    const box = await platformMail(tx as unknown as DB);
    if (!box || !admins.length) return null;
    const when = dateFr({
      timeZone: "Europe/Paris",
      dateStyle: "full",
      timeStyle: "short",
    }).format(now);
    let n = 0;
    for (const a of admins)
      if (
        await enqueueMail(
          tx,
          box.organizationId,
          {
            kind: "alerte_securite",
            to: a.email,
            subject: "Alerte ALTAIR : rafale d'échecs de connexion",
            text: [
              "Bonjour,",
              "",
              `Plus de ${PLATFORM_BURST_FAILURES} connexions refusées en ${PLATFORM_BURST_MINUTES} minutes sur ALTAIR (${when}).`,
              "Les blocages automatiques sont actifs (par adresse IP et par compte). Détail : Admin ALTAIR › Journal, connexions refusées.",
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
  });
}

/** Sans isolation (ADR-180) : le compte visé et la boîte de la plateforme ne sont liés à aucune organisation de la requête. */
export const alertAccountTargeted = (...a: Parameters<typeof alertAccountTargetedUnscoped>) =>
  withoutTenant(() => alertAccountTargetedUnscoped(...a));
export const alertPlatformBurst = (...a: Parameters<typeof alertPlatformBurstUnscoped>) =>
  withoutTenant(() => alertPlatformBurstUnscoped(...a));
