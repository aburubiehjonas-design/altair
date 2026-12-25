import { describe, expect, it } from "vitest";
import { lirePosition } from "@/lib/web/position";

/** Téléphone simulé : une réponse par essai, un nombre est un code d'erreur de la norme (1 refus, 2 indisponible, 3 délai). */
function telephone(reponses: (number | { accuracy: number })[]) {
  const demandes: (PositionOptions | undefined)[] = [];
  const getCurrentPosition: Geolocation["getCurrentPosition"] = (ok, ko, options) => {
    demandes.push(options);
    const r = reponses[demandes.length - 1]!;
    if (typeof r === "number") ko?.({ code: r } as GeolocationPositionError);
    else ok({ coords: { latitude: 48.85, longitude: 2.35, accuracy: r.accuracy } } as GeolocationPosition);
  };
  return { demandes, getCurrentPosition };
}

describe("position du téléphone pour pointer (appli PLANNING, tour 52)", () => {
  it("le GPS répond : un seul essai, précis", async () => {
    const t = telephone([{ accuracy: 12 }]);
    expect(await lirePosition(t)).toEqual({ lat: 48.85, lng: 2.35, accuracy: 12 });
    expect(t.demandes.map((o) => o?.enableHighAccuracy)).toEqual([true]);
  });
  it.each([2, 3])("le GPS ne répond pas (code %i) : position par le Wi-Fi, jamais une ancienne", async (code) => {
    const t = telephone([code, { accuracy: 45 }]);
    expect(await lirePosition(t)).toMatchObject({ accuracy: 45 });
    expect(t.demandes[1]).toMatchObject({ enableHighAccuracy: false, maximumAge: 0 });
  });
  it("localisation refusée, absente ou introuvable deux fois : pas de position", async () => {
    const refus = telephone([1]);
    expect(await lirePosition(refus)).toBeNull();
    expect(refus.demandes).toHaveLength(1);
    expect(await lirePosition(telephone([3, 3]))).toBeNull();
    expect(await lirePosition(undefined)).toBeNull();
  });
});
