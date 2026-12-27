import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCodeMap } from "@/lib/platform/code-map-build";
import { adminJournalDetail } from "@/lib/platform/admin-journal";
import { POSTS, postId, promoTitle } from "@/lib/platform/promotion-kit";
import { plainRole, plainTableRoles, shortRole } from "@/lib/platform/table-roles";

const DIR = "src/lib/db/schema";
const source = readdirSync(DIR)
  .map((f) => readFileSync(`${DIR}/${f}`, "utf8"))
  .join("\n");

describe("à quoi sert chaque table (C14-215)", () => {
  const roles = plainTableRoles(source);

  it("chaque table du schéma a un rôle en français, sans numéro de version ni de décision", () => {
    const tables = [...source.matchAll(/= pgTable\(\s*"(\w+)"/g)].map((m) => m[1]!);
    expect(tables.length).toBeGreaterThan(300);
    expect(tables.filter((t) => !roles[t])).toEqual([]);
    expect(Object.entries(roles).filter(([, r]) => /\bv0\.\d|\bADR-|\bC\d\d-\d/.test(r))).toEqual([]);
    expect(Object.keys(roles).filter((t) => shortRole(roles[t]!).length > 141)).toEqual([]);
  });

  it("une parenthèse garde ce qu'elle dit d'autre ; la liste s'arrête au deux-points", () => {
    expect(plainRole("Garde de la base (lot 6 Base de données, v0.497, ADR-308) : une ligne par nuit.")).toBe(
      "Garde de la base : une ligne par nuit.",
    );
    expect(plainRole("Mes fichiers (Marketing, v0.523) : menus.")).toBe("Mes fichiers (Marketing) : menus.");
    expect(plainRole("HX-05 (v0.612) : chaque validation.")).toBe("Chaque validation.");
    expect(plainRole("Événements publics (v0.764) : « Que faire à Paris ?")).toBe("Événements publics");
    expect(shortRole("Mes fichiers (Marketing) : menus.")).toBe("Mes fichiers (Marketing)");
    // Coupe tombée dans une parenthèse : elle ne reste pas ouverte (C14-230).
    expect(shortRole("Opération bancaire (montant signé : + entrée, − sortie).")).toBe("Opération bancaire");
    expect(Object.values(roles).filter((r) => /\([^)]*$/.test(shortRole(r)) && !shortRole(r).endsWith("…"))).toEqual(
      [],
    );
  });

  it("la carte du code les emporte", () => {
    expect(buildCodeMap(process.cwd()).tables!.suppliers).toBe("Fournisseurs du restaurant.");
  });
});

describe("publications du calendrier (C14-214)", () => {
  it("chaque publication a son repère, et le journal la nomme", () => {
    expect(new Set(POSTS.map(postId)).size).toBe(POSTS.length);
    expect(promoTitle("post-2-mercredi")).toBe("Publication de la semaine 2, mercredi");
    const row = { reason: null, before: { done: {} }, after: { done: { "post-2-mercredi": "2026-12-27" } } };
    expect(adminJournalDetail({ ...row, action: "platform.promotion_done", entityId: "1" } as never)).toContain(
      "Publication de la semaine 2, mercredi",
    );
  });
});
