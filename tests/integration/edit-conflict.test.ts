import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, updateSupplier } from "@/lib/services/purchasing/purchases";
import { changedByOther, OPENED_SINCE } from "@/lib/services/core/edit-conflict";
import { createUser } from "@/lib/services/core/auth";
import { pool } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audits jamais faits, tour 11 : deux personnes sur la même fiche. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: typeof A;
let supplier: string, marie: string;
const form = (ms?: number) => {
  const f = new FormData();
  if (ms !== undefined) f.set(OPENED_SINCE, String(ms));
  return f;
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Conflit");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Conflit SAS" });
  await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Conflit" });
  supplier = (await createSupplier(A.ctx, { name: "Primeur fictif" } as never)).id;
  marie = await createUser({
    email: "marie.conflit@test.local",
    displayName: "Marie Fictive",
    password: "Essai-Local-2026",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("fiche modifiée par deux personnes en même temps", () => {
  const what = () => ({ entityType: "supplier", entityId: supplier, action: "supplier.update" });

  it("ma propre modification ne me bloque pas", async () => {
    await updateSupplier(A.ctx, supplier, { name: "Primeur fictif", notes: "moi" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toBeNull();
  });

  it("prévient quand une autre personne a enregistré depuis l'ouverture, une seule fois", async () => {
    await updateSupplier({ ...A.ctx, userId: marie }, supplier, { name: "Primeur fictif", notes: "Marie" } as never);
    expect(await changedByOther(A.ctx, what(), form(60_000))).toMatch(
      /^Marie Fictive a modifié cette fiche à \d\d:\d\d/,
    );
    // Le deuxième envoi compte depuis le premier : la personne a été prévenue, sa version passe.
    expect(await changedByOther(A.ctx, what(), form(0))).toBeNull();
  });

  it("fiche ouverte après la modification, ou formulaire sans durée : rien", async () => {
    expect(await changedByOther(A.ctx, what(), form())).toBeNull();
    expect(await changedByOther(A.ctx, what(), form(-5))).toBeNull();
  });

  it("une autre société ne voit rien", async () => {
    expect(await changedByOther(B.ctx, what(), form(60_000))).toBeNull();
  });
});
