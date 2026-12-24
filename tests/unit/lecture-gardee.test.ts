/** Lecture gardée (audit vitesse 360°, lot 6) : relue dès que l'empreinte change, bornée en mémoire, jamais modifiable. */
import { describe, expect, it, vi } from "vitest";
import { LectureGardee } from "@/lib/cache/empreinte";

const lignes = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));

describe("LectureGardee", () => {
  it("ne relit pas tant que l'empreinte est la même, relit dès qu'elle change", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, 100);
    const load = vi.fn(async () => lignes(2));
    let print = "1";
    const lire = () => g.lire("k", async () => print, load);
    const a = await lire();
    expect(await lire()).toBe(a);
    expect(load).toHaveBeenCalledTimes(1);
    print = "2";
    expect(await lire()).not.toBe(a);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("un changement pendant la lecture est vu à la demande suivante (empreinte lue avant les données)", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, 100);
    let version = 1;
    const lire = () =>
      g.lire(
        "k",
        async () => String(version),
        async () => {
          const vu = version;
          if (vu === 1) version = 2;
          return [{ i: vu }];
        },
      );
    expect((await lire())[0]!.i).toBe(1);
    expect((await lire())[0]!.i).toBe(2);
  });

  it("borne la mémoire : le résultat le moins récemment servi sort", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, 25);
    const load = vi.fn(async () => lignes(10));
    const lire = (k: string) => g.lire(k, async () => "1", load);
    await lire("a");
    await lire("b");
    await lire("a");
    await lire("c"); // 33 > 25 : « b » sort, « a » vient d'être servi
    expect(g.size).toBe(2);
    await lire("a");
    expect(load).toHaveBeenCalledTimes(3);
    await lire("b");
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("un échec de lecture n'est pas gardé, et le résultat ne peut pas être modifié", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, 100);
    await expect(
      g.lire(
        "k",
        async () => "1",
        () => Promise.reject(new Error("coupure")),
      ),
    ).rejects.toThrow("coupure");
    const v = await g.lire(
      "k",
      async () => "1",
      async () => lignes(1),
    );
    expect(() => v.push({ i: 9 })).toThrow(TypeError);
    expect(() => (v[0]!.i = 9)).toThrow(TypeError);
  });
});
