import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { importSalesFile, revertImport } from "@/lib/services/finance/sales";
import { getSalesDetail, getTicket, listTickets } from "@/lib/services/finance/sales-detail";
import { globalSearch } from "@/lib/services/core/search";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement (fixture partagée avec sales-v2.test.ts).
const FIXTURE = readFileSync(path.join(import.meta.dirname, "../fixtures/ventes-v2.csv"), "utf8");
const TODAY = "2026-11-29";
const nov = { from: "2026-11-01", to: "2026-11-30" };
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string, batchId: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Detail");
  B = await makeTenant("Voisin");
  est = (
    await createEstablishment(A.ctx, {
      companyId: (await createCompany(A.ctx, { legalName: "Détail SAS" })).id,
      name: "Détail Paris",
    })
  ).id;
  estB = (
    await createEstablishment(B.ctx, {
      companyId: (await createCompany(B.ctx, { legalName: "Voisin SAS" })).id,
      name: "Voisin",
    })
  ).id;
  const r = await importSalesFile(A.ctx, {
    establishmentId: est,
    fileName: "ventes-v2.csv",
    content: FIXTURE,
    today: TODAY,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  batchId = r.batchId;
});
afterAll(async () => {
  await pool.end();
});

describe("Ventes détaillées (FIN-SALES-006 à 009)", () => {
  it("analyse à partir des ventes importées : tickets, produits, services, serveurs, tables, canaux", async () => {
    const d = await getSalesDetail(A.ctx, [est], nov, { compare: { from: "2026-10-01", to: "2026-10-31" } });
    expect(d.kpis.tickets.value).toBe("4");
    expect(d.kpis.revenueTtc.value).toBe("77.50");
    expect(d.products.rows[0]!.label).toBe("Plat du jour");
    expect(d.products.rows.find((p) => p.label === "Bière")!.quantity.value).toBe("4.000");
    expect(d.products.rows[0]!.previousHt.value).toBeNull(); // aucune vente en octobre : Donnée manquante, pas 0
    expect(d.services.rows.map((r) => r.label)).toContain("Midi");
    expect(d.servers!.rows.map((r) => r.label).sort()).toEqual(["Julie", "Marc"]);
    expect(d.tables.rows.map((r) => r.label)).toEqual(["4", "12"]);
    expect(d.channels.rows.map((r) => r.label).sort()).toEqual(["Livraison", "Sur place", "À emporter"].sort());
    expect(d.heatmap.hours.length).toBeGreaterThan(0);
  });

  it("liste et détail des tickets, recherche par produit, paiements rattachés", async () => {
    const all = await listTickets(A.ctx, [est], nov);
    expect(all.total).toBe(4);
    // Choix des filtres : les mêmes que Ventes détaillées, sans relire les ventes, et sans dépendre de la recherche.
    const { options } = await getSalesDetail(A.ctx, [est], nov);
    expect(all.options).toEqual(options);
    expect(options.servers.length).toBeGreaterThan(0);
    const wine = await listTickets(A.ctx, [est], nov, { search: "vin" });
    expect(wine.options).toEqual(options);
    expect(wine.rows.map((t) => t.ticketRef)).toEqual(["T-100"]);
    const t = await getTicket(A.ctx, est, "2026-11-02", "T-100");
    expect(t!.ticket).toMatchObject({ ttc: "39.00", covers: 2, table: "12", servers: ["Julie"] });
    expect(t!.ticket.payments).toHaveLength(2);
    expect(t!.batches.map((b) => b.fileName)).toEqual(["ventes-v2.csv"]);
    expect(await getTicket(A.ctx, est, "2026-11-02", "INCONNU")).toBeNull();
  });

  it("sans le droit Équipe : aucun nom de serveur, filtre serveur ignoré", async () => {
    const viewer = { ...A.ctx, role: "viewer" as const };
    const d = await getSalesDetail(viewer, [est], nov, { filters: { server: "Marc" } });
    expect(d.servers).toBeNull();
    expect(d.kpis.tickets.value).toBe("4");
    const l = await listTickets(viewer, [est], nov, { server: "Marc" });
    expect(l.options.servers).toEqual([]);
    expect(l.total).toBe(4);
    expect(l.rows.every((t) => t.servers.length === 0 && t.lines.every((x) => x.serverName === null))).toBe(true);
    const t = await getTicket(viewer, est, "2026-11-02", "T-100");
    expect(t!.ticket.servers).toEqual([]);
  });

  it("isolation : un autre client ne voit ni n'ouvre ces tickets ; rôle sans droit Ventes refusé", async () => {
    await expect(getSalesDetail(B.ctx, [est], nov)).rejects.toThrow();
    await expect(getTicket(B.ctx, est, "2026-11-02", "T-100")).rejects.toThrow();
    expect((await listTickets(B.ctx, [estB], nov)).total).toBe(0);
    await expect(listTickets({ ...A.ctx, role: "chef" }, [est], nov)).rejects.toThrow(PermissionDeniedError);
    const found = await globalSearch(B.ctx, "T-100", TODAY);
    expect(found.groups.find((g) => g.key === "tickets")).toBeUndefined();
  });

  it("recherche globale : un ticket importé se retrouve par son numéro", async () => {
    const r = await globalSearch(A.ctx, "T-10", TODAY);
    const g = r.groups.find((x) => x.key === "tickets")!;
    expect(g.items.map((i) => i.title)).toContain("Ticket T-100");
    expect(g.items[0]!.href).toMatch(/^\/ventes\/tickets\/detail\?/);
  });

  it("un import annulé disparaît de l'analyse", async () => {
    await revertImport(A.ctx, batchId, "test");
    const d = await getSalesDetail(A.ctx, [est], nov);
    expect(d.kpis.revenueHt).toMatchObject({ value: null, status: "missing" });
    expect((await listTickets(A.ctx, [est], nov)).total).toBe(0);
  });
});
