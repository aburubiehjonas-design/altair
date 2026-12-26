import { describe, expect, it } from "vitest";
import { moduleBar, moduleBarActive } from "@/components/shell/unified-tab-bar";
import type { NavCategory } from "@/lib/shell/categories";
import { replacementCandidates } from "@/lib/team/planning";

const cat = (code: string, label: string, hrefs: string[]): NavCategory =>
  ({
    code,
    label,
    icon: "Circle",
    href: hrefs[0]!,
    entries: hrefs.map((href) => ({ href, label: href, icon: "Circle", also: [] })),
  }) as unknown as NavCategory;

const CATS = [
  cat("pilotage", "Pilotage", ["/alertes"]),
  cat("haccp", "HACCP", ["/haccp", "/haccp/releves"]),
  cat("rh", "RH & Planning", ["/planning", "/equipe"]),
  cat("achats", "Achats", ["/achats/accueil", "/achats/catalogue", "/stocks"]),
  cat("marketing", "Marketing", ["/reputation"]),
  cat("reglages", "Réglages", ["/administration"]),
];

describe("audit UX lot 2 : une seule barre au téléphone (B1)", () => {
  it("Accueil puis trois modules, la même barre sur chaque page d'un module déjà montré", () => {
    for (const path of ["/", "/haccp/releves", "/planning", "/achats/catalogue", "/stocks"])
      expect(moduleBar(path, CATS, "/").map((t) => t.label)).toEqual(["Accueil", "HACCP", "Planning", "Achats"]);
  });
  it("le module de la page reste visible même au-delà de trois", () => {
    expect(moduleBar("/reputation", CATS, "/").map((t) => t.code)).toEqual(["accueil", "haccp", "rh", "marketing"]);
  });
  it("onglet allumé : le module de la page, Accueil sur l'accueil et le pilotage", () => {
    const tabs = moduleBar("/stocks", CATS, "/");
    expect(moduleBarActive("/stocks", CATS, tabs)).toBe("achats");
    expect(moduleBarActive("/", CATS, moduleBar("/", CATS, "/"))).toBe("accueil");
    expect(moduleBarActive("/alertes", CATS, moduleBar("/alertes", CATS, "/"))).toBe("accueil");
    expect(moduleBarActive("/administration", CATS, moduleBar("/administration", CATS, "/"))).toBeNull();
  });
});

describe("audit UX lot 2 : remplaçants proposés (B2)", () => {
  const row = (id: string, team: string, minutes: number, absent: string[] = []) => ({
    employee: { id, firstName: id, lastName: "Nom", team, archivedAt: null },
    absences: absent.map((date) => ({ date })),
    minutes,
  });
  it("même équipe, ni en shift ni absent ce jour-là, le moins chargé d'abord, trois au plus", () => {
    const rows = [
      row("Ana", "Salle", 1200),
      row("Bob", "Salle", 600),
      row("Cyd", "Salle", 300, ["2026-12-21"]),
      row("Dan", "Cuisine", 0),
      row("Eve", "Salle", 900),
      row("Fay", "Salle", 100),
      row("Gus", "Salle", 50),
    ];
    const shifts = [
      { date: "2026-12-21", employeeId: "Gus" },
      { date: "2026-12-22", employeeId: "Fay" },
    ];
    expect(replacementCandidates(rows, shifts, "2026-12-21", "Salle").map((r) => r.id)).toEqual(["Fay", "Bob", "Eve"]);
  });
});
