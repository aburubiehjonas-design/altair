/** « Mes notes partout » v0.430 : retrouver la page du restaurant sur chaque site (liens de la fiche Google, recherche préremplie). */
import { describe, expect, it } from "vitest";
import { pagesFromLinks, platformOfUrl, recognizePage, searchUrl } from "@/lib/reputation/find-page";
import { RATING_PLATFORMS } from "@/lib/reputation/platforms";

describe("retrouver ma page", () => {
  it("Uber Eats et Deliveroo ne sont plus sur la page", () => {
    expect(RATING_PLATFORMS.map((p) => p.code)).toEqual(["google", "tripadvisor", "thefork", "facebook", "yelp"]);
  });
  it("reconnaît la plateforme d'une adresse à son domaine", () => {
    expect(platformOfUrl("https://www.tripadvisor.fr/Restaurant_Review-g187147-d123-Reviews-X-Paris.html")).toBe(
      "tripadvisor",
    );
    expect(platformOfUrl("https://www.lafourchette.com/restaurant/x/123")).toBe("thefork");
    expect(platformOfUrl("facebook.com/lesoleil")).toBe("facebook");
    expect(platformOfUrl("https://www.yelp.fr/biz/x-paris")).toBe("yelp");
    expect(platformOfUrl("https://tripadvisor.fr.evil.com/x")).toBeNull();
    expect(platformOfUrl("https://example.com")).toBeNull();
  });
  it("Tripadvisor : page propre et lien « laisser un avis » déduit ; une page de ville est refusée", () => {
    expect(
      recognizePage(
        "tripadvisor",
        "https://www.tripadvisor.fr/Restaurant_Review-g187147-d1234567-Reviews-Chez_X-Paris_Ile_de_France.html?m=19905#REVIEWS",
      ),
    ).toEqual({
      pageUrl: "https://www.tripadvisor.fr/Restaurant_Review-g187147-d1234567-Reviews-Chez_X-Paris_Ile_de_France.html",
      reviewUrl: "https://www.tripadvisor.fr/UserReviewEdit-g187147-d1234567",
    });
    expect(recognizePage("tripadvisor", "https://www.tripadvisor.fr/Restaurants-g187147-Paris.html")).toBeNull();
    expect(recognizePage("thefork", "https://www.tripadvisor.fr/Restaurant_Review-g1-d2")).toBeNull();
  });
  it("Facebook : page nommée ou profile.php, avis déduits ; recherche ou groupe refusés", () => {
    expect(recognizePage("facebook", "https://m.facebook.com/chezx/reviews/?ref=page")).toEqual({
      pageUrl: "https://www.facebook.com/chezx",
      reviewUrl: "https://www.facebook.com/chezx/reviews",
    });
    expect(recognizePage("facebook", "https://www.facebook.com/profile.php?id=1000123&sk=about")).toEqual({
      pageUrl: "https://www.facebook.com/profile.php?id=1000123",
      reviewUrl: "https://www.facebook.com/profile.php?id=1000123&sk=reviews",
    });
    expect(recognizePage("facebook", "https://www.facebook.com/groups/abc")).toBeNull();
    expect(recognizePage("facebook", "https://www.facebook.com/")).toBeNull();
  });
  it("TheFork et Yelp : page de restaurant seulement, sans lien d'avis (jamais dans le QR)", () => {
    expect(recognizePage("thefork", "https://www.thefork.fr/restaurant/chez-x-r123456?cc=18")).toEqual({
      pageUrl: "https://www.thefork.fr/restaurant/chez-x-r123456",
      reviewUrl: null,
    });
    expect(recognizePage("thefork", "https://www.thefork.fr/restaurants/paris-c415144")).toBeNull();
    expect(recognizePage("yelp", "https://www.yelp.fr/biz/chez-x-paris")).toEqual({
      pageUrl: "https://www.yelp.fr/biz/chez-x-paris",
      reviewUrl: null,
    });
    expect(recognizePage("yelp", "https://www.yelp.fr/search?q=x")).toBeNull();
  });
  it("liens de la fiche Google : une page par plateforme, liens inconnus ignorés", () => {
    expect(
      pagesFromLinks([
        "https://www.instagram.com/chezx",
        "https://www.facebook.com/chezx",
        "https://www.facebook.com/autre",
        "https://www.thefork.fr/restaurant/chez-x-r123456?cc=18-ggl",
        "https://chezx.fr/reserver",
      ]),
    ).toEqual({
      facebook: "https://www.facebook.com/chezx",
      thefork: "https://www.thefork.fr/restaurant/chez-x-r123456",
    });
    expect(pagesFromLinks(undefined)).toEqual({});
  });
  it("« Trouver ma page » : recherche Google avec le nom, le code postal et la ville, limitée au site", () => {
    const u = searchUrl("tripadvisor", { name: 'Chez "X"', address: "12 rue de la Paix, 75002 Paris" });
    expect(decodeURIComponent(u!.split("q=")[1]!)).toBe('"Chez X" 75002 Paris site:tripadvisor.fr');
    expect(searchUrl("yelp", { name: "", address: null })).toBeNull();
  });
});
