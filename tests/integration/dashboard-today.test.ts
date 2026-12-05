import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { dashboardToday } from "@/lib/services/dashboard-today";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-12-04";
const NOW = new Date("2026-12-04T10:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tableau");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const org = A.org.id;
  const [sup] = await db.insert(schema.suppliers).values({ organizationId: org, name: "Primeur Test", createdBy: A.userId }).returning();
  await db.insert(schema.purchaseOrders).values([
    { organizationId: org, establishmentId: est, supplierId: sup!.id, createdBy: A.userId, status: "draft", expectedDate: TODAY },
    { organizationId: org, establishmentId: est, supplierId: sup!.id, createdBy: A.userId, status: "sent", expectedDate: TODAY },
    { organizationId: org, establishmentId: est, supplierId: sup!.id, createdBy: A.userId, status: "received", expectedDate: TODAY },
  ]);
  await db.insert(schema.leads).values([
    { organizationId: org, establishmentId: est, title: "Anniversaire", eventDate: TODAY, guests: 12, contactName: "Julie Test", createdBy: A.userId, stage: "gagne" },
    { organizationId: org, establishmentId: est, title: "Perdu", eventDate: TODAY, guests: 40, contactName: "Max Test", createdBy: A.userId, stage: "perdu" },
    { organizationId: org, establishmentId: est, title: "Demain", eventDate: "2026-12-05", guests: 20, contactName: "Léa Test", createdBy: A.userId, stage: "nouveau" },
  ]);
  const [eq1] = await db.insert(schema.equipment).values({ organizationId: org, establishmentId: est, name: "Chambre froide", kind: "froid", createdBy: A.userId }).returning();
  await db.insert(schema.maintenanceIssues).values([
    { organizationId: org, establishmentId: est, equipmentId: eq1!.id, title: "Ne refroidit plus", severity: "bloquant", reportedBy: A.userId },
    { organizationId: org, establishmentId: est, equipmentId: eq1!.id, title: "Joint usé", severity: "mineur", reportedBy: A.userId },
    { organizationId: org, establishmentId: est, equipmentId: eq1!.id, title: "Réparé", severity: "bloquant", status: "resolu", reportedBy: A.userId },
  ]);
  const quote = { organizationId: org, establishmentId: est, title: "Séminaire", clientName: "Test SAS", issuedOn: "2026-11-20", validUntil: "2026-12-20", totalHt: "1250.00", totalVat: "250.00", totalTtc: "1500.00", createdBy: A.userId };
  await db.insert(schema.quotes).values([
    { ...quote, number: "D-1", status: "accepte", depositAmount: "450.00" },
    { ...quote, number: "D-2", status: "accepte", depositAmount: "300.00", depositReceivedOn: "2026-11-25" },
    { ...quote, number: "D-3", status: "envoye", depositAmount: "200.00" },
  ]);
});
afterAll(async () => { await pool.end(); });

describe("widgets du jour du tableau de bord (V2 § 2)", () => {
  it("compte groupes, commandes, pannes et acomptes du périmètre ; ventes absentes = Donnée manquante, jamais 0", async () => {
    const d = await dashboardToday(A.ctx, [est], TODAY, NOW);
    expect(d.groups).toEqual({ count: 1, guests: 12, names: ["Julie Test"] });
    expect(d.orders).toEqual({ drafts: 1, awaiting: 1 });
    expect(d.maintenance).toEqual({ blocking: 1, open: 2 });
    expect(d.deposits).toEqual({ count: 1, amountTtc: "450.00" });
    expect(d.sales!.ttc.value).toBeNull();
    expect(d.sales!.ttc.status).toBe("missing");
    expect(d.sales!.targetHt.value).toBeNull();
    expect(d.sales!.gapHt.value).toBeNull();
    expect(d.sales!.n1Day).toBe("2025-12-05");
    expect(d.payroll).not.toBeNull();
  });

  it("droits : le chef ne voit ni ventes ni masse salariale ni devis ; une autre organisation ne voit rien", async () => {
    const chef = await dashboardToday({ ...A.ctx, role: "chef" }, [est], TODAY, NOW);
    expect(chef.sales).toBeNull();
    expect(chef.payroll).toBeNull();
    expect(chef.deposits).toBeNull();
    expect(chef.orders).toEqual({ drafts: 1, awaiting: 1 });
    // Établissement d'une autre organisation passé de force : filtré par organisation.
    const other = await dashboardToday(B.ctx, [est], TODAY, NOW).catch((e: Error) => e);
    if (!(other instanceof Error)) {
      expect(other.orders).toEqual({ drafts: 0, awaiting: 0 });
      expect(other.groups!.count).toBe(0);
      expect(other.deposits).toEqual({ count: 0, amountTtc: null });
    }
  });
});
