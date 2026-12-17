import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import {
  discardAiAction,
  getAiAction,
  listAiActions,
  markActionDone,
  prepareNegotiation,
  validateNegotiation,
  type NegotiationPayload,
} from "@/lib/services/steering/ai-actions";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let saumon: string, beurre: string;
const TODAY = "2026-11-28";
const line = (label: string, price: string) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Actions");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Actions SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Marée", contactName: "Paul", email: "paul@maree.example" })).id;
  saumon = (await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S1",
    invoiceDate: "2026-11-01",
    lines: [line("Saumon", "20.00"), line("Beurre", "8.00")],
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S2",
    invoiceDate: "2026-11-20",
    lines: [line("Saumon", "26.00")],
  }); // +30 %
});
afterAll(async () => {
  await pool.end();
});

describe("Actions préparées (niveau 2)", () => {
  it("prépare un e-mail de négociation chiffré, sans doublon tant qu'il attend", async () => {
    const r = await prepareNegotiation(A.ctx, { itemId: saumon, reason: "hausse" }, TODAY);
    expect(r.created).toBe(true);
    const a = await getAiAction(A.ctx, r.id);
    const p = a.payload as unknown as NegotiationPayload;
    expect(a).toMatchObject({
      kind: "negotiation_email",
      status: "pending",
      title: "Négocier la hausse : Saumon (Marée)",
    });
    expect(p).toMatchObject({
      to: "paul@maree.example",
      supplierName: "Marée",
      subject: "Saumon : évolution de votre tarif",
    });
    expect(p.text).toContain("Bonjour Paul,");
    expect(p.text).toContain(
      "est passé de 20,00 € HT / kg (01/11/2026) à 26,00 € HT / kg (20/11/2026), soit une hausse de 30 %.",
    );
    expect(p.text).toContain("Actions"); // signature : nom de la personne et de l'organisation
    expect(await prepareNegotiation(A.ctx, { itemId: saumon, reason: "hausse" }, TODAY)).toEqual({
      id: r.id,
      created: false,
    });
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "ai.action_prepare"), eq(schema.auditLog.entityId, r.id)));
    expect(audit).toBeDefined();
  });

  it("refuse ce qui ne repose sur aucun chiffre : pas de hausse, pas d'offre", async () => {
    await expect(prepareNegotiation(A.ctx, { itemId: beurre, reason: "hausse" }, TODAY)).rejects.toThrow(
      /Aucune hausse/,
    );
    await expect(prepareNegotiation(A.ctx, { itemId: beurre, reason: "offre" }, TODAY)).rejects.toThrow(/Aucune offre/);
  });

  it("validation : file Gmail obligatoire, texte corrigé gardé, une seule décision", async () => {
    const [a] = await listAiActions(A.ctx, { status: "pending" });
    const input = {
      to: "paul@maree.example",
      subject: "Saumon : votre tarif",
      text: "Bonjour Paul, pouvez-vous revoir ce tarif ? Merci.",
    };
    await expect(validateNegotiation(A.ctx, a!.id, input)).rejects.toThrow(/Aucune boîte Gmail/);
    expect((await getAiAction(A.ctx, a!.id)).status).toBe("pending");
    await db.insert(schema.integrationConnections).values({
      organizationId: A.ctx.organizationId,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "bistrot@example.com", senderName: "Le Bistrot", appUrl: "http://localhost:3000" },
    });
    await expect(validateNegotiation({ ...A.ctx, role: "viewer" }, a!.id, input)).rejects.toThrow(
      PermissionDeniedError,
    );
    await validateNegotiation(A.ctx, a!.id, input);
    const done = await getAiAction(A.ctx, a!.id);
    expect(done).toMatchObject({ status: "sent", decidedBy: A.ctx.userId });
    expect((done.payload as unknown as NegotiationPayload).text).toBe(input.text);
    const out = await db
      .select()
      .from(schema.emailOutbox)
      .where(eq(schema.emailOutbox.organizationId, A.ctx.organizationId));
    expect(out).toEqual([
      expect.objectContaining({
        kind: "negociation_fournisseur",
        toEmail: "paul@maree.example",
        subject: "Saumon : votre tarif",
      }),
    ]);
    await expect(validateNegotiation(A.ctx, a!.id, input)).rejects.toThrow(/déjà été traitée/);
  });

  it("envoyé hors ALTAIR, écarter avec motif, droits et isolation", async () => {
    const r = await prepareNegotiation(A.ctx, { itemId: saumon, reason: "hausse" }, TODAY);
    expect(r.created).toBe(true); // la précédente a été traitée : une nouvelle peut être préparée
    await markActionDone({ ...A.ctx, role: "manager" }, r.id);
    expect((await getAiAction(A.ctx, r.id)).status).toBe("done_manual");
    const r2 = await prepareNegotiation(A.ctx, { itemId: saumon, reason: "hausse" }, TODAY);
    await expect(discardAiAction(A.ctx, r2.id, { reason: "" })).rejects.toThrow(/pourquoi/);
    await discardAiAction(A.ctx, r2.id, { reason: "Déjà négocié par téléphone" });
    expect(await getAiAction(A.ctx, r2.id)).toMatchObject({
      status: "discarded",
      discardReason: "Déjà négocié par téléphone",
    });
    await expect(
      prepareNegotiation({ ...A.ctx, role: "viewer" }, { itemId: saumon, reason: "hausse" }, TODAY),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      prepareNegotiation({ ...A.ctx, role: "chef" }, { itemId: saumon, reason: "hausse" }, TODAY),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(getAiAction(B.ctx, r2.id)).rejects.toThrow(/introuvable/);
    await expect(prepareNegotiation(B.ctx, { itemId: saumon, reason: "hausse" }, TODAY)).rejects.toThrow(/introuvable/);
    expect(await listAiActions(B.ctx)).toEqual([]);
    expect((await listAiActions(A.ctx)).map((x) => x.status).sort()).toEqual(["discarded", "done_manual", "sent"]);
  });
});
