import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dUnTrait, parEtapes, type Etapes } from "@/lib/imports/par-etapes";
import { etapesAuNet, etapesSansTraits, sansTraits, type Gris } from "@/lib/ocr/sans-traits";

// Faux Tesseract : note le nombre de lectures en cours et leur priorité, puis rend un texte selon la façon de lire.
const vu = vi.hoisted(() => ({ enCours: 0, max: 0, lectures: 0, priorites: [] as number[], textes: [] as string[] }));
vi.mock("node:child_process", async (vrai) => ({
  ...(await vrai<typeof import("node:child_process")>()),
  execFile: (_b: string, args: string[], _o: unknown, fini: (e: Error | null, sortie: string) => void) => {
    vu.max = Math.max(vu.max, ++vu.enCours);
    const texte = args.includes("--psm") ? (vu.textes[vu.lectures++] ?? "") : "";
    // La première lecture attend la seconde (3 s au plus) : le test ne dépend pas de la vitesse de la machine.
    const debut = Date.now();
    const finir = () => {
      if (vu.max < 2 && Date.now() - debut < 3000) return void setTimeout(finir, 5);
      vu.enCours--;
      fini(null, texte);
    };
    setTimeout(finir, 10);
    return { pid: 4242, stdin: null };
  },
}));
vi.mock("node:os", async (vrai) => ({
  ...(await vrai<typeof import("node:os")>()),
  setPriority: (_pid: number, p: number) => void vu.priorites.push(p),
}));
import { ocrBest, ocrBestOfAll } from "@/lib/ocr/tesseract";

const photo = new Uint8Array(readFileSync("tests/fixtures/bon-de-livraison-cases-penche.jpg"));
const score = (t: string) => t.length;
const avant = process.env.ALTAIR_OCR_TRANSPORT;
beforeEach(() => {
  delete process.env.ALTAIR_OCR_TRANSPORT;
  Object.assign(vu, { enCours: 0, max: 0, lectures: 0, priorites: [], textes: [] });
});
afterEach(() => {
  process.env.ALTAIR_OCR_TRANSPORT = avant;
});

describe("photo d'un tarif : toutes les lectures, deux à la fois (C10-155)", () => {
  it("lit de trois façons, jamais plus de deux ensemble, et garde la meilleure", async () => {
    vu.textes = ["court", "un peu plus long", "la plus longue de toutes"];
    expect(await ocrBestOfAll(photo, "image/jpeg", score)).toBe("la plus longue de toutes");
    expect([vu.lectures, vu.max]).toEqual([3, 2]);
  });

  it("deux documents envoyés ensemble : l'un après l'autre", async () => {
    await Promise.all([
      ocrBestOfAll(photo, "image/jpeg", score),
      ocrBestOfAll(photo, "image/jpeg", score),
      ocrBest(photo, "image/jpeg", score, Infinity),
    ]);
    expect([vu.lectures, vu.max]).toEqual([9, 2]);
  });

  it("chaque lecture passe après les pages, sur le processeur laissé libre", async () => {
    await ocrBestOfAll(photo, "image/jpeg", score);
    expect(vu.priorites.length).toBeGreaterThanOrEqual(3);
    expect(vu.priorites.every((p) => p > 0)).toBe(true);
  });

  it("un fichier qui n'est pas une image est refusé avec son message", async () => {
    await expect(ocrBestOfAll(new Uint8Array(50), "image/jpeg", score)).rejects.toThrow("n'est pas une image lisible");
  });
});

describe("photo préparée sans arrêter les autres pages (C10-154)", () => {
  const W = 1500,
    H = 2100;
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) data[i] = Math.floor(i / W) % 60 < 2 ? 40 : 200 + ((i * 7) % 31);
  const page: Gris = { width: W, height: H, data };
  const pauses = <T>(e: Etapes<T>) => {
    let n = 0;
    while (!e.next().done) n++;
    return n;
  };

  it("le calcul s'arrête au moins une fois toutes les 64 lignes, à chaque passage sur l'image", () => {
    expect(pauses(etapesAuNet(page, 2))).toBeGreaterThanOrEqual((4 * W) / 64);
    expect(pauses(etapesSansTraits(page))).toBeGreaterThanOrEqual((4 * H) / 64 + 70);
  });

  it("par étapes ou d'un trait : la même image", async () => {
    const parPas = await parEtapes(etapesSansTraits(page));
    expect(Buffer.from(parPas.data).equals(Buffer.from(sansTraits(page).data))).toBe(true);
    expect(dUnTrait(etapesAuNet(page, 2)).data.length).toBe(W * H);
  });
});
