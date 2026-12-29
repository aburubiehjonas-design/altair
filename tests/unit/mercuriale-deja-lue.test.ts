import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PriceImportState } from "@/app/(app)/fournisseurs/[id]/tarifs/actions";

const recu = vi.hoisted(() => ({ envois: [] as { texte: string | null; taille: number; colonne: string }[] }));
const reponses = vi.hoisted(() => ({ suite: [] as unknown[] }));
vi.mock("@/app/(app)/fournisseurs/[id]/tarifs/actions", () => ({
  previewPriceListAction: async (_p: unknown, f: FormData) => {
    recu.envois.push({
      texte: f.get("readText") as string | null,
      taille: (f.get("file") as File).size,
      colonne: String(f.get("priceColumn") ?? ""),
    });
    return reponses.suite.shift();
  },
}));
vi.mock("@/lib/web/shrink-photo", () => ({ shrinkPhoto: async () => new Blob(["photo droite"]) }));
import { priceListReader } from "@/app/(app)/fournisseurs/[id]/tarifs/price-reader";

const idle: PriceImportState = { status: "idle" };
const photo = (contenu: string, lastModified = 1) =>
  new File([contenu], "tarif.jpg", { type: "image/jpeg", lastModified });
const envoi = (file: File, priceColumn = "") => {
  const f = new FormData();
  f.set("file", file);
  f.set("priceColumn", priceColumn);
  return f;
};
const inconnu = {
  status: "error",
  message: "Fournisseur non reconnu : choisissez-le dans la liste.",
  readText: "Tomate 2,50",
};

describe("mercuriale déjà lue (C10-157)", () => {
  beforeEach(() => {
    recu.envois = [];
    reponses.suite = [];
  });

  it("fournisseur choisi après coup : le texte repart à la place de la photo", async () => {
    const lire = priceListReader();
    const p = photo("x".repeat(5000));
    reponses.suite = [inconnu, { status: "preview", readText: "Tomate 2,50" }];
    await lire(idle, envoi(p));
    const r = await lire(idle, envoi(p, "2"));
    expect(r.status).toBe("preview");
    expect(recu.envois[0]).toEqual({ texte: null, taille: 5000, colonne: "" });
    expect(recu.envois[1]).toMatchObject({ texte: "Tomate 2,50", colonne: "2" });
    expect(recu.envois[1]!.taille).toBeLessThan(20);
  });

  it("un autre fichier, même du même nom, est lu en entier", async () => {
    const lire = priceListReader();
    reponses.suite = [inconnu, inconnu];
    await lire(idle, envoi(photo("premier")));
    await lire(idle, envoi(photo("premier", 2)));
    expect(recu.envois.map((e) => e.texte)).toEqual([null, null]);
  });

  it("photo de travers : redressée et relue, puis son texte sert aussi", async () => {
    const lire = priceListReader();
    const p = photo("couchée");
    reponses.suite = [{ status: "error", message: "Aucun prix lu.", turn: 90 }, inconnu, inconnu];
    await lire(idle, envoi(p));
    await lire(idle, envoi(p));
    expect(recu.envois.map((e) => e.texte)).toEqual([null, null, "Tomate 2,50"]);
    expect(recu.envois[1]!.taille).toBe("photo droite".length);
  });

  it("fichier Excel : rien à garder, il est relu", async () => {
    const lire = priceListReader();
    const x = new File(["a;b"], "tarif.csv", { type: "text/csv", lastModified: 1 });
    reponses.suite = [{ status: "preview" }, { status: "preview" }];
    await lire(idle, envoi(x));
    await lire(idle, envoi(x));
    expect(recu.envois.map((e) => [e.texte, e.taille])).toEqual([
      [null, 3],
      [null, 3],
    ]);
  });
});
