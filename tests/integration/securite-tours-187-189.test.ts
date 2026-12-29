/** Audit 360°, chantier 06, tours 187 à 189 : accident noté après un départ, société renommée. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { contactDirectory, saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { addAccident, guestStaff } from "@/lib/services/administratif/administratif-registre-accidents";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { recordIntervention } from "@/lib/services/compliance/maintenance-interventions";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const now = new Date();
const day = (n: number) => todayParis(new Date(now.getTime() + n * 86_400_000));
const T = day(0);
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, quai: string, gare: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Départs");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Départs SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  quai = await place("Bistrot du Quai");
  gare = await place("Bistrot de la Gare");
});
afterAll(async () => {
  await pool.end();
});

it("C06-386 : une personne sortie des effectifs depuis moins d'un an se choisit encore pour son accident", async () => {
  const gone = async (firstName: string, establishmentId: string, since: number) => {
    const { id } = await createEmployee(A.ctx, {
      establishmentId,
      team: "Cuisine",
      firstName,
      birthName: "Fictif",
      lastName: "Fictif",
    });
    await db
      .update(schema.employees)
      .set({ archivedAt: new Date(now.getTime() + since * 86_400_000) })
      .where(eq(schema.employees.id, id));
    return id;
  };
  const extra = await gone("Lou", quai, -1);
  await gone("Max", quai, -500);
  await gone("Noa", gare, -1);
  expect(await guestStaff(A.ctx, quai, T)).toEqual([{ id: extra, first: "Lou", last: "Fictif", here: true }]);
  const row = await addAccident(
    A.ctx,
    {
      establishmentId: quai,
      employeeId: extra,
      occurredOn: day(-2),
      occurredTime: "11:30",
      place: "Cuisine",
      circumstances: "Coupure en épluchant (fictif)",
      injury: "Doigt",
    },
    T,
  );
  expect(row).toMatchObject({ employeeId: extra, personName: "Lou Fictif" });
});

it("C06-387 et C06-388 : une société renommée garde son numéro et ne se propose pas comme une nouvelle", async () => {
  const contact = { establishmentId: quai, trade: "froid" as const, phone: "0199004510" };
  const { id } = await saveContact(A.ctx, { ...contact, name: "Froid Fictif" });
  const fridge = (
    await saveEquipment(A.ctx, null, {
      establishmentId: quai,
      name: "Chambre froide",
      kind: "chambre_positive",
      tempMin: "0",
      tempMax: "3",
    })
  ).id;
  await saveEquipmentDetails(A.ctx, fridge, { servicePartner: "Froid Fictif" });
  await recordIntervention(A.ctx, {
    equipmentId: fridge,
    performedOn: day(-20),
    kind: "preventive",
    provider: "FROID FICTIF SARL",
    description: "Entretien",
  });
  await addRegisterEntry(
    A.ctx,
    {
      establishmentId: quai,
      kind: "controle",
      topic: "electricite",
      performedOn: day(-10),
      organism: "Froid Fictif",
      result: "conforme",
    },
    T,
  );
  const issue = (
    await reportIssue(A.ctx, { equipmentId: fridge, title: "Ne refroidit plus", severity: "bloquant" }, null)
  ).id;
  const call = async (validated: string | null = null) => whoToCall(A.ctx, await getIssue(A.ctx, issue), validated);
  const leads = async () => (await contactDirectory(A.ctx, quai)).leads.map((l) => l.name);
  expect(await leads()).toEqual([]);

  await saveContact(A.ctx, { ...contact, name: "Glace Nouvelle", phone: "0199004511" }, id);
  expect(await call()).toEqual([
    { name: "Glace Nouvelle", phone: "01 99 00 45 11", why: "Dépanneur de l'équipement, notée « Froid Fictif »" },
  ]);
  expect((await call("Froid Fictif SAS")).map((c) => [c.name, c.phone])).toEqual([
    ["Glace Nouvelle", "01 99 00 45 11"],
  ]);
  expect(await leads()).toEqual([]);
  const ask = async (q: string) => JSON.stringify(await repondre(A.ctx, q, vue));
  expect(await ask("Quand est venu Glace Nouvelle ?")).toContain(day(-20).split("-").reverse().join("/"));
  expect(await ask("Donne-moi le numéro de Froid Fictif")).toContain("01 99 00 45 11");

  // Un autre contact reprend l'ancien nom : c'est de nouveau une société à part.
  await saveContact(A.ctx, { ...contact, name: "Froid Fictif", phone: "0199004512" });
  expect((await call())[0]).toMatchObject({ name: "Froid Fictif", phone: "01 99 00 45 12" });
  await expect(whoToCall(B.ctx, await getIssue(A.ctx, issue))).rejects.toThrow();
});
