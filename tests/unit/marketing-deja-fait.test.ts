import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { dejaFait } from "@/lib/marketing/deja-fait";
import { SOCIAL_STATUSES } from "@/lib/social/rules";
import { schema } from "@/lib/db/pool";

// Appli MARKETING, tour 26 : deux téléphones sur la même publication, le second lit ce qui s'est passé.
describe("Geste déjà fait par quelqu'un d'autre", () => {
  it("dit l'état trouvé", () => {
    expect(dejaFait("publication", "planifie")).toBe(
      "Cette publication est déjà validée et programmée. Rechargez la page.",
    );
    expect(dejaFait("actualité", "annule")).toBe("Cette actualité est déjà annulée. Rechargez la page.");
  });
  it("chaque statut de la base a sa phrase", () => {
    const actualites = JSON.stringify(
      getTableConfig(schema.googlePosts)
        .checks.find((c) => c.name === "google_posts_status_ck")!
        .value.queryChunks.map((c) => (c as { value?: unknown }).value ?? ""),
    ).match(/'([a-z_]+)'/g)!;
    expect(actualites.length).toBeGreaterThan(5);
    for (const s of [...Object.keys(SOCIAL_STATUSES), ...actualites.map((x) => x.slice(1, -1))])
      expect(dejaFait("actualité", s), s).not.toContain("a changé");
  });
  it("les états de Xiaohongshu aussi (tour 50)", () => {
    for (const s of ["a_valider", "prete", "programmee", "publiee", "annulee"])
      expect(dejaFait("publication", s), s).not.toContain("a changé");
  });
});
