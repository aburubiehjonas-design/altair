/** Rappels des actions correctives HACCP encore ouvertes. */
import { pluriel } from "@/lib/format/pluriel";
import { aLieu } from "@/lib/format/lieu";
import { serviceDay } from "@/lib/haccp/service-time";
import { and, isNull, gte, lt, sql, eq, inArray } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { chacun } from "@/lib/ops/chacun";
import { organisationOuverte } from "@/lib/services/core/access";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { type CorrectiveSource } from "@/lib/haccp/automation";
import { CA, parisDay } from "@/lib/services/haccp/haccp-corrective-commun";
import { openDaysOf } from "@/lib/services/haccp/haccp-jours-ouverts";

/* ──────────────── Relances des écarts ouverts (HX-11, audit v0.610) ──────────────── */

/** Paliers de relance : responsables HACCP à 2 h, puis direction aussi à 24 h et 72 h. Une seule fois par palier et par écart. */
export const REMINDER_STEPS = [
  { key: "2h", hours: 2, direction: false },
  { key: "24h", hours: 24, direction: true },
  { key: "72h", hours: 72, direction: true },
] as const;
const REMINDER_LOOKBACK_DAYS = 30;
/**
 * Rien ne presse tant que le restaurant est fermé (C16-274) : l'oubli de la veille du départ relançait la direction le lendemain puis
 * trois jours plus tard, en pleins congés. Ces relances partent le jour de la réouverture ; sondes, rappels et TIAC n'attendent pas.
 */
const ATTEND_LA_REOUVERTURE: ReadonlySet<string> = new Set<CorrectiveSource>([
  "releves_manquants",
  "nettoyage_manquant",
  "date_limite",
]);
/** Établissements lus à la fois. */
const REMINDER_BATCH = 100;

export function reminderStep(detectedAt: Date, now: Date) {
  const h = (now.getTime() - detectedAt.getTime()) / 3_600_000;
  return [...REMINDER_STEPS].reverse().find((s) => h >= s.hours) ?? null;
}

/**
 * Passe du planificateur : chaque écart encore ouvert est rappelé à 2 h, 24 h et 72 h (à valider compris). Un message par
 * établissement et par passe ; la table haccp_late_alerts (clé « ca:<id>:<palier> ») garantit un seul envoi par palier.
 */
