import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CATEGORY_IMAGE_ICONS,
  PRODUCT_ICONS,
  familyIcon,
  familyIconName,
  familyKey,
  iconSrc,
  isPhotoWord,
  photoQuery,
  productIcon,
  productImage,
  productPhotoWord,
} from "@/lib/purchasing/product-images";

describe("image automatique des produits", () => {
  it.each([
    ["Tomates grappe", "tomato"],
    ["Tomate cerise", "tomato"],
    ["Carottes fanes", "carrot"],
    ["Pommes de terre Agata", "potato"],
    ["Patate douce", "roasted-sweet-potato"],
    ["Gingembre frais", "ginger-root"],
    ["Gin Bombay 70 cl", "tumbler-glass"],
    ["Laitue", "green-salad"],
    ["Lait entier 1 L", "glass-of-milk"],
    ["Carpaccio de bœuf", "cut-of-meat"],
    ["Egrene de boeuf", "cut-of-meat"],
    ["Œufs frais x30", "egg"],
    ["Saumon fumé", "fish"],
    ["Crevettes roses", "shrimp"],
    ["Champagne brut", "bottle-with-popping-cork"],
    ["Bière blonde fût 30 L", "beer-mug"],
    ["Coca-Cola 33 cl", "cup-with-straw"],
    ["Eau minérale Evian", "potable-water"],
    ["Citron jaune", "lemon"],
    ["Mozzarella di bufala", "cheese-wedge"],
    ["Baguette tradition", "baguette-bread"],
    ["Huile d'olive vierge extra", "jar"],
    ["Gousse d'ail", "garlic"],
    ["Essuie-tout", "roll-of-paper"],
    ["Glaçons", "ice"],
    ["Cuillère à café inox", "fork-and-knife-with-plate"],
    ["Café en grains", "hot-beverage"],
  ])("%s → %s", (name, icon) => {
    expect(productIcon(name)).toBe(icon);
  });

  it("se rabat sur la famille puis la catégorie, jamais sans image", () => {
    expect(productIcon("Réf. 4471", "Fruits rouges")).toBe("blueberries");
    expect(productIcon("Réf. 4471", null, "beverage")).toBe("beverage-box");
    expect(productIcon("Réf. 4471")).toBe("takeout-box");
    expect(productImage("Réf. 4471", null, "beverage")).toBe("/produits/beverage-box.webp");
  });

  it("cherche la vraie photo d'un mot reconnu, jamais d'un texte libre", () => {
    expect(productPhotoWord("Tomates grappe")).toBe("tomate");
    expect(productImage("Tomates grappe")).toBe("/produits/photo/tomate?v=2");
    expect(productPhotoWord("Carpaccio de bœuf")).toBe("carpaccio");
    expect(productPhotoWord("Pommes de terre Agata")).toBe("pommes de terre");
    expect(productPhotoWord("Réf. 4471", "Fruits rouges")).toBe("fruits rouges");
    expect(isPhotoWord("tomate")).toBe(true);
    expect(isPhotoWord("pommes de terre")).toBe(true);
    expect(isPhotoWord("Brasserie Démo")).toBe(false);
    expect(isPhotoWord("../etc")).toBe(false);
    expect(photoQuery("bar")).toBe("Bar (poisson)");
  });

  it("chaque illustration utilisée existe dans public/produits", () => {
    for (const icon of PRODUCT_ICONS)
      expect(existsSync(join(process.cwd(), "public", "produits", `${icon}.webp`)), icon).toBe(true);
  });
});

