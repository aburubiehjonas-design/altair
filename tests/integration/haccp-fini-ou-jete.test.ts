/** Appli HACCP, tour 167 : « Fini » ou « Jeté » d'un geste ; l'étiquette reste intacte, une erreur se reprend. */
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelTrace, recordTrace } from "@/lib/services/haccp/haccp-trace";
import { saveClosure } from "@/lib/services/haccp/haccp-now";
import { lostToClosure, openedProductsLater, openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { haccpHistory } from "@/lib/services/haccp/haccp-history";
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";
import { noterSortie, retirerSortie, sortiesNotees, texteSortie } from "@/lib/services/haccp/haccp-sorties";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, estB: string;
const now = new Date("2026-03-11T10:00:00+01:00");
const etablissement = async (t: typeof A, name: string) =>
  (
    await createEstablishment(t.ctx, {
      companyId: (await createCompany(t.ctx, { legalName: `${name} SAS` })).id,
      name,
    })
  ).id;
const etiquette = async (productLabel: string, usage: "ouverture" | "reception" = "ouverture") =>
  (
    await recordTrace(
      A.ctx,
      { establishmentId: est, productLabel, usage, dlc: "2026-03-11", lotNumber: "L1" },
      null,
      db,
      new Date("2026-03-09T10:00:00+01:00"),
    )
  ).id;
const aVerifier = async () => (await openedProductsWatch(A.ctx, est, now)).map((o) => o.productLabel);

/** Chaînes d'un PDF ALTAIR : flux décompressés, hexadécimal décodé. */
function texteDuPdf(bytes: Uint8Array) {
  const flux = Buffer.from(bytes)
    .toString("latin1")
    .matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g);
  let out = "";
  for (const m of flux) {
    let corps = "";
    try {
      corps = inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const h of corps.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) out += Buffer.from(h[1]!, "hex").toString("latin1") + " ";
  }
  return out;
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fini ou jeté");
  B = await makeTenant("Autre");
  est = await etablissement(A, "Brasserie");
  estB = await etablissement(B, "Voisin");
});
afterAll(async () => {
  await pool.end();
});

