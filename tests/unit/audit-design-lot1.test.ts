import { describe, expect, it } from "vitest";
import { moduleBar, moduleBarActive } from "@/components/shell/unified-tab-bar";
import { listLabel } from "@/components/shell/sub-nav";
import type { NavCategory } from "@/lib/shell/categories";

const cat = (code: string, label: string, hrefs: string[]): NavCategory =>
  ({
    code,
    label,
    icon: "Circle",
    href: hrefs[0]!,
    entries: hrefs.map((href) => ({ href, label: href, icon: "Circle", also: [] })),
  }) as unknown as NavCategory;

const CATS = [
  cat("haccp", "HACCP", ["/haccp"]),
  cat("rh", "RH & Planning", ["/planning"]),
  cat("achats", "Achats", ["/achats/accueil"]),
  cat("marketing", "Marketing", ["/reputation"]),
  cat("reglages", "Réglages", ["/administration"]),
];
const codes = (path: string, last: string | null) => moduleBar(path, CATS, "/", 2, last).map((t) => t.code);

describe("audit design lot 1 : une seule navigation", () => {
  it("D-14 : hors module, la barre garde le dernier module ouvert au lieu de revenir au module par défaut", () => {
    expect(codes("/reputation", null)).toEqual(["accueil", "haccp", "marketing"]);
    expect(codes("/administration", "marketing")).toEqual(["accueil", "haccp", "marketing"]);
    expect(codes("/", "marketing")).toEqual(["accueil", "haccp", "marketing"]);
    // Sans module récent : barre par défaut, comme avant.
    expect(codes("/administration", null)).toEqual(["accueil", "haccp", "rh"]);
    // La page d'un module l'emporte toujours sur le dernier ouvert.
    expect(codes("/achats/accueil", "marketing")).toEqual(["accueil", "haccp", "achats"]);
  });
  it("D-14 : le module gardé n'est pas allumé sur une page hors module", () => {
    expect(
      moduleBarActive("/administration", CATS, moduleBar("/administration", CATS, "/", 2, "marketing")),
    ).toBeNull();
  });
  it("D-04 : la ligne « Page ▾ » nomme la liste quand le titre dit déjà la même chose", () => {
    expect(listLabel("Sections HACCP")).toBe("Pages HACCP");
    expect(listLabel("Sections des fiches techniques")).toBe("Pages des fiches techniques");
    expect(listLabel("Pages")).toBe("Pages");
    expect(listLabel("Rubrique Finance")).toBe("Rubrique Finance");
  });
});
