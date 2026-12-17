import { describe, expect, it } from "vitest";
import { normalizePartnerUrl, placementSource, resolveTarget, type ChannelChoice } from "@/lib/reservations/channels";

describe("liens des plateformes de réservation", () => {
  it("https et domaine de la plateforme uniquement", () => {
    expect(normalizePartnerUrl("thefork", "https://www.thefork.fr/restaurant/le-soleil-d-or-r123")).toBe(
      "https://www.thefork.fr/restaurant/le-soleil-d-or-r123",
    );
    expect(normalizePartnerUrl("thefork", " https://www.lafourchette.com/x ")).toBe("https://www.lafourchette.com/x");
    expect(normalizePartnerUrl("opentable", "https://www.opentable.fr/r/soleil")).not.toBeNull();
    expect(normalizePartnerUrl("zenchef", "https://bookings.zenchef.com/results?rid=1")).not.toBeNull();
    for (const bad of [
      "http://www.thefork.fr/x",
      "https://thefork.fr.evil.com/x",
      "https://evilthefork.fr/x",
      "https://user:pw@thefork.fr/x",
      "javascript:alert(1)",
      "thefork.fr/x",
      "https://www.opentable.fr/x",
      "",
    ]) {
      expect(normalizePartnerUrl("thefork", bad), bad).toBeNull();
    }
  });
});

describe("destination du bouton « Réserver »", () => {
  const base: ChannelChoice = {
    targets: { instagram: "thefork", google: "altair", site: "opentable" },
    urls: { thefork: "https://www.thefork.fr/r", opentable: null, zenchef: null },
    altairOpen: true,
  };
  it("canal choisi s'il est utilisable", () => {
    expect(resolveTarget(base, "instagram")).toEqual({ target: "thefork", fallback: false });
    expect(resolveTarget(base, "google")).toEqual({ target: "altair", fallback: false });
  });
  it("sinon page ALTAIR ouverte, sinon première plateforme renseignée, sinon rien", () => {
    expect(resolveTarget(base, "site")).toEqual({ target: "altair", fallback: true });
    expect(resolveTarget({ ...base, altairOpen: false }, "google")).toEqual({ target: "thefork", fallback: true });
    expect(resolveTarget({ ...base, altairOpen: false, urls: {} }, "instagram")).toBeNull();
  });
  it("origine des réservations par emplacement", () => {
    expect([placementSource("instagram"), placementSource("google"), placementSource("site")]).toEqual([
      "reseaux",
      "google",
      "site",
    ]);
  });
});
