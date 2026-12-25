import { describe, expect, it } from "vitest";
import {
  AddressDirectoryError,
  departmentFromInsee,
  geocodeAddress,
  oneLineAddress,
  parseAddressResponse,
  searchAddresses,
  type AddressFetcher,
} from "@/lib/structure/address-directory";

// Réponse réduite au format GeoJSON de l'API Adresse (Géoplateforme IGN) : features[].properties.
const SAMPLE = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [2.29, 49.89] },
      properties: {
        label: "8 Boulevard du Port 80000 Amiens",
        score: 0.95,
        housenumber: "8",
        name: "8 Boulevard du Port",
        postcode: "80000",
        citycode: "80021",
        city: "Amiens",
        context: "80, Somme, Hauts-de-France",
        type: "housenumber",
        street: "Boulevard du Port",
      },
    },
    {
      type: "Feature",
      properties: {
        label: "Boulevard du Port 95000 Cergy",
        name: "Boulevard du Port",
        postcode: "95000",
        citycode: "95127",
        city: "Cergy",
        context: "95, Val-d'Oise, Île-de-France",
        type: "street",
      },
    },
    {
      type: "Feature",
      properties: {
        label: "Ajaccio",
        name: "Ajaccio",
        postcode: "20000",
        citycode: "2A004",
        city: "Ajaccio",
        context: "2A, Corse-du-Sud, Corse",
        type: "municipality",
      },
    },
    { type: "Feature", properties: { label: "sans ville" } },
  ],
};

describe("suggestions d'adresses (Base Adresse Nationale)", () => {
  it("adresse : voie sans code postal ni ville, département et son nom lus dans le contexte", () => {
    const r = parseAddressResponse(SAMPLE, "address");
    expect(r).toHaveLength(3);
    expect(r[0]).toEqual({
      label: "8 Boulevard du Port 80000 Amiens",
      street: "8 Boulevard du Port",
      postalCode: "80000",
      city: "Amiens",
      inseeCode: "80021",
      department: "80",
      departmentName: "Somme",
    });
    expect(r[1]!.street).toBe("Boulevard du Port");
    expect(r[2]).toMatchObject({ street: null, city: "Ajaccio", department: "2A" });
  });
  it("commune : libellé « Ville (département) », sans voie, sans doublon", () => {
    const r = parseAddressResponse({ features: [SAMPLE.features[2], SAMPLE.features[2]] }, "municipality");
    expect(r).toEqual([
      {
        label: "Ajaccio (2A)",
        street: null,
        postalCode: "20000",
        city: "Ajaccio",
        inseeCode: "2A004",
        department: "2A",
        departmentName: "Corse-du-Sud",
      },
    ]);
  });
  it("département déduit du code INSEE (outre-mer sur 3 caractères)", () => {
    expect(departmentFromInsee("97411")).toBe("974");
    expect(departmentFromInsee("75056")).toBe("75");
    expect(departmentFromInsee("2b033")).toBe("2B");
    expect(departmentFromInsee("abc")).toBeNull();
    expect(
      parseAddressResponse(
        {
          features: [
            { properties: { city: "Saint-Denis", citycode: "97411", postcode: "97400", type: "municipality" } },
          ],
        },
        "municipality",
      )[0]!.department,
    ).toBe("974");
  });
  it("réponse mal formée : aucune suggestion", () => {
    expect(parseAddressResponse(null, "address")).toEqual([]);
    expect(parseAddressResponse({ features: "x" }, "address")).toEqual([]);
  });
  it("n'envoie que le texte tapé, autocomplétion, et rien sous 3 caractères", async () => {
    const urls: string[] = [];
    const f: AddressFetcher = async (url) => {
      urls.push(url);
      return { ok: true, status: 200, json: async () => SAMPLE };
    };
    expect(await searchAddresses("8 ", "address", f)).toEqual([]);
    expect(urls).toHaveLength(0);
    await searchAddresses("8 bd du port", "address", f);
    await searchAddresses("Ajacc", "municipality", f);
    const u = new URL(urls[0]!);
    expect(u.origin + u.pathname).toBe("https://data.geopf.fr/geocodage/search");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      q: "8 bd du port",
      index: "address",
      autocomplete: "1",
      limit: "6",
    });
    expect(new URL(urls[1]!).searchParams.get("type")).toBe("municipality");
  });
  it("service injoignable, saturé ou en erreur : message clair, saisie à la main", async () => {
    await expect(
      searchAddresses("rue de rivoli", "address", async () => {
        throw new Error("réseau");
      }),
    ).rejects.toThrow(AddressDirectoryError);
    await expect(
      searchAddresses("rue de rivoli", "address", async () => ({ ok: false, status: 429, json: async () => ({}) })),
    ).rejects.toThrow(/sollicité/);
    await expect(
      searchAddresses("rue de rivoli", "address", async () => ({ ok: false, status: 503, json: async () => ({}) })),
    ).rejects.toThrow(/503/);
  });
});

describe("oneLineAddress (siège social d'une société, v0.424)", () => {
  it("met la voie puis le code postal et la ville sur une ligne", () => {
    expect(
      oneLineAddress({
        label: "8 Boulevard du Port 80000 Amiens",
        street: "8 Boulevard du Port",
        postalCode: "80000",
        city: "Amiens",
      }),
    ).toBe("8 Boulevard du Port, 80000 Amiens");
  });
  it("sans voie : code postal et ville seuls ; sans rien : le libellé", () => {
    expect(oneLineAddress({ label: "Ajaccio", street: null, postalCode: "20000", city: "Ajaccio" })).toBe(
      "20000 Ajaccio",
    );
    expect(oneLineAddress({ label: "sans ville", street: null, postalCode: null, city: null })).toBe("sans ville");
  });
});

describe("position d'une adresse", () => {
  it("adresse refusée par le service : introuvable ; service en panne : erreur (C12-081)", async () => {
    const reponse =
      (status: number): AddressFetcher =>
      async () => ({ ok: false, status, json: async () => ({}) });
    expect(await geocodeAddress("8 boulevard du Port", reponse(400))).toBeNull();
    await expect(geocodeAddress("8 boulevard du Port", reponse(503))).rejects.toThrow(AddressDirectoryError);
  });
});
