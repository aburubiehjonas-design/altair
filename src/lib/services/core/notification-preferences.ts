import { and, eq, asc, sql, or, inArray, gte, desc, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { encryptionAvailable } from "@/lib/auth/secret-box";
import { CATEGORIES, CHANNEL_CODES, resolveEnabled, normalizePhone } from "@/lib/notify/catalog";
import { activeSmsProvider } from "@/lib/notify/sms";
import { nativePushReady, isNativeEndpoint, parseNativeEndpoint, apnsKeyProblem } from "@/lib/notify/native-push";
import { ADDRESS_REFUSED } from "@/lib/mail/refus";
import { NIGHT_PREF, LEAVE_PREF, SHIFT_PREF } from "@/lib/notify/priority";
import { dropWaiting } from "@/lib/services/core/notification-waiting";
import { writeAudit } from "@/lib/services/core/audit";
import { teamMailConfig, mailLimitReached } from "@/lib/services/core/mail";
import {
  P,
  S,
  D,
  BAD_ADDRESS,
  LOST_DEVICE_DAYS,
  validEmail,
  NotificationError,
} from "@/lib/services/core/notification-commun";

export async function getPreferences(ctx: AccessContext, dbx: DB = defaultDb) {
  const [prefs, [me], subs, cfg, mailLimit, [lastMail], gone, [staffFile]] = await Promise.all([
    dbx
      .select()
      .from(P)
      .where(and(eq(P.organizationId, ctx.organizationId), eq(P.userId, ctx.userId))),
    dbx
      .select({
        phone: schema.users.notificationPhone,
        email: schema.users.email,
        platformAdmin: schema.users.platformAdmin,
      })
      .from(schema.users)
      .where(eq(schema.users.id, ctx.userId)),
    dbx
      .select({
        id: S.id,
        label: S.label,
        createdAt: S.createdAt,
        lastSuccessAt: S.lastSuccessAt,
        endpoint: S.endpoint,
      })
      .from(S)
      .where(and(eq(S.organizationId, ctx.organizationId), eq(S.userId, ctx.userId)))
      .orderBy(asc(S.createdAt)),
    // Même règle que l'envoi : boîte du restaurant, sinon boîte ALTAIR de secours. La page disait « aucune boîte connectée »
    // alors que les e-mails partaient par la boîte ALTAIR.
    teamMailConfig(ctx.organizationId, dbx),
    mailLimitReached(ctx.organizationId, dbx),
    // Dernier e-mail de notification parti ou refusé depuis 7 jours, pour cette personne : un refus suivi d'un envoi réussi
    // ne se montre plus. Une adresse mal écrite n'entre jamais dans la file : la ligne d'envoi le dit seule.
    dbx
      .select({
        title: D.title,
        at: D.createdAt,
        to: schema.emailOutbox.toEmail,
        failed: sql<boolean>`${schema.emailOutbox.status} IS DISTINCT FROM 'envoye'`,
        reason: sql<string | null>`coalesce(${schema.emailOutbox.lastError}, ${D.error})`,
      })
      .from(D)
      .leftJoin(schema.emailOutbox, eq(schema.emailOutbox.id, D.emailOutboxId))
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.userId, ctx.userId),
          eq(D.channel, "email"),
          or(inArray(schema.emailOutbox.status, ["echec", "envoye"]), eq(D.error, BAD_ADDRESS)),
          gte(D.createdAt, new Date(Date.now() - 7 * 86_400_000)),
        ),
      )
      .orderBy(desc(D.createdAt))
      .limit(1),
    // Appareils retirés parce qu'ils ne répondent plus (application désinstallée, notifications coupées).
    dbx
      .selectDistinctOn([D.target], { label: D.target, at: D.createdAt })
      .from(D)
      .where(
        and(
          eq(D.organizationId, ctx.organizationId),
          eq(D.userId, ctx.userId),
          eq(D.channel, "push"),
          eq(D.status, "echec"),
          isNotNull(D.target),
          gte(D.createdAt, new Date(Date.now() - LOST_DEVICE_DAYS * 86_400_000)),
        ),
      )
      .orderBy(D.target, desc(D.createdAt)),
    dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.userId, ctx.userId),
          isNull(schema.employees.archivedAt),
        ),
      )
      .limit(1),
  ]);
  const sms = activeSmsProvider();
  // Lot 3 de l'audit Achats (A-19) : pour chaque appareil, le dernier refus d'envoi plus récent que le dernier envoi réussi
  // (jeton périmé, clé absente…), pour voir d'un coup d'œil si le téléphone reçoit vraiment.
  const errors = subs.length
    ? await dbx
        .selectDistinctOn([D.pushSubscriptionId], { sub: D.pushSubscriptionId, error: D.error, at: D.createdAt })
        .from(D)
        .where(
          and(
            eq(D.organizationId, ctx.organizationId),
            eq(D.channel, "push"),
            inArray(
              D.pushSubscriptionId,
              subs.map((x) => x.id),
            ),
            isNotNull(D.error),
            // Retenue exprès (déjà lue, supprimée, résumée au matin) : ce n'est pas un refus de l'appareil.
            ne(D.status, "desactive"),
          ),
        )
        .orderBy(D.pushSubscriptionId, desc(D.createdAt))
    : [];
  // Refus d'une adresse changée depuis : réglé.
  const badAddress = lastMail?.reason === ADDRESS_REFUSED || lastMail?.reason === BAD_ADDRESS;
  const sameAddress = lastMail?.to
    ? lastMail.to.trim().toLowerCase() === me?.email.trim().toLowerCase()
    : !validEmail(me?.email ?? "");
  const mailFailure =
    lastMail?.failed && (!badAddress || sameAddress)
      ? { title: lastMail.title, at: lastMail.at, address: badAddress ? (me?.email ?? null) : null }
      : null;
  const ready = nativePushReady();
  const deviceIssue = (d: (typeof subs)[number]): string | null => {
    const target = isNativeEndpoint(d.endpoint) ? parseNativeEndpoint(d.endpoint) : null;
    if (target?.kind === "fcm" && !ready.android) return "Clé d'envoi Android (Firebase) absente du serveur.";
    if (target?.kind === "apns" && !ready.ios) return apnsKeyProblem() ?? "Clé d'envoi Apple absente du serveur.";
    const e = errors.find((x) => x.sub === d.id);
    if (e && (!d.lastSuccessAt || e.at > d.lastSuccessAt)) return `Dernier envoi refusé : ${e.error}`;
    return null;
  };
  return {
    categories: CATEGORIES.map((c) => ({
      code: c.code,
      label: c.label,
      description: c.description,
      modules: c.modules,
      needs: c.needs,
      // Reçu par l'équipe ALTAIR seulement : elle peut le régler, un restaurant ne le voit jamais (C14-222).
      retired: c.code === "entraide" ? !me?.platformAdmin : c.retired,
      channels: CHANNEL_CODES.map((ch) => {
        const rule = c.channels[ch];
        const s = prefs.find((p) => p.category === c.code && p.channel === ch)?.enabled;
        return {
          channel: ch,
          mode: rule.mode,
          enabled: resolveEnabled(c.code, ch, s),
          where: rule.mode === "elsewhere" ? rule.where : null,
          href: rule.mode === "elsewhere" ? rule.href : null,
        };
      }),
    })),
    phone: me?.phone ?? null,
    devices: subs.map(({ endpoint, ...d }) => ({
      ...d,
      issue: deviceIssue({ endpoint, ...d }),
      endpointHint: isNativeEndpoint(endpoint) ? "application des stores" : new URL(endpoint).hostname,
    })),
    mailActive: !!cfg,
    mailLimit,
    mailFailure,
    // Un appareil du même nom est en place : application réinstallée ou abonnement changé, l'ancien peut s'éteindre après.
    lostDevices: gone.filter((g) => !subs.some((d) => d.label === g.label)).map((g) => ({ label: g.label!, at: g.at })),
    quietNight: prefs.find((p) => p.category === NIGHT_PREF && p.channel === "push")?.enabled ?? true,
    /** null : pas de fiche salarié, donc aucun congé connu. */
    quietLeave: staffFile
      ? (prefs.find((p) => p.category === LEAVE_PREF && p.channel === "push")?.enabled ?? true)
      : null,
    /** null : pas de fiche salarié, donc aucun service à rappeler. */
    shiftReminder: staffFile
      ? (prefs.find((p) => p.category === SHIFT_PREF && p.channel === "push")?.enabled ?? false)
      : null,
    pushAvailable: encryptionAvailable(),
    sms: { provider: sms.label, real: sms.real },
  };
}

