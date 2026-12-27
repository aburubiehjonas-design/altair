import { describe, expect, it } from "vitest";
import { insecables } from "@/lib/format/insecables";

describe("insecables", () => {
  it("garde un guillemet et un deux-points avec leur mot", () => {
    expect(insecables("champ « Mots-clés » : 100 % à 5 €")).toBe(
      "champ «\u00a0Mots-clés\u00a0»\u00a0: 100\u00a0% à 5\u00a0€",
    );
    expect(insecables("Search Console › Sitemaps")).toBe("Search Console ›\u00a0Sitemaps");
  });
});