describe("« Fini » ou « Jeté »", () => {
  it("le produit quitte la liste, l'étiquette ne bouge pas, une erreur se reprend", async () => {
    const [un, deux] = [await etiquette("Crème"), await etiquette("Crème")];
    await etiquette("Moutarde");
    expect(await aVerifier()).toEqual(["Crème", "Crème", "Moutarde"]);
    const cuisine = { ...A.ctx, role: "cuisine" as const };
    expect(await noterSortie(cuisine, [un, deux], "jete")).toEqual({ nom: "Crème", faites: 2 });
    expect(await aVerifier()).toEqual(["Moutarde"]);
    // Deuxième appui, ou collègue en même temps : rien en double, la première réponse reste.
    expect((await noterSortie(cuisine, [un, deux], "fini")).faites).toBe(0);
    expect((await sortiesNotees(A.ctx, [un, deux, null])).get(un)?.kind).toBe("jete");
    const [t] = await db.select().from(schema.traceLabels).where(eq(schema.traceLabels.id, un));
    expect(t!.cancelledAt).toBeNull();

    expect(await retirerSortie(cuisine, un)).toBe("Crème");
    expect(await aVerifier()).toEqual(["Crème", "Moutarde"]);
    await noterSortie(cuisine, [un], "fini");
    const lignes = await db
      .select()
      .from(schema.traceLabelOutcomes)
      .where(eq(schema.traceLabelOutcomes.traceLabelId, un));
    expect(lignes.map((l) => [l.kind, !!l.removedAt]).sort()).toEqual([
      ["fini", false],
      ["jete", true],
    ]);
    const audits = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, un));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["trace.outcome", "trace.outcome_remove"]));
  });

  it("deux personnes au même instant : une seule note", async () => {
    const id = await etiquette("Sauce");
    const r = await Promise.all([noterSortie(A.ctx, [id], "jete"), noterSortie(A.ctx, [id], "fini")]);
    expect(r.map((x) => x.faites).sort()).toEqual([0, 1]);
  });

  it("refusé : lecture seule, autre restaurant, réception, étiquette annulée, valeur inventée", async () => {
    const id = await etiquette("Beurre");
    await expect(noterSortie({ ...A.ctx, role: "viewer" }, [id], "fini")).rejects.toThrow(PermissionDeniedError);
    await expect(retirerSortie({ ...A.ctx, role: "viewer" }, id)).rejects.toThrow(PermissionDeniedError);
    await expect(noterSortie(B.ctx, [id], "fini")).rejects.toThrow(/introuvable/);
    await expect(retirerSortie(B.ctx, id)).rejects.toThrow(/introuvable/);
    await expect(noterSortie(A.ctx, [id], "perdu")).rejects.toThrow(/fini ou jeté/);
    await expect(noterSortie(A.ctx, ["x"], "fini")).rejects.toThrow(/introuvable/);
    await expect(noterSortie(A.ctx, [await etiquette("Lait", "reception")], "fini")).rejects.toThrow(/réception/);
    await cancelTrace(A.ctx, id, "Erreur de saisie");
    await expect(noterSortie(A.ctx, [id], "fini")).rejects.toThrow(/annulée/);
  });

  it("la base refuse de modifier, d'effacer ou de citer un autre restaurant", async () => {
    const id = await etiquette("Pesto");
    await noterSortie(A.ctx, [id], "jete");
    await expect(
      db.execute(sql`update trace_label_outcomes set kind = 'fini' where trace_label_id = ${id}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from trace_label_outcomes where trace_label_id = ${id}`)).rejects.toThrow();
    await expect(
      db.insert(schema.traceLabelOutcomes).values({
        organizationId: B.ctx.organizationId,
        establishmentId: estB,
        traceLabelId: await etiquette("Miel"),
        kind: "fini",
        recordedBy: B.userId,
      }),
    ).rejects.toThrow();
  });

  it("la sortie se lit à l'historique, dans la recherche d'un lot et au dossier remis au contrôleur (tour 168)", async () => {
    const id = await etiquette("Tapenade");
    await noterSortie(A.ctx, [id], "jete");
    const p = { from: "2026-03-01", to: "2026-03-31" };
    const ligne = (await haccpHistory(A.ctx, [est], "tracabilite", p)).find((r) => r.id === id);
    expect(ligne?.shownDetail).toMatch(/· jeté le /);
    // La recherche ne trouve pas « jeté » dans le nom du produit.
    expect(ligne?.detail).not.toContain("jeté");
    const lot = await searchLot(A.ctx, [est], "L1");
    expect(lot.labels.some((x) => x.id === id)).toBe(true);
    expect(texteSortie(lot.sorties.get(id))).toMatch(/^jeté le /);
    expect(texteDuPdf((await haccpDossier(A.ctx, est, p, now)).bytes)).toContain("jeté");
  });

  it("les dates limites des jours suivants écartent aussi ce qui est noté", async () => {
    const id = (
      await recordTrace(
        A.ctx,
        {
          establishmentId: est,
          productLabel: "Coulis du week-end",
          usage: "ouverture",
          dlc: "2026-03-14",
          lotNumber: "L9",
        },
        null,
        db,
        new Date("2026-03-09T10:00:00+01:00"),
      )
    ).id;
    const plusTard = async () =>
      (await openedProductsLater(A.ctx, est, "2026-03-15", now)).filter((x) => x.id === id).length;
    expect(await plusTard()).toBe(1);
    await noterSortie(A.ctx, [id], "jete");
    expect(await plusTard()).toBe(0);
  });

  it("veille de fermeture : un produit fini ou jeté n'est plus annoncé comme perdu (CA01-11)", async () => {
    const veille = new Date("2026-04-14T10:00:00+02:00");
    const poser = async (productLabel: string) =>
      (
        await recordTrace(
          A.ctx,
          { establishmentId: est, productLabel, usage: "ouverture", dlc: "2026-04-16", lotNumber: "L2" },
          null,
          db,
          veille,
        )
      ).id;
    const [parti] = [await poser("Coulis"), await poser("Pesto")];
    await saveClosure(A.ctx, est, { from: "2026-04-15", to: "2026-04-18", label: "Congés" });
    const perdus = async () => (await lostToClosure(A.ctx, [est], veille)).flatMap((x) => x.names);
    expect(await perdus()).toEqual(["Coulis", "Pesto"]);
    await noterSortie(A.ctx, [parti], "fini");
    expect(await perdus()).toEqual(["Pesto"]);
  });
});
