/**
 * H-14 (audit HACCP v0.429) : résumé HACCP du lundi. À partir du lundi 8 h (Paris), une fois par organisation et par
 * semaine écoulée, chaque responsable HACCP reçoit ce qui a été fait sur ce qui était attendu dans ses établissements.
 * Activé d'office (e-mail et cloche), désactivable dans Notifications. Rien n'est envoyé à une organisation qui n'a
 * encore rien réglé en HACCP, ni aux organisations de démonstration.
 */
import { chacun } from "@/lib/ops/chacun";
import { and, eq, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission } from "@/lib/auth/permissions";
import { lastWeek } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { haccpWeeklyText, weeklyLines, type WeeklyEstablishment } from "@/lib/haccp/weekly";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { CHANNEL_CODES, resolveEnabled } from "@/lib/notify/catalog";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import { listEstablishments } from "@/lib/services/account/structure";
import { loadAccessContext, organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";

export const HACCP_DIGEST = "resume_haccp";
export const HACCP_DIGEST_HOUR = 8;
/** Lundi avant midi, un résumé incomplet attend le passage suivant. */
const RETRY_UNTIL = 12;

const addDay = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function subscribers(dbx: DB, organizationId: string): Promise<string[]> {
  const users = await membersWith(dbx, organizationId, "haccp.manage");
  if (!users.length) return [];
  const P = schema.notificationPreferences;
  const prefs = await dbx
    .select({ userId: P.userId, channel: P.channel, enabled: P.enabled })
    .from(P)
    .where(and(eq(P.organizationId, organizationId), eq(P.category, HACCP_DIGEST)));
  return users.filter((u) =>
    CHANNEL_CODES.some((c) =>
      resolveEnabled(HACCP_DIGEST, c, prefs.find((p) => p.userId === u && p.channel === c)?.enabled),
    ),
  );
}

export async function runWeeklyHaccpDigest(
  now = new Date(),
  appUrl: string | null = null,
  dbx: DB = defaultDb,
  opts: { hour?: number } = {},
): Promise<{ organizations: number; recipients: number }> {
  const today = todayParis(now);
  const hour =
    opts.hour ??
    Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", hourCycle: "h23" }).format(now),
    );
  const week = lastWeek(today);
  const monday = addDay(week.to, 1);
  if (today === monday && hour < HACCP_DIGEST_HOUR) return { organizations: 0, recipients: 0 };
  // « Déjà parti » se lit dans l'historique des envois, jamais dans la cloche : une notification supprimée, ou une cloche
  // coupée, faisait repartir le résumé à chaque passage du planificateur.
  const D = schema.notificationDeliveries;
  const orgs = await dbx
    .select({
      id: schema.organizations.id,
      name: schema.organizations.name,
      isDemo: schema.organizations.isDemo,
      modulePacks: schema.organizations.modulePacks,
    })
    .from(schema.organizations)
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        organisationOuverte(schema.organizations.id),
        sql`not exists (select 1 from ${D} d where d.organization_id = ${schema.organizations.id} and d.category = ${HACCP_DIGEST} and (d.created_at AT TIME ZONE 'Europe/Paris')::date >= ${monday}::date)`,
      ),
    );
  let organizations = 0,
    recipients = 0;
  const suite = chacun("résumé haccp du lundi");
  for (const o of orgs) {
    try {
      // Module fermé : rien ne partira, inutile de recalculer sa semaine toutes les 15 minutes.
      if (!moduleVisible("haccp", viewOf(o))) continue;
      const users = await subscribers(dbx, o.id);
      const unreadable = new Set<string>();
      const prepared: { userId: string; mail: { subject: string; text: string } }[] = [];
      for (const u of users) {
        const ctx = await loadAccessContext(u, o.id, dbx);
        // Droits réglés à la main sans la consultation (C12-393) : cette personne privait toute la société de son résumé.
        if (!ctx || !hasPermission(ctx, "haccp.manage") || !hasPermission(ctx, "haccp.view")) continue;
        const establishments: WeeklyEstablishment[] = [];
        const unread: string[] = [];
        for (const e of await listEstablishments(ctx, dbx)) {
          try {
            const grid = await haccpDailyGrid(ctx, e.e.id, { days: 7, endDay: week.to, now }, dbx);
            if (weeklyLines(grid).expected > 0) establishments.push({ name: e.e.name, grid });
          } catch (err) {
            // Un restaurant illisible privait toute la société de son résumé (C16-226) : le matin, tout est réessayé ; ensuite
            // les autres partent, et le texte nomme celui qui manque.
            if (today === monday && hour < RETRY_UNTIL) throw err;
            if (!unreadable.has(e.e.id)) suite.rater(`établissement ${e.e.id}`, err);
            unreadable.add(e.e.id);
            unread.push(e.e.name);
          }
        }
        if (establishments.length)
          prepared.push({
            userId: u,
            mail: haccpWeeklyText({
              organizationName: o.name,
              week,
              establishments,
              unread,
              link: appUrl ? `${appUrl}/haccp/suivi` : null,
            }),
          });
      }
      if (!prepared.length) continue;
      await dbx.transaction(async (tx) => {
        // Deux passages du planificateur en même temps : un seul envoie.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${HACCP_DIGEST}:${o.id}:${week.from}`}))`);
        const [already] = await tx
          .select({ id: D.id })
          .from(D)
          .where(
            and(
              eq(D.organizationId, o.id),
              eq(D.category, HACCP_DIGEST),
              sql`(${D.createdAt} AT TIME ZONE 'Europe/Paris')::date >= ${monday}::date`,
            ),
          );
        if (already) return;
        for (const p of prepared) {
          await dispatchNotification(tx, o.id, [p.userId], {
            category: HACCP_DIGEST,
            kind: HACCP_DIGEST,
            title: p.mail.subject,
            body: "Ce qui a été fait sur ce qui était attendu la semaine dernière, et les jours incomplets.",
            href: "/haccp/suivi",
            email: ({ firstName }) => ({ subject: p.mail.subject, text: p.mail.text.replace("{{prenom}}", firstName) }),
          });
        }
        organizations++;
        recipients += prepared.length;
      });
    } catch (e) {
      suite.rater(`organisation ${o.id}`, e);
    }
  }
  suite.conclure();
  return { organizations, recipients };
}
