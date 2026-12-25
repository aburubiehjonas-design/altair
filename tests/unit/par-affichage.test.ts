import { beforeEach, describe, expect, it, vi } from "vitest";

/** `cache` de React, un seul affichage à la fois : `nouvelAffichage` vide ce qui a été gardé, comme une nouvelle page. */
const { nouvelAffichage, cache } = vi.hoisted(() => {
  let garde = new Map<unknown, unknown>();
  return {
    nouvelAffichage: () => (garde = new Map()),
    cache: (f: () => unknown) => () => {
      if (!garde.has(f)) garde.set(f, f());
      return garde.get(f);
    },
  };
});
vi.mock("react", async (vrai) => ({ ...(await vrai<typeof import("react")>()), cache }));

import { parAffichage } from "@/lib/cache/par-affichage";
import { db, type DB } from "@/lib/db/pool";

describe("lecture faite une fois par affichage", () => {
  beforeEach(() => void nouvelAffichage());

  it("une seule lecture par clé, relue à l'affichage suivant", async () => {
    const lire = vi.fn(async () => ({ n: 1 }));
    const [a, b] = await Promise.all([parAffichage(db, ["x", "org1"], lire), parAffichage(db, ["x", "org1"], lire)]);
    expect(a).toBe(b);
    expect(lire).toHaveBeenCalledTimes(1);
    nouvelAffichage();
    await parAffichage(db, ["x", "org1"], lire);
    expect(lire).toHaveBeenCalledTimes(2);
  });
  it("jamais partagée entre deux organisations ou deux restaurants", async () => {
    expect(await parAffichage(db, ["x", "org1", "e1"], async () => "un")).toBe("un");
    expect(await parAffichage(db, ["x", "org2", "e1"], async () => "deux")).toBe("deux");
    expect(await parAffichage(db, ["x", "org1", "e2"], async () => "trois")).toBe("trois");
  });
  it("dans une transaction, chaque appel lit la base", async () => {
    const tx = Object.create(db) as DB,
      lire = vi.fn(async () => 1);
    await parAffichage(tx, ["x"], lire);
    await parAffichage(tx, ["x"], lire);
    expect(lire).toHaveBeenCalledTimes(2);
  });
});
