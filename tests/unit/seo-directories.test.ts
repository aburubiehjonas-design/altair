import { describe, expect, it } from "vitest";
import {
  COSTS,
  DIRECTORY_CATALOG,
  DIRECTORY_CATEGORIES,
  DIRECTORY_PAGE_SIZE,
  detectListings,
  listingState,
  paginate,
} from "@/lib/seo/directories";
import { DIRECTORIES, LINK_KEYS, isDirectory } from "@/lib/seo/rules";

describe("référencement : catalogue des sites", () => {
  it("catalogue complet, codes uniques, liens officiels en https, contenu vérifié et daté", () => {
    expect(DIRECTORY_CATALOG.length).toBeGreaterThanOrEqual(50);
    expect(new Set(DIRECTORY_CATALOG.map((d) => d.code)).size).toBe(DIRECTORY_CATALOG.length);
    for (const d of DIRECTORY_CATALOG) {
      expect(d.url).toMatch(/^https:\/\//);
      expect(d.steps.length).toBeGreaterThan(0);
      expect(d.fields).toContain("name");
      expect(COSTS[d.cost]).toBeDefined();
      expect(DIRECTORY_CATEGORIES.some((c) => c.code === d.category)).toBe(true);
      expect(d.source.length).toBeGreaterThan(3);
      expect(d.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(DIRECTORIES).toBe(DIRECTORY_CATALOG);
    for (const code of ["google", "apple", "bing", "tripadvisor", "thefork", "pagesjaunes", "facebook", "instagram"])
      expect(isDirectory(code)).toBe(true);
    for (const l of LINK_KEYS) expect(isDirectory(l.code)).toBe(true);
  });

  it("pagination bornée", () => {
    const items = Array.from({ length: 23 }, (_, i) => i);
    expect(paginate(items, 1)).toMatchObject({ pages: 3, current: 1, items: items.slice(0, DIRECTORY_PAGE_SIZE) });
    expect(paginate(items, 3).items).toEqual([20, 21, 22]);
    expect(paginate(items, 99).current).toBe(3);
    expect(paginate(items, Number.NaN).current).toBe(1);
    expect(paginate([], 2)).toMatchObject({ pages: 1, current: 1, items: [] });
  });

  it("statut suivi : confirmation, détection automatique, mise à jour, non concerné", () => {
    expect(listingState(undefined, false)).toBe("a_faire");
    expect(listingState(undefined, true)).toBe("a_jour_detecte");
    expect(listingState({ status: "en_ligne", stale: false }, false)).toBe("inscrit");
    expect(listingState({ status: "en_ligne", stale: true }, true)).toBe("a_mettre_a_jour");
    expect(listingState({ status: "absent", stale: false }, true)).toBe("a_faire");
    expect(listingState({ status: "non_concerne", stale: false }, true)).toBe("non_concerne");
  });

  it("détection à partir des autres modules", () => {
    const d = detectListings({
      links: { tripadvisor: "https://tripadvisor.fr/x", tiktok: "" },
      booking: { thefork: "https://thefork.fr/r", opentable: null, zenchef: null },
      reviewSources: ["google", "direct"],
      googleLocation: null,
      metaConnected: true,
    });
    expect(Object.keys(d).sort()).toEqual(["facebook", "google", "thefork", "tripadvisor"]);
    expect(d.tripadvisor!.url).toBe("https://tripadvisor.fr/x");
    expect(d.thefork!.url).toBe("https://thefork.fr/r");
    expect(
      detectListings({
        links: {},
        booking: { thefork: null, opentable: null, zenchef: null },
        reviewSources: [],
        googleLocation: "locations/1",
        metaConnected: false,
      }).google!.evidence,
    ).toMatch(/Google/);
  });
});
