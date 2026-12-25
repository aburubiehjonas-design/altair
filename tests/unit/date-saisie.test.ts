import { describe, expect, it } from "vitest";
import { anneeRefusee } from "@/lib/web/date-saisie";
import { parseAuditFilters } from "@/lib/services/compliance/audit-journal";

describe("dates impossibles (tours 35 et 36)", () => {
  it("refuse une année tapée sur deux chiffres ou avec un chiffre de trop", () => {
    expect(anneeRefusee("0026-12-23")).toContain("0026");
    expect(anneeRefusee("20266-12-23")).toContain("20266");
    expect(anneeRefusee("0026-12-23T10:00")).not.toBeNull();
  });
  it("laisse passer une date normale, un champ vide et une naissance ancienne", () => {
    for (const v of ["", "2026-12-23", "1948-02-01", "2026-12-23T10:00"]) expect(anneeRefusee(v)).toBeNull();
  });
  it("journal : un jour qui n'existe pas dans l'adresse est ignoré", () => {
    expect(parseAuditFilters({ du: "2026-02-31", au: "2026-12-23" })).toMatchObject({ from: null, to: "2026-12-23" });
  });
});
