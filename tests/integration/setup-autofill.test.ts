import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  createMenuFromSales,
  createSuppliersFromPennylane,
  importEmployeesFile,
  importSuppliersFile,
  menuCandidates,
  supplierCandidates,
} from "@/lib/services/account/setup-autofill";
import { listProductMappings } from "@/lib/services/purchasing/sales-recipes";
import { setupGuide } from "@/lib/services/account/setup-guide";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
const enc = (s: string) => new TextEncoder().encode(s);
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const step = async (k: string) => (await setupGuide(A.ctx)).steps.find((s) => s.key === k)!.status;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Auto");
  B = await makeTenant("Voisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Auto SAS" })).id,
      name: "Bistrot",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Ailleurs",
    })
  ).id;
  await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes-v2.csv",
    content: FIXTURE,
    today: "2026-11-29",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("carte reprise des ventes importées", () => {
  it("propose chaque produit vendu au dernier prix TTC, type deviné, sans rien créer", async () => {
    const c = await menuCandidates(A.ctx);
    expect(c.map((x) => [x.label, x.course, x.priceTtc, x.quantity])).toEqual([
      ["Bière", "boisson", "6.00", "4"],
      ["Plat du jour", "plat", "14.50", "2"],
      ["Verre de vin", "boisson", "5.00", "2"],
      ["Burger", "plat", "14.50", "1"],
      ["Café gourmand", "dessert", null, "1"],
    ]);
    expect(
      await db.select().from(schema.recipes).where(eq(schema.recipes.organizationId, A.ctx.organizationId)),
    ).toHaveLength(0);
    expect(await menuCandidates(B.ctx)).toEqual([]);
  });

  it("crée les fiches cochées, reliées aux ventes ; elles ne sont plus reproposées ; prix absent = vide, jamais 0", async () => {
    const keys = (await menuCandidates(A.ctx))
      .filter((x) => x.label !== "Burger")
      .map((x) => ({ key: x.key, course: x.label === "Bière" ? "boisson" : undefined }));
    const r = await createMenuFromSales(A.ctx, keys);
    expect(r.created.sort()).toEqual(["Bière", "Café gourmand", "Plat du jour", "Verre de vin"]);
    const recipes = await db
      .select()
      .from(schema.recipes)
      .where(eq(schema.recipes.organizationId, A.ctx.organizationId));
    expect(recipes.find((x) => x.name === "Plat du jour")).toMatchObject({
      sellingPriceTtc: "14.5000",
      vatRate: "0.1000",
      course: "plat",
    });
    expect(recipes.find((x) => x.name === "Bière")).toMatchObject({ vatRate: "0.2000", course: "boisson" });
    expect(recipes.find((x) => x.name === "Café gourmand")!.sellingPriceTtc).toBeNull();
    expect((await listProductMappings(A.ctx)).map((m) => m.matchLabel).sort()).toEqual([
      "Bière",
      "Café gourmand",
      "Plat du jour",
      "Verre de vin",
    ]);
    expect((await menuCandidates(A.ctx)).map((x) => x.label)).toEqual(["Burger"]);
    expect(await step("carte")).toBe("done");
    // Relancer avec les mêmes clés ne crée rien en double.
    expect((await createMenuFromSales(A.ctx, keys)).created).toEqual([]);
    await expect(
      createMenuFromSales({ ...A.ctx, role: "manager", establishmentIds: [est] }, keys),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(createMenuFromSales({ ...A.ctx, role: "accountant" }, keys)).rejects.toBeInstanceOf(
      PermissionDeniedError,
    );
  });
});

describe("fournisseurs repris de Pennylane", () => {
  it("tiers des factures fournisseurs, sans doublon avec l'existant ni avec une autre organisation", async () => {
    const rec = (org: string, e: string, id: string, third: string | null, kind = "supplier_invoice") => ({
      organizationId: org,
      establishmentId: e,
      kind,
      externalId: id,
      thirdParty: third,
      date: "2026-11-0" + id.slice(-1),
    });
    await db.insert(schema.pennylaneRecords).values([
      rec(A.ctx.organizationId, est, "f1", "Metro"),
      rec(A.ctx.organizationId, est, "f2", "METRO "),
      rec(A.ctx.organizationId, est, "f3", "Primeur Dupont"),
      rec(A.ctx.organizationId, est, "c4", "Client SA", "customer_invoice"),
      rec(A.ctx.organizationId, est, "f5", null),
      // Facture retirée de Pennylane : son fournisseur n'est pas proposé (C19-210).
      {
        ...rec(A.ctx.organizationId, est, "f6", "Erreur de saisie"),
        raw: { archived_at: "2026-01-02T10:00:00Z" },
      },
      rec(B.ctx.organizationId, estB, "b1", "Fournisseur B"),
    ]);
    const c = await supplierCandidates(A.ctx);
    expect(c.map((x) => [x.name, x.invoices])).toEqual([
      ["Metro", 2],
      ["Primeur Dupont", 1],
    ]);
    const r = await createSuppliersFromPennylane(
      A.ctx,
      c.map((x) => x.key),
    );
    expect(r.created).toEqual(["Metro", "Primeur Dupont"]);
    expect(await supplierCandidates(A.ctx)).toEqual([]);
    expect(await step("fournisseurs")).toBe("done");
    expect((await supplierCandidates(B.ctx)).map((x) => x.name)).toEqual(["Fournisseur B"]);
  });
});

describe("import de fichiers", () => {
  it("fournisseurs : aperçu sans écriture, doublons écartés, puis création tout ou rien", async () => {
    const file = enc(
      "Raison sociale;SIRET;E-mail;Délai de paiement\nmetro;;;\nBoucherie Exemple;732 082 902 00006;contact@boucherie.test;30\nCave du coin;;;45\n",
    );
    const preview = await importSuppliersFile(A.ctx, { fileName: "f.csv", bytes: file, dryRun: true });
    expect(preview.lines.map((l) => [l.label, l.status])).toEqual([
      ["metro", "duplicate"],
      ["Boucherie Exemple", "new"],
      ["Cave du coin", "new"],
    ]);
    expect(
      await db
        .select()
        .from(schema.suppliers)
        .where(
          and(eq(schema.suppliers.organizationId, A.ctx.organizationId), eq(schema.suppliers.name, "Cave du coin")),
        ),
    ).toHaveLength(0);
    const done = await importSuppliersFile(A.ctx, { fileName: "f.csv", bytes: file, dryRun: false });
    expect(done.created).toBe(2);
    const [b] = await db.select().from(schema.suppliers).where(eq(schema.suppliers.name, "Boucherie Exemple"));
    expect(b).toMatchObject({ siret: "73208290200006", paymentTermsDays: 30, organizationId: A.ctx.organizationId });
    // Ligne invalide : rien n'est créé.
    const bad = enc("Nom;SIRET\nNouveau A;\nNouveau B;123\n");
    expect(
      (await importSuppliersFile(A.ctx, { fileName: "b.csv", bytes: bad, dryRun: true })).lines.map((l) => l.status),
    ).toEqual(["new", "error"]);
    await expect(importSuppliersFile(A.ctx, { fileName: "b.csv", bytes: bad, dryRun: false })).rejects.toThrow(
      /rien n'a été créé/,
    );
    expect(await db.select().from(schema.suppliers).where(eq(schema.suppliers.name, "Nouveau A"))).toHaveLength(0);
  });

  it("salariés : équipe par défaut, dates lues, doublons écartés, tracé, isolation", async () => {
    const file = enc(
      "Prénom;Nom;Date de naissance;Service;Civilité\nLéa;Martin;03/02/1995;Cuisine;Mme\nTom;Durand;;;M.\nléa;MARTIN;;;\n",
    );
    const p = await importEmployeesFile(A.ctx, {
      establishmentId: est,
      fileName: "paie.csv",
      bytes: file,
      defaultTeam: "Salle",
      dryRun: true,
    });
    expect(p.lines.map((l) => [l.label, l.status])).toEqual([
      ["Léa Martin", "new"],
      ["Tom Durand", "new"],
      ["léa MARTIN", "duplicate"],
    ]);
    const r = await importEmployeesFile(A.ctx, {
      establishmentId: est,
      fileName: "paie.csv",
      bytes: file,
      defaultTeam: "Salle",
      dryRun: false,
    });
    expect(r.created).toBe(2);
    const emps = await db
      .select()
      .from(schema.employees)
      .where(eq(schema.employees.organizationId, A.ctx.organizationId));
    expect(emps.map((e) => [e.firstName, e.birthName, e.team, e.birthDate, e.gender]).sort()).toEqual([
      ["Léa", "Martin", "Cuisine", "1995-02-03", "F"],
      ["Tom", "Durand", "Salle", null, "M"],
    ]);
    expect(await step("salaries")).toBe("done");
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "onboarding.employees_import"),
        ),
      );
    expect(audit).toBeDefined();
    // Second import du même fichier : tout est doublon.
    await expect(
      importEmployeesFile(A.ctx, { establishmentId: est, fileName: "paie.csv", bytes: file, dryRun: false }),
    ).rejects.toThrow(/Aucun nouveau salarié/);
    await expect(
      importEmployeesFile(A.ctx, { establishmentId: estB, fileName: "paie.csv", bytes: file, dryRun: true }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(
      importEmployeesFile(
        { ...A.ctx, role: "chef" },
        { establishmentId: est, fileName: "paie.csv", bytes: file, dryRun: true },
      ),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const bad = enc("Prénom;Nom;Date de naissance\nZoé;Petit;31/02/1990\n");
    expect(
      (await importEmployeesFile(A.ctx, { establishmentId: est, fileName: "x.csv", bytes: bad, dryRun: true }))
        .lines[0]!.message,
    ).toMatch(/illisible/);
  });

  it("salariés : homonymes nés à des dates différentes, zéros perdus par Excel, heures du mois refusées (C02-030 à 032)", async () => {
    const run = (csv: string, dryRun: boolean) =>
      importEmployeesFile(A.ctx, { establishmentId: est, fileName: "excel.csv", bytes: enc(csv), dryRun });
    const csv =
      "Prénom;Nom;Date de naissance;Téléphone;Code postal\nMohamed;Ali;01/02/1990;612345678;1000\nMohamed;Ali;05/06/1998;;\nMohamed;Ali;01/02/1990;;\nMohamed;Ali;;;\n";
    expect((await run(csv, true)).lines.map((l) => l.status)).toEqual(["new", "new", "duplicate", "duplicate"]);
    expect((await run(csv, false)).created).toBe(2);
    const rows = await db
      .select()
      .from(schema.employees)
      .where(and(eq(schema.employees.organizationId, A.ctx.organizationId), eq(schema.employees.birthName, "Ali")));
    expect(rows.map((e) => [e.birthDate, e.phone, e.postalCode]).sort()).toEqual([
      ["1990-02-01", "+33612345678", "01000"],
      ["1998-06-05", null, null],
    ]);
    expect((await run(csv, true)).lines.every((l) => l.status === "duplicate")).toBe(true);
    const month =
      "Prénom;Nom;Poste;Type de contrat;Date d'entrée;Heures;Taux\nInes;Roy;Serveur;CDI;01/12/2026;151,67;13\nPaul;Roy;Serveur;CDI;01/12/2026;35;13\n";
    const lines = (await run(month, true)).lines;
    expect(lines.map((l) => l.status)).toEqual(["error", "new"]);
    expect(lines[0]!.message).toMatch(/par semaine, pas par mois/);
  });
});

describe("import lancé deux fois au même instant", () => {
  it("C07-079 : un seul passe, l'autre demande de relancer l'aperçu", async () => {
    const bytes = enc("Prénom;Nom\nIris;Fictive\nOdin;Fictif\n");
    // Connexions ouvertes d'avance : sans elles, le premier import finit avant que le second ne lise.
    await Promise.all([1, 2, 3, 4].map(() => pool.query("select pg_sleep(0.05)")));
    const r = await Promise.allSettled(
      [1, 2].map(() =>
        importEmployeesFile(A.ctx, { establishmentId: est, fileName: "equipe.csv", bytes, dryRun: false }),
      ),
    );
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    const non = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(String(non.reason.message)).toMatch(/vient de changer|Aucun nouveau salarié/);
    const n = await db.select().from(schema.employees).where(eq(schema.employees.firstName, "Iris"));
    expect(n).toHaveLength(1);
  });
});
