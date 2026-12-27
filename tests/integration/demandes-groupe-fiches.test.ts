/** Demandes de groupe et fiches clients qui s'ignoraient (C04-328 à C04-330) : rapport du mois, fiche client, page Groupes. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { reportLines } from "@/lib/marketing/monthly-report";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createLead, listLeads, setLeadStage } from "@/lib/services/marketing/commercial";
import { applyClubGroups } from "@/lib/services/marketing/group-bookings";
import { customerLeads, knownClients } from "@/lib/services/marketing/lead-clients";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { marketingMonthlyReport } from "@/lib/services/marketing/monthly-report";
import { createCustomer } from "@/lib/services/reservations/customers";
import { createReservation } from "@/lib/services/reservations/reservations";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, anna: string;
const month = todayParis().slice(0, 7);
const lead = (o: Record<string, unknown> = {}) =>
  createLead(A.ctx, {
    establishmentId: est,
    title: "Anniversaire : 25 pers.",
    eventKind: "groupe",
    eventDate: "2031-05-12",
    guests: 25,
    contactName: "Anna Durand",
    phone: "06 12 34 56 78",
    ...o,
  } as never);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Demandes");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Demandes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Café" })).id;
  anna = (
    await createCustomer(A.ctx, {
      firstName: "Anna",
      lastName: "Durand",
      phone: "+33 6 12 34 56 78",
      email: "Anna@exemple.fr",
      allergies: "Arachide",
      allergyConsent: true,
      vip: true,
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

it("page Groupes : client connu dit avec son allergie, selon ce que la personne peut lire (C04-330)", async () => {
  const byPhone = await lead(),
    byMail = await lead({ phone: null, email: "anna@exemple.fr", establishmentId: other }),
    stranger = await lead({ contactName: "Inconnu", phone: "06 99 99 99 99" });
  const leads = [byPhone, byMail, stranger];
  const known = await knownClients(A.ctx, leads);
  expect([...known.keys()].sort()).toEqual([byPhone.id, byMail.id].sort());
  const file = { id: anna, name: "Anna Durand", visits: 0, vip: true, allergies: "Arachide" };
  expect(known.get(byPhone.id)).toEqual({ file, allergyHidden: false });
  // Limitée à un restaurant où Anna n'a jamais réservé : l'allergie existe, la fiche reste fermée.
  const only: AccessContext = { ...A.ctx, establishmentIds: [est] };
  expect((await knownClients(only, leads)).get(byPhone.id)).toEqual({ file: null, allergyHidden: true });
  await createReservation(A.ctx, {
    establishmentId: est,
    day: "2031-01-10",
    time: "20:00",
    covers: 2,
    name: "Durand",
    phone: "06 12 34 56 78",
    force: true,
  });
  await db.update(schema.reservations).set({ status: "terminee" }).where(eq(schema.reservations.customerId, anna));
  expect((await knownClients(only, leads)).get(byPhone.id)).toEqual({
    file: { ...file, visits: 1 },
    allergyHidden: false,
  });
  expect((await knownClients(B.ctx, leads)).size).toBe(0);
});

it("fiche client : ses demandes de groupe, avec un lien tant que Groupes les montre (C04-329)", async () => {
  const mine = await customerLeads(A.ctx, anna);
  expect(mine.map((l) => [l.establishment, l.stage, l.shown]).sort()).toEqual([
    ["Le Bistrot", "nouveau", true],
    ["Le Café", "nouveau", true],
  ]);
  const here = mine.find((l) => l.establishmentId === est)!;
  await setLeadStage(A.ctx, here.id, "perdu");
  const later = new Date(Date.now() + 40 * 86_400_000);
  // Classée depuis plus de 30 jours : gardée sur la fiche, sans lien vers une page qui ne la montre plus.
  const old = (await customerLeads(A.ctx, anna, later)).find((l) => l.id === here.id);
  expect(old).toMatchObject({ stage: "perdu", shown: false });
  expect((await listLeads(A.ctx, est, later)).some((l) => l.id === here.id)).toBe(false);
  const only: AccessContext = { ...A.ctx, establishmentIds: [est] };
  expect((await customerLeads(only, anna)).map((l) => l.establishmentId)).toEqual([est]);
  await expect(customerLeads(B.ctx, anna)).rejects.toThrow(/introuvable/);
});

it("rapport du mois : groupes du Club et demandes reçues, à part des réservations (C04-328)", async () => {
  const section = async () =>
    reportLines(await marketingMonthlyReport(A.ctx, est, month)).find((s) => s.title === "Groupes")?.lines;
  // Deux demandes au Bistrot (celle du Café n'est pas la sienne).
  expect((await section())![0]).toBe("2 demandes de groupe reçues, aucune acceptée pour l'instant");
  const [first] = await listLeads(A.ctx, est);
  await setLeadStage(A.ctx, first!.id, "gagne");
  const club = { time: "12:00", service: "dejeuner", toValidate: false, agency: "Voyages Exemple", day: `${month}-15` };
  await applyClubGroups(
    A.ctx,
    est,
    {
      groups: [
        { ...club, externalRef: "EX-1", state: "confirmee", pax: 40, childPax: 6 },
        { ...club, externalRef: "EX-2", state: "annulee", pax: 30 },
      ] as never,
    },
    "compte",
  );
  expect(await section()).toEqual([
    "1 groupe du Club, 46 personnes",
    "2 demandes de groupe reçues, dont 1 acceptée",
    "Comptés à part des réservations.",
  ]);
  // Restaurant sans aucun groupe : pas de carte vide.
  const empty = reportLines(await marketingMonthlyReport(A.ctx, est, "2020-02"));
  expect(empty.some((s) => s.title === "Groupes")).toBe(false);
});

it("« Clients à faire revenir » : pas à un client dont le groupe est demandé ou attendu (C04-331)", async () => {
  const absent = await createCustomer(A.ctx, {
    lastName: "Absent",
    email: "absent@exemple.fr",
    phone: "06 77 77 77 77",
  });
  await db.update(schema.customers).set({ consentEmail: true }).where(eq(schema.customers.id, absent.id));
  await createReservation(A.ctx, {
    establishmentId: est,
    day: "2026-01-10",
    time: "20:00",
    covers: 2,
    name: "Absent",
    email: "absent@exemple.fr",
    phone: "06 77 77 77 77",
    force: true,
  });
  await db
    .update(schema.reservations)
    .set({ status: "terminee" })
    .where(eq(schema.reservations.email, "absent@exemple.fr"));
  const inactive = async (today = "2030-06-01") => (await segmentCounts(A.ctx, est, today)).inactifs;
  expect(await inactive()).toBe(1);
  const l = await lead({ contactName: "Absent", phone: "06.77.77.77.77", email: null });
  expect(await inactive()).toBe(0);
  await setLeadStage(A.ctx, l.id, "gagne");
  expect(await inactive()).toBe(0);
  // Son jour est passé : il redevient un client à faire revenir.
  expect(await inactive("2031-05-13")).toBe(1);
  await setLeadStage(A.ctx, l.id, "perdu");
  expect(await inactive()).toBe(1);
  // Demande au Café seulement : le Bistrot peut lui écrire.
  await lead({ contactName: "Absent", phone: null, email: "ABSENT@exemple.fr", establishmentId: other });
  expect(await inactive()).toBe(1);
});
