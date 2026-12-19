import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildNowList, calmBanner } from "@/lib/haccp/now";
import { lateModules, tileTone } from "@/app/(app)/haccp/module-tiles";

/** HX-21 + UX-A3 (audit HACCP v0.610) : pas de vert tant qu'il reste à faire ; rouge seulement en retard. */
const cleaning = Array.from({ length: 14 }, (_, i) => ({
  id: `c${i}`,
  name: `Poste ${i}`,
  zone: "Cuisine",
  dueBy: null,
  method: null,
}));
const base = {
  query: "",
  readingTimes: [],
  equipment: [{ id: "f", name: "Frigo", kind: "fridge", perDay: 2, todayCount: 0 }],
  cleaning,
  checklists: [{ id: "l", name: "Contrôles", dueBy: null, doneToday: false }],
  deliveries: { expected: 0, controlled: 0 },
};

describe("HX-21 : bandeau du haut", () => {
  it("9 h, 14 nettoyages et 1 liste dus avant 15 h, relevés à 11 h et 19 h : bandeau neutre, jamais « Tout est fait »", () => {
    const tasks = buildNowList({ ...base, nowHHMM: "09:00" });
    expect(tasks.every((t) => t.state === "plus_tard")).toBe(true);
    const b = calmBanner(tasks);
    expect(b.tone).toBe("neutre");
    expect(b.title).toBe("Rien d'urgent");
    expect(b.hint).toBe(`${tasks.length} tâches à faire · la première avant 11\u00a0h\u00a000`);
  });
  it("plus rien à faire : vert « Tout est fait »", () => {
    expect(calmBanner([])).toEqual({ tone: "fait", title: "Tout est fait", hint: null });
  });
  it("la carte n'affiche plus « Rien à faire maintenant » en vert", () => {
    const src = readFileSync("src/app/(app)/haccp/now-card.tsx", "utf8");
    expect(src).not.toContain("Rien à faire maintenant");
    expect(src).toContain("calmBanner(now.tasks)");
  });
});

describe("UX-A3 : tuiles rouges seulement en retard", () => {
  it("9 h : rien n'est en retard → tuiles « À faire » ambre, aucune rouge", () => {
    const late = lateModules(buildNowList({ ...base, nowHHMM: "09:00" }));
    expect(late.size).toBe(0);
    for (const m of ["temperatures", "nettoyage", "checklists"] as const)
      expect(tileTone("rien", late.has(m))).toBe("partiel");
  });
  it("15 h 30 : nettoyage et liste en retard (rouge), relevé du soir pas encore (ambre)", () => {
    const tasks = buildNowList({
      ...base,
      equipment: [{ id: "f", name: "Frigo", kind: "fridge", perDay: 2, todayCount: 1 }],
      nowHHMM: "15:30",
    });
    const late = lateModules(tasks);
    expect([...late].sort()).toEqual(["checklists", "nettoyage"]);
    expect(tileTone("rien", late.has("nettoyage"))).toBe("rien");
    expect(tileTone("partiel", late.has("temperatures"))).toBe("partiel");
    expect(tileTone("partiel", late.has("checklists"))).toBe("rien");
  });
  it("fait, sans objectif ou fermé : inchangé ; sans information de retard : ancien comportement", () => {
    expect(tileTone("complet", true)).toBe("complet");
    expect(tileTone("info", false)).toBe("info");
    expect(tileTone("ferme", true)).toBe("ferme");
    expect(tileTone("rien", undefined)).toBe("rien");
  });
  it("les deux accueils HACCP passent les retards aux tuiles", () => {
    for (const f of ["src/app/(app)/haccp/page.tsx", "src/app/(app)/haccp/tablet-home.tsx"])
      expect(readFileSync(f, "utf8")).toContain("late={lateModules(now.tasks)}");
  });
});

describe("HX-27 : page Sondes sans promesse non vérifiée", () => {
  // Texte affiché seulement : les commentaires du code (qui citent l'ancien texte) sont retirés.
  const src = readFileSync("src/app/(app)/haccp/sondes/page.tsx", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  it("garde les 4 encadrés, retire les affirmations sur le matériel", () => {
    expect(src.match(/icon: (MoonStar|Plug|BellRing|ClipboardCheck),/g)).toHaveLength(4);
    for (const promise of [
      "c'est parti",
      "Pas de technicien",
      "pas de câblage",
      '24/7"',
      "ne dorment pas",
      "quelques minutes",
    ])
      expect(src).not.toContain(promise);
    expect(src).toContain("Aucun modèle de sonde n'a encore été testé avec ALTAIR");
  });
});

describe("HX-28 : page PMS, cibles tactiles d'au moins 44 px", () => {
  it("chaque lien, bouton et titre repliable de la page a une hauteur de 44 px ou plus", () => {
    const src = readFileSync("src/app/(app)/haccp/pms/page.tsx", "utf8");
    const targets = [...src.matchAll(/<(Link|a|summary|button)\b[^>]*?className="([^"]*)"/gs)];
    expect(targets.length).toBeGreaterThanOrEqual(5);
    for (const [, tag, cls] of targets)
      expect(/\b(min-h-1[124]|h-1[24]|min-h-14)\b/.test(cls!), `${tag} : ${cls}`).toBe(true);
  });
});

describe("HX-18 : file hors ligne, contrôles d'huile", () => {
  it("un contrôle d'huile gardé sur l'appareil est relu (valide) et sa synchronisation est branchée", async () => {
    const { oilFromForm, readActions, writeActions } = await import("@/lib/haccp/offline-actions");
    const mem = new Map<string, string>();
    const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const fd = new FormData();
    fd.set("equipmentId", "f1");
    fd.set("kind", "filtrage");
    const a = oilFromForm(fd, "e1", "Friteuse", () => "id-1", new Date("2026-12-15T10:00:00Z"));
    expect(a?.payload).toMatchObject({ kind: "huile", equipmentId: "f1", checkKind: "filtrage" });
    expect(writeActions(store, [a!])).toBe(true);
    expect(readActions(store)).toHaveLength(1);
    expect(oilFromForm(new FormData(), "e1", "Friteuse", () => "id-2", new Date())).toBeNull();
    expect(readFileSync("src/app/(app)/haccp/actions.ts", "utf8")).toContain('p?.kind === "huile"');
    expect(readFileSync("src/app/(app)/haccp/huiles/oil-form.tsx", "utf8")).toContain("keepOffline(a)");
  });
});
