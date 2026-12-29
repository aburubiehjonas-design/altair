import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { listFamilyIcons, setFamilyIcon } from "@/lib/services/platform/platform-family-icons";
import { familyIcon } from "@/lib/purchasing/product-images";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let ADMIN: Awaited<ReturnType<typeof makeTenant>>;
let R1: Awaited<ReturnType<typeof makeTenant>>;

beforeAll(async () => {
  await resetTestDatabase();
  ADMIN = await makeTenant("Altair");
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, ADMIN.userId));
  R1 = await makeTenant("Bistrot");
});
afterAll(async () => {
  await pool.end();
});

describe("Icônes des familles de produits (v0.306)", () => {
  it("l'administration choisit l'icône d'une famille, visible partout ; vide = icône automatique", async () => {
    // v0.367 : une famille qui a une image de catégorie livrée (Boissons, Crèmerie…) la garde ; l'essai se fait sur une autre.
    const auto = familyIcon("Snacking", await listFamilyIcons());
    await setFamilyIcon(ADMIN.userId, { family: "Snacking", icon: "beer-mug" });
    const map = await listFamilyIcons();
    // Même famille écrite autrement (casse, accents) : même icône.
    expect(familyIcon("snacking", map)).toBe("/produits/beer-mug.webp");
    expect(familyIcon("Crèmerie", map)).toBe("/produits/categories/cremerie.webp");
    await setFamilyIcon(ADMIN.userId, { family: "Sans famille", icon: "takeout-box" });
    await setFamilyIcon(ADMIN.userId, { family: "Snacking", icon: "" });
    expect(familyIcon("Snacking", await listFamilyIcons())).toBe(auto);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "platform.family_icon"));
    expect(audit.length).toBe(3);
  });

  it("refuse une icône inconnue et un compte restaurant", async () => {
    await expect(setFamilyIcon(ADMIN.userId, { family: "Boissons", icon: "../../etc/passwd" })).rejects.toThrow(
      "Icône inconnue",
    );
    await expect(setFamilyIcon(R1.userId, { family: "Boissons", icon: "beer-mug" })).rejects.toThrow();
    expect(await listFamilyIcons()).toEqual({ "sans famille": "takeout-box" });
  });
});
