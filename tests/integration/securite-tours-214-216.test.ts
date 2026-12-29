/** Audit 360°, chantier 06, tours 214 à 216 : un prestataire s'arrête, il est retiré de l'annuaire. Données fictives. */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  archiveContact,
  contactDirectory,
  restoreContact,
  saveContact,
} from "@/lib/services/administratif/administratif-annuaire";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { partnerRetiredOn, whoToCall } from "@/lib/services/compliance/maintenance-contacts";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { repondre } from "@/lib/services/steering/ialtair";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const gone = `retiré de l'annuaire le ${todayParis().split("-").reverse().join("/")}`;
const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A, est: string, issueId: string, old: string, second: string;

const contact = async (name: string, phone: string, id: string | null = null) =>
  (await saveContact(A.ctx, { establishmentId: est, name, trade: "froid", phone }, id)).id;
const machine = async (name: string, servicePartner: string | null) => {
  const { id } = await saveEquipment(A.ctx, null, {
    establishmentId: est,
    name,
    kind: "congelateur",
    tempTracked: false,
  });
  await saveEquipmentDetails(A.ctx, id, { servicePartner, servicePhone: servicePartner && "0199004520" });
  return id;
};
const call = async () => whoToCall(A.ctx, await getIssue(A.ctx, issueId));
const leads = async () => (await contactDirectory(A.ctx, est)).leads.map((l) => l.name);
const sheet = () => partnerRetiredOn(A.ctx, { establishmentId: est, servicePartner: "Froid Fictif SARL" });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Prestataire");
  B = await makeTenant("Voisins");
  const co = await createCompany(A.ctx, { legalName: "Prestataire SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  old = await contact("Froid Fictif", "0199004520");
  const freezer = await machine("Congélateur", "Froid Fictif SARL");
  await machine("Armoire", "FROID FICTIF");
  await machine("Vitrine", "Autre Société");
  issueId = (await reportIssue(A.ctx, { equipmentId: freezer, title: "Ne gèle plus", severity: "bloquant" }, null)).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-416 : au retrait, les équipements encore confiés à la société sont nommés", async () => {
  // Second numéro de la même société : elle reste à l'annuaire, rien n'est à changer.
  const twin = await contact("Froid Fictif", "0199004529");
  expect(await archiveContact(A.ctx, twin)).toEqual({ equipment: [] });
  expect(await sheet()).toBeNull();
  await expect(archiveContact(B.ctx, old)).rejects.toThrow("Contact introuvable");
  expect(await archiveContact(A.ctx, old)).toEqual({ equipment: ["Armoire", "Congélateur"] });
});

it("C06-414 : une société retirée passe en dernier avec sa date, et l'annuaire propose un autre dépanneur", async () => {
  expect(await call()).toEqual([
    { name: "Froid Fictif SARL", phone: "01 99 00 45 20", why: `Dépanneur de l'équipement, ${gone}` },
  ]);
  second = await contact("Glace Exemple", "0199004521");
  expect((await call()).map((c) => c.name)).toEqual(["Glace Exemple", "Froid Fictif SARL"]);
  expect(await sheet()).toBe(todayParis());
  const r = await repondre(A.ctx, "Le numéro de Froid Fictif", vue);
  expect(JSON.stringify(r)).toContain("Retiré de l'annuaire le");
});

it("C06-415 : la société retirée n'est plus proposée à l'ajout, une autre société citée l'est toujours", async () => {
  expect(await leads()).toEqual(["Autre Société"]);
  // Renommée puis retirée : son ancien nom, resté sur une fiche, n'est pas une autre société.
  const renamed = await contact("Ancienne Fictive", "0199004522");
  await machine("Cave", "Ancienne Fictive");
  await contact("Nouvelle Fictive", "0199004522", renamed);
  expect(await archiveContact(A.ctx, renamed)).toEqual({ equipment: ["Cave"] });
  expect(await leads()).toEqual(["Autre Société"]);
  expect(await partnerRetiredOn(A.ctx, { establishmentId: est, servicePartner: "Ancienne Fictive" })).toBe(
    todayParis(),
  );
});

it("remise à l'annuaire, elle retrouve sa place", async () => {
  await restoreContact(A.ctx, old);
  expect(await sheet()).toBeNull();
  expect((await call()).map((c) => c.why)).toEqual(["Dépanneur de l'équipement"]);
  await archiveContact(A.ctx, second);
  expect((await call()).map((c) => c.name)).toEqual(["Froid Fictif SARL"]);
});
