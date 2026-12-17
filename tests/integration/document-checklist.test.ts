import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { DocError } from "@/lib/services/finance/business-docs";
import { complianceOverview } from "@/lib/services/compliance/compliance";
import { checklistBoard, checklistSummary, depositChecklistFile } from "@/lib/services/compliance/document-checklist";
import { sosFile } from "@/lib/services/compliance/compliance-sos";
import { makeTenant, resetTestDatabase } from "./helpers";

const T = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const fr = (iso: string) => iso.split("-").reverse().join("/");
const plusDays = (n: number) => new Date(Date.parse(`${T}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
async function pdf(lines: string[]) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage();
  lines.forEach((t, i) => p.drawText(t, { x: 40, y: 780 - i * 20, font: f, size: 11 }));
  return d.save();
}

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let paris: string, lyon: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Pieces");
  B = await makeTenant("PiecesVoisin");
  const co = await createCompany(A.ctx, { legalName: "Pièces SAS" });
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Paris" })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Lyon" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("pièces de l'établissement (v0.155)", () => {
  it("liste prête : tout « à fournir », pièces produites par ALTAIR renvoyées vers leur module", async () => {
    const b = await checklistBoard(A.ctx, paris, T);
    const slots = b.groups.flatMap((g) => g.slots);
    expect(slots.filter((s) => !s.slot.generated).every((s) => s.state === "a_fournir")).toBe(true);
    expect(slots.find((s) => s.slot.code === "duerp")!.state).toBe("genere");
    expect(b.counts.fourni).toBe(0);
  });

  it("dépôt d'un PDF : rangé dans sa catégorie, échéance lue, justificatif de la conformité", async () => {
    const exp = plusDays(200);
    const r = await depositChecklistFile(
      A.ctx,
      {
        establishmentId: paris,
        slot: "extincteurs",
        fileName: "rapport.pdf",
        bytes: await pdf([
          "Vérification des extincteurs",
          `Date de la vérification : ${fr(plusDays(-30))}`,
          `Prochaine vérification avant le ${fr(exp)}`,
        ]),
      },
      T,
    );
    expect(r).toMatchObject({
      expiresOn: exp,
      issuedOn: plusDays(-30),
      dateSource: "document",
      linked: "SEC-VERIFICATIONS",
      renewed: false,
    });
    const [d] = await db.select().from(schema.businessDocuments).where(eq(schema.businessDocuments.id, r.id));
    expect(d).toMatchObject({
      category: "controle",
      title: "Vérification des extincteurs",
      checklistCode: "extincteurs",
      establishmentId: paris,
    });
    expect(d!.notes).toMatch(/lue automatiquement.*à vérifier/);
    const [o] = await complianceOverview(A.ctx, [paris], T);
    const row = [...o!.activated, ...o!.pending].find((x) => x.obligation.code === "SEC-VERIFICATIONS")!;
    expect(row.item).toMatchObject({ status: "verifie", documentId: r.id });
    const b = await checklistBoard(A.ctx, paris, T);
    expect(b.groups.flatMap((g) => g.slots).find((s) => s.slot.code === "extincteurs")!.state).toBe("fourni");
    expect((await sosFile(A.ctx, paris, "commission_securite", T)).documents.map((x) => x.id)).toContain(r.id);
  });

  it("nouveau dépôt : nouvelle version, ou renouvellement si l'échéance est plus lointaine (rien n'est effacé)", async () => {
    const photo = await depositChecklistFile(
      A.ctx,
      { establishmentId: paris, slot: "extincteurs", fileName: "photo.png", bytes: PNG },
      T,
    );
    expect(photo).toMatchObject({ renewed: false, readable: false, dateSource: "aucune", expiresOn: plusDays(200) });
    expect(
      await db
        .select()
        .from(schema.businessDocumentVersions)
        .where(eq(schema.businessDocumentVersions.documentId, photo.id)),
    ).toHaveLength(1);
    const later = plusDays(500);
    const renewed = await depositChecklistFile(
      A.ctx,
      { establishmentId: paris, slot: "extincteurs", fileName: "r2.png", bytes: PNG, expiresOn: later },
      T,
    );
    expect(renewed).toMatchObject({
      renewed: true,
      expiresOn: later,
      dateSource: "saisie",
      linked: "SEC-VERIFICATIONS",
    });
    const all = await db
      .select()
      .from(schema.businessDocuments)
      .where(
        and(
          eq(schema.businessDocuments.establishmentId, paris),
          eq(schema.businessDocuments.checklistCode, "extincteurs"),
        ),
      );
    expect(all).toHaveLength(2);
    expect(all.filter((x) => !x.archivedAt).map((x) => x.id)).toEqual([renewed.id]);
    const [o] = await complianceOverview(A.ctx, [paris], T);
    expect(
      [...o!.activated, ...o!.pending].find((x) => x.obligation.code === "SEC-VERIFICATIONS")!.item!.documentId,
    ).toBe(renewed.id);
  });

  it("échu au jour : signalé ; résumé pour la page Conformité", async () => {
    await depositChecklistFile(
      A.ctx,
      { establishmentId: paris, slot: "hotte", fileName: "hotte.png", bytes: PNG, expiresOn: plusDays(-3) },
      T,
    );
    await depositChecklistFile(A.ctx, { establishmentId: paris, slot: "kbis", fileName: "kbis.png", bytes: PNG }, T);
    const sum = await checklistSummary(A.ctx, [paris, lyon], T);
    expect(sum.get(paris)).toMatchObject({ fourni: 2, echu: 1 });
    expect(sum.get(lyon)).toMatchObject({ fourni: 0, echu: 0 });
  });

  it("droits : lecture seule, autre organisation, ligne produite par ALTAIR, catégorie à accès restreint, sans conformité", async () => {
    await expect(
      depositChecklistFile(
        { ...A.ctx, role: "viewer" },
        { establishmentId: paris, slot: "kbis", fileName: "a.png", bytes: PNG },
        T,
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      depositChecklistFile(B.ctx, { establishmentId: paris, slot: "kbis", fileName: "a.png", bytes: PNG }, T),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(checklistBoard(B.ctx, paris, T)).rejects.toThrow(PermissionDeniedError);
    await expect(
      depositChecklistFile(A.ctx, { establishmentId: paris, slot: "duerp", fileName: "a.png", bytes: PNG }, T),
    ).rejects.toThrow(DocError);
    await expect(
      depositChecklistFile(A.ctx, { establishmentId: paris, slot: "inconnue", fileName: "a.png", bytes: PNG }, T),
    ).rejects.toThrow(DocError);
    const manager = { ...A.ctx, role: "manager" as const };
    await expect(
      depositChecklistFile(manager, { establishmentId: paris, slot: "cfe", fileName: "cfe.png", bytes: PNG }, T),
    ).rejects.toThrow(/accès restreint/);
    const board = await checklistBoard(manager, paris, T);
    expect(board.groups.flatMap((g) => g.slots).find((s) => s.slot.code === "cfe")!.readable).toBe(false);
    // Chef de cuisine sans droit Conformité mais avec documents.manage ? Sinon : dépôt sans justificatif (rôle comptable).
    const accountant = { ...A.ctx, role: "accountant" as const };
    const canDocs = (await import("@/lib/auth/permissions")).hasPermission(accountant, "documents.manage");
    if (canDocs) {
      const r = await depositChecklistFile(
        accountant,
        { establishmentId: lyon, slot: "terrasse", fileName: "t.png", bytes: PNG },
        T,
      );
      expect(r.linked).toBeNull();
    }
  });
});
