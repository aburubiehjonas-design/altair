import { afterEach, describe, expect, it, vi } from "vitest";
import { envoiRefuse } from "@/lib/web/poids-envoi";
import { readFileSync } from "node:fs";
import { decodePhoto, isCameraPhoto, preparePhotos } from "@/lib/web/shrink-photo";

/** Champ fichier et canevas réduits à ce que `preparePhotos` utilise (les tests unitaires n'ont pas de navigateur). */
function navigateur(lisible: boolean) {
  vi.stubGlobal("createImageBitmap", async () => {
    if (!lisible) throw new Error("format inconnu");
    return { width: 4000, height: 3000, close() {} };
  });
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({ drawImage() {} }),
      toBlob: (cb: (b: Blob) => void) => cb(new Blob(["propre"], { type: "image/jpeg" })),
    }),
  });
  vi.stubGlobal(
    "DataTransfer",
    class {
      files: File[] = [];
      items = { add: (f: File) => void this.files.push(f) };
    },
  );
}
const champ = (...files: File[]) => ({ files }) as unknown as HTMLInputElement & { files: File[] };

describe("photos prises au téléphone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("remplace la photo d'origine (position GPS) et laisse les PDF et les logos", async () => {
    navigateur(true);
    const pdf = new File(["%PDF"], "facture.pdf", { type: "application/pdf" }),
      logo = new File(["png"], "logo.png", { type: "image/png" });
    const x = champ(new File(["GPS 48.85"], "IMG_1.HEIC", { type: "image/heic" }), pdf, logo);
    await preparePhotos(x);
    expect(x.files.map((f) => f.name)).toEqual(["IMG_1.jpg", "facture.pdf", "logo.png"]);
    expect(await x.files[0]!.text()).toBe("propre");
    expect(x.files[1]).toBe(pdf);
    expect(x.files[2]).toBe(logo);
  });

  it("n'écrase pas une autre photo choisie pendant la réduction", async () => {
    navigateur(true);
    const x = champ(new File(["a"], "a.jpg", { type: "image/jpeg" }));
    const fini = preparePhotos(x);
    const b = new File(["b"], "b.jpg", { type: "image/jpeg" });
    (x as { files: File[] }).files = [b];
    await fini;
    expect(x.files).toEqual([b]);
  });

  it("photo HEIC que l'appareil ne sait pas lire : refus clair avant l'envoi", async () => {
    navigateur(false);
    const x = champ(new File(["heic"], "IMG_2.HEIC", { type: "" }));
    await preparePhotos(x);
    expect(x.files[0]!.name).toBe("IMG_2.HEIC");
    expect(envoiRefuse(x.files)).toContain("HEIC");
  });

  it("reconnaît une photo d'appareil", () => {
    expect(isCameraPhoto({ name: "x", type: "image/jpeg" })).toBe(true);
    expect(isCameraPhoto({ name: "x.heic", type: "" })).toBe(true);
    expect(isCameraPhoto({ name: "logo.png", type: "image/png" })).toBe(false);
    expect(isCameraPhoto({ name: "x.pdf", type: "application/pdf" })).toBe(false);
  });

  it("mémoire pleine : la balise image prend le relais, pour les icônes de catégorie et la retouche aussi", async () => {
    vi.stubGlobal("createImageBitmap", async () => {
      throw new Error("mémoire");
    });
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        naturalWidth = 8064;
        naturalHeight = 6048;
        async decode() {}
      },
    );
    const lue = await decodePhoto(new Blob(["photo"], { type: "image/jpeg" }));
    expect([lue.width, lue.height]).toEqual([8064, 6048]);
    lue.free();
    for (const file of [
      "src/app/(app)/achats/mercuriales/categories/categories-editor.tsx",
      "src/lib/web/retouche-photo.ts",
    ])
      expect(readFileSync(file, "utf8")).not.toContain("createImageBitmap(");
  });

  it("logo d'un fournisseur : la photo est réduite avant l'envoi, sous la limite du serveur", () => {
    const code = readFileSync("src/app/(app)/fournisseurs/[id]/logo-form.tsx", "utf8");
    expect(code).toMatch(/await shrinkInputPhoto\(input, \{ maxSide: 512 \}\);\s*\}?\s*input\.form\?\.requestSubmit/);
  });
});
