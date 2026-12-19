import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchasing/purchases";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { createLead, getLead } from "@/lib/services/marketing/commercial";
import { createDefaultServices } from "@/lib/services/reservations/reservations";
import { publicGroupPage, publicGroupRequest, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import {
  SetMenuError,
  chooseLeadMenu,
  deleteSetMenu,
  listSetMenus,
  menusForLead,
  publicGroupMenus,
  saveSetMenu,
  type SetMenuInput,
} from "@/lib/services/purchasing/set-menus";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string, recipe: string;
const TODAY = "2026-11-30";
const NOW = new Date("2026-11-30T10:00:00Z");
const base = (o: Partial<SetMenuInput> = {}): SetMenuInput => ({
  establishmentId: est,
  name: "Menu séminaire",
  category: "groupe",
  lines: [
    { label: "Entrée, plat, dessert", unitPriceTtc: "33,00", vatRate: "10" },
    { label: "Forfait vins", unitPriceTtc: "12,00", vatRate: "20" },
  ],
  minGuests: "10",
  maxGuests: "60",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Menus");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Menus SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Table" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Marée" })).id;
  const saumon = (await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "S1",
    invoiceDate: "2026-11-01",
    lines: [
      {
        label: "Saumon",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "20.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
  recipe = (
    await saveRecipe(A.ctx, null, {
      name: "Gravlax",
      course: "entree",
      portions: "1",
      sellingPriceTtc: "11,00",
      vatRate: "0.10",
      targetMarginPct: "75",
      lines: [{ itemId: saumon, quantity: "150", unit: "g" }],
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("menus prédéfinis", () => {
  it("création : droits, validation, isolement", async () => {
    await expect(saveSetMenu({ ...A.ctx, role: "viewer" }, null, base())).rejects.toThrow(PermissionDeniedError);
    await expect(saveSetMenu(B.ctx, null, base())).rejects.toThrow();
    await expect(saveSetMenu(A.ctx, null, base({ lines: [] }))).rejects.toThrow(/au moins une ligne/);
    await expect(saveSetMenu(A.ctx, null, base({ minGuests: "50", maxGuests: "10" }))).rejects.toThrow(/minimum/);
    await expect(saveSetMenu(A.ctx, null, base({ category: "evenement" }))).rejects.toThrow(/dates/);
    await expect(
      saveSetMenu(A.ctx, null, base({ lines: [{ label: "Menu", unitPriceTtc: "45,123", vatRate: "10" }] })),
    ).rejects.toThrow(/Prix/);
    await expect(saveSetMenu(B.ctx, null, { ...base(), establishmentId: est })).rejects.toThrow();
    const m = await saveSetMenu(A.ctx, null, base({ recipeIds: [recipe] }));
    expect(m.lines[0]).toMatchObject({ unitPriceTtc: "33.00" });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.ctx.organizationId), eq(schema.auditLog.action, "set_menu.create")),
      );
    expect(audit).toHaveLength(1);
  });

  it("liste : prix par personne, état selon la date, coût matière des fiches liées", async () => {
    await saveSetMenu(
      A.ctx,
      null,
      base({
        name: "Menu de Noël",
        category: "evenement",
        occasion: "noel",
        availableFrom: "2026-12-24",
        availableTo: "2026-12-25",
        lines: [{ label: "Menu 4 plats", unitPriceTtc: "65,00", vatRate: "10" }],
        minGuests: "",
        maxGuests: "",
      }),
    );
    await saveSetMenu(A.ctx, null, base({ name: "Menu du midi", category: "carte", minGuests: "", maxGuests: "" }));
    const list = await listSetMenus(A.ctx, est, TODAY);
    expect(list.map((m) => m.name)).toEqual(["Menu du midi", "Menu de Noël", "Menu séminaire"]);
    const sem = list.find((m) => m.name === "Menu séminaire")!;
    expect(sem).toMatchObject({ perPerson: "45.00", state: "permanent" });
    expect(sem.cost?.cost).toBe("3.00");
    expect(sem.cost?.foodCostPct).toBe("10.0"); // 3,00 € / (33,00 € TTC ÷ 1,10)
    expect(list.find((m) => m.name === "Menu de Noël")!.state).toBe("a_venir");
    expect(await listSetMenus(B.ctx, "all", TODAY)).toEqual([]);
  });

  it("demande de groupe : menus proposés, menu retenu repris dans l'historique", async () => {
    const lead = await createLead(A.ctx, {
      establishmentId: est,
      title: "Repas de Noël",
      eventKind: "groupe",
      eventDate: "2026-12-24",
      guests: "30",
      budgetTtc: "1 500,00",
      contactName: "Julie Test",
      email: "julie.test@example.com",
      source: "telephone",
    });
    const r = await menusForLead(A.ctx, lead.id, TODAY);
    expect(r.chosen).toBeNull();
    expect(r.proposals.map((m) => m.name)).toEqual(["Menu de Noël", "Menu séminaire"]);
    expect(r.proposals[1]).toMatchObject({ total: "1350.00", withinBudget: true });
    const [sem] = await db.select().from(schema.setMenus).where(eq(schema.setMenus.name, "Menu séminaire"));
    const autre = await saveSetMenu(A.ctx, null, base({ establishmentId: other, name: "Menu du Comptoir" }));
    await expect(chooseLeadMenu(A.ctx, lead.id, autre.id, TODAY)).rejects.toThrow(SetMenuError);
    await expect(chooseLeadMenu({ ...A.ctx, role: "viewer" }, lead.id, sem!.id, TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    await chooseLeadMenu(A.ctx, lead.id, sem!.id, TODAY);
    const after = await menusForLead(A.ctx, lead.id, TODAY);
    expect(after.chosen).toMatchObject({ name: "Menu séminaire", perPerson: "45.00", total: "1350.00" });
    expect(after.proposals.map((m) => m.name)).toEqual(["Menu de Noël"]);
    expect((await getLead(A.ctx, lead.id, TODAY)).activities[0]!.text).toContain(
      "Menu retenu : Menu séminaire (45,00 €",
    );
    // Menu supprimé : la demande le perd sans erreur.
    await deleteSetMenu(A.ctx, sem!.id);
    expect((await menusForLead(A.ctx, lead.id, TODAY)).chosen).toBeNull();
  });

  it("formulaire public : menus de groupe et d'événement à venir, choix contrôlé", async () => {
    await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
    const token = (
      await saveOnlineSettings(A.ctx, {
        establishmentId: est,
        enabled: true,
        maxCovers: 8,
        autoConfirm: false,
        leadMinutes: 120,
        days: 30,
        message: null,
        groups: true,
      })
    ).onlineToken!;
    const page = await publicGroupPage(token, NOW);
    expect(page!.menus.map((m) => m.name)).toEqual(["Menu de Noël"]); // la carte n'est pas montrée, le séminaire a été supprimé
    expect(await publicGroupMenus(B.ctx.organizationId, est, TODAY)).toEqual([]);
    const noel = page!.menus[0]!;
    const req = {
      eventKind: "groupe" as const,
      guests: "20",
      contactName: "Paul Test",
      phone: "06 12 34 56 78",
      menuId: noel.id,
    };
    await expect(
      publicGroupRequest(token, { ...req, eventDate: "2027-01-15" }, { ip: "198.51.100.31", userAgent: "vitest" }, NOW),
    ).rejects.toThrow(/pas servi à cette date/);
    await expect(
      publicGroupRequest(
        token,
        { ...req, eventDate: "2026-12-24", menuId: "00000000-0000-0000-0000-000000000000" },
        { ip: "198.51.100.32", userAgent: "vitest" },
        NOW,
      ),
    ).rejects.toThrow(/plus proposé/);
    const r = await publicGroupRequest(
      token,
      { ...req, eventDate: "2026-12-24" },
      { ip: "198.51.100.33", userAgent: "vitest" },
      NOW,
    );
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, r.leadId));
    expect(lead).toMatchObject({ setMenuId: noel.id, nextAction: "Envoyer le devis du menu choisi" });
    expect(lead!.notes).toContain("Menu choisi en ligne : Menu de Noël (65,00 €");
  });
});

describe("formule à choix (v0.171)", () => {
  it("étapes et plats au choix : fiches liées déduites, fourchette de coût, supplément, isolement des fiches", async () => {
    const saumon = (
      await db
        .select()
        .from(schema.purchaseItems)
        .where(
          and(eq(schema.purchaseItems.organizationId, A.ctx.organizationId), eq(schema.purchaseItems.name, "Saumon")),
        )
    )[0]!.id;
    const pave = (
      await saveRecipe(A.ctx, null, {
        name: "Pavé de saumon",
        course: "plat",
        portions: "1",
        sellingPriceTtc: "22,00",
        vatRate: "0.10",
        targetMarginPct: "70",
        lines: [{ itemId: saumon, quantity: "300", unit: "g" }],
      })
    ).id;
    const courses = [
      { label: "Entrée", choices: [{ recipeId: recipe, supplementTtc: "" }] },
      {
        label: "Plat",
        choices: [
          { recipeId: recipe, supplementTtc: "" },
          { recipeId: pave, supplementTtc: "4,40" },
        ],
      },
      { label: "Vide", choices: [] },
    ];
    const m = await saveSetMenu(
      A.ctx,
      null,
      base({
        name: "Formule midi",
        category: "carte",
        minGuests: "",
        maxGuests: "",
        lines: [{ label: "Entrée, plat", unitPriceTtc: "22,00", vatRate: "10" }],
        courses,
      }),
    );
    expect(m.courses).toEqual([
      { label: "Entrée", choices: [{ recipeId: recipe, supplementTtc: "0" }] },
      {
        label: "Plat",
        choices: [
          { recipeId: recipe, supplementTtc: "0" },
          { recipeId: pave, supplementTtc: "4.40" },
        ],
      },
    ]);
    expect([...m.recipeIds].sort()).toEqual([recipe, pave].sort());
    const row = (await listSetMenus(A.ctx, est, TODAY)).find((x) => x.name === "Formule midi")!;
    // Gravlax 3,00 € ; pavé 6,00 € → 6,00 à 9,00 € ; prix HT 20,00 €, supplément 4,00 € HT.
    expect(row.cost).toMatchObject({ costMin: "6.00", costMax: "9.00", choices: true, missing: 0 });
    expect(row.cost?.foodCostPct).toBe("30.0"); // pire cas : 6,00 / 20,00 (gravlax + gravlax, aucun supplément)
    const { setMenuCosting } = await import("@/lib/services/purchasing/set-menus");
    const c = await setMenuCosting(A.ctx, m.id, TODAY);
    expect(c!.costing.marginMin!.toFixed()).toBe("14.00");
    expect(c!.costing.marginMax!.toFixed()).toBe("15.00"); // 20 + 4 − 9
    expect(c!.names[pave]).toBe("Pavé de saumon");
    await expect(saveSetMenu(B.ctx, null, { ...base(), establishmentId: est, courses })).rejects.toThrow();
  });
});
