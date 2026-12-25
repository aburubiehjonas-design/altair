import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { postingsVerdict } from "@/lib/services/administratif/administratif-board";
import {
  fillPostingFields,
  listPostings,
  markPostingsPosted,
  savePosting,
} from "@/lib/services/compliance/compliance-postings";
import { makeTenant, resetTestDatabase } from "./helpers";

vi.mock("server-only", () => ({}));

// Audit 360° (C05-067 à C05-069) : ce que l'application dit « au mur » est bien ce qui est au mur. Données fictives.
const D1 = "2026-12-01";
const D2 = "2026-12-20";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const all = async () => (await listPostings(A.ctx, est)).postings;
const get = async (code: string) => (await all()).find((p) => p.model.code === code)!;
const setIdcc = (idcc: string) =>
  db.update(schema.establishments).set({ idcc }).where(eq(schema.establishments.id, est));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Affiches");
  const co = await createCompany(A.ctx, { legalName: "Affiches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot fictif" })).id;
  await setIdcc("1979");
});
afterAll(() => pool.end());

describe("affiches au mur", () => {
  it("une donnée change dans ALTAIR après la pose : l'affiche est à réimprimer, puis de nouveau au mur (C05-067)", async () => {
    await markPostingsPosted(A.ctx, est, "convention", D1);
    expect(await get("convention")).toMatchObject({ onWall: true, outdated: false });
    await setIdcc("1501");
    const p = await get("convention");
    expect(p).toMatchObject({ onWall: false, outdated: true });
    expect(postingsVerdict([p])).toMatchObject({ state: "verifier" });
    // Annuaire injoignable ou réponse effacée : « À compléter », pas « à réimprimer ».
    await db.update(schema.establishments).set({ idcc: null }).where(eq(schema.establishments.id, est));
    expect(await get("convention")).toMatchObject({ outdated: false, missing: ["intitule", "idcc"] });
    await setIdcc("1501");
    await markPostingsPosted(A.ctx, est, "convention", D2);
    expect(await get("convention")).toMatchObject({ onWall: true, record: { installedOn: D2 } });
  });

  it("une pose notée avant cette règle n'est pas mise en doute", async () => {
    const P = schema.postingRecords;
    await db
      .update(P)
      .set({ postedDigest: null })
      .where(and(eq(P.establishmentId, est), eq(P.code, "convention")));
    await setIdcc("1979");
    expect(await get("convention")).toMatchObject({ onWall: true, outdated: false });
  });

  it("noter l'emplacement garde la date de pose ; changer le texte l'efface (C05-068)", async () => {
    await markPostingsPosted(A.ctx, est, "conges", D1);
    await savePosting(A.ctx, { establishmentId: est, code: "conges", values: {}, location: "Vestiaire" });
    expect(await get("conges")).toMatchObject({ onWall: true, record: { installedOn: D1, location: "Vestiaire" } });
    await savePosting(A.ctx, {
      establishmentId: est,
      code: "conges",
      values: { periode: "Du 1er juin au 31 octobre" },
      location: "Vestiaire",
    });
    expect(await get("conges")).toMatchObject({ onWall: false, record: { installedOn: null } });
    // Même règle par « À compléter ».
    await markPostingsPosted(A.ctx, est, "conges", D1);
    await fillPostingFields(A.ctx, est, [{ code: "conges", key: "ordre", value: "Ordre fictif" }]);
    expect(await get("conges")).toMatchObject({ onWall: false, record: { installedOn: null, location: "Vestiaire" } });
  });

  it("« C'est au mur » pour toutes : les dates déjà notées restent vraies, les affiches écartées aussi (C05-069)", async () => {
    await markPostingsPosted(A.ctx, est, "secours", D1);
    await markPostingsPosted(A.ctx, est, null, D2, undefined, {}, (c) => c === "fumer_clients");
    expect((await get("secours")).record!.installedOn).toBe(D1);
    expect((await get("egalite")).record!.installedOn).toBe(D2);
    expect((await get("fumer_clients")).record).toBeNull();
    await expect(markPostingsPosted(A.ctx, est, null, D2, undefined, {}, (c) => c === "fumer_clients")).rejects.toThrow(
      "déjà notées au mur",
    );
  });
});
