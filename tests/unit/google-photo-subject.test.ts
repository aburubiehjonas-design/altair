import { describe, expect, it } from "vitest";
import { photoInterne } from "@/lib/google-posts/photo-interne";
import {
  cleanKeywords,
  displayName,
  foodEmoji,
  photoSubject,
  pickSource,
  placeName,
  templateDraft,
  type PostFacts,
} from "@/lib/google-posts/rules";

describe("noms donnés par un téléphone ou une appli (C04-236)", () => {
  it.each([
    "WhatsApp Image 2026-09-01 at 12.00.01",
    "WhatsApp Image 2026-09-01 at 12.00.01 (1).jpeg",
    "Image WhatsApp 2026-09-01 à 12.00.01",
    "Photo du 01-09-2026 à 12.00 #2",
    "ChatGPT Image 1 sept. 2026, 12 00 00",
    "signal-2026-09-01-12-00-01",
    "Design sans titre",
    "DJI 0042",
    "Photo du 14 juillet",
  ])("%s : aucun sujet", (t) => expect(photoSubject(t)).toBeNull());
  it("la date à la fin d'un vrai nom est retirée, le nom reste", () => {
    expect(photoSubject("plat du jour 12-10")).toBe("plat du jour");
    expect(photoSubject("Tarte du 03/10/2026")).toBe("Tarte");
    expect(photoSubject("Photo du brunch 2")).toBe("brunch");
    expect(photoSubject("Menu 3 plats")).toBe("Menu 3 plats");
    expect(photoSubject("Image du marché")).toBe("marché");
    expect(photoSubject("Thé")).toBe("Thé");
  });
});

describe("titre de photo utilisable comme sujet (v0.280)", () => {
  it("vrai nom gardé, noms de fichiers d'appareil écartés", () => {
    expect(photoSubject("Burger maison")).toBe("Burger maison");
    expect(photoSubject("terrasse_au_soleil.jpg")).toBe("terrasse au soleil");
    expect(photoSubject("Photo du brunch 2")).toBe("brunch");
    for (const t of [
      "Unnamed (1)",
      "unnamed",
      "Untitled",
      "Sans titre (3)",
      "téléchargement (2).jpg",
      "IMG_7896 (2).jpg",
      "image (4)",
      "Copie de IMG_1234",
      "IMG_1234",
      "IMG_20261201_120000.jpg",
      "DSC0042",
      "PXL_20250101_101010",
      "photo 3",
      "Capture d’écran 2026-12-01",
      "1234",
      "",
      "ab",
      null,
    ])
      expect(photoSubject(t)).toBeNull();
  });
  it("brouillon par modèle et rotation", () => {
    const f: PostFacts = { source: "photo", key: "m1", title: "burger maison", mediaId: "m1" };
    expect(templateDraft(f, { name: "Le Patio", city: "Paris", today: "2026-12-01" }).summary).toMatch(
      /^🍔 Burger maison(?: : à découvrir dès maintenant|, à savourer|, à partager ou à garder pour vous,) au Patio, votre restaurant à Paris !/,
    );
    const avis: PostFacts = { source: "avis", key: "r", rating: 5, excerpt: "Excellent repas, merci !" };
    expect(pickSource([avis, f], [])?.source).toBe("photo");
    expect(pickSource([avis, f], ["photo"])?.source).toBe("avis");
  });
});

