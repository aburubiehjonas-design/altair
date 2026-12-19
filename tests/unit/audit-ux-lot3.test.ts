import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AccessContext, Role } from "@/lib/auth/permissions";
import { pushLevel } from "@/lib/notify/native-push";
import { QUICK_ACTIONS, quickActionsFor } from "@/lib/shell/quick-actions";

const ctxOf = (role: Role): AccessContext => ({ userId: "u", organizationId: "o", role, establishmentIds: null });

describe("audit UX lot 3 : bouton « + » (C2)", () => {
  it("chaque action exige au moins le droit de sa page", () => {
    for (const a of QUICK_ACTIONS) {
      const src = readFileSync(path.join("src/app/(app)", a.href, "page.tsx"), "utf8");
      const m = src.match(/requirePage\(\s*"([^"]+)"\s*\)/);
      expect(m, a.href).not.toBeNull();
      const need = m![1]!;
      // Le droit de l'action est celui de la page, ou plus fort (« manage » au lieu de « view »).
      expect([need, need.replace(".view", ".manage")], a.href).toContain(a.permission);
    }
  });
  it("selon le rôle : le chef relève et commande, la lecture seule n'a aucun raccourci", () => {
    const chef = quickActionsFor(ctxOf("chef"), null).map((a) => a.href);
    expect(chef).toContain("/haccp/releves");
    expect(quickActionsFor(ctxOf("viewer"), null)).toEqual([]);
    expect(quickActionsFor(ctxOf("owner"), null).length).toBe(QUICK_ACTIONS.length);
  });
});

describe("audit UX lot 3 : notifications à deux niveaux (C3)", () => {
  it("hygiène, sécurité et panne urgentes ; résumés et rapports discrets ; le reste normal", () => {
    expect(pushLevel("hygiene")).toBe("urgent");
    expect(pushLevel("securite")).toBe("urgent");
    expect(pushLevel("maintenance")).toBe("urgent");
    expect(pushLevel("resume_haccp")).toBe("discret");
    expect(pushLevel("rapports")).toBe("discret");
    expect(pushLevel("planning")).toBe("normal");
    expect(pushLevel(undefined)).toBe("normal");
  });
});
