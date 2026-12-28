/**
 * Salarié qui change de restaurant : ce que chacun doit apprendre (audit 360°, chantier 16, tours 172 à 174). Le salarié, son
 * ancien responsable et le nouveau ne l'apprenaient de personne, et une demande d'absence ou d'acompte encore sans réponse restait
 * chez l'ancien, qui ne pouvait plus y répondre.
 *
 * Qui dirige les deux restaurants n'est pas prévenu : il a déjà la demande dans sa cloche.
 */
import { and, count, eq, gte } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import type { AccessContext, Permission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { accountToTell } from "@/lib/services/team/alertes-salarie";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { absenceAskedMail, absenceTitle } from "@/lib/services/team/employee-demandes";
import { advanceAskedMail, advanceNotice } from "@/lib/services/team/payroll-deductions";
import { todayParis } from "@/lib/web/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/** À appeler une fois l'accès, les acomptes et les demandes déjà passés au nouveau restaurant. */
export async function tellEmployeeMoved(tx: Tx, ctx: AccessContext, employeeId: string, from: string, to: string) {
  const org = ctx.organizationId,
    today = todayParis(),
    E = schema.employees,
    R = schema.absenceRequests,
    P = schema.payrollDeductions,
    S = schema.shifts;
  const [e] = await tx
    .select({ firstName: E.firstName, lastName: E.lastName, userId: E.userId })
    .from(E)
    .where(and(eq(E.id, employeeId), eq(E.organizationId, org)));
  const places = await tx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, org));
  const nameOf = (id: string) => places.find((p) => p.id === id)?.name ?? "";
  if (!e) return;
  const [left] = await tx
    .select({ n: count() })
    .from(S)
    .where(
      and(eq(S.organizationId, org), eq(S.employeeId, employeeId), eq(S.establishmentId, from), gte(S.date, today)),
    );
  const planned = left?.n ?? 0;

  /** Responsables d'un seul des deux restaurants, sans l'auteur ni le salarié lui-même. */
  const sides = async (permission: Permission) => {
    const before = await membersWith(tx, org, permission, from, e.userId);
    const after = await membersWith(tx, org, permission, to, e.userId);
    return {
      gone: before.filter((u) => !after.includes(u)),
      fresh: after.filter((u) => !before.includes(u) && u !== ctx.userId),
    };
  };
  const team = await sides("team.manage");
  const who = `${e.firstName} ${e.lastName}`;

  const userId = await accountToTell(tx, ctx, employeeId);
  if (userId) {
    await settleNotifications(tx, org, { kinds: ["changement_restaurant"], userIds: [userId] });
    await dispatchNotification(tx, org, [userId], {
      category: "planning",
      kind: "changement_restaurant",
      title: `Votre restaurant est maintenant ${nameOf(to)}`,
      body: planned
        ? `Vous aviez encore ${pluriel(planned, "service")} au planning de ${nameOf(from)} : voyez avec votre responsable s'il faut les faire.`
        : `Votre responsable a changé votre restaurant. Vos prochains services seront au planning de ${nameOf(to)}.`,
      href: "/mon-planning",
      sansDoublon: true,
    });
  }
  // Mutation faite puis reprise : l'annonce contraire, encore non lue, s'éteint.
  const arrival = `${who} rejoint votre équipe`,
    departure = `${who} quitte votre équipe`;
  for (const title of [arrival, departure])
    await settleNotifications(tx, org, { kinds: ["salarie_mute"], title, userIds: [...team.gone, ...team.fresh] });
  await dispatchNotification(tx, org, team.fresh, {
    category: "planning",
    kind: "salarie_mute",
    title: arrival,
    body: `Arrive de ${nameOf(from)} : à ajouter à votre planning.`,
    href: `/equipe/${employeeId}`,
    establishmentId: to,
    emailSansTelephone: true,
    sansDoublon: true,
  });
  await dispatchNotification(
    tx,
    org,
    team.gone.filter((u) => u !== ctx.userId),
    {
      category: "planning",
      kind: "salarie_mute",
      title: departure,
      body: planned
        ? `Passe à ${nameOf(to)}. ${pluriel(planned, "service")} à donner à quelqu'un d'autre au planning.`
        : `Passe à ${nameOf(to)}. Aucun service à reprendre au planning.`,
      href: `/planning?e=${from}`,
      establishmentId: from,
      emailSansTelephone: true,
      sansDoublon: true,
    },
  );

  // Demandes sans réponse : elles passent de la cloche de l'ancien responsable à celle du nouveau.
  const absences = await tx
    .select()
    .from(R)
    .where(
      and(eq(R.organizationId, org), eq(R.employeeId, employeeId), eq(R.status, "en_attente"), gte(R.endDate, today)),
    );
  const advances = await tx
    .select()
    .from(P)
    .where(
      and(
        eq(P.organizationId, org),
        eq(P.employeeId, employeeId),
        eq(P.establishmentId, to),
        eq(P.kind, "acompte"),
        eq(P.status, "demande"),
      ),
    );
  const pay = advances.length ? await sides("team.sensitive") : { gone: [], fresh: [] };
  const waiting = [
    ...absences.map((r) => ({
      ...team,
      kind: "absence_demande",
      href: "/equipe/demandes",
      title: absenceTitle(e),
      body: describeRequest(r),
      mail: absenceAskedMail(e),
    })),
    ...advances.map((r) => ({
      ...pay,
      kind: "acompte_demande",
      href: "/rh/acomptes",
      ...advanceNotice(e, r.amount, r.monthFrom),
      mail: advanceAskedMail(e),
    })),
  ];
  for (const { gone, fresh, kind, href, title, body, mail } of waiting) {
    await settleNotifications(tx, org, { kinds: [kind], title, body, userIds: gone });
    await dispatchNotification(tx, org, fresh, {
      category: "absences",
      kind,
      title,
      body,
      href,
      establishmentId: to,
      emailSansTelephone: true,
      email: mail,
    });
  }
}

