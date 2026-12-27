import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { changedByOther, OPENED_SINCE } from "@/lib/services/core/edit-conflict";
import { createProduct } from "@/lib/services/purchasing/products";
import { createOrder, orderDraftDifferences, saveOrderDraft } from "@/lib/services/purchasing/orders";
import { createUser } from "@/lib/services/core/auth";
import { depositPiece, editDocument } from "@/lib/services/administratif/administratif-documents";
import { saveContact, type ContactInput } from "@/lib/services/administratif/administratif-annuaire";
import { saveJobSheet, type JobSheetInput } from "@/lib/services/administratif/administratif-postes";
import { salesGuide, saveQuestion, saveStep } from "@/lib/services/administratif/administratif-ventes";
import { saveEquipment, type EquipmentInput } from "@/lib/services/haccp/haccp-materiel";
import { saveSalesGoal } from "@/lib/services/finance/budget";
import { writeAudit } from "@/lib/services/core/audit";
import { saveAccount } from "@/lib/services/finance/bank";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { recordLabVisit, setLabResult } from "@/lib/services/haccp/lab-sampling";
import { ignoreProduct, mappingIdOf } from "@/lib/services/purchasing/sales-recipes";
import { db, pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audits jamais faits, tour 11 : deux personnes sur la même fiche. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
let supplier: string, marie: string, est: string;
const form = (ms?: number) => {
  const f = new FormData();
  if (ms !== undefined) f.set(OPENED_SINCE, String(ms));
  return f;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conflit");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Conflit SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Conflit" })).id;
  supplier = (await createSupplier(A.ctx, { name: "Primeur fictif" } as never)).id;
  marie = await createUser({
    email: "marie.conflit@test.local",
    displayName: "Marie Fictive",
    password: "Essai-Local-2026",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("fiche modifiée par deux personnes en même temps", () => {
  const what = () => ({ entityType: "supplier", entityId: supplier, action: "supplier.update" });

  it("ma propre modification ne me bloque pas", async () => {
    await updateSupplier(A.ctx, supplier, { name: "Primeur fictif", notes: "moi" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toBeNull();
  });

  it("prévient quand une autre personne a enregistré depuis l'ouverture, une seule fois", async () => {
    await updateSupplier({ ...A.ctx, userId: marie }, supplier, { name: "Primeur fictif", notes: "Marie" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toMatch(
      /^Marie Fictive a modifié cette fiche à \d\d:\d\d/,
    );
    // Le deuxième envoi compte depuis le premier : la personne a été prévenue, sa version passe.
    expect(await changedByOther(A.ctx, what(), form(0))).toBeNull();
  });

  it("fiche ouverte après la modification, ou formulaire sans durée : rien", async () => {
    expect(await changedByOther(A.ctx, what(), form())).toBeNull();
    expect(await changedByOther(A.ctx, what(), form(-5))).toBeNull();
  });

  it("plusieurs gestes changent la même fiche : un contrat rectifié ou corrigé (C02-141)", async () => {
    const contrat = crypto.randomUUID();
    await db.transaction((tx) =>
      writeAudit(tx, {
        organizationId: A.ctx.organizationId,
        userId: marie,
        action: "contract.correct",
        entityType: "employee_contract",
        entityId: contrat,
      }),
    );
    const quoi = { entityType: "employee_contract", entityId: contrat, label: "ce contrat" };
    expect(await changedByOther(A.ctx, { ...quoi, action: "contract.rectify" }, form(60_000))).toBeNull();
    expect(
      await changedByOther(A.ctx, { ...quoi, action: ["contract.rectify", "contract.correct"] }, form(60_000)),
    ).toMatch(/a modifié ce contrat à/);
  });

  it("une autre société ne voit rien", async () => {
    expect(await changedByOther(B.ctx, what(), form(60_000))).toBeNull();
  });

  it("un responsable d'un autre restaurant n'apprend ni le changement ni le nom (C13-062)", async () => {
    const deMarie = { ...A.ctx, userId: marie };
    const paul = await createUser({
      email: "paul.conflit@test.local",
      displayName: "Paul Fictif",
      password: "Essai-Local-2026",
    });
    const chezLui = { ...A.ctx, userId: paul, establishmentIds: [est] };
    const ailleurs = { ...chezLui, establishmentIds: [supplier] };
    const guide = { entityType: "sales_guide", entityId: est, action: "sales_guide.step" };
    await saveStep(
      deMarie,
      est,
      { title: "Accueil fictif", timing: "", instruction: "Saluer", phrase: "" } as never,
      null,
    );
    expect(await changedByOther(chezLui, guide, form(60_000))).toMatch(/^Marie Fictive a/);
    expect(await changedByOther(ailleurs, guide, form(60_000))).toBeNull();
    // Fiche commune à la société : le nom reste utile. Fiche sans établissement au journal : pas de nom.
    expect(await changedByOther(ailleurs, what(), form(600_000))).toMatch(/^Marie Fictive a/);
    await writeAudit(db, {
      organizationId: A.ctx.organizationId,
      userId: marie,
      action: "employee.update",
      entityType: "employee",
      entityId: supplier,
    });
    const fiche = { entityType: "employee", entityId: supplier, action: "employee.update" };
    expect(await changedByOther(ailleurs, fiche, form(60_000))).toMatch(/^Une autre personne a/);
    expect(await changedByOther(A.ctx, fiche, form(60_000))).toMatch(/^Marie Fictive a/);
    await writeAudit(db, {
      organizationId: A.ctx.organizationId,
      userId: marie,
      action: "equipment.details",
      entityType: "equipment",
      entityId: supplier,
      establishmentId: est,
    });
    const materiel = { entityType: "equipment", entityId: supplier, action: "equipment.details" };
    expect(await changedByOther(ailleurs, materiel, form(60_000))).toBeNull();
    expect(await changedByOther(chezLui, materiel, form(60_000))).toMatch(/^Marie Fictive a/);
  });

  it("Administratif : document, contact et fiche de poste (v0.983)", async () => {
    const deMarie = { ...A.ctx, userId: marie };
    const doc = await depositPiece(
      A.ctx,
      { establishmentId: est, piece: "bail" },
      { fileName: "bail.pdf", bytes: new TextEncoder().encode("%PDF-1.4\n% bail fictif\n") },
    );
    const contact = {
      establishmentId: est,
      name: "Plomberie Fictive",
      trade: "plomberie",
      phone: "01 99 00 45 10",
    } as ContactInput;
    const c = await saveContact(A.ctx, contact);
    const sheet = {
      establishmentId: est,
      title: "Commis fictif",
      team: "Cuisine",
      positions: [],
      mission: "Aider en cuisine",
      sections: {},
    } as unknown as JobSheetInput;
    const j = await saveJobSheet(A.ctx, sheet);
    const cases = [
      { entityType: "document", entityId: doc.id, action: "document.update" },
      { entityType: "directory_contact", entityId: c.id, action: "directory_contact.update" },
      { entityType: "job_sheet", entityId: j.id, action: "job_sheet.update" },
    ];
    for (const w of cases) expect(await changedByOther(A.ctx, w, form(60_000)), w.action).toBeNull();
    await editDocument(deMarie, doc.id, { title: "Bail commercial", reminderDays: 30 });
    await saveContact(deMarie, { ...contact, phone: "01 99 00 45 11" }, c.id);
    await saveJobSheet(deMarie, { ...sheet, mission: "Aider partout" }, j.id);
    for (const w of cases) expect(await changedByOther(A.ctx, w, form(60_000)), w.action).toMatch(/^Marie Fictive a/);
  });
  it("un équipement renommé dans HACCP prévient aussi sa fiche d'entretien, et l'inverse (C05-125)", async () => {
    const values = {
      establishmentId: est,
      name: "Frigo fictif",
      kind: "refrigerateur",
      location: "Cuisine",
      tempTracked: false,
      tempMin: "",
      tempMax: "",
      readingsPerDay: "2",
    } as unknown as EquipmentInput;
    const e = await saveEquipment(A.ctx, null, values);
    const autre = () =>
      changedByOther(
        A.ctx,
        { entityType: "equipment", entityId: e.id, action: ["equipment.details", "equipment.update"] },
        form(60_000),
      );
    expect(await autre()).toBeNull();
    await saveEquipment({ ...A.ctx, userId: marie }, e.id, { ...values, name: "Frigo du bar" });
    expect(await autre()).toMatch(/^Marie Fictive a/);
    // Les deux écrans surveillent les deux gestes : ils écrivent le même nom et le même emplacement.
    for (const f of ["src/app/(app)/administratif/pannes/actions.ts", "src/app/(app)/haccp/actions.ts"])
      expect(readFileSync(f, "utf8")).toMatch(
        /action: \["equipment\.(details|update)", "equipment\.(update|details)"\]/,
      );
  });

  it("commande en brouillon : dit ce qui diffère entre les deux versions", async () => {
    const item = async (name: string) =>
      (await createProduct(A.ctx, { name, unit: "kg", category: "food" } as never)).id;
    const beurre = await item("Beurre fictif"),
      sel = await item("Sel fictif"),
      riz = await item("Riz fictif");
    const day = "2030-01-15";
    const order = (
      await createOrder(A.ctx, { establishmentId: est, supplierId: supplier, expectedDate: day, comment: "" })
    ).id;
    const lines = (l: [string, string][]) => ({
      expectedDate: day,
      comment: "",
      lines: l.map(([itemId, amount]) => ({ itemId, amount, unitPriceHt: "2" })),
    });
    await saveOrderDraft(
      { ...A.ctx, userId: marie },
      order,
      lines([
        [beurre, "3.5"],
        [sel, "1"],
      ]),
    );
    const mine = lines([
      [beurre, "2"],
      [riz, "4"],
    ]);
    const w = {
      entityType: "purchase_order",
      entityId: order,
      action: "purchase_order.save",
      label: "cette commande",
      detail: () => orderDraftDifferences(A.ctx, order, mine),
    };
    const message = await changedByOther(A.ctx, w, form(60_000));
    expect(message).toMatch(/^Marie Fictive a modifié cette commande à/);
    expect(message).toContain(
      "Dans sa version : Beurre fictif\u00a0: 3,5 (vous\u00a0: 2), Sel fictif\u00a0: 1 (vous\u00a0: rien). Un de vos produits n'y est pas.",
    );
    await expect(orderDraftDifferences(B.ctx, order, mine)).rejects.toThrow();
  });

  it("étape de vente et question du QCM : prévenu pour la même, pas pour la voisine", async () => {
    const other = { ...A.ctx, userId: marie };
    const [one, two] = (await salesGuide(A.ctx, est)).steps;
    await saveStep(other, est, { ...one!, instruction: "Consigne de Marie." }, one!.id);
    const key = `${two!.id}:consigne`;
    await saveQuestion(other, est, { text: "Question de Marie ?", answers: ["a", "b", "c", "d"] }, key);
    const ask = (action: string, id: string, label: string) =>
      changedByOther(
        A.ctx,
        { entityType: "sales_guide", entityId: est, action, part: { key: "id", value: id }, label },
        form(60_000),
      );
    expect(await ask("sales_guide.step", one!.id, "cette étape")).toMatch(/^Marie Fictive a modifié cette étape/);
    expect(await ask("sales_guide.step", two!.id, "cette étape")).toBeNull();
    expect(await ask("sales_quiz.question", key, "cette question")).toMatch(/^Marie Fictive a modifié cette question/);
    expect(await ask("sales_quiz.question", `${one!.id}:consigne`, "cette question")).toBeNull();
  });

  it("objectif du mois : prévenu pour le même mois seulement", async () => {
    const goal = { revenueTtc: "120000", revenueHt: "109000", covers: null };
    await saveSalesGoal({ ...A.ctx, userId: marie }, { establishmentId: est, month: "2027-02", goal });
    const ask = (month: string) =>
      changedByOther(
        A.ctx,
        {
          entityType: "establishment",
          entityId: est,
          action: "budget.sales_goal",
          part: { key: "month", value: month },
          label: "cet objectif",
        },
        form(60_000),
      );
    expect(await ask("2027-02")).toMatch(/^Marie Fictive a modifié cet objectif/);
    expect(await ask("2027-03")).toBeNull();
  });

  it("compte bancaire, accord d'un client, analyse et plat vendu : le premier enregistrement ne disparaît plus (C11-138)", async () => {
    const deMarie = { ...A.ctx, userId: marie };
    const account = {
      establishmentId: est,
      name: "Compte courant",
      openingBalance: "0",
      openingDate: "2026-12-01",
      alertThreshold: "0",
    };
    const compte = await saveAccount(A.ctx, null, account);
    await saveAccount(deMarie, compte.id, { ...account, name: "Compte principal" });
    const client = await createCustomer(A.ctx, {
      firstName: "Ana",
      lastName: "Fictive",
      email: "ana.fictive@example.invalid",
    } as never);
    await setConsent(deMarie, client.id, {
      email: true,
      sms: false,
      whatsapp: false,
      tracking: false,
      source: "oral",
    });
    const visite = await recordLabVisit(A.ctx, {
      establishmentId: est,
      visitOn: "2026-12-01",
      result: "en_attente",
    } as never);
    await setLabResult(deMarie, visite.id, { result: "conforme", resultNote: "", correctionReason: "" });
    await ignoreProduct(deMarie, "Carte cadeau");
    const plat = await mappingIdOf(A.ctx, " carte  CADEAU");
    const cas: [string, string, string | string[]][] = [
      ["bank_account", compte.id, "bank_account.update"],
      ["customer", client.id, "customer.consent"],
      ["lab_visit", visite.id, ["lab_visit.result", "lab_visit.result_correct"]],
      ["sales_product_recipe", plat, ["sales.product_recipe.set", "sales.product_recipe.ignore"]],
    ];
    for (const [entityType, entityId, action] of cas) {
      const what = { entityType, entityId, action };
      expect(await changedByOther(A.ctx, what, form(60_000)), entityType).toMatch(/^Marie Fictive a modifié/);
      expect(await changedByOther(A.ctx, what, form(0)), entityType).toBeNull();
    }
    expect(await mappingIdOf(A.ctx, "Jamais vendu")).toBe("");
    // Les quatre formulaires envoient bien le temps passé, et leur action le lit.
    const page = (p: string) => readFileSync(`src/app/(app)/${p}`, "utf8");
    for (const p of [
      "banque/comptes/page.tsx",
      "clients/[id]/consentements.tsx",
      "haccp/laboratoire/registre.tsx",
      "menus/correspondances/association.tsx",
    ])
      expect(page(p), p).toContain("<OpenedSince />");
    for (const geste of [
      "bank_account.update",
      "customer.consent",
      "lab_visit.result_correct",
      "sales.product_recipe.set",
    ])
      expect(
        ["banque", "clients", "haccp/laboratoire", "menus/correspondances"].some((d) =>
          page(`${d}/actions.ts`).includes(`"${geste}"`),
        ),
        geste,
      ).toBe(true);
  });
});
