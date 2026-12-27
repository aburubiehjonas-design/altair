/** Marketing, audit 360° tour 17 (C04-116 à C04-122) : pages ouvertes au client du restaurant. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "@/lib/errors";
import { fileFailure } from "@/lib/http/file-failure";
import { guestsRange } from "@/lib/reservations/group-menu-hint";
import { lirePage } from "../lire-page";

const svc = vi.hoisted(() => ({
  publishedRestaurantSlugs: vi.fn(),
  publicRestaurantPage: vi.fn(),
  publicRestaurantUrl: (s: string) => `https://exemple.test/restaurant/${s}`,
}));
vi.mock("@/lib/services/marketing/visibility", () => svc);
const src = (p: string) => readFileSync(p, "utf8");

beforeEach(() => vi.clearAllMocks());

describe("Plan des pages des restaurants", () => {
  it("base en panne : 503, jamais un plan vide gardé une heure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    svc.publishedRestaurantSlugs.mockRejectedValueOnce(new Error("panne"));
    const { GET } = await import("@/app/restaurant/sitemap.xml/route");
    const r = await GET();
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("600");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("sinon : les pages en ligne", async () => {
    svc.publishedRestaurantSlugs.mockResolvedValueOnce([{ slug: "chez-test", updatedAt: new Date("2026-12-24") }]);
    const { GET } = await import("@/app/restaurant/sitemap.xml/route");
    const r = await GET();
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("https://exemple.test/restaurant/chez-test");
  });
});

describe("Page publique du restaurant", () => {
  it("la description proposée garde la majuscule de la ville", async () => {
    svc.publicRestaurantPage.mockResolvedValueOnce({
      slug: "chez-test",
      name: "Chez Test",
      city: "Paris",
      cuisines: ["Française"],
      description: null,
      bookingToken: null,
    });
    const { generateMetadata } = await import("@/app/restaurant/[slug]/page");
    const m = await generateMetadata({ params: Promise.resolve({ slug: "chez-test" }) });
    expect(m.description).toBe("Chez Test, restaurant à Paris, cuisine française : carte, horaires, adresse.");
  });
  it("une longue description est coupée entre deux mots", async () => {
    svc.publicRestaurantPage.mockResolvedValueOnce({
      slug: "chez-test",
      name: "Chez Test",
      city: null,
      cuisines: [],
      description: "Une adresse pour déjeuner ; ".repeat(12),
      bookingToken: null,
    });
    const { generateMetadata } = await import("@/app/restaurant/[slug]/page");
    const d = (await generateMetadata({ params: Promise.resolve({ slug: "chez-test" }) })).description!;
    expect(d.length).toBeLessThanOrEqual(200);
    expect(d).toMatch(/(adresse|pour|Une|déjeuner)…$/);
  });
});

describe("Formulaires du client", () => {
  it("nombre de personnes d'un menu : phrase entière même sans l'une des bornes", () => {
    expect(guestsRange(10, 40)).toBe("pour 10 à 40 personnes");
    expect(guestsRange(10, null)).toBe("à partir de 10 personnes");
    expect(guestsRange(null, 40)).toBe("pour 40 personnes au plus");
    expect(guestsRange(12, 12)).toBe("pour 12 personnes");
  });
  it("la confidentialité s'ouvre à côté : le formulaire commencé n'est pas perdu", () => {
    for (const p of [
      "src/app/fidelite/[code]/page.tsx",
      "src/app/reserver/[jeton]/groupe/form.tsx",
      "src/app/reserver/[jeton]/booking.tsx",
    ])
      expect(lirePage(p), p).toMatch(/href="\/confidentialite#clients"[^>]*target="_blank"/);
  });
});

describe("Photos et fichiers illisibles", () => {
  it("introuvable et panne ne se confondent plus", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(fileFailure(new DomainError("Avis introuvable."), "test", "Introuvable").status).toBe(404);
    expect(fileFailure({ cause: { code: "22P02" } }, "test", "Introuvable").status).toBe(404);
    expect(log).not.toHaveBeenCalled();
    const r = fileFailure(new Error("base arrêtée"), "test", "Introuvable");
    expect(r.status).toBe(503);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(log).toHaveBeenCalledOnce();
  });
});
