import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile, listSalePayments, listSales, revertImport } from "@/lib/services/finance/sales";
import {
  SalesSettingsError,
  archiveFamily,
  createSuggestedFamilies,
  deleteFamilyRule,
  deleteServicePeriod,
  listFamilies,
  listServicePeriods,
  listUnmappedLabels,
  saveFamily,
  saveServicePeriod,
  setFamilyRule,
} from "@/lib/services/finance/sales-settings";
import { listTickets } from "@/lib/services/finance/sales-detail";
import { getSalesMetrics } from "@/lib/services/steering/reporting-ventes";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
const TODAY = "2026-11-29";
const nov = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, estB: string;

const audits = (action: string) =>
  db
    .select()
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.action, action), eq(schema.auditLog.organizationId, A.ctx.organizationId)));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("VentesV2");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "V2 SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "V2 Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "V2 Lyon" })).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Import au format ALTAIR v2", () => {
  let batchId: string;

  it("v1 (régression) : format_version = 1, champs enrichis NULL, source csv_altair_v1", async () => {
    const r = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "v1.csv",
      content:
        "date;reference;categorie;montant_ttc;taux_tva;couverts;mode_paiement\n2026-11-02;T-100;Cuisine;110,00;10;2;CB\n",
      today: TODAY,
    });
    expect(r).toMatchObject({ ok: true, rows: 1, format: "v1", payments: 0 });
    const [row] = await db.select().from(schema.salesEntries).where(eq(schema.salesEntries.establishmentId, est2));
    expect(row).toMatchObject({
      formatVersion: 1,
      soldTime: null,
      product: null,
      quantity: null,
      channel: null,
      discountTtc: null,
      compTtc: null,
      covers: 2,
      paymentMethod: "CB",
    });
    const [b] = await db
      .select()
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.establishmentId, est2));
    expect(b).toMatchObject({ source: "csv_altair_v1", paymentCount: 0 });
  });

  it("v2 : lignes et paiements stockés, source csv_altair_v2, audit enrichi", async () => {
    const r = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes-v2.csv",
      content: FIXTURE,
      today: TODAY,
    });
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    expect(r).toMatchObject({ rows: 6, format: "v2", payments: 2, totals: { ttc: "77.50" } });
    batchId = r.batchId;
    const rows = await listSales(A.ctx, [est], nov);
    expect(rows).toHaveLength(6);
    const wine = rows.find((x) => x.product === "Verre de vin")!;
    expect(wine).toMatchObject({
      formatVersion: 2,
      soldTime: "12:31:00",
      service: "Midi",
      quantity: "2.000",
      serverName: "Julie",
      tableLabel: "12",
      channel: "sur_place",
      discountTtc: "2.0000",
      compTtc: "0.0000",
      covers: 0,
      lineRef: "2",
    });
    const pays = await listSalePayments(A.ctx, [est], nov);
    expect(pays.map((p) => [p.method, p.amountTtc]).sort()).toEqual([
      ["CB", "30.0000"],
      ["Espèces", "9.0000"],
    ]);
    const [b] = await db.select().from(schema.salesImportBatches).where(eq(schema.salesImportBatches.id, batchId));
    expect(b).toMatchObject({ source: "csv_altair_v2", paymentCount: 2, rowCount: 6 });
    const [a] = await audits("sales.import").then((x) => x.filter((y) => y.entityId === batchId));
    expect(a!.after).toMatchObject({
      format: "csv_altair_v2",
      payments: 2,
      enrichedColumns: expect.arrayContaining(["heure", "canal", "type_ligne"]),
    });
  });

  it("fichier déjà importé : refusé (même message qu'en v1)", async () => {
    const r = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "bis.csv",
      content: FIXTURE,
      today: TODAY,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/déjà été importé/);
  });

  it("doublon par ticket : un v2 qui reprend un ticket existant est refusé, et un v1 qui reprend un ticket v2 aussi", async () => {
    const v2 = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "autre.csv",
      format: "v2",
      content: "date;heure;reference;produit;montant_ttc;taux_tva\n2026-11-02;13:00;T-101;Frites;4,00;10\n",
      today: TODAY,
    });
    expect(v2.ok).toBe(false);
    if (!v2.ok)
      expect(v2.errors[0]).toMatchObject({
        line: 2,
        column: "reference",
        message: expect.stringMatching(/ticket T-101 du 02\/11\/2026 déjà importé \(import « ventes-v2\.csv »/),
      });
    const v1 = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "v1-sur-v2.csv",
      content: "date;reference;montant_ttc;taux_tva\n2026-11-02;T-102;3,00;20\n",
      today: TODAY,
    });
    expect(v1.ok).toBe(false);
    if (!v1.ok) expect(v1.errors[0]!.message).toMatch(/ticket T-102 du 02\/11\/2026 déjà importé/);
    // v2 sur un ticket importé en v1 (autre établissement) : refusé aussi.
    const v2OnV1 = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "v2-sur-v1.csv",
      format: "v2",
      content: "date;heure;reference;produit;montant_ttc;taux_tva\n2026-11-02;12:00;T-100;Plat;110,00;10\n",
      today: TODAY,
    });
    expect(v2OnV1.ok).toBe(false);
    // v1 sur v1 sans lot v2 : comportement historique (un nouveau ticket passe).
    const v1ok = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "v1-b.csv",
      content: "date;reference;montant_ttc;taux_tva\n2026-11-02;T-100;5,00;10\n",
      today: TODAY,
    });
    expect(v1ok.ok).toBe(true);
  });

  it("empreinte de ligne commune v1/v2 : une vente sans champ enrichi déjà importée en v1 est reconnue", async () => {
    const r = await importSalesFile(A.ctx, {
      establishmentId: est2,
      fileName: "v2-meme-ligne.csv",
      format: "v2",
      content:
        "date;reference;categorie;montant_ttc;taux_tva;mode_paiement;heure\n2026-11-02;T-100;Cuisine;110,00;10;CB;\n",
      today: TODAY,
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]!.message).toMatch(/vente déjà importée \(ticket T-100/);
  });

  it("les lignes de paiement sont immuables (trigger)", async () => {
    const [p] = await listSalePayments(A.ctx, [est], nov);
    await expect(
      db.update(schema.salesPayments).set({ amountTtc: "1.00" }).where(eq(schema.salesPayments.id, p!.id)),
    ).rejects.toThrow();
  });

  it("annulation : retire articles et paiements, audit ; le réimport fonctionne ensuite", async () => {
    const r = await revertImport(A.ctx, batchId, "test annulation", new Date("2026-11-29T10:00:00Z"));
    expect(r.removed).toBe(6);
    expect(await listSalePayments(A.ctx, [est], nov)).toEqual([]);
    const [a] = (await audits("sales.revert")).filter((x) => x.entityId === batchId);
    expect(a!.before).toMatchObject({ source: "csv_altair_v2", payments: 2 });
    expect(a!.after).toMatchObject({ removed: 6, removedPayments: 2 });
    const again = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes-v2.csv",
      content: FIXTURE,
      today: TODAY,
    });
    expect(again).toMatchObject({ ok: true, payments: 2 });
  });

  it("droits et cloisonnement de l'import", async () => {
    await expect(
      importSalesFile(
        { ...A.ctx, role: "viewer" },
        { establishmentId: est, fileName: "x.csv", content: FIXTURE, today: TODAY },
      ),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      importSalesFile(B.ctx, { establishmentId: est, fileName: "x.csv", content: FIXTURE, today: TODAY }),
    ).rejects.toThrow(PermissionDeniedError);
    expect(await listSalePayments(B.ctx, [estB], nov)).toEqual([]);
    const leak = await listSalePayments(B.ctx, [est], nov);
    expect(leak).toEqual([]); // filtrage organization_id
  });
});

