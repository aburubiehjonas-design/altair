/**
 * Un avis, un salarié ou un résumé change de mains (audit 360°, chantier 16, tours 172 à 174) : l'ancien responsable, le nouveau et
 * le salarié l'apprennent, et la demande en attente suit. Données fictives uniquement.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { jourParis } from "@/lib/format/date-heure";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { loadAccessContext } from "@/lib/services/core/access";
import { createUser } from "@/lib/services/core/auth";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { setMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { addReview } from "@/lib/services/marketing/reputation";
import { assignReview } from "@/lib/services/marketing/reputation-attribution";
import { requestAbsence } from "@/lib/services/team/employee-demandes";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { requestAdvance } from "@/lib/services/team/payroll-deductions";
import { createShift } from "@/lib/services/team/planning";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let nord: string, sud: string, lina: string, linaUser: string, chefNord: string, chefSud: string, lea: string;
let asLina: AccessContext;
const N = schema.notifications;
const today = jourParis();

const member = async (name: string, role: "manager" | "staff" | "director", places: string[]) => {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: A.org.id, role, allEstablishments: !places.length })
    .returning();
  for (const establishmentId of places)
    await db.insert(schema.membershipEstablishments).values({ membershipId: m!.id, establishmentId });
  return userId;
};
/** Alertes non lues d'une personne, la plus récente d'abord. */
const unread = (userId: string) =>
  db
    .select({ kind: N.kind, title: N.title, body: N.body })
    .from(N)
    .where(and(eq(N.organizationId, A.org.id), eq(N.userId, userId), isNull(N.readAt)))
    .orderBy(desc(N.createdAt));
const kinds = async (userId: string) => (await unread(userId)).map((n) => n.kind).sort();
const move = (from: string, to: string) =>
  db.transaction(async (tx) => {
    await moveEmployee(tx, A.ctx, { id: lina, userId: linaUser, establishmentId: from }, to, today);
    await tx.update(schema.employees).set({ establishmentId: to }).where(eq(schema.employees.id, lina));
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Mains", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Mains SAS" });
  nord = (await createEstablishment(A.ctx, { companyId: co.id, name: "Nord" })).id;
  sud = (await createEstablishment(A.ctx, { companyId: co.id, name: "Sud" })).id;
  chefNord = await member("chefnord", "director", [nord]);
  chefSud = await member("chefsud", "director", [sud]);
  lea = await member("lea", "director", []);
  linaUser = await member("lina", "staff", [nord]);
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: nord,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      lastName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    } as Parameters<typeof createEmployee>[1])
  ).id;
  await db.update(schema.employees).set({ userId: linaUser }).where(eq(schema.employees.id, lina));
  asLina = (await loadAccessContext(linaUser, A.org.id))!;
});
beforeEach(() => db.delete(N));
afterAll(() => pool.end());

it("salarié muté : lui et les deux responsables l'apprennent, ses demandes changent de cloche (C16-315)", async () => {
  await requestAbsence(asLina, { kind: "conge_paye", startDate: addDays(today, 20), endDate: addDays(today, 22) });
  await requestAdvance(asLina, { month: today.slice(0, 7), amount: "100" } as Parameters<typeof requestAdvance>[1]);
  await createShift(A.ctx, {
    establishmentId: nord,
    employeeId: lina,
    team: "Salle",
    date: addDays(today, 3),
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  } as Parameters<typeof createShift>[1]);
  expect(await kinds(chefNord)).toEqual(["absence_demande", "acompte_demande"]);
  expect(await kinds(chefSud)).toEqual([]);
  const owner = await kinds(lea);

  await move(nord, sud);
  expect(await kinds(chefSud)).toEqual(["absence_demande", "acompte_demande", "salarie_mute"]);
  const [left] = await unread(chefNord);
  expect(await kinds(chefNord)).toEqual(["salarie_mute"]);
  expect(left!.title).toContain("Lina Exemple quitte votre équipe");
  expect(left!.body).toBe("Nord · Passe à Sud. 1 service à donner à quelqu'un d'autre au planning.");
  const [own] = (await unread(linaUser)).filter((n) => n.kind === "changement_restaurant");
  expect(own!.title).toBe("Votre restaurant est maintenant Sud");
  expect(own!.body).toContain("1 service au planning de Nord");
  // Qui dirige les deux restaurants garde ses demandes, sans rien de plus ; l'auteur ne reçoit rien sur la mutation.
  expect(await kinds(lea)).toEqual(owner);
  expect(await kinds(A.userId)).not.toContain("salarie_mute");
  // La passe de rangement ne les éteint pas : elles attendent toujours une réponse.
  await settleSolvedAlerts();
  expect(await kinds(chefSud)).toEqual(["absence_demande", "acompte_demande", "salarie_mute"]);
});

it("mutation reprise : les annonces contraires non lues s'éteignent, une seule reste", async () => {
  await db.delete(N);
  await move(sud, nord);
  await move(nord, sud);
  expect((await kinds(chefSud)).filter((k) => k === "salarie_mute")).toHaveLength(1);
  expect((await unread(linaUser)).map((n) => n.title)).toEqual(["Votre restaurant est maintenant Sud"]);
});

it("avis repris par un autre : l'ancien responsable n'a plus rien à faire, et le sait s'il avait lu (C16-314)", async () => {
  await addReview(
    A.ctx,
    {
      establishmentId: nord,
      source: "google",
      rating: 2,
      author: "Client",
      text: "Froid.",
      reviewedOn: today,
    } as never,
    today,
  );
  const id = (await db.select().from(schema.reviews))[0]!.id;
  await db.delete(N);
  await assignReview(A.ctx, id, chefNord);
  expect(await kinds(chefNord)).toEqual(["avis_transmis"]);
  await assignReview(A.ctx, id, lea);
  expect(await kinds(chefNord)).toEqual([]);
  expect(await kinds(lea)).toEqual(["avis_transmis"]);

  await db.update(N).set({ readAt: new Date() });
  await assignReview(A.ctx, id, null);
  expect((await unread(lea)).map((n) => [n.kind, n.body])).toEqual([
    ["avis_repris", expect.stringContaining("la transmission a été retirée")],
  ]);
  // Rendu aussitôt à la même personne : une vraie nouvelle transmission.
  await assignReview(A.ctx, id, lea);
  expect(await kinds(lea)).toEqual(["avis_transmis"]);
  // Repris par soi-même : rien à s'annoncer.
  await db.update(N).set({ readAt: new Date() });
  await assignReview((await loadAccessContext(lea, A.org.id))!, id, null);
  expect(await kinds(lea)).toEqual([]);
});

it("résumé marketing repris par un collègue : l'ancien lecteur l'apprend, l'arrêt par soi-même ne dit rien (C16-316)", async () => {
  await setMonthlyReport((await loadAccessContext(lea, A.org.id))!, nord, true);
  expect(await kinds(lea)).toEqual([]);
  await setMonthlyReport(A.ctx, nord, true);
  expect(await kinds(lea)).toEqual(["rapport_repris"]);
  await setMonthlyReport((await loadAccessContext(lea, A.org.id))!, nord, true);
  expect(await kinds(lea)).toEqual([]);
  expect(await kinds(A.userId)).toEqual(["rapport_repris"]);
});
