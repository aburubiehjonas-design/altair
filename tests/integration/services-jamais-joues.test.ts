import { and, eq, isNull } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { putChunk, startUpload } from "@/lib/fichiers/upload-staging";
import { TOOL_RUNNERS } from "@/lib/pdf-engine/tools";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { takeOverDevices } from "@/lib/services/account/tablets";
import { archivePlanItem, listPlanItems, savePlanItem } from "@/lib/services/finance/bank-tresorerie";
import {
  addThermometer,
  listRetiredThermometers,
  listThermometers,
  restoreThermometer,
  retireThermometer,
} from "@/lib/services/haccp/haccp-thermometers";
import { eraseStudioFiles, runStudioTool } from "@/lib/services/marketing/altair-pdf";
import { draftCampaignGooglePost } from "@/lib/services/marketing/google-posts";
import { removeItemPhoto, setItemPhoto, updateMedia, uploadMedia } from "@/lib/services/marketing/media";
import { draftCampaignSocialPost } from "@/lib/services/marketing/social";
import { createProduct } from "@/lib/services/purchasing/products";
import { addCoverage, deleteCoverage, listCoverages } from "@/lib/services/team/employee-file";
import { createEmployee } from "@/lib/services/team/team";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360°, chantier 13, tour 51 : les services d'écriture qu'aucun test n'appelait. Chacun est joué par un autre restaurant,
 * par un compte sans le droit, par un compte limité à un autre établissement, puis pour de vrai. Données fictives.
 */
type T = Awaited<ReturnType<typeof makeTenant>>;
let A: T, B: T;
let est: string, est2: string, emp: string;
const lecteur = (): AccessContext => ({ ...A.ctx, role: "viewer" });
const ailleurs = (): AccessContext => ({ ...A.ctx, establishmentIds: [est2] });
/** Refusé pour les trois intrus sans rien écrire, accepté pour le propriétaire, tracé une fois. */
async function essaie(
  action: string,
  geste: (ctx: AccessContext) => Promise<unknown>,
  intrus = [B.ctx, lecteur(), ailleurs()],
) {
  const lignes = async () =>
    (await db.select({ id: schema.auditLog.id }).from(schema.auditLog).where(eq(schema.auditLog.action, action)))
      .length;
  const avant = await lignes();
  for (const ctx of intrus) await expect(geste(ctx), `${action} ${ctx.role}`).rejects.toThrow();
  expect(await lignes(), action).toBe(avant);
  const r = await geste(A.ctx);
  expect(await lignes(), action).toBe(avant + 1);
  return r;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Jamais joués");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Essai SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot Test" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie Test" })).id;
  emp = (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Léa", birthName: "Fictive" }))
    .id;
});
afterAll(async () => {
  await pool.end();
});

