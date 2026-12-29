/** Audit 360°, chantier 06, tours 193 à 195 : restaurant déménagé, équipement remis en service. Données fictives. */
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment, updateEstablishment } from "@/lib/services/account/structure";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { safetyRegister } from "@/lib/services/administratif/administratif-registre";
import { accidentsPdf, safetyRegisterPdf } from "@/lib/services/administratif/administratif-registre-pdf";
import { safetyPoints } from "@/lib/services/administratif/administratif-securite";
import { duerpReview, getDuerp } from "@/lib/services/compliance/compliance-duerp";
import { saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { movedSince } from "@/lib/services/compliance/demenagement";
import { planEquipmentVisit, plannedVisits } from "@/lib/services/compliance/maintenance-passages";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { addStarterEquipment, listEquipment, setEquipmentArchived } from "@/lib/services/haccp/haccp-materiel";
import { todayParis } from "@/lib/web/scope";
import { updateEmployer } from "@/lib/services/team/hr-employeur";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));
const T = todayParis();
const day = (n: number) => todayParis(new Date(Date.now() + n * 86_400_000));
const fr = (d: string) => d.split("-").reverse().join("/");
let A: Awaited<ReturnType<typeof makeTenant>>, est: string;
const LILAS = { addressLine: "12 rue des Lilas", postalCode: "75011", city: "Paris" };
const ZOLA = { addressLine: "3 avenue Zola", postalCode: "75015", city: "Paris" };
const move = (to: typeof LILAS) =>
  updateEstablishment(A.ctx, est, { name: "Bistrot Fictif", kind: "restaurant", ...to } as never);
const points = async () =>
  (await safetyPoints(A.ctx, est, { rh: true, today: T })).filter((p) => p.key === "duerp-demenagement");
const review = async () => (await duerpReview(A.ctx, await getDuerp(A.ctx, est))).moved;
const publish = (note: string) => publishDuerp(A.ctx, est, { note, authorName: "Lou Fictif" });

const extractPdfText = (bytes: Uint8Array) =>
  [
    ...Buffer.from(bytes)
      .toString("latin1")
      .matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g),
  ]
    .flatMap((m) => {
      try {
        const body = inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
        return [...body.matchAll(/<([0-9A-Fa-f]+)> Tj/g)].map((h) => Buffer.from(h[1]!, "hex").toString("latin1"));
      } catch {
        return [];
      }
    })
    .join(" ");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Déménager");
  const co = await createCompany(A.ctx, { legalName: "Déménager SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif", ...LILAS } as never)).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-392 : le document unique est à relire après un déménagement, pas après une correction", async () => {
  const unit = await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Cuisine" });
  await saveDuerpRisk(A.ctx, {
    unitId: unit.id,
    hazard: "chute",
    situation: "Sol mouillé",
    gravity: 2,
    probability: 2,
  });
  await publish("Création");
  await move({ ...LILAS, addressLine: "12 bis rue des Lilas" });
  expect([await points(), await review()]).toEqual([[], null]);

  await move(ZOLA);
  expect((await points())[0]).toMatchObject({
    label: "Document unique (DUERP) à relire après un déménagement",
    detail: `adresse changée le ${fr(T)}, dernière version du ${fr(T)}`,
    href: `/rh/duerp?e=${est}`,
  });
  expect(await review()).toBe(T);
  const piece = async () => (await adminBoard(A.ctx, est, { only: ["duerp"] })).pieces[0]!;
  expect(await piece()).toMatchObject({ state: "verifier", detail: expect.stringContaining("déménagement") });

  // Revenu à la même adresse : rien à revoir. Puis reparti : une nouvelle version suffit, même sans changement.
  await move({ ...LILAS, addressLine: "12 bis rue des Lilas" });
  expect(await points()).toEqual([]);
  await move(ZOLA);
  expect(await points()).toHaveLength(1);
  await publish("Relu après le déménagement");
  expect([await points(), await review()]).toEqual([[], null]);
  expect((await piece()).state).toBe("pret");
});

it("C06-393, C06-394 : contrôles de l'ancienne adresse nommés jusqu'aux nouveaux, adresse dans les registres", async () => {
  const add = (topic: string, performedOn: string) =>
    addRegisterEntry(A.ctx, { establishmentId: est, kind: "controle", topic, performedOn, result: "conforme" }, T);
  await add("electricite", day(-90));
  await add("gaz", day(-90));
  await add("trousse_secours", day(-90));
  const moved = async (today = T) => (await safetyRegister(A.ctx, est, today)).moved;
  expect(await moved()).toMatchObject({
    on: T,
    controls: ["Vérification des installations électriques", "Vérification des installations de gaz"],
  });
  await add("electricite", day(-3));
  expect((await moved())!.controls).toEqual(["Vérification des installations de gaz"]);
  expect(await moved(day(400))).toBeNull();

  const register = extractPdfText(await safetyRegisterPdf(A.ctx, est, T));
  expect(register).toContain("3 avenue Zola, 75015 Paris");
  expect(register).toContain(`Adresse changée le ${fr(T)}`);
  expect(extractPdfText(await accidentsPdf(A.ctx, est, T))).toContain("3 avenue Zola, 75015 Paris");
});

it("adresse changée depuis les mentions employeur : même rappel", async () => {
  await updateEmployer(A.ctx, est, {
    representativeName: "Alex Fictif",
    representativeTitle: "Gérance",
    addressLine: "40 quai des Brumes",
    postalCode: "76600",
    city: "Le Havre",
  });
  expect(await points()).toHaveLength(1);
});

it("jamais le journal d'une autre organisation", async () => {
  const B = await makeTenant("Voisins");
  expect(await movedSince(B.ctx.organizationId, est, null, db)).toBeNull();
});

it("C06-395 : équipement retiré puis remis en service, l'ancien rendez-vous ne revient pas", async () => {
  await addStarterEquipment(A.ctx, est, [{ kind: "refrigerateur", name: "Frigo Fictif", location: "Cuisine" }]);
  const id = (await listEquipment(A.ctx, [est]))[0]!.id;
  const planned = async () => (await plannedVisits(A.ctx.organizationId, "equipment", [id])).get(id) ?? null;
  await planEquipmentVisit(A.ctx, id, day(5));
  expect(await planned()).toBe(day(5));
  await setEquipmentArchived(A.ctx, id, true);
  await setEquipmentArchived(A.ctx, id, false);
  expect(await planned()).toBeNull();
  await planEquipmentVisit(A.ctx, id, day(5));
  expect(await planned()).toBe(day(5));
});
