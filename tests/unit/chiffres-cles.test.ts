import { describe, expect, it } from "vitest";
import { addMonths, moduleOfAction, retentionRate } from "@/lib/services/platform/data-room";
import { adminSections, activeAdminPage } from "@/app/(app)/plateforme/nav";

// Lot A « rachat » (v0.661) : règles pures des chiffres clés.
describe("chiffres clés", () => {
  it("range chaque action dans son module", () => {
    expect(moduleOfAction("temperature.record")).toBe("HACCP");
    expect(moduleOfAction("purchase_order.send")).toBe("Achats");
    expect(moduleOfAction("shift.create")).toBe("RH & Planning");
    expect(moduleOfAction("pennylane.sync")).toBe("Finance");
    expect(moduleOfAction("review.reply")).toBe("Marketing");
    expect(moduleOfAction("maintenance_issue.open")).toBe("Maintenance");
    expect(moduleOfAction("inconnu.truc")).toBe("Autre");
  });

  it("rétention : null tant que le mois n'est pas atteint ou sans inscrit, jamais 0 inventé", () => {
    expect(retentionRate(4, 3, true)).toBe(75);
    expect(retentionRate(3, 1, true)).toBe(33.3);
    expect(retentionRate(4, 0, true)).toBe(0);
    expect(retentionRate(4, 3, false)).toBeNull();
    expect(retentionRate(0, 0, true)).toBeNull();
  });

  it("décale les mois sur l'année", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(addMonths("2026-06", 6)).toBe("2026-12");
  });

  it("la page est rangée sous Clients", () => {
    const s = adminSections(false);
    expect(activeAdminPage(s, "/plateforme/chiffres")).toMatchObject({
      section: { key: "clients" },
      page: { href: "/plateforme/chiffres" },
    });
    expect(activeAdminPage(s, "/plateforme").page.href).toBe("/plateforme");
  });
});
