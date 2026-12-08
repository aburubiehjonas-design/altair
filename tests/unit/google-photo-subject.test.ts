import { describe, expect, it } from "vitest";
import { photoSubject, pickSource, templateDraft, type PostFacts } from "@/lib/google-posts/rules";

describe("titre de photo utilisable comme sujet (v0.280)", () => {
  it("vrai nom gardé, noms de fichiers d'appareil écartés", () => {
    expect(photoSubject("Burger maison")).toBe("Burger maison");
    expect(photoSubject("terrasse_au_soleil.jpg")).toBe("terrasse au soleil");
    expect(photoSubject("Photo du brunch 2")).toBe("Photo du brunch 2");
    for (const t of ["IMG_1234", "IMG_20261201_120000.jpg", "DSC0042", "PXL_20250101_101010", "photo 3", "Capture d’écran 2026-12-01", "1234", "", "ab", null]) expect(photoSubject(t)).toBeNull();
  });
  it("brouillon par modèle et rotation", () => {
    const f: PostFacts = { source: "photo", key: "m1", title: "burger maison", mediaId: "m1" };
    expect(templateDraft(f, { name: "Le Patio", city: "Paris", today: "2026-12-01" }).summary).toBe("Burger maison : à découvrir chez Le Patio (Paris). Venez en profiter, nous vous attendons !");
    const avis: PostFacts = { source: "avis", key: "r", rating: 5, excerpt: "Excellent repas, merci !" };
    expect(pickSource([avis, f], [])?.source).toBe("photo");
    expect(pickSource([avis, f], ["photo"])?.source).toBe("avis");
  });
});
