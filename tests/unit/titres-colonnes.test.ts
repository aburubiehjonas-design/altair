import { describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { columnLabel } from "@/lib/compliance/journal-fields";

// Audit 360°, chantier 07, C07-063 : l'archive complète montrait « first_name;birth_date;archived_at… ».
describe("titres de colonnes de l'archive complète", () => {
  it("français suivi du nom d'origine ; une colonne technique garde son nom", () => {
    expect(columnLabel("first_name")).toBe("prénom (first_name)");
    expect(columnLabel("nap_hash")).toBe("nap_hash");
    expect(columnLabel("constructor")).toBe("constructor");
  });

  it("les tableaux les plus demandés sont presque entièrement traduits", () => {
    for (const t of [
      schema.employees,
      schema.employeeContracts,
      schema.shifts,
      schema.suppliers,
      schema.customers,
      schema.recipes,
      schema.purchaseInvoices,
      schema.purchaseOrders,
      schema.reservations,
      schema.temperatureReadings,
    ]) {
      const cols = Object.values(getTableColumns(t)).map((c) => c.name);
      const bare = cols.filter((c) => columnLabel(c) === c && !/_(enc|hash|token)$/.test(c));
      expect(bare.length / cols.length, bare.join(", ")).toBeLessThan(0.15);
    }
  });
});
