import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addMonths, moduleOfAction, NOT_ACTIVITY, retentionRate } from "@/lib/services/platform/data-room";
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
    // Gestes d'une famille générale, comptés dans leur module (C14-102).
    expect(moduleOfAction("purchase_credit_note.create")).toBe("Achats");
    expect(moduleOfAction("onboarding.employees_import")).toBe("RH & Planning");
    expect(moduleOfAction("onboarding.step_done")).toBe("Autre");
    expect(moduleOfAction("safety_device.check")).toBe("Administratif");
    expect(moduleOfAction("job_sheet.publish")).toBe("Administratif");
  });

  it("toute famille écrite au journal est rangée, ou laissée dans « Autre » exprès (C14-044)", () => {
    // Réglages du compte, demandes et outils communs à tous les modules.
    const COMMUNS =
      "organization establishment company connect member org onboarding tablet privacy_request retention feedback file mail integration ai automation dashboard task".split(
        " ",
      );
    const familles = new Set<string>();
    const lire = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = `${d}/${e.name}`;
        if (e.isDirectory()) lire(p);
        else if (/\.tsx?$/.test(e.name)) {
          const s = readFileSync(p, "utf8");
          if (s.includes("writeAudit")) for (const m of s.matchAll(/action: "([a-z_]+)\./g)) familles.add(m[1]!);
        }
      }
    };
    lire("src");
    expect(familles.size).toBeGreaterThan(80);
    const oubliees = [...familles].filter(
      (f) => moduleOfAction(f) === "Autre" && !COMMUNS.includes(f) && !(NOT_ACTIVITY as readonly string[]).includes(f),
    );
    expect(oubliees).toEqual([]);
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
