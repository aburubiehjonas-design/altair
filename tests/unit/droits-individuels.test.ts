import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { exitKeepReason } from "@/lib/services/team/employee-exit";
import type { Permission } from "@/lib/auth/permissions";
import { RETENTION_RULES, durationLabel } from "@/lib/privacy/retention";

/**
 * Chantier 13 (C13-001) : le propriétaire peut ajouter ou retirer un accès à une personne. Un contrôle fait sur le seul
 * rôle (`hasPermission(ctx.role, …)`) ignore ce choix : l'accès retiré restait ouvert à certains endroits. On passe
 * toujours le contexte, ou `memberSubject(membre)`.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

describe("Droits individuels", () => {
  it("aucun contrôle d'accès sur le rôle seul", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/\b(?:hasPermission|assertPermission)\(\s*[\w.!?]+\.role\b/g))
        bad.push(`${f}:${s.slice(0, m.index).split("\n").length}`);
    }
    expect(bad).toEqual([]);
  });

  it("sortie d'un salarié : le droit retiré ou ajouté à la personne qui l'enregistre compte", () => {
    const member = { userId: "m", role: "controller" as const, establishmentIds: ["e"] };
    const actor = (role: "admin" | "rh", permissions: Permission[]) => ({
      userId: "a",
      role,
      permissions: new Set(permissions),
      establishmentIds: null,
      rightsOf: null,
    });
    expect(exitKeepReason(member, actor("admin", ["team.manage"]))).toBe("kept_role");
    expect(exitKeepReason(member, actor("rh", ["team.manage", "members.manage"]))).toBeNull();
  });

  it("Marketing › Aujourd'hui et son rapport : refus propre sans accès aux avis ni au marketing", () => {
    for (const p of ["page.tsx", "rapport/page.tsx"])
      expect(readFileSync(`src/app/(app)/marketing-aujourdhui/${p}`, "utf8")).toMatch(
        /!hasPermission\(s\.ctx, "reviews\.view"\) && !hasPermission\(s\.ctx, "marketing\.view"\)\)\s*redirect\("\/acces-refuse/,
      );
  });
});

describe("Registre des traitements (RGPD art. 30, C13-007)", () => {
  it("les durées écrites sont celles que le code applique", () => {
    const doc = readFileSync("docs/rgpd/registre-traitements.md", "utf8").replace(/ +/g, " ");
    for (const r of RETENTION_RULES) expect(doc).toContain(`| ${r.label} | ${durationLabel(r.months)} | ${r.start} |`);
  });
});