export async function runCorrectiveReminders(
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  const A = schema.haccpLateAlerts;
  const since = new Date(now.getTime() - REMINDER_LOOKBACK_DAYS * 86_400_000);
  const aRappeler = and(
    isNull(CA.closedAt),
    // Société suspendue (C16-126) : la relance partira à sa réouverture au lieu d'être notée sans être partie.
    organisationOuverte(CA.organizationId),
    gte(CA.detectedAt, since),
    lt(CA.detectedAt, new Date(now.getTime() - REMINDER_STEPS[0].hours * 3_600_000)),
    // La sonde transmet de nouveau (C16-277) : l'écart reste à clore, mais « n'envoie plus de mesure » ne se relance pas.
    sql`not (${CA.source} = 'sonde_muette' and exists (select 1 from ${schema.temperatureSensors} s
      where s.id = ${CA.sourceId} and s.last_seen_at > ${CA.detectedAt}))`,
  );
  // Lus par lots d'établissements (C12-111) : un plafond commun de 5 000 écarts, les plus anciens d'abord, laissait les écarts
  // récents de tout le monde sans relance dès que quelques restaurants n'en fermaient plus.
  const concernes = (await dbx.selectDistinct({ id: CA.establishmentId }).from(CA).where(aRappeler)).map((x) => x.id);
  const suite = chacun("écarts HACCP ouverts");
  let sent = 0,
    touched = 0;
  for (let i = 0; i < concernes.length; i += REMINDER_BATCH) {
    const lot = concernes.slice(i, i + REMINDER_BATCH);
    const open = await dbx
      .select({
        id: CA.id,
        org: CA.organizationId,
        est: CA.establishmentId,
        source: CA.source,
        title: CA.title,
        detectedAt: CA.detectedAt,
        proposed: CA.proposedAt,
        estName: schema.establishments.name,
      })
      .from(CA)
      .innerJoin(schema.establishments, eq(schema.establishments.id, CA.establishmentId))
      .where(and(aRappeler, inArray(CA.establishmentId, lot)))
      .orderBy(CA.detectedAt);
    const byEst = new Map<string, typeof open>();
    for (const r of open) {
      const list = byEst.get(r.est);
      if (list) list.push(r);
      else byEst.set(r.est, [r]);
    }
    const enAttente = [...new Set(open.filter((r) => ATTEND_LA_REOUVERTURE.has(r.source)).map((r) => r.est))];
    const ouverts = await openDaysOf(dbx, enAttente, [serviceDay(now)]);
    for (const [est, rows] of byEst) {
      await suite.essayer(`établissement ${est}`, async () => {
        const ouvert = ouverts.has(`${est}|${serviceDay(now)}`);
        const due = rows.map((r) => ({ r, step: reminderStep(new Date(r.detectedAt), now)! })).filter((x) => x.step);
        const aDire = due.filter(({ r }) => ouvert || !ATTEND_LA_REOUVERTURE.has(r.source));
        if (!aDire.length) return;
        let told = 0;
        // Marque et message ensemble (C12-027), et rien si personne ne le reçoit (C16-207) : la relance repart à la passe suivante.
        const reached = await ifSomeoneTold(dbx, async (tx) => {
          // Par paquets (règle 23) : au-delà de 13 000 écarts, une seule écriture dépassait la limite de la base (C12-116).
          const keys = new Set<string>();
          for (let k = 0; k < aDire.length; k += 500) {
            const inserted = await tx
              .insert(A)
              .values(
                aDire.slice(k, k + 500).map(({ r, step }) => ({
                  organizationId: r.org,
                  establishmentId: est,
                  day: parisDay(new Date(r.detectedAt)),
                  taskKey: `ca:${r.id}:${step.key}`,
                  title: r.title.slice(0, 200),
                })),
              )
              .onConflictDoNothing()
              .returning({ k: A.taskKey });
            for (const x of inserted) keys.add(x.k);
          }
          const fresh = due.filter(({ r, step }) => keys.has(`ca:${r.id}:${step.key}`));
          if (!fresh.length) return false;
          const org = fresh[0]!.r.org,
            name = fresh[0]!.r.estName;
          const managers = await membersWith(tx, org, "haccp.manage", est);
          const direction = fresh.some((x) => x.step.direction)
            ? await membersWith(tx, org, "members.manage", est)
            : [];
          const who = [...new Set([...managers, ...direction])];
          // Le message dit tout ce qui reste ouvert, la nouveauté d'abord, et remplace le précédent chez les mêmes personnes.
          const all = [...fresh, ...due.filter(({ r, step }) => !keys.has(`ca:${r.id}:${step.key}`))];
          const age = `depuis plus de ${Math.max(...all.map((x) => x.step.hours))} h`;
          // Les plus anciens d'abord (C16-304) : ce sont eux que la relance nomme, et ils étaient en dernière page.
          const href = `/haccp/actions-correctives?e=${est}&tri=anciens`;
          await settleNotifications(tx, org, { kinds: ["ecart_en_retard"], href, userIds: who });
          const r = await dispatchNotification(tx, org, who, {
            category: "hygiene",
            kind: "ecart_en_retard",
            title:
              all.length === 1
                ? `Écart ouvert ${age} ${aLieu(name)} : ${all[0]!.r.title}`.slice(0, 200)
                : `${pluriel(all.length, "écart HACCP ouvert", "écarts HACCP ouverts")} ${aLieu(name)}, le plus ancien ${age}`,
            // Au-delà de quatre, le compte suffit : la liste complète est sur la page.
            body: [
              ...all
                .slice(0, 4)
                .map(({ r }) => `${r.title}${r.proposed ? " (action proposée, à valider)" : ""}`.slice(0, 100)),
              ...(all.length > 4 ? [`et ${pluriel(all.length - 4, "autre")}`] : []),
            ].join(" · "),
            href,
          });
          mustReach(r);
          told = fresh.length;
          return true;
        });
        if (!reached) return;
        touched++;
        sent += told;
      });
    }
  }
  suite.conclure();
  return { sent, establishments: touched };
}
