/** Audit 360°, chantier 06, tours 120 à 122 : pièces du dossier de contrôle et document unique modifié à deux. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { addAccident } from "@/lib/services/administratif/administratif-registre-accidents";
import { completeDuerpAction, saveDuerpRisk, saveDuerpUnit } from "@/lib/services/compliance/compliance-duerp-saisie";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { createEmployee } from "@/lib/services/team/team";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = todayParis();
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, unitId: string;
const piece = async (code: string, ctx = A.ctx) => (await adminBoard(ctx, est, { only: [code] })).pieces[0]!;
const risk = { hazard: "chute", situation: "Sol mouillé en plonge" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tours120");
  const co = await createCompany(A.ctx, { legalName: "Tours SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fictif" })).id;
  unitId = (await saveDuerpUnit(A.ctx, { establishmentId: est, name: "Plonge" })).id;
});
afterAll(async () => {
  await pool.end();
});

it("C06-290 : une échéance notée sans fichier ne retire pas le registre tenu dans ALTAIR du dossier", async () => {
  await addRegisterEntry(
    A.ctx,
    { establishmentId: est, kind: "controle", topic: "gaz", performedOn: T, result: "conforme" },
    T,
  );
  expect(await piece("secu")).toMatchObject({ state: "pret", source: "registre", available: true });
  await db.insert(schema.businessDocuments).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    category: "autre",
    title: "Registre papier",
    checklistCode: "registre_securite",
    createdBy: A.ctx.userId,
  });
  expect(await piece("secu")).toMatchObject({ state: "pret", source: "registre", available: true });
});

it("C06-291 : la pièce « Document unique » dit ce que sa page demande, évaluation à finir puis accident", async () => {
  const r = await saveDuerpRisk(A.ctx, { unitId, ...risk });
  await publishDuerp(A.ctx, est, { note: "Création", authorName: "Test" });
  expect(await piece("duerp")).toMatchObject({
    state: "verifier",
    available: true,
    detail: expect.stringMatching(/1 risque à évaluer$/),
  });
  await saveDuerpRisk(A.ctx, { unitId, id: r.id, ...risk, gravity: "2", probability: "2" });
  await publishDuerp(A.ctx, est, { note: "Évaluation", authorName: "Test" });
  expect((await piece("duerp")).state).toBe("pret");
  const { id: employeeId } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "cuisine",
    firstName: "Noa",
    birthName: "Fictif",
  });
  // Noté le jour même, mais après la publication.
  await addAccident(
    A.ctx,
    {
      establishmentId: est,
      employeeId,
      occurredOn: T,
      occurredTime: "00:00",
      place: "Plonge",
      circumstances: "Glissade",
      injury: "Contusion",
    },
    T,
  );
  expect(await piece("duerp")).toMatchObject({ state: "verifier", detail: expect.stringMatching(/^Accident du /) });
  // Sans la gestion de la conformité, la date d'un accident ne se lit pas.
  const reader = { ...A.ctx, role: "viewer" as const };
  expect((await piece("duerp", reader)).detail).not.toContain("Accident");
});

it("C06-292 : une action terminée pendant un enregistrement ne l'efface pas", async () => {
  const action = "Poser un tapis";
  const r = await saveDuerpRisk(A.ctx, {
    unitId,
    ...risk,
    situation: "Bacs lourds",
    plannedAction: action,
    actionStatus: "a_faire",
  });
  const R = schema.duerpRisks;
  let done: Promise<void>;
  await db.transaction(async (tx) => {
    await tx.select().from(R).where(eq(R.id, r.id)).for("no key update");
    done = completeDuerpAction(A.ctx, r.id);
    await new Promise((ok) => setTimeout(ok, 300));
    await tx.update(R).set({ existingMeasures: "Gants fournis" }).where(eq(R.id, r.id));
  });
  await done!;
  const [row] = await db.select().from(R).where(eq(R.id, r.id));
  expect(row).toMatchObject({ actionStatus: "faite", existingMeasures: `Gants fournis. ${action}` });
});
