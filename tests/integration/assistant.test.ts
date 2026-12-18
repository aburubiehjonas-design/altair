import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  ask,
  deleteConversation,
  getAiSettings,
  getConversation,
  listConversations,
  removeAiKey,
  runTool,
  saveAiSettings,
  toolsFor,
} from "@/lib/services/steering/assistant";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createInventory, saveInventoryCounts, validateInventory } from "@/lib/services/purchasing/stock";
import { createProduct, saveStockSettings } from "@/lib/services/purchasing/products";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { createEmployee } from "@/lib/services/team/team";
import { createShift, setAbsence } from "@/lib/services/team/planning";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-28";
const KEY = "sk-ant-test-0123456789abcdefghijklmnop";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Assistant");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("assistant", () => {
  it("réglages : clé vérifiée et chiffrée, droits", async () => {
    await expect(ask(A.ctx, { question: "Bonjour ?" }, TODAY)).rejects.toThrow(/non activé/);
    await expect(saveAiSettings(A.ctx, { apiKey: "pas-une-cle", monthlyCapUsd: "20" })).rejects.toThrow(/sk-ant-/);
    await expect(saveAiSettings({ ...A.ctx, role: "manager" }, { apiKey: KEY, monthlyCapUsd: "20" })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect(
      await saveAiSettings(A.ctx, { apiKey: "sk-ant-refuse-0123456789abcdefghijkl", monthlyCapUsd: "20" }),
    ).toMatchObject({ ok: false });
    expect(await saveAiSettings(A.ctx, { apiKey: KEY, monthlyCapUsd: "15,50" })).toEqual({ ok: true, error: null });
    const [c] = await db
      .select()
      .from(schema.integrationConnections)
      .where(eq(schema.integrationConnections.provider, "anthropic"));
    expect(c!.secretEnc).not.toContain("sk-ant");
    expect(await getAiSettings(A.ctx)).toMatchObject({
      hasKey: true,
      status: "connected",
      monthlyCapUsd: "15.50",
      spentUsd: "0.00",
    });
  });

  it("question : outil appelé avec les droits de la personne, réponse et coût enregistrés", async () => {
    const { conversationId } = await ask(A.ctx, { question: "Quelles alertes aujourd'hui ?" }, TODAY);
    const c = await getConversation(A.ctx, conversationId);
    expect(c.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(c.messages[1]!.content).toMatch(/^Réponse simulée d'après l'outil alertes/);
    expect(c.messages[1]!.tools).toEqual([{ name: "alertes", input: { etablissement: "tous" } }]);
    expect(c.messages[1]!.costUsd).toBe("0.015600");
    await ask(A.ctx, { conversationId, question: "Et demain ?" }, TODAY);
    expect((await getConversation(A.ctx, conversationId)).messages).toHaveLength(4);
    await expect(getConversation(B.ctx, conversationId)).rejects.toThrow(/introuvable/);
    await expect(getConversation({ ...A.ctx, userId: B.ctx.userId }, conversationId)).rejects.toThrow(/introuvable/);
    await expect(ask({ ...A.ctx, role: "chef" }, { question: "Mon food cost ?" }, TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    expect((await getAiSettings(A.ctx)).spentUsd).toBe("0.03");
    await deleteConversation(A.ctx, conversationId);
    expect(await listConversations(A.ctx)).toHaveLength(0);
    // Supprimer la conversation ne remet pas la dépense à zéro ; la suppression est journalisée.
    expect((await getAiSettings(A.ctx)).spentUsd).toBe("0.03");
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "ai.conversation_delete"));
    expect(audit).toMatchObject({ entityId: conversationId, userId: A.ctx.userId, after: { messages: 4 } });
  });

  it("outils : dates contrôlées, accès refusé hors périmètre", async () => {
    expect(
      (await runTool(A.ctx, "rapport_de_gestion", { du: "2026-11-01", au: "2026-12-31", etablissement: "tous" }, TODAY))
        .isError,
    ).toBe(true);
    const r = await runTool(
      A.ctx,
      "rapport_de_gestion",
      { du: "2026-11-01", au: "2026-11-28", etablissement: est },
      TODAY,
    );
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toMatchObject({ periode: "du 01/11/2026 au 28/11/2026" });
    expect((await runTool(B.ctx, "reservations_du_jour", { date: TODAY, etablissement: est }, TODAY)).isError).toBe(
      true,
    );
    expect(
      (
        await runTool(
          { ...A.ctx, role: "accountant" },
          "reservations_du_jour",
          { date: TODAY, etablissement: est },
          TODAY,
        )
      ).text,
    ).toMatch(/non autorisé/);
    expect((await runTool(A.ctx, "inconnu", {}, TODAY)).isError).toBe(true);
  });

  it("dépense du mois comptée à l'heure de Paris", async () => {
    const [conv] = await db
      .insert(schema.aiConversations)
      .values({ organizationId: B.ctx.organizationId, userId: B.ctx.userId, title: "Mois" })
      .returning();
    await db.insert(schema.aiMessages).values([
      // 31 janvier 23 h 30 à Paris : encore janvier.
      {
        organizationId: B.ctx.organizationId,
        conversationId: conv!.id,
        role: "assistant",
        content: "a",
        costUsd: "0.250000",
        createdAt: new Date("2030-01-31T22:30:00Z"),
      },
      // 1er février 00 h 30 à Paris : déjà février.
      {
        organizationId: B.ctx.organizationId,
        conversationId: conv!.id,
        role: "assistant",
        content: "b",
        costUsd: "0.500000",
        createdAt: new Date("2030-01-31T23:30:00Z"),
      },
    ]);
    expect((await getAiSettings(B.ctx, new Date("2030-01-31T23:45:00Z"))).spentUsd).toBe("0.50");
  });

  it("plafond mensuel et clé supprimée", async () => {
    await saveAiSettings(A.ctx, { apiKey: "", monthlyCapUsd: "1" });
    await db
      .update(schema.aiMessages)
      .set({ costUsd: "1.000000" })
      .where(eq(schema.aiMessages.organizationId, A.ctx.organizationId));
    await ask(A.ctx, { question: "Première ?" }, TODAY);
    await db
      .update(schema.aiMessages)
      .set({ costUsd: "1.000000" })
      .where(eq(schema.aiMessages.organizationId, A.ctx.organizationId));
    await expect(ask(A.ctx, { question: "Encore ?" }, TODAY)).rejects.toThrow(/Plafond mensuel/);
    await removeAiKey(A.ctx);
    await expect(ask(A.ctx, { question: "Encore ?" }, TODAY)).rejects.toThrow(/non activé/);
  });
});

