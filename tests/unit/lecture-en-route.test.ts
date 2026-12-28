/** Deux lectures identiques lancées ensemble (C10-137) : une seule lecture, un seul objet, jamais une donnée d'avant. */
import { describe, expect, it } from "vitest";
import { LectureGardee } from "@/lib/cache/empreinte";

/** Lecture que le test termine quand il veut. */
function lenteur() {
  const attentes: { rendre: (v: { n: number }[]) => void; echouer: (e: Error) => void }[] = [];
  const charger = () => new Promise<{ n: number }[]>((rendre, echouer) => void attentes.push({ rendre, echouer }));
  return { attentes, charger };
}
const tour = () => new Promise((r) => setImmediate(r));

describe("lecture déjà en route", () => {
  it("la même empreinte partage la lecture et l'objet", async () => {
    const l = new LectureGardee<{ n: number }[]>((v) => v.length);
    const { attentes, charger } = lenteur();
    const a = l.lire("k", async () => "1", charger),
      b = l.lire("k", async () => "1", charger);
    await tour();
    expect(attentes).toHaveLength(1);
    attentes[0]!.rendre([{ n: 1 }]);
    expect(await a).toBe(await b);
    expect(await l.lire("k", async () => "1", charger)).toBe(await a);
  });

  it("une ligne changée entre les deux : la seconde relit, et c'est elle qui est gardée", async () => {
    const l = new LectureGardee<{ n: number }[]>((v) => v.length);
    const { attentes, charger } = lenteur();
    const a = l.lire("k", async () => "1", charger);
    await tour();
    const b = l.lire("k", async () => "2", charger);
    await tour();
    expect(attentes).toHaveLength(2);
    attentes[0]!.rendre([{ n: 1 }]);
    await a;
    attentes[1]!.rendre([{ n: 2 }]);
    expect(await b).toEqual([{ n: 2 }]);
    expect(await l.lire("k", async () => "2", charger)).toBe(await b);
  });

  it("une autre demande n'attend pas celle-ci", async () => {
    const l = new LectureGardee<{ n: number }[]>((v) => v.length);
    const { attentes, charger } = lenteur();
    void l.lire("k", async () => "1", charger);
    const autre = l.lire("j", async () => "1", charger);
    await tour();
    attentes[1]!.rendre([{ n: 9 }]);
    expect(await autre).toEqual([{ n: 9 }]);
  });

  it("une lecture en erreur ne prive pas la seconde de la sienne, et n'est pas gardée", async () => {
    const l = new LectureGardee<{ n: number }[]>((v) => v.length);
    const { attentes, charger } = lenteur();
    const a = l.lire("k", async () => "1", charger),
      b = l.lire("k", async () => "1", charger);
    await tour();
    attentes[0]!.echouer(new Error("base coupée"));
    await expect(a).rejects.toThrow("base coupée");
    await tour();
    expect(attentes).toHaveLength(2);
    attentes[1]!.rendre([{ n: 3 }]);
    expect(await b).toEqual([{ n: 3 }]);
  });
});