/**
 * Transfert vers une autre société du groupe : la fiche est neuve et sans compte, le nouvel employeur a la DPAE à faire et l'ancien
 * des services à reprendre. `date` : premier jour chez le nouvel employeur. Traverse les deux sociétés (appelant sans isolation).
 */
export async function tellTransferred(
  tx: Tx,
  ctx: AccessContext,
  e: { id: string; firstName: string; lastName: string; establishmentId: string; userId: string | null },
  to: { organizationId: string; establishmentId: string; establishmentName: string; employeeId: string },
  date: string,
) {
  const S = schema.shifts,
    who = `${e.firstName} ${e.lastName}`,
    day = date.split("-").reverse().join("/"),
    today = todayParis();
  const [place] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(
      and(
        eq(schema.establishments.id, e.establishmentId),
        eq(schema.establishments.organizationId, ctx.organizationId),
      ),
    );
  const [left] = await tx
    .select({ n: count() })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.employeeId, e.id),
        eq(S.establishmentId, e.establishmentId),
        gte(S.date, date > today ? date : today),
      ),
    );
  const planned = left?.n ?? 0;
  const before = await membersWith(tx, ctx.organizationId, "team.manage", e.establishmentId, ctx.userId);
  const after = await membersWith(tx, to.organizationId, "team.manage", to.establishmentId, ctx.userId);
  await dispatchNotification(
    tx,
    ctx.organizationId,
    before.filter((u) => u !== e.userId && !after.includes(u)),
    {
      category: "planning",
      kind: "salarie_mute",
      title: `${who} quitte votre équipe`,
      body: `Passe à ${to.establishmentName} le ${day}. ${planned ? `${pluriel(planned, "service")} à donner à quelqu'un d'autre au planning.` : "Aucun service à reprendre au planning."}`,
      href: `/planning?e=${e.establishmentId}`,
      establishmentId: e.establishmentId,
      emailSansTelephone: true,
    },
  );
  await dispatchNotification(
    tx,
    to.organizationId,
    after.filter((u) => u !== e.userId),
    {
      category: "planning",
      kind: "salarie_mute",
      title: `${who} rejoint votre équipe`,
      body: `Arrive de ${place?.name ?? "votre groupe"} le ${day}. DPAE à faire avant son premier jour, puis à ajouter au planning.`,
      href: `/equipe/${to.employeeId}`,
      establishmentId: to.establishmentId,
      emailSansTelephone: true,
    },
  );
}