describe("texte des actualités Google (v0.374) : jamais de nom de fichier, nom bien écrit, lieu, mots-clés, émojis", () => {
  const e = {
    name: "LE SOLEIL D'OR",
    city: "PARIS",
    postalCode: "75011",
    style: "brasserie",
    today: "2026-12-12",
    keywords: [
      "restaurant paris 11",
      "le soleil d'or",
      "Restaurant Paris 11",
      "brasserie oberkampf",
      "pâtes fraîches paris",
      "ab",
    ],
  };
  it("nom en capitales remis en forme, arrondissement, mots-dièse", () => {
    expect(displayName("LE SOLEIL D'OR")).toBe("Le Soleil d'Or");
    expect(displayName("L'ATELIER DU MARCHÉ")).toBe("L'Atelier du Marché");
    expect(displayName("Chez Paul")).toBe("Chez Paul");
    expect(placeName("Paris", "75001")).toBe("Paris 1er");
    expect(placeName("PARIS", "75116")).toBe("Paris 16e");
    expect(placeName("Lyon", "69003")).toBe("Lyon 3e");
    expect(placeName("Nantes", "44000")).toBe("Nantes");
    expect(cleanKeywords(e.keywords, "Le Soleil d'Or")).toEqual([
      "restaurant paris 11",
      "brasserie oberkampf",
      "pâtes fraîches paris",
    ]);
    expect(foodEmoji("Spaghetti à la tomate")).toBe("🍝");
    expect(foodEmoji("Bavette frites")).toBe("🥩");
    expect(foodEmoji("Assiette du chef")).toBeNull();
  });
  it("photo au nom de fichier : texte général, jamais « Unnamed »", () => {
    const f: PostFacts = { source: "photo", key: "m1", title: photoSubject("Unnamed (1)"), mediaId: "m1" };
    const s = templateDraft(f, e).summary;
    expect(s).not.toMatch(/unnamed|\(1\)/i);
    expect(s).not.toMatch(/SOLEIL D'OR/);
    expect(s).toMatch(/au Soleil d'Or, votre brasserie à Paris 11e/);
    expect(s).toMatch(/#BrasserieParis11e/);
    expect(s).toMatch(/#PâtesFraîchesParis/);
    expect(s).toMatch(/📸/);
  });
  it("chaque source : émojis, lieu, sans faute d'accord, 1 500 caractères au plus", () => {
    const facts: PostFacts[] = [
      { source: "photo", key: "m2", title: "Spaghetti à la tomate", mediaId: "m2" },
      {
        source: "menu_du_jour",
        key: "v1",
        day: "2026-12-12",
        dishes: ["Velouté de potimarron", "Bavette frites"],
        offers: [],
        visualId: null,
      },
      {
        source: "saison",
        key: "fetes-2026",
        moment: {
          code: "fetes-2026",
          label: "les fêtes de fin d'année",
          day: "2026-12-24",
          hint: "Repas de fin d'année.",
        },
      },
      { source: "meilleures_ventes", key: "s", items: ["Burger", "Tiramisu"] },
      { source: "avis", key: "r", rating: 5, excerpt: "Excellent repas" },
    ];
    const out = facts.map((f) => templateDraft(f, e).summary);
    expect(out[0]).toMatch(
      /^🍝 Spaghetti à la tomate(?: : à découvrir dès maintenant|, à savourer|, à partager ou à garder pour vous,) au Soleil d'Or/,
    );
    expect(out[1]).toMatch(/🍲 Velouté de potimarron\n🥩 Bavette frites/);
    expect(out[2]).toMatch(/^🎄 Les fêtes de fin d'année approchent !/);
    expect(out[3]).toMatch(/🍔 Burger\n🍰 Tiramisu/);
    expect(out[4]).toMatch(/^⭐⭐⭐⭐⭐/);
    for (const s of out) {
      expect(s.length).toBeLessThanOrEqual(1500);
      expect(s).not.toMatch(/ {2}| \n|\n{3}/);
    }
  });
});

describe("noms de photos donnés par une équipe (C04-486, C04-487)", () => {
  it("une photo interne ne part jamais seule, et son nom ne se publie pas", () => {
    for (const t of [
      "facture metro.jpg",
      "frigo_2",
      "À supprimer",
      "test.jpg",
      "logo resto",
      "Thermomètre chambre froide",
      "photo floue",
    ]) {
      expect(photoInterne(t), t).toBe(true);
      expect(photoSubject(t), t).toBeNull();
    }
    for (const t of ["Tarte au citron", "Ratatouille", "Dorade", "Frites maison", "Terrasse", "Pannequet", null])
      expect(photoInterne(t), String(t)).toBe(false);
  });
  it("le plat sans le numéro, la retouche ni le mot « photo »", () => {
    for (const [t, s] of [
      ["tarte_citron_2.jpg", "tarte citron"],
      ["photo burger.jpg", "burger"],
      ["photo de la terrasse", "terrasse"],
      ["tiramisu (final)", "tiramisu"],
      ["tiramisu 1080x1080", "tiramisu"],
      ["BURGER MAISON", "burger maison"],
      ["Menu à 25", "Menu à 25"],
      ["Pizza 4 fromages", "Pizza 4 fromages"],
      ["Noël 2026", "Noël 2026"],
    ] as const)
      expect(photoSubject(t), t).toBe(s);
    for (const t of [
      "photo insta",
      "plat 1",
      "menu.jpg",
      "eiliv-aceron-ZuIDLSz3XLg-unsplash.jpg",
      "AdobeStock_123.jpeg",
    ])
      expect(photoSubject(t), t).toBeNull();
  });
  it("des gens ou un moment ne sont jamais « à savourer »", () => {
    for (const t of ["Anniversaire Marie", "Alice et Hugo", "Noël 2026"])
      expect(
        templateDraft(
          { source: "photo", key: t, title: t, mediaId: "m" },
          { name: "Le Patio", city: "Lyon", today: "2026-12-30" } as never,
          0,
        ).summary,
        t,
      ).not.toMatch(/savourer|goûter|découvrir|partager ou/);
  });
});

describe("photo interne ou plat (C04-493)", () => {
  it("un plat n'est jamais pris pour un papier ou un essai", () => {
    for (const t of [
      "Prime rib",
      "chèque cadeau noël",
      "Rib-eye grillé",
      "Soupe de légumes moches",
      "Captures du jour au homard",
      "Fondue d'essai",
      "Panne cotta",
      "Agneau basse température",
      "Pastis 51",
      "Poulet 65",
    ])
      expect([photoInterne(t), photoSubject(t)], t).toEqual([false, t]);
  });
  it("les papiers, essais et pannes restent de côté", () => {
    for (const t of [
      "RIB",
      "rib_2026.jpg",
      "rib banque",
      "fiche de paie mars",
      "relevé bancaire",
      "arrêt maladie",
      "arret-maladie.jpg",
      "chèque client",
      "essai 2",
      "capture 12-10",
      "photo moche",
      "panne four",
      "Panne",
    ])
      expect(photoInterne(t), t).toBe(true);
  });
});
