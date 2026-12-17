import { describe, expect, it } from "vitest";
import { classifyColumn, domainOf, previewCell, SAFE_TABLE } from "@/lib/platform/db-catalog";
import { auditTypesFor } from "@/lib/services/platform/db-explorer";

/** Lot 4 Base de données (v0.491) : catalogue des colonnes, masquage de l'aperçu. */
describe("catalogue de la base", () => {
  it("range les tables dans leur domaine", () => {
    expect(domainOf("employees")).toBe("rh");
    expect(domainOf("purchase_orders")).toBe("achats");
    expect(domainOf("temperature_readings")).toBe("haccp");
    expect(domainOf("audit_log")).toBe("securite");
    expect(domainOf("reservations")).toBe("clients");
    expect(domainOf("pennylane_records")).toBe("finance");
    expect(domainOf("table_inconnue")).toBeNull();
  });

  it("repère les données personnelles et les secrets ; un nom de chose n'est pas une personne", () => {
    expect(classifyColumn("employees", "first_name", "text")).toBe("personnel");
    expect(classifyColumn("employees", "birth_date", "date")).toBe("personnel");
    expect(classifyColumn("customers", "email", "text")).toBe("personnel");
    expect(classifyColumn("reservations", "name", "text")).toBe("personnel");
    expect(classifyColumn("suppliers", "name", "text")).toBe("normal");
    expect(classifyColumn("employees", "iban_enc", "text")).toBe("secret");
    expect(classifyColumn("users", "password_hash", "text")).toBe("secret");
    expect(classifyColumn("purchase_orders", "emailed_at", "timestamp with time zone")).toBe("normal");
    expect(classifyColumn("automation_runs", "emailed", "boolean")).toBe("normal");
    expect(classifyColumn("shifts", "start_date", "date")).toBe("normal");
    expect(classifyColumn("employees", "gender", "text")).toBe("personnel");
    expect(classifyColumn("employees", "work_permit_type", "text")).toBe("personnel");
    expect(classifyColumn("employees", "reinforced_medical", "boolean")).toBe("personnel");
  });

  it("l'aperçu ne montre jamais une valeur personnelle ou secrète, coupe les textes longs", () => {
    expect(previewCell("employees", "last_name", "Durand", "text")).toBe("••••");
    expect(previewCell("employees", "iban_enc", "x", "text")).toBe("[secret]");
    expect(previewCell("suppliers", "name", "x".repeat(200), "text")).toHaveLength(80);
    expect(previewCell("x", "y", null)).toBe("—");
  });

  it("n'accepte qu'un nom de table simple", () => {
    expect(SAFE_TABLE.test("purchase_orders")).toBe(true);
    expect(SAFE_TABLE.test("users; drop table users")).toBe(false);
    expect(SAFE_TABLE.test('"users"')).toBe(false);
  });

  it("relie une table à ses événements du journal", () => {
    expect(auditTypesFor("employees")).toContain("employee");
    expect(auditTypesFor("companies")).toContain("company");
  });
});