describe("vraie photo d'un produit (Wikipédia)", async () => {
  const { clearProductPhotoCache, findProductPhoto, parseCredit, parsePageImage, photoCredits } =
    await import("@/lib/services/purchasing/product-photos");
  const json = {
    query: {
      pages: [
        {
          index: 1,
          title: "Tomate",
          pageimage: "Tomate.jpg",
          thumbnail: {
            source: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Tomate.jpg/320px-Tomate.jpg",
          },
        },
      ],
    },
  };
  const meta = (license: string) => ({
    query: {
      pages: [
        {
          imageinfo: [
            {
              extmetadata: {
                Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:X">Jean X</a>' },
                LicenseShortName: { value: license },
                LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" },
              },
            },
          ],
        },
      ],
    },
  });

  it("garde l'auteur et la licence, refuse une licence non libre", () => {
    expect(parseCredit(meta("CC BY-SA 4.0"), "Tomate.jpg")).toMatchObject({
      author: "Jean X",
      license: "CC BY-SA 4.0",
    });
    expect(parseCredit(meta("Public domain"), "Tomate.jpg")?.license).toBe("Public domain");
    expect(parseCredit(meta("Fair use"), "Tomate.jpg")).toBeNull();
    expect(parseCredit({}, "Tomate.jpg")).toBeNull();
  });

  it("ne garde que les photos de upload.wikimedia.org", () => {
    expect(parsePageImage(json)?.src).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
    expect(parsePageImage({ query: { pages: [{ thumbnail: { source: "https://exemple.fr/x.jpg" } }] } })).toBeNull();
    expect(parsePageImage({})).toBeNull();
  });

  it("n'envoie que le mot reconnu, et se rabat sur l'illustration sans réponse", async () => {
    clearProductPhotoCache();
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      if (url.includes("prop=imageinfo"))
        return new Response(JSON.stringify(meta("CC BY-SA 4.0")), { headers: { "content-type": "application/json" } });
      return url.startsWith("https://fr.wikipedia.org/")
        ? new Response(JSON.stringify(json), { headers: { "content-type": "application/json" } })
        : new Response(new Uint8Array([255, 216, 255, 0]), { headers: { "content-type": "image/jpeg" } });
    };
    const p = await findProductPhoto("tomate", fetcher, 1);
    expect(p?.mime).toBe("image/jpeg");
    expect(urls[0]).toContain("gsrsearch=tomate");
    expect(p?.credit.author).toBe("Jean X");
    expect(photoCredits().map((c) => c.word)).toEqual(["tomate"]);
    expect(await findProductPhoto("Brasserie Démo", fetcher, 1)).toBeNull();
    clearProductPhotoCache();
    expect(
      await findProductPhoto(
        "carotte",
        async () => {
          throw new Error("réseau");
        },
        1,
      ),
    ).toBeNull();
  });
});

describe("photos gardées en base (v0.232)", async () => {
  const { clearProductPhotoCache, findProductPhoto } = await import("@/lib/services/purchasing/product-photos");
  type Entry = { at: number; photo: import("@/lib/services/purchasing/product-photos").ProductPhoto | null };
  const memStore = () => {
    const m = new Map<string, Entry>();
    return {
      m,
      get: async (w: string) => m.get(w) ?? null,
      put: async (w: string, photo: Entry["photo"], at: number) => {
        m.set(w, { at, photo });
      },
    };
  };
  const photo = {
    data: new Uint8Array([1, 2, 3]),
    mime: "image/jpeg",
    source: "https://upload.wikimedia.org/x.jpg",
    credit: { author: "A", license: "CC0", licenseUrl: null, file: "x.jpg" },
  };

  it("après un redémarrage, la photo vient de la base sans appeler Wikipédia", async () => {
    clearProductPhotoCache();
    const store = memStore();
    store.m.set("tomate", { at: 1000, photo });
    let calls = 0;
    const p = await findProductPhoto(
      "tomate",
      async () => {
        calls++;
        throw new Error("ne doit pas être appelé");
      },
      2000,
      store,
    );
    expect(p?.data).toEqual(photo.data);
    expect(calls).toBe(0);
  });

  it("Wikipédia injoignable : rien n'est écrit, l'ancienne photo reste servie", async () => {
    clearProductPhotoCache();
    const store = memStore();
    store.m.set("tomate", { at: 0, photo });
    const later = 400 * 24 * 3600_000;
    expect(
      await findProductPhoto(
        "tomate",
        async () => {
          throw new Error("réseau");
        },
        later,
        store,
      ),
    ).toEqual(photo);
    expect(store.m.get("tomate")?.at).toBe(0);
    clearProductPhotoCache();
    expect(
      await findProductPhoto(
        "carotte",
        async () => {
          throw new Error("réseau");
        },
        later,
        store,
      ),
    ).toBeNull();
    expect(store.m.has("carotte")).toBe(false);
  });

  it("aucune photo libre : l'absence est gardée en base (pas de nouvelle recherche après une mise en ligne)", async () => {
    clearProductPhotoCache();
    const store = memStore();
    let calls = 0;
    const none = async () => {
      calls++;
      return new Response(JSON.stringify({ query: { pages: [] } }), {
        headers: { "content-type": "application/json" },
      });
    };
    expect(await findProductPhoto("carotte", none, 1, store)).toBeNull();
    expect(store.m.get("carotte")).toEqual({ at: 1, photo: null });
    clearProductPhotoCache();
    expect(await findProductPhoto("carotte", none, 2, store)).toBeNull();
    expect(calls).toBe(1);
  });

  it("la même photo demandée plusieurs fois en même temps n'est téléchargée qu'une fois", async () => {
    clearProductPhotoCache();
    let calls = 0;
    const none = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(JSON.stringify({}), { headers: { "content-type": "application/json" } });
    };
    await Promise.all([
      findProductPhoto("tomate", none, 1),
      findProductPhoto("tomate", none, 1),
      findProductPhoto("tomate", none, 1),
    ]);
    expect(calls).toBe(1);
  });
});

