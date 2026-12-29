/** Audit 360°, chantier 08, tour 38 : une tâche faite disparaît de l'accueil. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, db, pool } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { adminBoard } from "@/lib/services/administratif/administratif-board";
import { depositPiece } from "@/lib/services/administratif/administratif-documents";
import { addDocument, setDocumentArchived } from "@/lib/services/finance/business-docs";
import { dueDocuments } from "@/lib/services/finance/business-docs-lecture";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { noteSickReturn, sickReturnsTold } from "@/lib/services/team/sick-return";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>, est: string, sam: string;
const today = todayParis();
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
const pdf = (tag: string) => ({
  fileName: `${tag}.pdf`,
  bytes: new TextEncoder().encode(`%PDF-1.4\n% ${tag}\n%%EOF`),
});
const deposit = (piece: string, tag: string, expiresOn: string, more: object = {}) =>
  depositPiece(A.ctx, { establishmentId: est, piece, expiresOn, ...more }, pdf(tag));
const dueIds = async () => (await dueDocuments(A.ctx, [est], today)).map((d) => d.id);
const sick = (date: string) =>
  db.insert(schema.planningAbsences).values({
    organizationId: A.ctx.organizationId,
    employeeId: sam,
    date,
    kind: "maladie",
    part: "journee",
    createdBy: A.ctx.userId,
  });
const toTell = async () => (await rhWatch(A.ctx, est, today)).items.some((i) => i.key === `retour-arret-${sam}`);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TacheFaite");
  B = await makeTenant("TacheVoisine");
  const co = await createCompany(A.ctx, { legalName: "Tâche faite SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Fait" })).id;
  sam = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Sam",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: addDays(today, -200),
        position: "Cuisinier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("retour d'arrêt : information donnée au salarié (C08-126)", () => {
  it("la tâche disparaît une fois notée, revient si la note est annulée, et pour un nouvel arrêt", async () => {
    await sick(addDays(today, -10));
    expect(await toTell()).toBe(true);
    await noteSickReturn(A.ctx, sam, true);
    expect(await toTell()).toBe(false);
    expect((await sickReturnsTold(A.ctx, [sam])).get(sam)).toEqual({ returnOn: addDays(today, -9), on: today });
    await noteSickReturn(A.ctx, sam, false);
    expect(await toTell()).toBe(true);
    await noteSickReturn(A.ctx, sam, true);
    await sick(addDays(today, -2));
    expect(await toTell()).toBe(true);
  });

  it("réservé à qui gère l'équipe, dans sa société", async () => {
    await expect(noteSickReturn(as("viewer"), sam, true)).rejects.toThrow(PermissionDeniedError);
    await expect(noteSickReturn(B.ctx, sam, true)).rejects.toThrow("Salarié introuvable");
    expect((await sickReturnsTold(B.ctx, [sam])).size).toBe(0);
    // La note dit qu'il y a eu un arrêt : cachée à qui ne voit pas le motif des absences (C13-158).
    expect((await sickReturnsTold(A.ctx, [sam])).size).toBe(1);
    expect((await sickReturnsTold(as("chef"), [sam])).size).toBe(0);
  });
});

describe("document renouvelé", () => {
  it("suite déposée à côté : l'accueil ne réclame plus l'ancien, comme la page Documents (C08-127)", async () => {
    const { id: old } = await deposit("ext", "ext-2025", addDays(today, -5));
    expect(await dueIds()).toEqual([old]);
    await deposit("ext", "ext-2026", addDays(today, 360), { mode: "ajouter" });
    expect(await dueIds()).toEqual([]);
  });

  it("document libre échu : le nouveau fichier prend sa place, l'ancien est gardé (C08-128)", async () => {
    const { id } = await deposit("autre", "hotte-2025", addDays(today, -5), { title: "Contrat fictif" });
    expect(await dueIds()).toEqual([id]);
    expect((await deposit(`doc:${id}`, "hotte-2026", addDays(today, 360))).id).toBe(id);
    expect(await dueIds()).toEqual([]);
    const { others } = await adminBoard(A.ctx, est);
    expect(others.map((o) => [o.label, o.docs[0]!.fileName])).toEqual([["Contrat fictif", "hotte-2026.pdf"]]);
    const versions = await db.select().from(schema.businessDocumentVersions);
    expect(versions.filter((v) => v.documentId === id).map((v) => v.fileName)).toEqual(["hotte-2025.pdf"]);
    await setDocumentArchived(A.ctx, id, true);
    await expect(deposit(`doc:${id}`, "trop-tard", addDays(today, 360))).rejects.toThrow("n'est plus là");
    await expect(depositPiece(B.ctx, { establishmentId: est, piece: `doc:${id}` }, pdf("voisin"))).rejects.toThrow();
  });

  it("échéance passée sans fichier : dite « Expiré » sur la page aussi (C08-129)", async () => {
    await addDocument(
      A.ctx,
      {
        establishmentId: est,
        category: "autre",
        title: "Entretien fictif",
        sensitivity: "normal",
        expiresOn: addDays(today, -3),
      },
      null,
    );
    const piece = (await adminBoard(A.ctx, est)).others.find((o) => o.label === "Entretien fictif")!;
    expect(piece).toMatchObject({ state: "manquant", badge: "Expiré", days: -3 });
  });
});
