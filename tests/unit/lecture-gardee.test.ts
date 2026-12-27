/** Lecture gardée (audit vitesse 360°, lot 6) : relue dès que l'empreinte change, bornée en mémoire, jamais modifiable. */
import { describe, expect, it, vi } from "vitest";
import { LectureGardee, PlacePartagee } from "@/lib/cache/empreinte";

const lignes = (n: number) => Array.from({ length: n }, (_, i) => ({ i }));

describe("LectureGardee", () => {
  it("ne relit pas tant que l'empreinte est la même, relit dès qu'elle change", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length);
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
    const g = new LectureGardee<{ i: number }[]>((v) => v.length);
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
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, new PlacePartagee(25));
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

  it("la place est commune : vingt restaurants à tour de rôle ne relisent rien tant qu'elle suffit (C10-118)", async () => {
    const place = new PlacePartagee(200);
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, place);
    const load = vi.fn(async () => lignes(9)); // dix lignes comptées par lecture
    for (let tour = 0; tour < 3; tour++) for (let i = 0; i < 20; i++) await g.lire(`r${i}`, async () => "1", load);
    expect(load).toHaveBeenCalledTimes(20);
    expect(place.lignes).toBe(200);
  });

  it("pleine, elle sort la lecture la plus anciennement servie, même d'une autre mémoire (C10-120)", async () => {
    const place = new PlacePartagee(100);
    const delaissee = new LectureGardee<{ i: number }[]>((v) => v.length, place);
    const servie = new LectureGardee<{ i: number }[]>((v) => v.length, place);
    const load = vi.fn(async () => lignes(9));
    const lire = (g: typeof servie, k: string) => g.lire(k, async () => "1", load);
    for (let i = 0; i < 6; i++) await lire(delaissee, `d${i}`);
    // Huit restaurants tournent sur l'autre page : elle prend la place des lectures que personne ne rouvre.
    for (let tour = 0; tour < 4; tour++) for (let i = 0; i < 8; i++) await lire(servie, `r${i}`);
    expect(load).toHaveBeenCalledTimes(6 + 8);
    expect([delaissee.size, servie.size]).toEqual([2, 8]);
    expect(place.lignes).toBe(100);
  });

  it("une lecture refaite ne compte qu'une fois dans la place", async () => {
    const place = new PlacePartagee(100);
    const g = new LectureGardee<{ i: number }[]>((v) => v.length, place);
    for (let k = 0; k < 5; k++)
      await g.lire(
        "k",
        async () => String(k),
        async () => lignes(9 + k),
      );
    expect([g.size, place.lignes]).toEqual([1, 14]);
  });

  it("un échec de lecture n'est pas gardé, et le résultat ne peut pas être modifié", async () => {
    const g = new LectureGardee<{ i: number }[]>((v) => v.length);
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
