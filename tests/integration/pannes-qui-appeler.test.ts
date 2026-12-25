/** Audit 360°, chantier 06, tour 30 : le dépanneur se retrouve d'un module à l'autre. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { saveEquipment } from "@/lib/services/haccp/haccp";
import {
  cancelIntervention,
  getIssue,
  recordIntervention,
  reportIssue,
  saveEquipmentDetails,
} from "@/lib/services/compliance/maintenance";
import { whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { archiveContact, contactDirectory, saveContact } from "@/lib/services/administratif/administratif-annuaire";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, fridge: string, issueId: string;
const now = new Date("2026-12-10T10:00:00Z");
const call = async (validated: string | null = null) => whoToCall(A.ctx, await getIssue(A.ctx, issueId), validated);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Appeler");
  B = await makeTenant("AppelerVoisin");
  const company = await createCompany(A.ctx, { legalName: "Appeler SAS" });
  est = (await createEstablishment(A.ctx, { companyId: company.id, name: "Bistrot Appeler" })).id;
  fridge = (
    await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Chambre froide",
      kind: "chambre_positive",
      tempMin: "0",
      tempMax: "3",
    })
  ).id;
  issueId = (await reportIssue(A.ctx, { equipmentId: fridge, title: "Ne refroidit plus", severity: "bloquant" }, null))
    .id;
});
afterAll(async () => {
  await pool.end();
});

describe("qui appeler pour une panne (C06-130)", () => {
  it("rien de connu : rien n'est inventé", async () => {
    expect(await call()).toEqual([]);
  });
  it("sans dépanneur noté, l'annuaire propose le bon métier, jamais un autre", async () => {
    const add = (name: string, trade: "froid" | "plomberie", phone: string) =>
      saveContact(A.ctx, { establishmentId: est, name, trade, phone, urgent: true });
    await add("Plombier Fictif", "plomberie", "0199004512");
    const { id } = await add("Froid Fictif", "froid", "0199004510");
    expect(await call()).toEqual([
      { name: "Froid Fictif", phone: "01 99 00 45 10", why: "Annuaire, froid et climatisation" },
    ]);
    await archiveContact(A.ctx, id);
    expect(await call()).toEqual([]);
    await add("Froid Fictif", "froid", "0199004510");
  });
  it("le dernier passage donne le nom, l'annuaire son numéro ; un passage annulé ne compte plus", async () => {
    const visit = await recordIntervention(
      A.ctx,
      {
        equipmentId: fridge,
        performedOn: "2026-12-01",
        kind: "preventive",
        provider: "FROID FICTIF SARL",
        description: "Entretien",
      },
      now,
    );
    expect(await call()).toEqual([
      { name: "FROID FICTIF SARL", phone: "01 99 00 45 10", why: "Dernier passage le 01/12/2026" },
    ]);
    await cancelIntervention(A.ctx, visit.id, "Saisie par erreur");
    expect((await call())[0]!.why).toMatch(/^Annuaire/);
  });
  it("le dépanneur de la fiche passe devant ; le réparateur du devis validé, devant lui", async () => {
    await saveEquipmentDetails(A.ctx, fridge, { servicePartner: "Froid Fictif" });
    expect(await call()).toEqual([{ name: "Froid Fictif", phone: "01 99 00 45 10", why: "Dépanneur de l'équipement" }]);
    await saveEquipmentDetails(A.ctx, fridge, { servicePartner: "Froid Fictif", servicePhone: "0199004599" });
    expect((await call("Clim Fictive")).map((c) => [c.name, c.phone])).toEqual([
      ["Clim Fictive", null],
      ["Froid Fictif", "01 99 00 45 99"],
    ]);
    // Même société sur le devis : une seule ligne, avec le numéro de la fiche.
    expect(await call("Froid Fictif SAS")).toEqual([
      { name: "Froid Fictif SAS", phone: "01 99 00 45 99", why: "Devis validé" },
    ]);
  });
  it("un autre compte n'y accède pas", async () => {
    await expect(whoToCall(B.ctx, await getIssue(A.ctx, issueId))).rejects.toThrow();
  });
});

describe("annuaire : sociétés des équipements et du registre de sécurité (C06-131)", () => {
  it("proposées avec leur métier et leur numéro, une seule fois", async () => {
    const hood = (
      await saveEquipment(A.ctx, null, { establishmentId: est, name: "Hotte", kind: "hotte", tempTracked: false })
    ).id;
    await saveEquipmentDetails(A.ctx, hood, { servicePartner: "Air Fictif", servicePhone: "0199004530" });
    const entry = (topic: string, organism: string) =>
      addRegisterEntry(
        A.ctx,
        { establishmentId: est, kind: "controle", topic, title: "", organism, performedOn: "2026-12-01" },
        "2026-12-10",
      );
    await entry("hotte", "AIR FICTIF SARL");
    await entry("extincteurs", "Feu Fictif");
    const { leads } = await contactDirectory(A.ctx, est);
    expect(leads).toEqual([
      { name: "Air Fictif", trade: "hotte", source: "vos équipements", phone: "01 99 00 45 30" },
      { name: "Feu Fictif", trade: "incendie", source: "le registre de sécurité", phone: null },
    ]);
  });
});
