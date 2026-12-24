import { afterEach, describe, expect, it, vi } from "vitest";
import {
  photosEcartees,
  preparerPhotos,
  reductionEnCours,
  shrinkInputPhoto,
  shrinkPhoto,
} from "@/lib/web/shrink-photo";

/** Appareil réduit à ce qui sert ici : une photo dont le nom contient « illisible » ne se décode pas. */
function appareil() {
  const etat = { enMemoire: 0, maximum: 0, fond: [] as string[] };
  vi.stubGlobal("createImageBitmap", async (f: File) => {
    if (/illisible|lourde/.test(f.name)) throw new Error("format inconnu ou mémoire pleine");
    etat.maximum = Math.max(etat.maximum, ++etat.enMemoire);
    await new Promise((ok) => setTimeout(ok, 2));
    return { width: 4000, height: 3000, close: () => void etat.enMemoire-- };
  });
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = 12000;
      naturalHeight = 9000;
      async decode() {
        if (!lourdes.has(this.src)) throw new Error("image illisible");
      }
    },
  );
  const lourdes = new Set<string>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
    const url = `blob:${(b as File).name}`;
    if (/lourde/.test(url)) lourdes.add(url);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        set fillStyle(c: string) {
          etat.fond.push(c);
        },
        fillRect() {},
        drawImage() {},
      }),
      toBlob: (cb: (b: Blob) => void) => cb(new Blob(["reduite"], { type: "image/jpeg" })),
    }),
  });
  vi.stubGlobal(
    "DataTransfer",
    class {
      files: File[] = [];
      items = { add: (f: File) => void this.files.push(f) };
    },
  );
  return etat;
}
const photo = (name: string, type = "image/jpeg", contenu = "originale") => new File([contenu], name, { type });
const choisir = async (files: File[], places?: number) => {
  const pretes: string[] = [];
  const probleme = await preparerPhotos(files, { places, prete: (_b, f) => void pretes.push(f.name) });
  return { pretes, probleme };
};

describe("photos choisies dans l'appli HACCP (tour 16)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("décode les photos une par une, dans l'ordre", async () => {
    const etat = appareil();
    const noms = ["1.jpg", "2.jpg", "3.jpg", "4.jpg"];
    expect(await choisir(noms.map((n) => photo(n)))).toEqual({ pretes: noms, probleme: null });
    expect(etat.maximum).toBe(1);
    expect(etat.enMemoire).toBe(0);
  });

  it("écarte la photo illisible, garde les autres et le dit", async () => {
    appareil();
    const r = await choisir([photo("1.jpg"), photo("illisible.heic", "image/heic"), photo("3.jpg")]);
    expect(r.pretes).toEqual(["1.jpg", "3.jpg"]);
    expect(r.probleme).toContain("« illisible.heic »");
  });

  it("un fichier vide n'est jamais compté comme une photo prête", async () => {
    appareil();
    expect((await choisir([photo("illisible.jpg", "image/jpeg", "")])).pretes).toEqual([]);
  });

  it("dit combien de photos sont en trop ; une photo illisible ne prend pas de place", async () => {
    appareil();
    const r = await choisir([photo("illisible.heic", ""), ...["1", "2", "3", "4"].map((n) => photo(`${n}.jpg`))], 2);
    expect(r.pretes).toEqual(["1.jpg", "2.jpg"]);
    expect(r.probleme).toContain("2 photos en trop");
    expect(photosEcartees([], 1)).toContain("1 photo en trop");
    expect(photosEcartees([], 0)).toBeNull();
  });

  it("une photo trop grande pour la première méthode est quand même réduite", async () => {
    appareil();
    const f = photo("lourde.jpg");
    expect(await (await shrinkPhoto(f)).text()).toBe("reduite");
  });

  it("met un fond blanc sous une image transparente, pas sous une photo", async () => {
    const etat = appareil();
    await shrinkPhoto(photo("a.jpg"));
    expect(etat.fond).toEqual([]);
    await shrinkPhoto(photo("capture.png", "image/png"));
    expect(etat.fond).toEqual(["#fff"]);
  });

  it("« Enregistrer » peut attendre la fin de la réduction lancée par la page", async () => {
    appareil();
    const champ = { files: [photo("bon.jpg")], dataset: {} } as unknown as HTMLInputElement;
    void shrinkInputPhoto(champ);
    await reductionEnCours(champ);
    expect(await champ.files![0]!.text()).toBe("reduite");
    await reductionEnCours({} as HTMLInputElement);
  });
});