describe("Réglages des ventes (familles, horaires)", () => {
  let cuisine: string, boissons: string;

  it("familles : création, nom unique, audit ; viewer et membre restreint refusés", async () => {
    cuisine = await saveFamily(A.ctx, { name: "Cuisine" });
    boissons = await saveFamily(A.ctx, { name: "Boissons" });
    await expect(saveFamily(A.ctx, { name: "cuisine" })).rejects.toThrow(SalesSettingsError);
    await expect(saveFamily({ ...A.ctx, role: "viewer" }, { name: "Vins" })).rejects.toThrow(PermissionDeniedError);
    await expect(saveFamily({ ...A.ctx, establishmentIds: [est] }, { name: "Vins" })).rejects.toThrow(
      PermissionDeniedError,
    );
    expect((await audits("sales.family.save")).length).toBe(2);
    expect(await createSuggestedFamilies(A.ctx)).toBe(4); // Cuisine existe déjà
    const { families, rules } = await listFamilies(A.ctx);
    expect(families.map((f) => f.name)).toEqual(expect.arrayContaining(["Cuisine", "Boissons", "Desserts", "Autres"]));
    expect(rules).toEqual([]); // aucune correspondance créée par les familles proposées
  });

  it("correspondances : upsert sur la clé normalisée, audit, suppression", async () => {
    await setFamilyRule(A.ctx, { kind: "category", label: "Cuisine", familyId: cuisine });
    await setFamilyRule(A.ctx, { kind: "category", label: "boissons", familyId: cuisine });
    await setFamilyRule(A.ctx, { kind: "category", label: " BOISSONS ", familyId: boissons }); // même clé : mise à jour
    const desserts = (await listFamilies(A.ctx)).families.find((f) => f.name === "Desserts")!.id;
    const ruleId = await setFamilyRule(A.ctx, { kind: "product", label: "Café gourmand", familyId: desserts });
    const { rules } = await listFamilies(A.ctx);
    expect(rules.filter((r) => r.matchKind === "category").map((r) => [r.matchKey, r.familyId])).toEqual([
      ["boissons", boissons],
      ["cuisine", cuisine],
    ]);
    expect((await audits("sales.family_rule.set")).length).toBe(4);
    await expect(
      setFamilyRule({ ...A.ctx, establishmentIds: [est] }, { kind: "product", label: "X", familyId: cuisine }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(setFamilyRule(B.ctx, { kind: "product", label: "X", familyId: cuisine })).rejects.toThrow(
      SalesSettingsError,
    ); // famille d'une autre organisation
    const tmp = await setFamilyRule(A.ctx, { kind: "product", label: "Burger", familyId: cuisine });
    await deleteFamilyRule(A.ctx, tmp);
    expect((await audits("sales.family_rule.delete")).length).toBe(1);
    expect(ruleId).toBeTruthy();
    const unmapped = await listUnmappedLabels(A.ctx, [est], "2026-09-01");
    expect(unmapped.categories).toEqual(["Desserts"]);
    expect(unmapped.products).toContain("Burger");
    expect(unmapped.products).not.toContain("Café gourmand");
  });

  it("horaires : validation, chevauchement, passage de minuit, périmètre", async () => {
    await saveServicePeriod(A.ctx, est, { name: "Midi", start: "11:00", end: "15:00" });
    await saveServicePeriod(A.ctx, est, { name: "Soir", start: "18:30", end: "23:00" });
    await expect(saveServicePeriod(A.ctx, est, { name: "Nuit", start: "22:00", end: "02:00" })).rejects.toThrow(
      /Chevauchement avec « Soir »/,
    );
    const nuit = await saveServicePeriod(A.ctx, est, { name: "Nuit", start: "23:00", end: "02:00" });
    await expect(saveServicePeriod(A.ctx, est, { name: "midi", start: "06:00", end: "07:00" })).rejects.toThrow(
      /existe déjà/,
    );
    await expect(saveServicePeriod(A.ctx, est, { name: "X", start: "25:00", end: "07:00" })).rejects.toThrow(/HH:MM/);
    await expect(
      saveServicePeriod({ ...A.ctx, establishmentIds: [est2] }, est, { name: "Brunch", start: "09:00", end: "11:00" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(
      saveServicePeriod({ ...A.ctx, role: "viewer" }, est, { name: "Brunch", start: "09:00", end: "11:00" }),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(listServicePeriods(B.ctx, [est])).rejects.toThrow(PermissionDeniedError);
    // Un membre restreint à l'établissement règle ses propres horaires.
    const tmp = await saveServicePeriod({ ...A.ctx, establishmentIds: [est] }, est, {
      name: "Brunch",
      start: "09:00",
      end: "11:00",
    });
    await deleteServicePeriod({ ...A.ctx, establishmentIds: [est] }, est, tmp);
    expect((await listServicePeriods(A.ctx, [est])).map((p) => p.name)).toEqual(["Midi", "Soir", "Nuit"]);
    expect(nuit).toBeTruthy();
    expect((await audits("sales.service_period.save")).length).toBe(4);
    expect((await audits("sales.service_period.delete")).length).toBe(1);
  });

  it("isolation : une autre organisation ne voit ni familles ni paiements", async () => {
    expect((await listFamilies(B.ctx)).families).toEqual([]);
    await expect(archiveFamily(B.ctx, cuisine)).rejects.toThrow(SalesSettingsError);
  });

  it("recréer une famille archivée la restaure (même famille), au lieu d'un refus « existe déjà » invisible", async () => {
    const vins = await saveFamily(A.ctx, { name: "Vins" });
    await archiveFamily(A.ctx, vins);
    expect((await listFamilies(A.ctx)).families.map((f) => f.name)).not.toContain("Vins");
    expect(await saveFamily(A.ctx, { name: "vins" })).toBe(vins);
    expect((await listFamilies(A.ctx)).families.find((f) => f.id === vins)).toMatchObject({
      name: "vins",
      archivedAt: null,
    });
    await archiveFamily(A.ctx, vins);
  });

  it("C07-074 : renommer une famille archivée entre-temps ne la remet pas en service", async () => {
    const cave = await saveFamily(A.ctx, { name: "Cave" });
    await archiveFamily(A.ctx, cave);
    await expect(saveFamily(A.ctx, { id: cave, name: "Cave à vins" })).rejects.toThrow(/vient d'être archivée/);
    const all = (await listFamilies(A.ctx, { includeArchived: true })).families;
    expect(all.find((f) => f.id === cave)).toMatchObject({ name: "Cave", archivedAt: expect.any(Date) });
  });

  it("C07-075 : une famille ajoutée se range à la fin, une famille remise en service ou renommée garde sa place", async () => {
    const place = async (id: string) =>
      (await listFamilies(A.ctx, { includeArchived: true })).families.find((f) => f.id === id)!.sortOrder;
    const a = await saveFamily(A.ctx, { name: "Épicerie" });
    const b = await saveFamily(A.ctx, { name: "Glaces" });
    expect((await listFamilies(A.ctx)).families.at(-1)!.id).toBe(b);
    const avant = await place(a);
    await saveFamily(A.ctx, { id: a, name: "Épicerie fine" });
    await archiveFamily(A.ctx, a);
    expect(await saveFamily(A.ctx, { name: "Épicerie fine" })).toBe(a);
    expect(await place(a)).toBe(avant);
    for (const id of [a, b]) await archiveFamily(A.ctx, id);
  });

  it("C07-075 : la même famille ajoutée deux fois au même instant, le refus est clair", async () => {
    const r = await Promise.allSettled([1, 2, 3, 4].map(() => saveFamily(A.ctx, { name: "Traiteur" })));
    for (const x of r) if (x.status === "rejected") expect(x.reason).toBeInstanceOf(SalesSettingsError);
    const mine = (await listFamilies(A.ctx)).families.filter((f) => f.name === "Traiteur");
    expect(mine).toHaveLength(1);
    await archiveFamily(A.ctx, mine[0]!.id);
  });
});

describe("getSalesMetrics de bout en bout (v2)", () => {
  it("familles, services (fichier puis horaires), heures, remises, offerts, tickets réels, paiements", async () => {
    const m = await getSalesMetrics(A.ctx, [est], nov);
    expect(m.tickets).toMatchObject({ value: "4", reliability: "high" });
    expect(m.averageTicketTtc.value).toBe("19.38"); // 77,50 ÷ 4
    // Famille : produit « Café gourmand » → Desserts ; catégories Cuisine et Boissons.
    expect(m.byFamily.rows.map((r) => [r.label, r.ttc.value])).toEqual([
      ["Cuisine", "43.50"],
      ["Boissons", "34.00"],
      ["Desserts", "0.00"],
    ]);
    expect(m.byFamily.coverage.value).toBe("100.00");
    // Service : « Midi » du fichier ; 19:05 → Soir, 23:40 → Nuit, 00:20 → Nuit (horaires appliqués à la lecture).
    expect(m.byService.rows.map((r) => [r.label, r.ttc.value])).toEqual([
      ["Midi", "39.00"],
      ["Nuit", "24.00"],
      ["Soir", "14.50"],
    ]);
    expect(m.byHour.rows.map((r) => r.label)).toEqual(["12 h", "19 h", "23 h", "00 h"]);
    expect(m.discountsTtc).toMatchObject({ value: "2.00", reliability: "high" });
    expect(m.compsTtc.value).toBe("6.50");
    expect(m.paymentSplit.map((p) => [p.method, p.ttc.value])).toEqual([
      ["CB", "62.50"],
      ["Espèces", "15.00"],
    ]);
    expect(m.paymentSingleMethodLimit).toBe(false);
    expect(m.unavailable).toEqual([]);
    // Owner : détail par serveur visible ; rôle sans team.view : masqué.
    expect(m.byServer.rows.map((r) => r.label)).toEqual(["Julie", "Marc"]);
    const acc = await getSalesMetrics({ ...A.ctx, role: "viewer" }, [est], nov);
    expect(acc.serverHidden).toBe(true);
    expect(acc.byServer.rows).toEqual([]);
  });
});

describe("Calculs en base (TEC-001) : mêmes chiffres que le calcul ligne à ligne", () => {
  const strip = (f: { computedAt?: string; evidence: string[] }) => ({
    ...f,
    computedAt: "",
    evidence: [...f.evidence].sort(),
  });
  it("tickets et tickets moyens : SQL = calcul JavaScript (v1, v2, mélange, période vide)", async () => {
    const { getTicketMetrics } = await import("@/lib/services/steering/reporting-ventes");
    for (const ids of [[est], [est2], [est, est2]]) {
      for (const period of [nov, { from: "2026-11-02", to: "2026-11-02" }, { from: "2025-01-01", to: "2025-01-31" }]) {
        const [js, db2] = await Promise.all([
          getSalesMetrics(A.ctx, ids, period),
          getTicketMetrics(A.ctx, ids, period),
        ]);
        for (const k of ["tickets", "averageTicketTtc", "averageTicketHt"] as const)
          expect(strip(db2[k]), `${k} ${ids.length} ${period.from}`).toEqual(strip(js[k]));
      }
    }
  });

  it("totaux du résultat estimé agrégés en base : sommes, couverts et nombre de lignes identiques", async () => {
    const { listSalesTotals } = await import("@/lib/services/finance/sales");
    const { Money } = await import("@/lib/finance");
    const raw = await listSales(A.ctx, [est, est2], nov);
    const agg = await listSalesTotals(A.ctx, [est, est2], nov);
    expect(agg.length).toBeLessThanOrEqual(raw.length);
    const sum = (xs: string[]) => Money.sum(xs.map((x) => Money.of(x))).toFixed();
    expect(sum(agg.map((x) => x.amountHt))).toBe(sum(raw.map((x) => x.amountHt)));
    expect(sum(agg.map((x) => x.amountTtc))).toBe(sum(raw.map((x) => x.amountTtc)));
    expect(agg.reduce((a, x) => a + x.lines, 0)).toBe(raw.length);
    expect(agg.filter((x) => x.covers !== null).reduce((a, x) => a + x.lines, 0)).toBe(
      raw.filter((x) => x.covers !== null).length,
    );
    expect(agg.reduce((a, x) => a + (x.covers ?? 0), 0)).toBe(raw.reduce((a, x) => a + (x.covers ?? 0), 0));
  });

  it("garde-fou mémoire : au-delà du plafond, le détail ligne à ligne est refusé avec un message ; les totaux restent calculés en base", async () => {
    const { SALES_DETAIL_MAX_LINES, SalesVolumeError } = await import("@/lib/services/finance/sales");
    const { getOperatingResult } = await import("@/lib/services/steering/reporting");
    const { getTicketMetrics } = await import("@/lib/services/steering/reporting-ventes");
    const [b] = await db
      .select({ id: schema.salesImportBatches.id })
      .from(schema.salesImportBatches)
      .where(eq(schema.salesImportBatches.establishmentId, est2));
    const jan = { from: "2025-01-01", to: "2025-01-31" };
    await pool.query(
      `INSERT INTO sales_entries (organization_id, establishment_id, batch_id, business_date, ticket_ref, amount_ht, vat_rate, vat_amount, amount_ttc, row_hash)
      SELECT $1, $2, $3, DATE '2025-01-01' + ((g / 3) % 31), 'V-' || (g / 3), 10, 0.1, 1, 11, 'volume-' || g FROM generate_series(1, $4::int) g`,
      [A.org.id, est2, b!.id, SALES_DETAIL_MAX_LINES + 1],
    );
    const t0 = process.memoryUsage().rss;
    await expect(listSales(A.ctx, [est2], jan)).rejects.toBeInstanceOf(SalesVolumeError);
    // Refus avant de lire les paiements, qui ne serviraient à rien (C10-139).
    const lectures = vi.spyOn(Client.prototype, "query");
    await expect(getSalesMetrics(A.ctx, [est2], jan)).rejects.toThrow(/Réduisez la période/);
    await expect(listTickets(A.ctx, [est2], jan)).rejects.toThrow(/Réduisez la période/);
    const textes = lectures.mock.calls.map(([q]) =>
      typeof q === "string" ? q : ((q as unknown as { text?: string })?.text ?? ""),
    );
    lectures.mockRestore();
    expect(textes.filter((t) => t.includes('"sales_payments"."amount_ttc"'))).toEqual([]);
    expect(textes.length).toBeGreaterThan(0);
    const r = await getOperatingResult(A.ctx, [est2], jan);
    expect(r.revenueHt.value).toBe(
      new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 2 }).format(
        (SALES_DETAIL_MAX_LINES + 1) * 10,
      ),
    );
    expect((await getTicketMetrics(A.ctx, [est2], jan)).tickets.value).toBe(
      String(Math.floor((SALES_DETAIL_MAX_LINES + 1) / 3) + 1),
    );
    // Mémoire bornée : les totaux agrégés en base ne chargent pas les lignes.
    expect(process.memoryUsage().rss - t0).toBeLessThan(200 * 1024 * 1024);
  }, 60_000);
});

describe("Horaires ajoutés au même instant", () => {
  it("C07-047 : six services qui se chevauchent, un seul passe", async () => {
    // Connexions déjà ouvertes : sinon la première écriture finit avant que les autres commencent.
    await Promise.all(Array.from({ length: 6 }, () => db.execute(sql`SELECT pg_sleep(0.05)`)));
    const tous = await Promise.allSettled(
      ["Matin", "Aube", "Réveil", "Marché", "Croissants", "Café"].map((name) =>
        saveServicePeriod(A.ctx, est, { name, start: "07:00", end: "10:00" }),
      ),
    );
    const ok = tous.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
    expect(ok).toHaveLength(1);
    await deleteServicePeriod(A.ctx, est, ok[0]!);
  });
});
