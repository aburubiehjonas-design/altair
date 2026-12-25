/** Audit 360° chantier 14 (v0.901) : règles pures de l'administration ALTAIR. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchesClientFilter, parseClientSort, sortClients } from "@/lib/platform/client-filters";
import { adminJournalDetail, parseAdminJournalKind } from "@/lib/platform/admin-journal";
import { loadCheck, parseMeminfo, serverResources, usageCheck } from "@/lib/platform/server-resources";
import { churnByMonth } from "@/lib/services/platform/data-room";
import { describeAction } from "@/lib/compliance/journal-labels";
import { execFileSync } from "node:child_process";

const d = (s: string) => new Date(`${s}T12:00:00Z`);

describe("liste des clients", () => {
  const orgs = [
    { name: "Zinc", createdAt: d("2026-01-01"), lastLoginAt: null },
    { name: "Écume", createdAt: d("2026-12-20"), lastLoginAt: d("2026-12-01") },
    { name: "Bistrot", createdAt: d("2026-06-01"), lastLoginAt: d("2026-12-22") },
  ];
  const names = (s: Parameters<typeof sortClients>[1]) => sortClients(orgs, s).map((o) => o.name);
  it("trie : nouveaux d'abord par défaut, accents compris, jamais connecté en dernier", () => {
    expect(parseClientSort("n'importe")).toBe("recents");
    expect(names("recents")).toEqual(["Écume", "Bistrot", "Zinc"]);
    expect(names("anciens")).toEqual(["Zinc", "Bistrot", "Écume"]);
    expect(names("nom")).toEqual(["Bistrot", "Écume", "Zinc"]);
    expect(names("connexion")).toEqual(["Bistrot", "Écume", "Zinc"]);
  });
  it("les pastilles comptent les vrais restaurants, comme les chiffres du haut", () => {
    const demo = { kind: "demo" as const, createdAt: new Date(), suspendedAt: null, closureRequestedAt: null };
    expect(matchesClientFilter(demo, "nouveaux")).toBe(false);
    expect(matchesClientFilter(demo, "actifs")).toBe(false);
    expect(matchesClientFilter(demo, "internes")).toBe(true);
    expect(matchesClientFilter(demo, "tous")).toBe(true);
  });
});

describe("journal de l'administration", () => {
  it("précise le motif, le nom, les modules ou l'e-mail", () => {
    const j = (before: unknown, after: unknown, reason: string | null = null) =>
      adminJournalDetail({ before, after, reason });
    expect(j(null, { motif: "appel du gérant" })).toBe("Motif : appel du gérant");
    expect(j({ suspendedAt: null }, { emailed: 1 }, "impayé")).toBe("Motif : impayé");
    expect(j({ name: "A" }, { name: "B" })).toBe("A → B");
    expect(j({ packs: ["haccp"] }, { packs: ["haccp", "rh"] })).toBe("HACCP → HACCP, RH & Planning");
    expect(j(null, { emailed: false })).toBe("Aucun e-mail envoyé");
    expect(j(null, null)).toBeNull();
    expect(parseAdminJournalKind("xx")).toBe("actions");
  });
  it("dit sur quoi porte le geste : table, catégorie, étape, type, établissements (C14-101)", () => {
    const j = (action: string, before: unknown, after: unknown, entityId: string | null = null) =>
      adminJournalDetail({ action, before, after, entityId, reason: null });
    expect(j("platform.db_view", null, null, "suppliers")).toBe("Table suppliers");
    expect(j("platform.db_cube_export", null, { lignesExportees: 5 }, "activite")).toBe("Sujet : activite, 5 lignes");
    expect(j("platform.data_room_export", null, { fileName: "chiffres.csv" })).toBe("chiffres.csv");
    expect(j("platform.establishment_style", { style: null }, { style: "bistrot" })).toBe("Non précisé → Bistrot");
    expect(j("platform.product_photo_folder_create", null, { label: "Fruits fictifs", folder: "f" })).toBe(
      "Fruits fictifs",
    );
    expect(j("platform.product_photo_folder_rename", { label: "A" }, { label: "B" })).toBe("A → B");
    // Ligne écrite avant que le nom soit gardé : le code de la catégorie, rendu lisible.
    expect(j("platform.product_photo_folder_delete", { folder: "rayon-fictif" }, { moved: 2, moveTo: "" })).toBe(
      "Rayon fictif, 2 photos vers Sans catégorie",
    );
    expect(j("platform.product_photo_move", null, { ids: ["x"], folder: "epicerie" })).toBe("1 photo → Epicerie");
    expect(j("platform.group_establishments", { establishments: ["a"] }, { establishments: ["a", "b"] })).toBe(
      "1 → 2 établissements",
    );
    expect(
      j(
        "platform.promotion_done",
        { done: { stores: "2026-12-01" } },
        { done: { stores: "2026-12-01", inspection: "2026-12-24" } },
      ),
    ).toBe("Demander l'indexation des nouvelles pages");
    expect(j("platform.promotion_undone", { done: { inspection: "x" } }, { done: {} })).toBe(
      "Demander l'indexation des nouvelles pages",
    );
  });
  it("chaque action de l'administration a un libellé français", () => {
    const out = execFileSync("grep", ["-rhoE", 'action: [^,]*"platform\\.[a-z_]+"', "src/lib", "src/app"], {
      encoding: "utf8",
    });
    const codes = [...new Set([...out.matchAll(/platform\.[a-z_]+/g)].map((m) => m[0]))].filter(
      // Base Achats retirée (v0.336) : code gardé, jamais appelé.
      (c) => !/^platform\.(catalog_|family_icon)/.test(c),
    );
    expect(codes.length).toBeGreaterThan(20);
    expect(codes.filter((c) => !describeAction(c).known)).toEqual([]);
  });
});

describe("ressources du serveur", () => {
  const GB = 1024 ** 3;
  it("prévient avant la panne ; une mesure impossible est « inconnue », jamais 0", () => {
    const disk = (used: number) => usageCheck("disque", "Disque", { used: used * GB, total: 100 * GB }, [80, 92]);
    expect(disk(40)).toMatchObject({ status: "ok", detail: "40 % utilisés (40,0 Go sur 100,0 Go, alerte à 80 %)." });
    expect(disk(80).status).toBe("attention");
    expect(disk(95).status).toBe("panne");
    expect(usageCheck("disque", "Disque", null, [80, 92]).status).toBe("inconnu");
    expect(loadCheck(2, 4).status).toBe("ok");
    expect(loadCheck(4, 4).status).toBe("attention");
    expect(loadCheck(9, 4).status).toBe("panne");
    expect(loadCheck(null, 4).status).toBe("inconnu");
  });
  it("lit la mémoire vraiment occupée (cache exclu)", async () => {
    expect(parseMeminfo("MemTotal:  1000 kB\nMemFree: 10 kB\nMemAvailable:  600 kB\n")).toEqual({
      used: 400 * 1024,
      total: 1000 * 1024,
    });
    expect(parseMeminfo("illisible")).toBeNull();
    expect((await serverResources()).map((r) => r.code)).toEqual(["disque", "memoire", "charge"]);
  });
});

describe("départs", () => {
  it("part des comptes ouverts au 1er du mois, « manquante » sans compte ouvert", () => {
    const r = churnByMonth(
      [
        { joined: "2026-01", left: null },
        { joined: "2026-01", left: "2026-03" },
        { joined: "2026-02", left: "2026-03" },
        { joined: "2026-03", left: "2026-03" }, // inscrit et parti dans le mois : pas ouvert au 1er
        { joined: "2026-02", left: null },
      ],
      ["2026-01", "2026-02", "2026-03", "2026-04"],
    );
    expect(r).toEqual([
      { month: "2026-01", openAtStart: 0, left: 0, sameMonth: 0, rate: null },
      { month: "2026-02", openAtStart: 2, left: 0, sameMonth: 0, rate: 0 },
      { month: "2026-03", openAtStart: 4, left: 2, sameMonth: 1, rate: 50 },
      { month: "2026-04", openAtStart: 2, left: 0, sameMonth: 0, rate: 0 },
    ]);
  });
});

describe("adresses avec un paramètre répété (« ?q=a&q=b »)", () => {
  it.each([
    "page.tsx",
    "comptes/page.tsx",
    "journal/page.tsx",
    "base-de-donnees/page.tsx",
    "base-de-donnees/qui-a-fait-quoi/page.tsx",
  ])("%s lit ses paramètres avec param()", (f) => {
    const src = readFileSync(`src/app/(app)/plateforme/${f}`, "utf8");
    expect(src).toContain("string | string[] | undefined");
    expect(src).not.toMatch(/\(sp\.\w+ \?\? ""\)/);
  });
});
