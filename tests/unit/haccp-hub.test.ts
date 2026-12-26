import { describe, expect, it } from "vitest";
import { HACCP_REGISTER_GROUPS } from "@/lib/haccp/sections";
import {
  filterHub,
  hubStatuses,
  mergeHubStatuses,
  toFixCount,
  VISITE_CHECK_TO_HREF,
  type HubGroup,
} from "@/lib/haccp/hub";

const groups: HubGroup[] = HACCP_REGISTER_GROUPS.map((g) => ({
  code: g.code,
  title: g.title,
  subtitle: g.subtitle,
  items: g.items,
}));
const all = groups.flatMap((g) => g.items.map((i) => i.href));
const gap = (id: string, severity: "urgent" | "majeur" | "mineur" | "conseil") => ({
  id,
  severity,
  domain: "froid" as const,
  title: "",
  why: "",
  todo: "",
  href: "",
  cta: "",
});

describe("Tout le HACCP clair et visuel (v0.507)", () => {
  it("chaque entrée a une phrase et des mots-clés ; chaque contrôle de la visite blanche pointe vers une entrée de la page", () => {
    for (const g of groups)
      for (const i of g.items) {
        expect(i.hint.length).toBeGreaterThan(5);
        expect(i.keywords.length).toBeGreaterThan(3);
      }
    for (const href of Object.values(VISITE_CHECK_TO_HREF)) expect(all).toContain(href);
  });

  it("recherche sans accents, par nom, phrase ou mot du métier", () => {
    const names = (q: string) => filterHub(groups, q, "tout").flatMap((g) => g.items.map((i) => i.label));
    expect(names("friteuse")).toEqual(["Huiles"]);
    expect(names("temperature")).toContain("Températures (historique)");
    expect(names("inspecteur")).toEqual(expect.arrayContaining(["Dossier PDF", "Accès contrôleur"]));
    expect(names("pdf dossier")).toEqual(["Dossier PDF"]);
    expect(names("zzz")).toEqual([]);
    // C01-031 : clients malades ou lot rappelé, la page se trouve avec les mots de l'équipe.
    for (const q of ["intoxication", "clients malades", "lot rappel"]) expect(names(q)).toContain("Alerte sanitaire");
  });

  it("vue par partie et vue « À reprendre »", () => {
    expect(filterHub(groups, "", "reglages").map((g) => g.code)).toEqual(["reglages"]);
    const st = {
      "/haccp/huiles": { tone: "warning" as const, label: "À reprendre" },
      "/haccp/temperatures": { tone: "success" as const, label: "À jour" },
    };
    expect(filterHub(groups, "", "a_reprendre", st).flatMap((g) => g.items.map((i) => i.href))).toEqual([
      "/haccp/huiles",
    ]);
    expect(toFixCount(st, all)).toBe(1);
  });

  it("pastilles : l'écart le plus grave l'emporte, « À jour » seulement pour un registre vérifié, niveau sur Visite blanche", () => {
    const st = hubStatuses({
      level: "a_ameliorer",
      gaps: [
        gap("nuisibles-suivi", "mineur"),
        gap("nuisibles-activite", "urgent"),
        gap("autocontroles-labo", "conseil"),
        gap("inconnu", "urgent"),
      ],
      ok: [
        { id: "froid-releves", domain: "froid", title: "" },
        { id: "nuisibles-contrat", domain: "nuisibles", title: "" },
      ],
    });
    expect(st["/haccp/nuisibles"]).toEqual({ tone: "danger", label: "Urgent" });
    expect(st["/haccp/laboratoire"]).toEqual({ tone: "neutral", label: "Conseil" });
    expect(st["/haccp/temperatures"]).toEqual({ tone: "success", label: "À jour" });
    expect(st["/haccp/visite-blanche"]).toEqual({ tone: "warning", label: "À améliorer" });
    expect(st["/haccp/allergenes"]).toBeUndefined();
  });
});

describe("vue « Tous les établissements » (audit ChatGPT OPS-07)", () => {
  it("pire état par registre avec le site en cause, « À jour » seulement si chaque site l'est, sites non évalués à part", () => {
    const ok = { tone: "success" as const, label: "À jour" };
    const r = mergeHubStatuses([
      {
        id: "bistrot",
        name: "Bistrot",
        statuses: { "/haccp/temperatures": { tone: "danger", label: "Urgent" }, "/haccp/huiles": ok },
      },
      {
        id: "brasserie",
        name: "Brasserie",
        statuses: { "/haccp/temperatures": ok, "/haccp/huiles": ok, "/haccp/nuisibles": ok },
      },
      { id: "cantine", name: "Cantine", statuses: null },
    ]);
    expect(r.statuses["/haccp/temperatures"]).toEqual({ tone: "danger", label: "Urgent · Bistrot", at: "bistrot" });
    expect(r.statuses["/haccp/huiles"]).toEqual(ok);
    expect(r.statuses["/haccp/nuisibles"]).toBeUndefined();
    expect(r.notEvaluated).toEqual(["Cantine"]);
    const two = mergeHubStatuses([
      { id: "a", name: "A", statuses: { x: { tone: "warning", label: "À reprendre" } } },
      { id: "b", name: "B", statuses: { x: { tone: "warning", label: "À reprendre" } } },
    ]);
    expect(two.statuses.x!.label).toBe("À reprendre · 2 sites");
    // L'entrée s'ouvre sur un restaurant en cause, jamais sur le premier de la liste (C11-099).
    expect(two.statuses.x!.at).toBe("a");
  });
});
