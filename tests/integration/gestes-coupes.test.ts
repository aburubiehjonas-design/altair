/** La base s'arrête entre deux morceaux d'un même geste : tout est gardé, ou le geste peut être refait (C12-354, C12-355). */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addQuote, decideQuote } from "@/lib/services/compliance/maintenance-devis";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { savePushSubscription } from "@/lib/services/core/notification-appareils";
import { addStarterEquipment, listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { processPriceListMail } from "@/lib/services/purchasing/price-list-inbox-traitement";
import { receivedPriceLists } from "@/lib/services/purchasing/price-list-inbox-recues";
import { inviteMember } from "@/lib/services/account/members-invitations";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { createEmployee } from "@/lib/services/team/team";
import { syncTeamsFromContracts } from "@/lib/services/team/team-contrats";
import { todayParis } from "@/lib/web/scope";
import { couperSur } from "../aides/coupure";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const N = schema.notifications,
  D = schema.notificationDeliveries;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Coupure");
  const co = await createCompany(A.ctx, { legalName: "Coupure SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("alerte coupée avant l'envoi au téléphone : rien n'est gardé, la suivante part en entier", async () => {
  await savePushSubscription(A.ctx, {
    endpoint: "https://fcm.googleapis.com/fcm/send/coupure",
    keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
    label: "Téléphone",
  });
  const prevenir = () =>
    dispatchNotification(db, A.org.id, [A.ctx.userId], {
      category: "haccp",
      kind: "haccp_en_retard",
      title: "Relevé en retard",
      sansDoublon: true,
    });
  const coupees = await couperSur(/insert into "notification_deliveries"/, () => expect(prevenir()).rejects.toThrow());
  expect(coupees).toBe(1);
  const cloche = () =>
    db
      .select({ id: N.id, lue: N.readAt })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "haccp_en_retard")));
  expect(await cloche()).toEqual([]);
  expect(await prevenir()).toMatchObject({ inApp: 1, push: 1 });

  // Réglée, mais coupée avant d'arrêter l'envoi : l'alerte n'est pas dite lue.
  const regler = () => settleNotifications(db, A.org.id, { kinds: ["haccp_en_retard"], title: "Relevé en retard" });
  expect(await couperSur(/update "notification_deliveries"/, () => expect(regler()).rejects.toThrow())).toBe(1);
  expect((await cloche()).map((x) => x.lue)).toEqual([null]);
  expect(await regler()).toBe(1);
  expect(
    await db
      .select({ id: D.id })
      .from(D)
      .where(and(eq(D.organizationId, A.org.id), eq(D.channel, "push"))),
  ).toHaveLength(1);
});

it("pièce de fournisseur illisible coupée avant l'alerte : relue et signalée au passage suivant", async () => {
  await db.insert(schema.priceListInboxes).values({ establishmentId: est, token: "coupe234" });
  const lire = () =>
    processPriceListMail({
      messageId: "<coupure@martin-mer.fr>",
      from: "Pêcherie Martin <commandes@martin-mer.fr>",
      senderVerified: true,
      subject: "Mercuriale semaine 52",
      date: new Date("2026-12-21T07:00:00Z"),
      recipients: ["boite+m-coupe234@gmail.com"],
      attachments: [],
      tooHeavy: { fileName: "catalogue.pdf" },
    });
  const coupees = await couperSur(/insert into "price_list_mail_results"/, () => expect(lire()).rejects.toThrow());
  expect(coupees).toBe(1);
  expect(await receivedPriceLists(A.ctx, 50)).toEqual([]);
  await lire();
  expect((await receivedPriceLists(A.ctx, 50)).map((x) => x.status)).toEqual(["erreur"]);
  expect(
    await db
      .select({ id: N.id })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), eq(N.kind, "mercuriale_recue"))),
  ).toHaveLength(1);
});

it("devis validé, recherche de sa facture en panne : la validation n'est pas annoncée comme refusée", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await addStarterEquipment(A.ctx, est, [{ name: "Four", kind: "four", location: "" }]);
  const four = (await listEquipment(A.ctx, [est]))[0]!.id;
  const { id: issueId } = await reportIssue(
    A.ctx,
    { equipmentId: four, title: "Ne chauffe plus", severity: "bloquant" },
    null,
  );
  const { id } = await addQuote(A.ctx, { issueId, repairer: "Froid Fictif", amountHt: "300" }, null);
  const coupees = await couperSur(/from "maintenance_quotes" inner join "maintenance_issues"/, () =>
    expect(decideQuote(A.ctx, { id, decision: "valide" })).resolves.toHaveProperty("invoiceArrives"),
  );
  expect(coupees).toBe(1);
});

it("fiche salarié enregistrée, équipe non mise à jour : la fiche est annoncée créée, le passage du jour reprend l'équipe", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const salarie = {
    establishmentId: est,
    firstName: "Léa",
    birthName: "Fictive",
    team: "Salle",
    contract: {
      kind: "cdi" as const,
      startDate: "2026-01-05",
      position: "Commis de cuisine",
      weeklyHours: "35",
      hourlyRateGross: "13",
    },
  };
  let id = "";
  const coupees = await couperSur(/from "employee_contracts" inner join "employees"/, async () => {
    id = (await createEmployee(A.ctx, salarie)).id;
  });
  expect(coupees).toBe(1);
  const equipe = async () =>
    (await db.select({ t: schema.employees.team }).from(schema.employees).where(eq(schema.employees.id, id)))[0]!.t;
  expect(await equipe()).toBe("Salle");
  await syncTeamsFromContracts(todayParis(), { daily: true });
  expect(await equipe()).toBe("Cuisine");
});

it("invitation acceptée, connexion en panne : la personne apprend que son compte est prêt", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { token } = await inviteMember(A.ctx, {
    name: "Sam Fictif",
    email: "sam.coupure@test.local",
    role: "staff",
    allEstablishments: true,
  });
  const meta = { ip: "203.0.113.61", userAgent: "vitest" };
  const coupees = await couperSur(/insert into "sessions"/, () =>
    expect(acceptInvite(token!, "UnTresBonMotDePasse-42", meta)).rejects.toThrow(/compte est activé/),
  );
  expect(coupees).toBe(1);
});
