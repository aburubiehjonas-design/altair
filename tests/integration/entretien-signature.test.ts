import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  cancelReview,
  fileSignedReview,
  getReview,
  saveReviewSheet,
  signReviewSheet,
  startReviewNow,
} from "@/lib/services/team/team-development";
import { listEmployeeFilesDetailed, readEmployeeFile } from "@/lib/services/team/employee-fichiers";
import { reviewReportPdf } from "@/lib/team/review-pdf";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° C12-065 : la signature d'un entretien n'avait aucun essai. Données fictives.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let emp: string;

const fiche = {
  competences: "Service en salle",
  career: "Deux ans au restaurant",
  trainingWishes: "Anglais",
  evolutionWishes: "Chef de rang",
  checks: { cpf: true },
};
// Image PNG transparente d'un point : le tracé n'est pas l'objet de l'essai.
const trait = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const traces = { employee: trait, reviewer: trait };
const signer = (id: string, pdf: typeof reviewReportPdf = reviewReportPdf) =>
  signReviewSheet(A.ctx, id, fiche, traces, pdf);
const dossier = () =>
  db
    .select({ id: schema.employeeFiles.id })
    .from(schema.employeeFiles)
    .where(and(eq(schema.employeeFiles.employeeId, emp), eq(schema.employeeFiles.category, "entretien")));
const journal = (id: string, action: string) =>
  db
    .select({ id: schema.auditLog.id })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, action)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Entretiens fictifs");
  B = await makeTenant("Voisin fictif");
  const co = await createCompany(A.ctx, { legalName: "Entretiens fictifs SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  emp = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      contract: {
        kind: "cdi",
        startDate: "2024-01-08",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("fiche d'entretien signée à l'écran", () => {
  it("signée : réalisée, PDF dans le dossier, plus modifiable ni signable une seconde fois", async () => {
    const id = await startReviewNow(A.ctx, emp);
    await saveReviewSheet(A.ctx, id, { competences: "Brouillon" });
    await expect(signReviewSheet(A.ctx, id, { competences: "Seule" }, traces, reviewReportPdf)).rejects.toThrow(
      /À remplir avant de signer/,
    );
    await expect(signReviewSheet(A.ctx, id, fiche, { ...traces, employee: null }, reviewReportPdf)).rejects.toThrow(
      /Signature du salarié manquante/,
    );
    const avant = (await dossier()).length;
    const fileId = await signer(id);
    expect(await getReview(A.ctx, id)).toMatchObject({ status: "realise", fileId, competences: "Service en salle" });
    expect(await dossier()).toHaveLength(avant + 1);
    // C02-125 : le compte rendu suit le droit de l'entretien (team.manage), et sa lecture est tracée.
    const chef = { ...A.ctx, role: "chef" as const };
    expect(await listEmployeeFilesDetailed(chef, emp)).toMatchObject({ files: [], hiddenCount: avant + 1 });
    await expect(readEmployeeFile(chef, fileId)).rejects.toThrow(/introuvable/);
    expect((await readEmployeeFile(A.ctx, fileId)).data.length).toBeGreaterThan(0);
    expect(await db.select().from(schema.fileDownloads).where(eq(schema.fileDownloads.entityId, fileId))).toMatchObject(
      [{ sensitivity: "confidentiel" }],
    );
    await expect(signer(id)).rejects.toThrow(/est signée/);
    await expect(saveReviewSheet(A.ctx, id, fiche)).rejects.toThrow(/est signée/);
    await expect(cancelReview(A.ctx, id)).rejects.toThrow(/prévu/);
    expect(await dossier()).toHaveLength(avant + 1);
  });

  it("PDF impossible à fabriquer : rien n'est signé, la fiche se signe ensuite normalement", async () => {
    const id = await startReviewNow(A.ctx, emp);
    const avant = (await dossier()).length;
    await expect(signer(id, async () => Promise.reject(new Error("panne fictive")))).rejects.toThrow(/panne fictive/);
    expect(await getReview(A.ctx, id)).toMatchObject({ status: "prevu", employeeSignedAt: null, fileId: null });
    expect(await journal(id, "review.sign")).toHaveLength(0);
    const fileId = await signer(id);
    expect(await getReview(A.ctx, id)).toMatchObject({ status: "realise", fileId });
    expect(await dossier()).toHaveLength(avant + 1);
  });

  it("deux signatures au même instant : une seule fiche, un seul PDF", async () => {
    const id = await startReviewNow(A.ctx, emp);
    const avant = (await dossier()).length;
    const r = await Promise.allSettled([signer(id), signer(id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await dossier()).toHaveLength(avant + 1);
    expect(await journal(id, "review.sign")).toHaveLength(1);
  });

  it("fiche signée restée sans PDF : il se range après coup, une seule fois, jamais depuis un autre compte", async () => {
    const id = await startReviewNow(A.ctx, emp);
    await expect(fileSignedReview(A.ctx, id, reviewReportPdf)).rejects.toThrow(/pas encore signée/);
    await signer(id);
    // Fiches signées avant la correction : la panne laissait la signature sans son PDF.
    await db.update(schema.employeeReviews).set({ fileId: null }).where(eq(schema.employeeReviews.id, id));
    const avant = (await dossier()).length;
    await expect(fileSignedReview(B.ctx, id, reviewReportPdf)).rejects.toThrow(/introuvable/);
    const [a, b] = await Promise.all([
      fileSignedReview(A.ctx, id, reviewReportPdf),
      fileSignedReview(A.ctx, id, reviewReportPdf),
    ]);
    expect(a).toBe(b);
    expect((await getReview(A.ctx, id))!.fileId).toBe(a);
    expect(await dossier()).toHaveLength(avant + 1);
  });

  it("annulée au même instant : la fiche ne s'enregistre pas et le message dit pourquoi", async () => {
    const id = await startReviewNow(A.ctx, emp);
    for (const geste of [() => saveReviewSheet(A.ctx, id, fiche), () => signer(id)]) {
      await db.update(schema.employeeReviews).set({ status: "prevu" }).where(eq(schema.employeeReviews.id, id));
      let suite: Promise<PromiseSettledResult<unknown>[]> | null = null;
      await db.transaction(async (tx) => {
        await tx.update(schema.employeeReviews).set({ status: "annule" }).where(eq(schema.employeeReviews.id, id));
        suite = Promise.allSettled([geste()]);
        await new Promise((r) => setTimeout(r, 300));
      });
      const [r] = await suite!;
      expect(r!.status).toBe("rejected");
      expect(String((r as PromiseRejectedResult).reason.message)).toMatch(/a été annulé/);
    }
    expect(await getReview(A.ctx, id)).toMatchObject({ status: "annule", competences: null, employeeSignedAt: null });
  });
});
