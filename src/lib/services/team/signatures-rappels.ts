/** Signature électronique : rappels et demandes expirées. */
import { randomBytes } from "node:crypto";
import { eq, and, lt, gt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { chacun } from "@/lib/ops/chacun";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { signatureReminderMail } from "@/lib/mail/messages";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";
import { authorOrTeam } from "@/lib/services/core/notification-reglages";
import { hashToken } from "@/lib/services/core/auth";
import { teamMailConfig, mailQuotaLeft, enqueueMail } from "@/lib/services/core/mail";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { currentEmail, appendEvent, event, remindInApp } from "@/lib/services/team/signatures-commun";

/** Relances automatiques : 3 puis 7 jours après l'envoi (ou le dernier renvoi), entre 9 h et 20 h (heure de Paris). */
export const REMINDER_AFTER_DAYS = [3, 7] as const;

/** Échéance de la prochaine relance d'une demande en attente, ou null s'il n'y en a plus (fonction pure, testée). */
export function nextReminderAt(r: {
  createdAt: Date;
  events: { at: string; event: string }[];
  remindersSent: number;
}): Date | null {
  const days = REMINDER_AFTER_DAYS[r.remindersSent];
  if (days === undefined) return null;
  const resent = r.events.filter((e) => e.event === "renvoi").at(-1);
  const from = resent ? new Date(resent.at) : r.createdAt;
  return new Date(from.getTime() + days * 86_400_000);
}

/**
 * Planificateur : relance par e-mail les salariés qui n'ont pas encore signé (au plus 2 relances par demande).
 * Le lien est renouvelé (seul son SHA-256 est stocké, l'ancien ne fonctionne plus) sans prolonger l'échéance.
 * Organisations de démonstration exclues ; aucune relance si la boîte d'envoi n'est pas active.
 */
export async function runSignatureReminders(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
): Promise<{ sent: number }> {
  if (parisHourNow < 9 || parisHourNow >= 20) return { sent: 0 };
  const sr = schema.signatureRequests;
  const pending = await dbx
    .select({
      id: sr.id,
      organizationId: sr.organizationId,
      createdAt: sr.createdAt,
      events: sr.events,
      remindersSent: sr.remindersSent,
      lastReminderAt: sr.lastReminderAt,
      expiresAt: sr.expiresAt,
      kind: sr.kind,
      title: sr.title,
      signerEmail: sr.signerEmail,
      employeeId: sr.employeeId,
    })
    .from(sr)
    .innerJoin(schema.organizations, eq(schema.organizations.id, sr.organizationId))
    .where(
      and(
        eq(sr.status, "en_attente"),
        lt(sr.remindersSent, REMINDER_AFTER_DAYS.length),
        gt(sr.expiresAt, new Date(now.getTime() + 86_400_000)),
        // Accès arrêté : le lien déjà reçu serait remplacé par un e-mail qui ne part pas (C16-182).
        organisationOuverte(sr.organizationId),
        eq(schema.organizations.isDemo, false),
      ),
    );
  const suite = chacun("relances de signature");
  let sent = 0;
  for (const r of pending) {
    await suite.essayer(
      `document ${r.id}`,
      async () => {
        const due = nextReminderAt(r);
        if (!due || due > now) return;
        if (r.lastReminderAt && now.getTime() - r.lastReminderAt.getTime() < 2 * 86_400_000) return;
        const cfg = await teamMailConfig(r.organizationId, dbx);
        if (!cfg) return;
        const [e] = await dbx
          .select({
            firstName: schema.employees.firstName,
            email: schema.employees.email,
            userId: schema.employees.userId,
          })
          .from(schema.employees)
          .where(eq(schema.employees.id, r.employeeId));
        const to = currentEmail(e?.email);
        // Rien ne partirait : le lien déjà reçu reste valable et la relance n'est pas comptée (C02-102).
        if (!to || !z.string().email().safeParse(to).success || !(await mailQuotaLeft(r.organizationId, cfg, dbx)))
          return;
        const [o] = await dbx
          .select({ name: schema.organizations.name })
          .from(schema.organizations)
          .where(eq(schema.organizations.id, r.organizationId));
        const token = randomBytes(32).toString("base64url");
        await dbx.transaction(async (tx) => {
          // Garde sur le statut et le compteur : une signature, une annulation ou une autre passe entre-temps l'emporte.
          const [done] = await tx
            .update(sr)
            .set({
              tokenHash: hashToken(token),
              // Un code déjà parti à l'ancienne adresse ne sert plus.
              ...(to !== r.signerEmail ? { signerEmail: to, codeHash: null } : {}),
              remindersSent: r.remindersSent + 1,
              lastReminderAt: now,
              events: appendEvent(event("relance")),
            })
            .where(and(eq(sr.id, r.id), eq(sr.status, "en_attente"), eq(sr.remindersSent, r.remindersSent)))
            .returning({ id: sr.id });
          if (!done) return;
          const space = (await employeesWithAccess(r.organizationId, [r.employeeId], tx as unknown as DB)).has(
            r.employeeId,
          );
          const m = signatureReminderMail({
            firstName: e?.firstName ?? "",
            title: HR_DOC_LABELS[r.kind as HrDocKind] ?? r.title,
            organization: o?.name ?? "",
            link: `${cfg.appUrl}/signer#jeton=${token}`,
            expiresAt: r.expiresAt,
            space,
            sender: cfg.senderName,
          });
          const queued = await enqueueMail(
            tx,
            r.organizationId,
            { kind: "signature_relance", to, ...m, signatureRequestId: r.id },
            cfg,
          );
          // Refusée au dernier moment (limite atteinte entre-temps) : tout est annulé, le lien déjà reçu reste valable (C16-189).
          if (!queued) throw new Error("relance non mise en file, l'ancien lien est gardé");
          // La demande prévenait aussi le téléphone, la relance non : un salarié qui ne lit pas ses e-mails n'était pas relancé.
          await remindInApp(tx, r, e?.userId ?? null);
          await writeAudit(tx, {
            organizationId: r.organizationId,
            userId: null,
            action: "signature.remind",
            entityType: "employee",
            entityId: r.employeeId,
            after: { id: r.id, reminder: r.remindersSent + 1 },
          });
          sent++;
        });
      },
      r.organizationId,
    );
  }
  suite.conclure();
  return { sent };
}

/** Au-delà, un document périmé avant cette alerte ne sonne plus : sa fiche dit « Lien expiré ». */
const EXPIRED_WATCH_MS = 3 * 86_400_000;

/**
 * Planificateur : document jamais signé, dont le lien vient d'expirer (C16-223). Le salarié ne peut plus signer, et celui qui
 * l'avait envoyé attendait encore : une alerte par salarié et par envoi, réglée par un renvoi ou une annulation.
 */
export async function runExpiredSignatures(
  now: Date,
  parisHourNow: number,
  dbx: DB = defaultDb,
): Promise<{ told: number }> {
  if (parisHourNow < 9 || parisHourNow >= 20) return { told: 0 };
  const sr = schema.signatureRequests,
    E = schema.employees;
  const expired = and(
    eq(sr.status, "en_attente"),
    lte(sr.expiresAt, now),
    gt(sr.expiresAt, new Date(now.getTime() - EXPIRED_WATCH_MS)),
    // Déjà dit pour cet envoi ; un renvoi repousse l'échéance, et sa propre expiration sera dite à son tour.
    sql`not exists (select 1 from jsonb_array_elements(${sr.events}) x
      where x ->> 'event' = 'expiration' and (x ->> 'at')::timestamptz >= ${sr.expiresAt})`,
  );
  const people = await dbx
    .selectDistinct({ organizationId: sr.organizationId, employeeId: sr.employeeId })
    .from(sr)
    .innerJoin(schema.organizations, eq(schema.organizations.id, sr.organizationId))
    .where(and(expired, organisationOuverte(sr.organizationId), eq(schema.organizations.isDemo, false)));
  const suite = chacun("documents non signés à temps");
  let told = 0;
  for (const p of people)
    await suite.essayer(
      `salarié ${p.employeeId}`,
      async () => {
        const done = await ifSomeoneTold(dbx, async (tx) => {
          const rows = await tx
            .update(sr)
            .set({ events: appendEvent({ ...event("expiration"), at: now.toISOString() }) })
            .where(and(eq(sr.organizationId, p.organizationId), eq(sr.employeeId, p.employeeId), expired))
            .returning({ id: sr.id, by: sr.createdBy, establishmentId: sr.establishmentId });
          if (!rows.length) return false;
          const [e] = await tx
            .select({ first: E.firstName, last: E.lastName, userId: E.userId })
            .from(E)
            .where(eq(E.id, p.employeeId));
          const managers = await membersWith(
            tx,
            p.organizationId,
            "team.manage",
            rows[0]!.establishmentId,
            e?.userId ?? null,
          );
          const to = await authorOrTeam(
            tx,
            p.organizationId,
            rows.map((r) => r.by),
            managers,
            now,
          );
          const n = rows.length;
          const r = await dispatchNotification(tx, p.organizationId, to, {
            category: "documents_rh",
            kind: "signature_expiree",
            title: `${n > 1 ? `${n} documents non signés` : "Document non signé"} à temps : ${`${e?.first ?? ""} ${e?.last ?? ""}`.trim()}`,
            // Sans le nom du document : certains droits ne le voient pas.
            body: "Le lien envoyé a expiré, la signature n'est plus possible. Renvoyez le document depuis sa fiche, ou annulez la demande.",
            href: `/equipe/${p.employeeId}?onglet=documents`,
          });
          mustReach(r);
          for (const x of rows)
            await writeAudit(tx, {
              organizationId: p.organizationId,
              userId: null,
              action: "signature.expire",
              entityType: "employee",
              entityId: p.employeeId,
              after: { id: x.id },
            });
          return true;
        });
        if (done) told++;
      },
      p.organizationId,
    );
  suite.conclure();
  return { told };
}
