/**
 * E-mails d'alerte gardés la nuit (tours 18 et 19 du chantier Notifications), réglés au matin juste avant l'envoi :
 * ceux dont la notification a été lue, réglée ou supprimée entre-temps ne partent plus, ni ceux d'une personne qui n'a plus
 * accès à la société, au restaurant ou au sujet ; au-delà de trois pour une même personne, un seul les résume.
 */
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { linksToCompany } from "@/lib/notify/company-link";
import { NIGHT_SUMMARY_OVER, nightMail, untilMorning } from "@/lib/notify/priority";
import { controleDesAlertes } from "@/lib/services/core/alerte-permise";
import { inSeveralCompanies } from "@/lib/services/core/company-mail";

const O = schema.emailOutbox,
  D = schema.notificationDeliveries,
  N = schema.notifications,
  U = schema.users;

export async function settleNightMails(
  organizationId: string,
  dbx: DB,
  now: Date,
  /** Adresse du site écrite dans les liens ; lue seulement s'il y a un résumé à écrire. */
  appUrl: () => Promise<string | null>,
) {
  // La nuit : un e-mail du soir dont l'envoi a échoué ou pris du retard rejoint ceux du matin, au lieu de sonner à 3 h.
  const morning = untilMorning("", now);
  if (morning)
    return dbx.transaction(async (tx) => {
      const late = await tx
        .select({ id: D.id, mail: O.id, notice: D.notificationId })
        .from(D)
        .innerJoin(O, eq(O.id, D.emailOutboxId))
        .where(
          and(
            eq(D.organizationId, organizationId),
            eq(D.channel, "email"),
            gt(D.createdAt, new Date(now.getTime() - 86_400_000)),
            sql`${D.payload} ->> 'quiet' = 'true'`,
            eq(O.status, "en_attente"),
            or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, now)),
          ),
        )
        .for("update", { of: O, skipLocked: true });
      if (!late.length) return;
      const mails = late.map((r) => r.mail);
      await tx.update(O).set({ attempts: 0, nextAttemptAt: morning }).where(inArray(O.id, mails));
      // Sans ligne dans la cloche, rien ne dira au matin si elle a été lue : l'e-mail part tel quel.
      const known = late.filter((r) => r.notice).map((r) => r.id);
      if (known.length)
        await tx
          .update(D)
          .set({ payload: sql`${D.payload} || '{"night":true}'::jsonb` })
          .where(inArray(D.id, known));
    });
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .select({
        d: D,
        mail: { id: O.id, to: O.toEmail, via: O.via },
        notice: { id: N.id, body: N.body, readAt: N.readAt },
        name: U.displayName,
        member: sql<boolean>`${U.disabledAt} is null and exists (select 1 from memberships m where m.organization_id = ${D.organizationId} and m.user_id = ${D.userId})`,
      })
      .from(D)
      .innerJoin(O, eq(O.id, D.emailOutboxId))
      .innerJoin(U, eq(U.id, D.userId))
      .leftJoin(N, eq(N.id, D.notificationId))
      .where(
        and(
          eq(D.organizationId, organizationId),
          eq(D.channel, "email"),
          gt(D.createdAt, new Date(now.getTime() - 86_400_000)),
          sql`${D.payload} ->> 'night' = 'true'`,
          eq(O.status, "en_attente"),
          eq(O.attempts, 0),
          lte(O.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(D.createdAt))
      .for("update", { of: O, skipLocked: true });
    if (!rows.length) return;

    const permise = controleDesAlertes(tx as unknown as DB);
    const dead: typeof rows = [];
    for (const r of rows) if (!r.notice?.id || r.notice.readAt || !r.member || !(await permise(r.d))) dead.push(r);
    if (dead.length) {
      await tx
        .update(D)
        .set({ status: "desactive", error: "Lue, réglée, supprimée ou accès retiré avant le matin.", payload: null })
        .where(
          inArray(
            D.id,
            dead.map((r) => r.d.id),
          ),
        );
      await tx.delete(O).where(
        inArray(
          O.id,
          dead.map((r) => r.mail.id),
        ),
      );
    }

    // Un e-mail écrit exprès (rapport, code, planning) dit plus que sa notification : il part tel quel.
    const byPerson = new Map<string, typeof rows>();
    for (const r of rows) {
      if (dead.includes(r) || r.d.payload?.own) continue;
      const key = `${r.d.userId} ${r.mail.to} ${r.mail.via}`;
      byPerson.set(key, [...(byPerson.get(key) ?? []), r]);
    }
    const groups = [...byPerson.values()].filter((g) => g.length > NIGHT_SUMMARY_OVER);
    const base = groups.length ? await appUrl() : null;
    if (!base) return;
    const [org] = await tx
      .select({ name: schema.organizations.name })
      .from(schema.organizations)
      .where(eq(schema.organizations.id, organizationId));
    const several = await inSeveralCompanies(
      tx,
      groups.map((g) => g[0]!.d.userId!),
    );
    for (const g of groups) {
      const keep = g[0]!.mail.id;
      const m = nightMail({
        name: g[0]!.name,
        organization: org?.name ?? "ALTAIR",
        appUrl: base,
        list: g.map((r) => ({ title: r.d.title, body: r.notice?.body ?? null, href: r.d.payload?.href ?? null })),
      });
      await tx
        .update(O)
        .set({
          kind: "resume_nuit",
          subject: m.subject.slice(0, 200),
          text: several.has(g[0]!.d.userId!) ? linksToCompany(m.text, base, organizationId) : m.text,
        })
        .where(eq(O.id, keep));
      // Chaque ligne suit l'e-mail qui la porte : l'historique dit s'il est parti, et un rappel répété dans la journée sait
      // que son e-mail a déjà été envoyé.
      await tx
        .update(D)
        .set({ emailOutboxId: keep, payload: sql`${D.payload} - 'night'` })
        .where(
          inArray(
            D.id,
            g.map((r) => r.d.id),
          ),
        );
      await tx.delete(O).where(
        inArray(
          O.id,
          g.slice(1).map((r) => r.mail.id),
        ),
      );
    }
  });
}