describe("fiche devinée pour un produit de mercuriale", async () => {
  const { guessProductSheet, unitFromText } = await import("@/lib/purchasing/product-images");
  it("famille, catégorie et unité", () => {
    expect(guessProductSheet("Tomates grappe")).toEqual({ family: "Fruits et légumes", category: "food", unit: "kg" });
    expect(guessProductSheet("Coca-Cola 33 cl")).toEqual({
      family: "Boissons",
      category: "beverage",
      unit: "bouteille",
    });
    expect(guessProductSheet("Essuie-tout", "COLIS")).toEqual({
      family: "Hygiène et entretien",
      category: "cleaning_maintenance",
      unit: "colis",
    });
    expect(guessProductSheet("Réf. 4471", "Pce")).toEqual({ family: null, category: "food", unit: "pièce" });
    expect(unitFromText("Lt")).toBe("L");
    expect(unitFromText("KG")).toBe("kg");
    expect(unitFromText("???")).toBeNull();
  });
});

describe("images de catégorie fournies par le porteur (v0.367)", () => {
  it("chaque image existe et est proposée au choix", async () => {
    const { FAMILY_ICON_CHOICES } = await import("@/lib/purchasing/family-icons");
    expect(CATEGORY_IMAGE_ICONS).toHaveLength(11);
    for (const icon of CATEGORY_IMAGE_ICONS) {
      expect(existsSync(join(process.cwd(), "public", iconSrc(icon))), icon).toBe(true);
      expect(FAMILY_ICON_CHOICES).toContain(icon);
    }
  });
  it("s'applique d'office aux catégories du même nom (accents, casse, noms proches), avant le choix commun", () => {
    expect(familyIcon("Boissons")).toBe("/produits/categories/boissons.webp");
    expect(familyIcon("CREMERIE")).toBe("/produits/categories/cremerie.webp");
    expect(familyIcon("Produits laitiers")).toBe("/produits/categories/cremerie.webp");
    expect(familyIcon("Desserts")).toBe("/produits/categories/desserts.webp");
    expect(familyIconName("Fruits et légumes", { [familyKey("Fruits et légumes")]: "tomato" })).toBe(
      "categorie-fruits-et-legumes",
    );
    expect(familyIcon("Épicerie fine")).toMatch(/\.webp$/);
    expect(iconSrc("tomato")).toBe("/produits/tomato.webp");
  });
});