describe("assistant : outils stocks, planning et achats (lecture seule)", () => {
  const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
  const run = async (ctx: AccessContext, name: string, input: Record<string, unknown>) =>
    runTool(ctx, name, input, TODAY);
  const data = async (name: string, input: Record<string, unknown>) => {
    const r = await run(A.ctx, name, input);
    expect(r.isError, r.text).toBe(false);
    return JSON.parse(r.text);
  };

  let sup: string, lait: string;
  beforeAll(async () => {
    sup = (await createSupplier(A.ctx, { name: "Crèmerie Fictive" })).id;
    lait = (
      await createProduct(A.ctx, {
        name: "Lait entier",
        unit: "L",
        category: "food",
        defaultSupplierId: sup,
        catalogPriceHt: "1,10",
      })
    ).id;
    const oeufs = (
      await createProduct(A.ctx, {
        name: "Œufs",
        unit: "pièce",
        category: "food",
        defaultSupplierId: sup,
        catalogPriceHt: "0,25",
      })
    ).id;
    await db
      .update(schema.purchaseItems)
      .set({ catalogPriceDate: "2026-10-01" })
      .where(eq(schema.purchaseItems.organizationId, A.ctx.organizationId)); // prix catalogue antérieur à l'inventaire
    const inv = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-01" })).id;
    await saveInventoryCounts(A.ctx, inv, [
      { itemId: lait, quantity: "4" },
      { itemId: oeufs, quantity: "30" },
    ]);
    await validateInventory(A.ctx, inv);
    await saveStockSettings(A.ctx, est, [
      { itemId: lait, minStock: "6", targetStock: "24" },
      { itemId: oeufs, minStock: "10" },
    ]);
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: sup,
      invoiceNumber: "F-100",
      invoiceDate: "2026-11-05",
      lines: [
        {
          label: "Beurre",
          category: "food",
          quantity: "2",
          unit: "kg",
          unitPriceHt: "8,05",
          vatRate: "5,5",
          trackPrice: false,
        },
        {
          label: "Cidre",
          category: "beverage",
          quantity: "6",
          unit: "bouteille",
          unitPriceHt: "3,10",
          vatRate: "20",
          trackPrice: false,
        },
      ],
    });
    const po = (await createOrder(A.ctx, { establishmentId: est, supplierId: sup, expectedDate: "2026-11-20" })).id;
    await saveOrderDraft(A.ctx, po, {
      expectedDate: "2026-11-20",
      lines: [{ itemId: lait, amount: "12", unitPriceHt: "1,10" }],
    });
    await sendOrder(A.ctx, po);
    const cook = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Cuisine",
        firstName: "Lina",
        birthName: "Exemple",
        email: "lina@exemple.test",
        phone: "0600000000",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Cuisinière",
          weeklyHours: "39",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-11-23",
      startTime: "09:00",
      endTime: "15:00",
      breakMinutes: "30",
    });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cook,
      date: "2026-11-24",
      startTime: "09:00",
      endTime: "14:00",
    });
    await setAbsence(A.ctx, { employeeId: cook, date: "2026-11-26", kind: "maladie" });
  });

  it("outils proposés selon le rôle (mêmes droits que les écrans)", () => {
    const names = (r: AccessContext["role"]) => toolsFor(r).map((t) => t.name);
    expect(names("owner")).toEqual([
      "rapport_de_gestion",
      "alertes",
      "reservations_du_jour",
      "devis",
      "stocks",
      "planning_semaine",
      "achats",
      "recommandations",
      "budget_du_mois",
      "carte",
    ]);
    expect(names("accountant")).toEqual([
      "rapport_de_gestion",
      "alertes",
      "devis",
      "stocks",
      "planning_semaine",
      "achats",
      "recommandations",
      "budget_du_mois",
      "carte",
    ]);
    expect(names("staff")).toEqual(["rapport_de_gestion", "alertes", "recommandations"]);
    for (const t of toolsFor("owner"))
      expect(t.input_schema).toMatchObject({
        additionalProperties: false,
        required: Object.keys(t.input_schema.properties as object),
      });
  });

  it("stocks : estimation, produits sous le minimum, refus et saisies invalides", async () => {
    const bas = await data("stocks", { etablissement: est, filtre: "bas" });
    expect(bas).toMatchObject({
      nombre_produits: 2,
      nombre_sous_minimum: 1,
      nombre_en_rupture: 0,
      nombre_affiches: 1,
      liste_tronquee: false,
    });
    expect(bas.produits[0]).toMatchObject({
      produit: "Lait entier",
      unite: "L",
      stock_estime: "4",
      stock_minimum: "6",
      stock_cible: "24",
      a_commander: "20",
      sous_minimum: true,
      statut: "sous le minimum",
    });
    expect(bas.avertissement).toMatch(/stock_theorique/);
    const tous = await data("stocks", { etablissement: est, filtre: "tous" });
    expect(tous.produits.map((p: { produit: string }) => p.produit)).toEqual(["Lait entier", "Œufs"]);
    expect(tous.produits[1]).toMatchObject({
      stock_estime: "30",
      stock_cible: "Non défini",
      a_commander: "Donnée manquante",
      sous_minimum: false,
    });
    expect((await run(as("staff"), "stocks", { etablissement: est, filtre: "bas" })).text).toMatch(
      /stocks non autorisé/,
    );
    expect((await run(A.ctx, "stocks", { etablissement: "tous", filtre: "bas" })).isError).toBe(true);
    expect((await run(A.ctx, "stocks", { etablissement: est, filtre: "autre" })).isError).toBe(true);
    expect(await run(B.ctx, "stocks", { etablissement: est, filtre: "tous" })).toMatchObject({
      isError: true,
      text: expect.stringMatching(/non autorisé ou établissement inconnu/),
    });
  });

  it("planning de la semaine : heures par salarié, absences génériques, sans donnée personnelle ni salaire", async () => {
    const r = await run(A.ctx, "planning_semaine", { etablissement: est, date: "2026-11-26" });
    const p = JSON.parse(r.text);
    expect(p).toMatchObject({
      lundi: "2026-11-23",
      semaine: "du 23/11/2026 au 29/11/2026",
      publie: false,
      nombre_salaries: 1,
      shifts_non_attribues: 0,
    });
    expect(p.salaries[0]).toEqual({
      nom: "Lina Exemple",
      equipe: "Cuisine",
      shifts: 2,
      heures_planifiees: "10h30",
      heures_contrat: "39h",
      ecart_contrat: "−28h30",
      shifts_valides: 0,
      absences: [{ date: "2026-11-26", type: "Absence" }],
    });
    // 10 h 30 × 13 € = 136,50 € (estimation), sans prévision saisie.
    expect(p.totaux).toMatchObject({
      shifts: 2,
      heures_planifiees: "10h30",
      cout_brut_estime_planifie_eur: "136.50",
      heures_reelles_validees: "Donnée manquante",
      ca_ht_eur: "Donnée manquante",
    });
    expect(p.prevision.ca_ht_prevu_eur).toMatch(/^Donnée manquante/);
    expect(r.text).not.toMatch(/lina@exemple|0600000000|maladie|Cuisinière|hourly|13\.00/i);
    // Sans team.sensitive et avec un seul salarié planifié, le coût révélerait son taux horaire : non communiqué.
    const g = JSON.parse(
      (await run(as("manager"), "planning_semaine", { etablissement: est, date: "2026-11-26" })).text,
    );
    expect(g.totaux.heures_planifiees).toBe("10h30");
    expect(g.totaux.cout_brut_estime_planifie_eur).toMatch(/^Non communiqué/);
    expect(g.totaux.cout_brut_estime_reel_eur).toMatch(/^Non communiqué/);
    expect(JSON.stringify(g)).not.toMatch(/136\.5/);
    expect((await run(as("staff"), "planning_semaine", { etablissement: est, date: "2026-11-26" })).text).toMatch(
      /planning non autorisé/,
    );
    expect((await run(A.ctx, "planning_semaine", { etablissement: est, date: "2026-02-30" })).isError).toBe(true);
    expect((await run(A.ctx, "planning_semaine", { etablissement: "tous", date: "2026-11-26" })).isError).toBe(true);
  });

  it("achats : totaux par catégorie et fournisseur, commandes en retard, période contrôlée", async () => {
    const a = await data("achats", { etablissement: "tous", du: "2026-11-01", au: TODAY });
    // 2 × 8,05 + 6 × 3,10 = 16,10 + 18,60 = 34,70 HT
    expect(a).toMatchObject({
      periode: "du 01/11/2026 au 28/11/2026",
      nombre_factures: 1,
      total_achats_ht_eur: "34.70",
    });
    expect(a.par_categorie).toEqual([
      { categorie: "Achats boissons", ht_eur: "18.60" },
      { categorie: "Achats alimentaires", ht_eur: "16.10" },
    ]);
    expect(a.par_fournisseur).toEqual([{ fournisseur: "Crèmerie Fictive", ht_eur: "34.70", factures: 1 }]);
    expect(a.commandes_en_cours).toMatchObject({ nombre: 1, en_retard: 1, brouillons: 0 });
    expect(a.commandes_en_cours.commandes[0]).toMatchObject({
      fournisseur: "Crèmerie Fictive",
      statut: "Envoyée",
      livraison_prevue: "2026-11-20",
      en_retard: true,
      total_ht_eur: "13.20",
    });
    const vide = await data("achats", { etablissement: est, du: "2026-10-01", au: "2026-10-31" });
    expect(vide.total_achats_ht_eur).toMatch(/^Donnée manquante/);
    expect((await run(as("cuisine"), "achats", { etablissement: "tous", du: "2026-11-01", au: TODAY })).text).toMatch(
      /achats non autorisé/,
    );
    expect((await run(A.ctx, "achats", { etablissement: "tous", du: "2026-11-01", au: "2026-12-31" })).isError).toBe(
      true,
    );
    expect((await run(A.ctx, "achats", { etablissement: "tous", du: "2025-01-01", au: TODAY })).text).toMatch(/un an/);
    expect((await run(A.ctx, "achats", { etablissement: "pas-un-id", du: "2026-11-01", au: TODAY })).isError).toBe(
      true,
    );
    expect((await run(B.ctx, "achats", { etablissement: est, du: "2026-11-01", au: TODAY })).isError).toBe(true);
  });

  it("périmètre : un gérant limité à un établissement ne voit rien d'un autre établissement", async () => {
    const co2 = await createCompany(A.ctx, { legalName: "Annexe SAS" });
    const est2 = (await createEstablishment(A.ctx, { companyId: co2.id, name: "L'Annexe" })).id;
    await createInvoice(A.ctx, {
      establishmentId: est2,
      supplierId: sup,
      invoiceNumber: "F-200",
      invoiceDate: "2026-11-10",
      lines: [
        {
          label: "Farine",
          category: "food",
          quantity: "10",
          unit: "kg",
          unitPriceHt: "1,00",
          vatRate: "5,5",
          trackPrice: false,
        },
      ],
    });
    const po2 = (await createOrder(A.ctx, { establishmentId: est2, supplierId: sup, expectedDate: "2026-11-15" })).id;
    await saveOrderDraft(A.ctx, po2, {
      expectedDate: "2026-11-15",
      lines: [{ itemId: lait, amount: "5", unitPriceHt: "1,10" }],
    });
    await sendOrder(A.ctx, po2);
    // Le propriétaire voit les deux établissements.
    expect(await data("achats", { etablissement: "tous", du: "2026-11-01", au: TODAY })).toMatchObject({
      nombre_factures: 2,
      total_achats_ht_eur: "44.70",
      commandes_en_cours: { nombre: 2 },
    });
    const limited: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [est] };
    expect((await run(limited, "stocks", { etablissement: est2, filtre: "tous" })).isError).toBe(true);
    expect((await run(limited, "planning_semaine", { etablissement: est2, date: "2026-11-26" })).isError).toBe(true);
    expect((await run(limited, "achats", { etablissement: est2, du: "2026-11-01", au: TODAY })).isError).toBe(true);
    const r = await run(limited, "achats", { etablissement: "tous", du: "2026-11-01", au: TODAY });
    expect(r.isError, r.text).toBe(false);
    const a = JSON.parse(r.text);
    expect(a).toMatchObject({ nombre_factures: 1, total_achats_ht_eur: "34.70", commandes_en_cours: { nombre: 1 } });
    expect(a.commandes_en_cours.commandes.map((o: { etablissement: string }) => o.etablissement)).toEqual([
      "Le Bistrot",
    ]);
    expect(r.text).not.toMatch(/Annexe|F-200/);
    // Son propre établissement reste lisible.
    expect((await run(limited, "stocks", { etablissement: est, filtre: "bas" })).isError).toBe(false);
  });
});
