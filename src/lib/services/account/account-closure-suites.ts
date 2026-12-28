/**
 * Compte bientôt fermé : ce que l'effacement emporte sans que personne ne l'apprenne (C16-331 à C16-333).
 *
 * - Réservations prises pour le jour de la fermeture ou après : dites au propriétaire avant de confirmer, puis au rappel.
 * - Équipe : une semaine avant, chaque membre apprend que son accès s'arrête, et le salarié qu'il peut garder ses documents.
 *   Fermeture annulée ensuite : les mêmes personnes le savent aussi.
 */
import { and, eq, exists, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { closureDate } from "@/lib/account/closure-date";
import { pluriel } from "@/lib/format/pluriel";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { todayParis } from "@/lib/web/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** Réservations encore prévues le jour de l'effacement ou plus tard : elles disparaissent avec le compte. */
export async function afterClosure(dbx: DB | Tx, organizationId: string, requestedAt: Date): Promise<number> {
  const R = schema.reservations;
  return dbx.$count(
    R,
    and(
      eq(R.organizationId, organizationId),
      gte(R.day, todayParis(closureDate(requestedAt))),
      inArray(R.status, ["en_attente", "confirmee"]),
    ),
  );
}

export const afterClosureText = (n: number): string | null =>
  !n
    ? null
    : n === 1
      ? "1 réservation est prévue ce jour-là ou après : notez-la ailleurs, elle sera effacée."
      : `${pluriel(n, "réservation")} sont prévues ce jour-là ou après : notez-les ailleurs, elles seront effacées.`;

/** Membres actifs, hors propriétaires (prévenus à part), et s'ils ont des documents dans leur espace salarié. */
async function team(tx: Tx, organizationId: string) {
  const M = schema.memberships,
    U = schema.users,
    E = schema.employees,
    F = schema.employeeFiles;
  return tx
    .select({
      id: U.id,
      files: sql<boolean>`${exists(
        tx
          .select({ id: F.id })
          .from(F)
          .innerJoin(E, eq(E.id, F.employeeId))
          .where(and(eq(E.organizationId, organizationId), eq(E.userId, U.id), eq(F.visibleToEmployee, true))),
      )}`,
    })
    .from(M)
    .innerJoin(U, eq(U.id, M.userId))
    .where(and(eq(M.organizationId, organizationId), ne(M.role, "owner"), isNull(U.disabledAt)));
}

/** Une semaine avant l'effacement, avec le rappel du propriétaire. Le salarié reçoit aussi un e-mail : il ouvre peu ALTAIR. */
export async function tellMembersClosing(tx: Tx, organizationId: string, day: string) {
  const people = await team(tx, organizationId);
  const [docs, others] = [people.filter((p) => p.files), people.filter((p) => !p.files)];
  const n = { category: "securite", kind: "fermeture_equipe", title: `Votre espace ALTAIR ferme le ${day}` };
  if (docs.length)
    await dispatchNotification(
      tx,
      organizationId,
      docs.map((p) => p.id),
      {
        ...n,
        body: "Vos fiches de paie et documents seront effacés ce jour-là : téléchargez avant ceux que vous voulez garder.",
        href: "/mon-planning/documents",
        email: ({ firstName, link, cfg }) => ({
          subject: n.title,
          text: `Bonjour ${firstName},\n\nVotre restaurant ferme son compte ALTAIR le ${day}. Vos fiches de paie et vos documents seront effacés ce jour-là : téléchargez avant ceux que vous voulez garder.\n\n${link ? `${link}\n\n` : ""}${cfg.senderName}`,
        }),
      },
    );
  if (others.length)
    await dispatchNotification(
      tx,
      organizationId,
      others.map((p) => p.id),
      {
        ...n,
        body: "Votre restaurant ferme son compte : votre accès s'arrête ce jour-là, et ses données sont effacées.",
        href: "/profil",
        email: false,
      },
    );
}

/** Fermeture annulée : seulement si l'équipe avait été prévenue pour cette demande. */
export async function tellMembersStaying(tx: Tx, organizationId: string, requestedAt: Date) {
  const L = schema.auditLog;
  const [told] = await tx
    .select({ id: L.id })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.action, "organization.closure_reminder"),
        sql`${L.after}->>'requestedAt' = ${requestedAt.toISOString()}`,
      ),
    )
    .limit(1);
  if (!told) return;
  const people = await team(tx, organizationId);
  await dispatchNotification(
    tx,
    organizationId,
    people.map((p) => p.id),
    {
      category: "securite",
      kind: "fermeture_annulee",
      title: "Votre espace ALTAIR reste ouvert",
      body: "La fermeture annoncée est annulée : rien n'est effacé.",
      href: "/profil",
      email: false,
    },
  );
}
