/**
 * E-mails d'alerte gardés la nuit (tours 18 et 19 du chantier Notifications), réglés au matin juste avant l'envoi :
 * ceux dont la notification a été lue, réglée ou supprimée entre-temps ne partent plus, ni ceux d'une personne qui n'a plus
 * accès à la société, au restaurant ou au sujet ; au-delà de trois pour une même personne, un seul les résume.
 * `dropRefusedAlerts` (C18-058) applique le même contrôle d'accès aux alertes de la journée, juste avant chaque envoi.
 */
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { linksToCompany } from "@/lib/notify/company-link";
import { GROUP_OVER, GROUP_WAIT_MS, NIGHT_SUMMARY_OVER, nightMail, untilMorning } from "@/lib/notify/priority";
import { controleDesAlertes } from "@/lib/services/core/alerte-permise";
import { inSeveralCompanies } from "@/lib/services/core/company-mail";

const O = schema.emailOutbox,
  D = schema.notificationDeliveries,
  N = schema.notifications,
  U = schema.users;

/** Lue juste après son envoi à la file : l'e-mail est peut-être déjà en route, il suit son cours. */
const SEEN_AFTER_MS = 10 * 60_000;

export async function settleNightMails(
  organizationId: string,
  dbx: DB,
  now: Date,
  /** Adresse du site écrite dans les liens ; lue seulement s'il y a un résumé à écrire. */
  appUrl: (dbx: DB) => Promise<string | null>,
) {
  // La nuit : un e-mail du soir dont l'envoi a échoué ou pris du retard rejoint ceux du matin, au lieu de sonner à 3 h.
  const morning = untilMorning("", now);
  if (morning)
    await dbx.transaction(async (tx) => {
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
  else await gather(organizationId, dbx, now, "night", appUrl);
  // Aussi la nuit, pour qui a coupé le silence de nuit.
  await gather(organizationId, dbx, now, "grouped", appUrl);
}

/** Réunit ce qui a attendu : la nuit, ou dix minutes pour le même rappel dans plusieurs restaurants (C16-353). */
async function gather(
  organizationId: string,
  dbx: DB,
  now: Date,
  mode: "night" | "grouped",
  appUrl: (dbx: DB) => Promise<string | null>,
) {
  const day = mode === "grouped";
  await dbx.transaction(async (tx) => {
    const rows = await tx
      .select({
        d: D,
        mail: { id: O.id, to: O.toEmail, via: O.via, at: O.nextAttemptAt },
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
          sql`${D.payload} ->> ${mode} = 'true'`,
          eq(O.status, "en_attente"),
          eq(O.attempts, 0),
          // Le premier arrivé à son heure emmène les autres rappels du jour.
          lte(O.nextAttemptAt, day ? new Date(now.getTime() + GROUP_WAIT_MS) : now),
        ),
      )
      .orderBy(asc(D.createdAt))
      .for("update", { of: O, skipLocked: true });
    if (!rows.length) return;

    const permise = controleDesAlertes(tx as unknown as DB);
    const dead: typeof rows = [];
    // Sans ligne dans la cloche : lue et supprimée depuis, sauf si la personne a coupé la cloche (C16-357).
    const over = (r: (typeof rows)[number]) => (r.notice?.id ? !!r.notice.readAt : !r.d.payload?.noBell);
    for (const r of rows) if (over(r) || !r.member || !(await permise(r.d))) dead.push(r);
    if (dead.length) {
      await tx
        .update(D)
        .set({
          status: "desactive",
          error: `Lue, réglée, supprimée ou accès retiré avant ${day ? "l'envoi" : "le matin"}.`,
          payload: null,
        })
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
    const groups = [...byPerson.values()].filter(
      (g) => g.length > (day ? GROUP_OVER : NIGHT_SUMMARY_OVER) && g.some((r) => r.mail.at! <= now),
    );
    const base = groups.length ? await appUrl(tx as unknown as DB) : null;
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
        day,
        name: g[0]!.name,
        organization: org?.name ?? "ALTAIR",
        appUrl: base,
        list: g.map((r) => ({ title: r.d.title, body: r.notice?.body ?? null, href: r.d.payload?.href ?? null })),
      });
      await tx
        .update(O)
        .set({
          kind: day ? "resume_rappels" : "resume_nuit",
          nextAttemptAt: now,
          subject: m.subject.slice(0, 200),
          text: several.has(g[0]!.d.userId!) ? linksToCompany(m.text, base, organizationId) : m.text,
        })
        .where(eq(O.id, keep));
      // Chaque ligne suit l'e-mail qui la porte : l'historique dit s'il est parti, et un rappel répété dans la journée sait
      // que son e-mail a déjà été envoyé.
      await tx
        .update(D)
        .set({ emailOutboxId: keep, payload: sql`${D.payload} - ${mode}::text` })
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

/**
 * Alerte par e-mail restée en file (rappels réunis, nouvel essai, boîte d'envoi coupée jusqu'à 7 jours) : elle ne part plus vers
 * une personne qui a quitté la société ou perdu ce sujet ou ce restaurant (C18-058), ni quand elle l'a lue dans ALTAIR (C16-179). Seule la sécurité du compte part toujours.
 */
export async function dropRefusedAlerts(organizationId: string, dbx: DB, now: Date): Promise<number> {
  return dbx.transaction(async (tx) => {
    const rows = await tx
      .select({
        d: { id: D.id, organizationId: D.organizationId, userId: D.userId, category: D.category, payload: D.payload },
        mail: O.id,
        // Lue ou réglée dans ALTAIR pendant que la boîte était coupée. Un e-mail au contenu à lui (planning, rapport) part quand même.
        seen: sql<boolean>`coalesce(${N.readAt} is not null and not coalesce((${D.payload} ->> 'own')::boolean, false) and ${O.createdAt} < ${new Date(now.getTime() - SEEN_AFTER_MS).toISOString()}::timestamptz, false)`,
        member: sql<boolean>`exists (select 1 from memberships m join users u on u.id = m.user_id
          where m.organization_id = ${D.organizationId} and m.user_id = ${D.userId} and u.disabled_at is null)`,
      })
      .from(D)
      .innerJoin(O, eq(O.id, D.emailOutboxId))
      .leftJoin(N, eq(N.id, D.notificationId))
      .where(
        and(
          eq(O.organizationId, organizationId),
          eq(O.status, "en_attente"),
          or(isNull(O.nextAttemptAt), lte(O.nextAttemptAt, now)),
          eq(D.channel, "email"),
          isNotNull(D.userId),
          ne(D.category, "securite"),
        ),
      )
      .for("update", { of: O, skipLocked: true });
    const permise = controleDesAlertes(tx as unknown as DB);
    const kept = new Set<string>();
    const refused: typeof rows = [];
    for (const r of rows) {
      if (r.member && !r.seen && (await permise(r.d))) kept.add(r.mail);
      else refused.push(r);
    }
    // Un résumé porte plusieurs alertes : il part tant qu'une d'elles est encore permise.
    const dead = refused.filter((r) => !kept.has(r.mail));
    if (!dead.length) return 0;
    const seen = dead.filter((r) => r.member && r.seen).map((r) => r.d.id);
    await tx
      .update(D)
      .set({
        status: "desactive",
        error: seen.length
          ? sql`case when ${inArray(D.id, seen)} then 'Lue ou réglée avant l''envoi.' else 'Accès retiré avant l''envoi.' end`
          : "Accès retiré avant l'envoi.",
        payload: null,
      })
      .where(
        inArray(
          D.id,
          dead.map((r) => r.d.id),
        ),
      );
    const mails = [...new Set(dead.map((r) => r.mail))];
    await tx.delete(O).where(inArray(O.id, mails));
    return mails.length;
  });
}
