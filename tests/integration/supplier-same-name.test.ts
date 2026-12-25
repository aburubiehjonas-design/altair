import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/lib/db/pool";
import {
  createSupplier,
  findOrCreateSupplierByName,
  sameNameSupplier,
  setSupplierArchived,
} from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let maree: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("MemeNom");
  B = await makeTenant("MemeNomVoisin");
  maree = (await createSupplier(A.ctx, { name: "Marée Durand (Paris)" })).id;
  await createSupplier(A.ctx, { name: "Sushi 寿司" });
});
afterAll(async () => {
  await pool.end();
});

describe("Fournisseur déjà enregistré sous le même nom", () => {
  it("reconnaît le nom aux accents, majuscules et ponctuation près", async () => {
    expect((await sameNameSupplier(A.ctx, "MAREE DURAND - PARIS"))?.id).toBe(maree);
    expect(await sameNameSupplier(A.ctx, "Marée Durand Lyon")).toBeNull();
    expect(await sameNameSupplier(A.ctx, "Sushi 鮨")).toBeNull();
    expect(await sameNameSupplier(A.ctx, " - ")).toBeNull();
  });

  it("ne voit jamais les fournisseurs d'une autre société", async () => {
    expect(await sameNameSupplier(B.ctx, "Marée Durand (Paris)")).toBeNull();
  });

  it("la réception reprend la fiche existante, puis l'archivée est signalée comme telle", async () => {
    expect((await findOrCreateSupplierByName(A.ctx, "maree durand paris")).id).toBe(maree);
    await setSupplierArchived(A.ctx, maree, true);
    expect((await sameNameSupplier(A.ctx, "maree durand paris"))?.archivedAt).toBeInstanceOf(Date);
  });
});
