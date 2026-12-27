import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { schema } from "@/lib/db/pool";
import { classifyColumn, domainOf, previewCell, previewShowsValue, SAFE_TABLE } from "@/lib/platform/db-catalog";
import { domainOfEntity } from "@/lib/services/platform/db-cube";
import { auditTypesFor, whoLabel } from "@/lib/services/platform/db-explorer";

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

  it("chaque type écrit au journal a son domaine dans le cube, le même que sa table (C14-048)", () => {
    const out = execFileSync("grep", ["-rhoE", 'entityType: "[a-z_]+"', "src"], { encoding: "utf8" });
    const types = [...new Set([...out.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!))];
    expect(types.length).toBeGreaterThan(100);
    expect(types.filter((t) => domainOfEntity(t) === "Autres")).toEqual([]);
    expect(domainOfEntity("sales_guide")).toBe("RH et planning");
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

  it("salaire, prime, motif d'absence, mutuelle et code de carte client sont masqués, même en nombre ou en code (C13-049)", () => {
    for (const [t, c, ty] of [
      ["employee_contracts", "hourly_rate_gross", "numeric"],
      ["employee_contracts", "monthly_gross", "numeric"],
      ["payroll_bonuses", "amount_gross", "numeric"],
      ["payroll_deductions", "amount", "numeric"],
      ["payroll_deductions", "kind", "text"],
      ["planning_absences", "kind", "text"],
      ["absence_requests", "kind", "text"],
      ["employee_health_coverages", "kind", "text"],
      ["employee_files", "category", "text"],
      ["loyalty_cards", "code", "text"],
      ["employees", "registry_number", "integer"],
      ["candidates", "rating", "smallint"],
      ["employee_skills", "level", "smallint"],
    ] as const) {
      expect(classifyColumn(t, c, ty), `${t}.${c}`).toBe("personnel");
      expect(previewShowsValue(t, c, ty), `${t}.${c}`).toBe(false);
    }
    expect(previewShowsValue("employee_contracts", "kind", "text")).toBe(true);
    expect(previewShowsValue("purchase_invoices", "kind", "text")).toBe(true);
  });

  it("une personne citée dans un registre ou un document est comptée comme donnée personnelle (C14-150)", () => {
    for (const [t, c] of [
      ["employees", "account_holder"],
      ["accident_records", "person_name"],
      ["accident_records", "witness"],
      ["employee_contracts", "replaced_person"],
      ["lab_visits", "technician_name"],
      ["signature_requests", "signed_name"],
      ["sales_entries", "server_name"],
      ["reviews", "author"],
      ["users", "username"],
    ] as const)
      expect(classifyColumn(t, c, "text"), `${t}.${c}`).toBe("personnel");
    for (const [t, c] of [
      ["trace_labels", "supplier_name"],
      ["bank_accounts", "bank_name"],
      ["business_documents", "file_name"],
      ["feedback_items", "author_role"],
      ["kitchen_labels", "product_label"],
    ] as const)
      expect(classifyColumn(t, c, "text"), `${t}.${c}`).toBe("normal");
  });

  it("l'aperçu ne montre jamais une valeur personnelle ou secrète, coupe les textes longs", () => {
    expect(previewCell("employees", "last_name", "Durand", "text")).toBe("••••");
    expect(previewCell("employees", "iban_enc", "x", "text")).toBe("[secret]");
    expect(previewCell("suppliers", "name", "x".repeat(200), "text")).toHaveLength(80);
    expect(previewCell("x", "y", null)).toBe("—");
    // « Non » n'est pas une case vide (C14-249).
    expect(previewCell("organizations", "is_demo", false, "boolean")).toBe("Non");
    expect(previewCell("organizations", "is_demo", true, "boolean")).toBe("Oui");
    expect(previewCell("organizations", "is_demo", null, "boolean")).toBe("—");
    expect(previewCell("employees", "created_at", new Date("2026-12-31T23:30:00Z"), "timestamp with time zone")).toBe(
      "01/01/2027 00:30",
    );
  });

  it("aperçu en liste blanche : aucun texte libre d'un restaurant n'est lu (audit admin AA-01, v0.580)", () => {
    // Colonnes trouvées visibles par l'audit du 18/12/2026 : textes libres pouvant contenir une personne.
    const libres: [string, string, string][] = [
      ["reviews", "author", "text"],
      ["reviews", "text", "text"],
      ["reviews", "reply_text", "text"],
      ["email_outbox", "text", "text"],
      ["email_outbox", "subject", "text"],
      ["mail_messages", "body_text", "text"],
      ["mail_messages", "to_text", "text"],
      ["employee_reviews", "summary", "text"],
      ["employee_contracts", "replaced_person", "text"],
      ["bank_transactions", "label", "text"],
      ["planning_day_notes", "text", "text"],
      ["ai_messages", "content", "text"],
      ["pennylane_records", "raw", "jsonb"],
      ["delivery_note_scans", "extracted", "jsonb"],
      ["price_request_suppliers", "answered_name", "text"],
      ["register_entries", "observations", "text"],
      ["feedback_pulses", "answer", "text"],
    ];
    for (const [t, c, ty] of libres) {
      expect(previewShowsValue(t, c, ty), `${t}.${c}`).toBe(false);
      // Masqué dans tous les cas : « •••• » depuis que ces colonnes sont reconnues comme personnelles (C14-150).
      expect(previewCell(t, c, "Claire Martin", ty)).toMatch(/^(\[texte\]|••••)$/);
    }
    expect(previewShowsValue("reviews", "source", "text")).toBe(true);
    expect(previewShowsValue("purchase_orders", "status", "text")).toBe(true);
    expect(previewShowsValue("suppliers", "name", "text")).toBe(true);
    expect(previewShowsValue("purchase_orders", "total_ht", "numeric")).toBe(true);
    expect(previewShowsValue("shifts", "start_date", "date")).toBe(true);
    expect(previewCell("reviews", "author", false, "text")).toBe("—");
  });

  it("« Qui a fait quoi » donne le rôle, jamais le nom (AA-06)", () => {
    expect(whoLabel(null)).toBeNull();
    expect(whoLabel("altair")).toBe("Équipe ALTAIR");
    expect(whoLabel("owner")).toMatch(/Propriétaire/);
    expect(whoLabel("inconnu")).toBe("Un compte");
  });

  it("n'accepte qu'un nom de table simple", () => {
    expect(SAFE_TABLE.test("purchase_orders")).toBe(true);
    expect(SAFE_TABLE.test("users; drop table users")).toBe(false);
    expect(SAFE_TABLE.test('"users"')).toBe(false);
  });

  it("relie une table à ses événements du journal", () => {
    expect(auditTypesFor("employees")).toContain("employee");
    expect(auditTypesFor("companies")).toContain("company");
    // « period_clos » et « payslip_batche » n'existent pas : la fiche affirmait « Aucun événement » (C14-106).
    expect(auditTypesFor("period_closes")).toContain("period_close");
    expect(auditTypesFor("payslip_batches")).toContain("payslip_batch");
    expect(auditTypesFor("stock_losses")).toContain("stock_loss");
  });

  it("aucun type du journal sans table, sauf ceux qui n'en ont pas", () => {
    const known = new Set(
      Object.values(schema).flatMap((t: unknown) => (is(t, PgTable) ? auditTypesFor(getTableName(t)) : [])),
    );
    const used = new Set(
      readdirSync("src", { recursive: true, encoding: "utf8" })
        .filter((f) => /\.tsx?$/.test(f))
        .flatMap((f) => [...readFileSync(`src/${f}`, "utf8").matchAll(/entityType: "([a-z_]+)"/g)].map((m) => m[1]!)),
    );
    expect(used.size).toBeGreaterThan(100);
    // Gestes sans fiche : consultation de la base, export du studio, plateforme, base Achats.
    const without = ["db_cube", "db_table", "pdf_studio", "platform", "platform_catalog"];
    expect([...used].filter((t) => !known.has(t)).sort()).toEqual(without);
  });
});