describe("services d'écriture jamais joués", () => {
  it("flux de trésorerie archivé", async () => {
    await savePlanItem(A.ctx, null, {
      establishmentId: est,
      label: "Loyer fictif",
      category: "loyer",
      direction: "out",
      amount: "100",
      startDate: "2026-12-01",
      recurrence: "monthly",
    });
    const [p] = await listPlanItems(A.ctx, est);
    await essaie("cash_plan.archive", (ctx) => archivePlanItem(ctx, p!.id));
    expect(await listPlanItems(A.ctx, est)).toEqual([]);
  });

  it("thermomètre retiré", async () => {
    await addThermometer(A.ctx, { establishmentId: est, name: "Sonde fictive" });
    const H = schema.haccpThermometers;
    const [t] = await db.select().from(H);
    await essaie("thermometer.retire", (ctx) => retireThermometer(ctx, t!.id));
    expect(await db.select().from(H).where(isNull(H.archivedAt))).toEqual([]);
    // Tour 159 : retiré par erreur, il revient avec ses vérifications.
    expect((await listRetiredThermometers(A.ctx, est)).map((x) => x.name)).toEqual(["Sonde fictive"]);
    await essaie("thermometer.restore", (ctx) => restoreThermometer(ctx, t!.id));
    expect(await listRetiredThermometers(A.ctx, est)).toEqual([]);
    expect((await listThermometers(A.ctx, est)).map((x) => x.name)).toEqual(["Sonde fictive"]);
  });

  it("mutuelle effacée de la fiche", async () => {
    await addCoverage(A.ctx, emp, { kind: "adhesion", insurer: "Mutuelle fictive", startDate: "2026-01-01" });
    const [c] = await listCoverages(A.ctx, emp);
    await essaie("employee.coverage_delete", (ctx) => deleteCoverage(ctx, c!.id));
    expect(await listCoverages(A.ctx, emp)).toEqual([]);
  });

  it("photo renommée, photo de produit retirée", async () => {
    const { id } = await uploadMedia(A.ctx, { bytes: testPng(), title: "Plat", establishmentId: est });
    await essaie("media.update", (ctx) => updateMedia(ctx, id, { title: "Plat du jour", tags: "été" }));
    const item = (await createProduct(A.ctx, { name: "Tomate", unit: "kg", category: "food" })).id;
    await setItemPhoto(A.ctx, item, testPng());
    const M = schema.mediaAssets;
    const liees = () => db.select().from(M).where(eq(M.itemId, item));
    // Un voisin peut appeler avec cet identifiant : rien ne bouge chez A.
    await removeItemPhoto(B.ctx, item);
    expect(await liees()).toHaveLength(1);
    await essaie("product.photo_remove", (ctx) => removeItemPhoto(ctx, item), [lecteur()]);
    expect(await liees()).toEqual([]);
  });

  it("brouillons d'une campagne : jamais pour un établissement que la personne n'a pas", async () => {
    const { id: mediaId } = await uploadMedia(A.ctx, { bytes: testPng(120, 90), title: "Terrasse" });
    const scheduledAt = new Date(Date.now() + 86_400_000);
    const campaignId = crypto.randomUUID();
    await essaie("google_post.campaign_draft", (ctx) =>
      draftCampaignGooglePost(ctx, est, { summary: "Soirée fictive", scheduledAt, campaignId }),
    );
    await essaie("social.post_campaign_draft", (ctx) =>
      draftCampaignSocialPost(ctx, {
        establishmentId: est,
        mediaId,
        networks: ["instagram"],
        caption: "Soirée fictive",
        scheduledAt,
        campaignId,
      }),
    );
    expect((await db.select().from(schema.googlePosts)).map((p) => p.establishmentId)).toEqual([est]);
    expect((await db.select().from(schema.socialPosts)).map((p) => [p.establishmentId, p.status])).toEqual([
      [est, "a_valider"],
    ]);
  });

  it("AltairPDF : outil réservé au Marketing ; effacer ne touche que ses propres fichiers", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const pdf = await doc.save();
    const chef: AccessContext = { ...A.ctx, role: "staff" };
    await expect(runStudioTool(chef, "analyser", [{ name: "a.pdf", bytes: pdf }], {})).rejects.toThrow();
    await expect(eraseStudioFiles(chef)).rejects.toThrow();
    // Les outils PDF ne sont pas installés sur cette base d'essai (ils ont leur propre contrôle) : ici, l'accès et le journal.
    const outil = vi.spyOn(TOOL_RUNNERS, "analyser").mockResolvedValue({ outputs: [], notes: [], engines: [] });
    await runStudioTool(A.ctx, "analyser", [{ name: "nom-prive.pdf", bytes: pdf }], {});
    expect(outil).toHaveBeenCalledOnce();
    outil.mockRestore();
    const traces = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pdf_studio.run"));
    expect(traces).toHaveLength(1);
    expect(JSON.stringify(traces)).not.toContain("nom-prive");
    for (const t of [A, B]) {
      const qui = { organizationId: t.org.id, userId: t.ctx.userId };
      const u = await startUpload(qui, { size: pdf.length, fileName: "a.pdf" });
      await putChunk(qui, u.uploadId, 0, pdf);
    }
    expect((await eraseStudioFiles(A.ctx)).effaces).toBeGreaterThanOrEqual(1);
    expect((await eraseStudioFiles(A.ctx)).effaces).toBe(0);
    expect((await eraseStudioFiles(B.ctx)).effaces).toBe(1);
  });

  it("tablettes reprises : seulement celles de l'organisation, que la personne a le droit de gérer", async () => {
    const [u] = await db
      .insert(schema.users)
      .values({ email: "parti@test.local", displayName: "Parti", passwordHash: "x" })
      .returning();
    const D = schema.tabletDevices;
    const pose = async (organizationId: string, establishmentId: string, name: string, mode: "haccp" | "pointeuse") =>
      db.insert(D).values({
        organizationId,
        establishmentId,
        name,
        mode,
        createdBy: u!.id,
        tokenHash: crypto.randomUUID(),
        pairedAt: new Date(),
      });
    const coB = await createCompany(B.ctx, { legalName: "Voisin SAS" });
    const estB = (await createEstablishment(B.ctx, { companyId: coB.id, name: "Voisin" })).id;
    await pose(A.org.id, est, "Cuisine", "haccp");
    await pose(A.org.id, est2, "Bar", "haccp");
    await pose(B.org.id, estB, "Voisine", "haccp");
    expect(await db.transaction((tx) => takeOverDevices(ailleurs(), u!.id, tx))).toEqual(["Bar"]);
    expect(await db.transaction((tx) => takeOverDevices(lecteur(), u!.id, tx))).toEqual([]);
    expect(await db.transaction((tx) => takeOverDevices(A.ctx, u!.id, tx))).toEqual(["Cuisine"]);
    const reste = await db
      .select({ name: D.name })
      .from(D)
      .where(and(eq(D.createdBy, u!.id)));
    expect(reste).toEqual([{ name: "Voisine" }]);
  });
});