const prefSchema = z.object({
  category: z.string().max(40),
  channel: z.enum(["in_app", "email", "push", "sms"]),
  enabled: z.boolean(),
});

export async function setPreference(ctx: AccessContext, input: z.input<typeof prefSchema>, dbx: DB = defaultDb) {
  const v = prefSchema.parse(input);
  const quiet = [NIGHT_PREF, LEAVE_PREF, SHIFT_PREF].includes(v.category) && v.channel === "push";
  const cat = CATEGORIES.find((c) => c.code === v.category);
  if (!cat && !quiet) throw new NotificationError("Sujet inconnu.");
  if (cat && cat.channels[v.channel].mode !== "choice")
    throw new NotificationError("Ce canal ne se règle pas ici pour ce sujet.");
  await dbx.transaction(async (tx) => {
    await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        category: v.category,
        channel: v.channel,
        enabled: v.enabled,
      })
      .onConflictDoUpdate({
        target: [P.organizationId, P.userId, P.category, P.channel],
        set: { enabled: v.enabled, updatedAt: new Date() },
      });
    // Sujet coupé pendant qu'un envoi attend le matin ou les autres rappels (C16-124) : il ne part plus.
    if (cat && !v.enabled && cat.code !== "securite" && (v.channel === "push" || v.channel === "email"))
      await dropWaiting(
        tx,
        ctx.organizationId,
        and(eq(D.userId, ctx.userId), eq(D.category, cat.code), eq(D.channel, v.channel)),
        "Sujet coupé avant l'envoi.",
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.preference",
      entityType: "user",
      entityId: ctx.userId,
      after: v,
    });
  });
}

export async function setNotificationPhone(ctx: AccessContext, raw: string, dbx: DB = defaultDb) {
  const trimmed = raw.trim();
  const phone = trimmed ? normalizePhone(trimmed) : null;
  if (trimmed && !phone)
    throw new NotificationError("Numéro invalide : écrivez-le au format 06 12 34 56 78 ou +33 6 12 34 56 78.");
  await dbx.transaction(async (tx) => {
    await tx.update(schema.users).set({ notificationPhone: phone }).where(eq(schema.users.id, ctx.userId));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "notification.phone",
      entityType: "user",
      entityId: ctx.userId,
      after: { set: !!phone },
    });
  });
  return phone;
}
