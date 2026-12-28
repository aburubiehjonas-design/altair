/** Audit 360°, chantier 06, tours 70 et 71 : secouristes sur l'affiche, salariés partis. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  addSafetyTraining,
  currentFirstAiders,
  safetyTrainings,
  trainingsDue,
} from "@/lib/services/administratif/administratif-formations";
import { handoversDue, workGear } from "@/lib/services/administratif/administratif-remises";
import { listPostings, markPostingsPosted, savePosting } from "@/lib/services/compliance/compliance-postings";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { reportIssue } from "@/lib/services/compliance/maintenance-signalements";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = "2026-12-23";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, sacha: string, noa: string;
const C = schema.employeeContracts;
const poster = async (today = T) =>
  (await listPostings(A.ctx, est, undefined, {}, today)).postings.find((p) => p.model.code === "secours")!;
const contract = (employeeId: string, startDate: string, endDate: string | null) =>
  db.insert(C).values({
    organizationId: A.ctx.organizationId,
    employeeId,
    kind: endDate ? "cdd" : "cdi",
    startDate,
    endDate,
    position: "Cuisine",
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partis");
  const co = await createCompany(A.ctx, { legalName: "Partis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  const person = async (firstName: string) =>
    (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName,
        birthName: "Fictif",
        lastName: "Fictif",
      })
    ).id;
  sacha = await person("Sacha");
  noa = await person("Noa");
  const sst = (employeeId: string, doneOn: string) =>
    addSafetyTraining(A.ctx, { establishmentId: est, employeeId, category: "sst", doneOn }, T);
  await sst(sacha, "2025-01-10");
  await sst(noa, "2026-06-01");
});
afterAll(async () => {
  await pool.end();
});

describe("affiche des numéros d'urgence (C06-201)", () => {
  it("les secouristes à jour s'écrivent seuls ; une formation finie rend l'affiche à réimprimer", async () => {
    expect((await poster()).values.sst).toBe("Noa Fictif, Sacha Fictif");
    await markPostingsPosted(A.ctx, est, "secours", T);
    // Sacha : formation valable jusqu'au 10/01/2027.
    expect((await poster("2027-01-10")).outdated).toBe(false);
    expect(await poster("2027-01-11")).toMatchObject({ outdated: true, values: { sst: "Noa Fictif" } });
  });
  it("un texte écrit à la main reste", async () => {
    await savePosting(A.ctx, { establishmentId: est, code: "secours", values: { sst: "Voir la direction" } });
    expect((await poster()).values.sst).toBe("Voir la direction");
    await savePosting(A.ctx, { establishmentId: est, code: "secours", values: {} });
  });
});

describe("salarié parti, fiche encore active (C06-202)", () => {
  it("ni affiché, ni compté, ni rappelé ; un nouveau contrat le ramène", async () => {
    const gear = { establishmentId: est, kind: "epi" as const, topic: "chaussures", title: "Chaussures de sécurité" };
    await addRegisterEntry(
      A.ctx,
      { ...gear, employeeId: sacha, performedOn: "2026-01-05", nextDueOn: "2027-01-05" },
      T,
    );
    const due = async () => [
      (await trainingsDue(A.ctx.organizationId, est, T, db)).length,
      (await handoversDue(A.ctx.organizationId, est, T, db)).gear.length,
    ];
    expect(await due()).toEqual([1, 1]);
    await contract(sacha, "2026-01-01", "2026-12-20");
    await contract(noa, "2026-01-01", null);
    expect(await due()).toEqual([0, 0]);
    expect(await currentFirstAiders(A.ctx.organizationId, est, T, db)).toEqual(["Noa Fictif"]);
    const rows = await safetyTrainings(A.ctx, est, T);
    expect(rows.map((r) => [r.employeeName, r.leftOn, r.state])).toEqual([
      ["Noa Fictif", null, "ok"],
      ["Sacha Fictif", "2026-12-20", "none"],
    ]);
    expect((await workGear(A.ctx, est, T))[0]!.leftOn).toBe("2026-12-20");
    // Saisonnier repris : un contrat à venir suffit.
    await contract(sacha, "2027-01-04", null);
    expect(await due()).toEqual([1, 1]);
  });
});

describe("fiche de panne (C06-200)", () => {
  it("rend ce que le dépanneur demande", async () => {
    const { id } = await saveEquipment(A.ctx, null, {
      establishmentId: est,
      name: "Frigo bar",
      kind: "refrigerateur",
      tempMin: "0",
      tempMax: "4",
    });
    await db.update(schema.equipment).set({ brand: "Marque Fictive" }).where(eq(schema.equipment.id, id));
    await db
      .update(schema.establishments)
      .set({ addressLine: "1 rue Fictive", postalCode: "75000", city: null })
      .where(eq(schema.establishments.id, est));
    const issue = await reportIssue(A.ctx, { equipmentId: id, title: "Ne refroidit plus", severity: "genant" }, null);
    expect(await getIssue(A.ctx, issue.id)).toMatchObject({
      brand: "Marque Fictive",
      model: null,
      establishmentName: "Bistrot Fictif",
      address: "1 rue Fictive, 75000",
    });
  });
});
