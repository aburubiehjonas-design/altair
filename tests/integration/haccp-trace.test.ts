import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { db, pool } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addTracePhotos, cancelTrace, removeTracePhoto, recordTrace } from "@/lib/services/haccp/haccp-trace";
import {
  cancelProductTemperature,
  finishProductTemperature,
  listProductTemperatures,
  startProductTemperature,
} from "@/lib/services/haccp/haccp-trace-temperatures";
import { listTraces, readTracePhoto, readTracePhotoThumb, traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext;
const all = { from: "2020-01-01", to: "2030-12-31" };
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const later = (min: number) => new Date(Date.now() + min * 60_000);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Traçabilité");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Trace SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  cook = { ...A.ctx, role: "staff" };
});
afterAll(async () => {
  await pool.end();
});

describe("traçabilité des étiquettes", () => {
  it("photo d'étiquette avec lot, DLC et allergènes", async () => {
    const r = await recordTrace(
      cook,
      {
        establishmentId: est,
        productLabel: "Crème fraîche 35 %",
        usage: "ouverture",
        lotNumber: "L2411-07",
        dlc: "2026-12-05",
        allergens: ["lait"],
      },
      jpeg,
    );
    expect(r.id).toBeTruthy();
    const photo = await readTracePhoto(A.ctx, r.id);
    expect(photo.mime).toBe("image/jpeg");
    expect(photo.data.length).toBe(jpeg.length);
  });
  it("sans photo il faut au moins le lot ou la DLC ; un fichier non image est refusé", async () => {
    await expect(
      recordTrace(cook, { establishmentId: est, productLabel: "Beurre", usage: "reception" }, null),
    ).rejects.toThrow(/au moins le lot ou la DLC/);
    await expect(
      recordTrace(
        cook,
        { establishmentId: est, productLabel: "Beurre", usage: "reception" },
        new TextEncoder().encode("%PDF-1.4 x"),
      ),
    ).rejects.toThrow(/image/);
    // Photo non réduite par l'application (2 Mo) : refusée, 1,5 Mo au plus (test de charge 20 restaurants).
    const big = new Uint8Array(2 * 1024 * 1024);
    big.set(jpeg);
    await expect(
      recordTrace(cook, { establishmentId: est, productLabel: "Beurre", usage: "reception" }, big),
    ).rejects.toThrow(/1,5 Mo/);
    await recordTrace(
      cook,
      { establishmentId: est, productLabel: "Beurre doux", brand: "Laiterie", usage: "reception", lotNumber: "B-99" },
      null,
    );
    await expect(
      recordTrace(
        cook,
        {
          establishmentId: est,
          productLabel: "X",
          usage: "reception",
          lotNumber: "1",
          allergens: ["inconnu" as "lait"],
        },
        null,
      ),
    ).rejects.toThrow();
  });
  it("recherche par lot ou produit pour un retrait-rappel, annulation tracée", async () => {
    expect((await listTraces(A.ctx, [est], all)).length).toBe(2);
    const hit = await listTraces(A.ctx, [est], all, { search: "l2411" });
    expect(hit.map((t) => t.productLabel)).toEqual(["Crème fraîche 35 %"]);
    expect(hit[0]!.hasPhoto).toBe(true);
    expect((await listTraces(A.ctx, [est], all, { search: "100%" })).length).toBe(0);
    await expect(cancelTrace(cook, hit[0]!.id, "erreur")).rejects.toThrow(PermissionDeniedError);
    await cancelTrace(A.ctx, hit[0]!.id, "Mauvais produit photographié");
    await expect(cancelTrace(A.ctx, hit[0]!.id, "encore")).rejects.toThrow(/déjà annulé/);
    await expect(db.execute(sql`update trace_labels set lot_number = 'x' where id = ${hit[0]!.id}`)).rejects.toThrow();
    await expect(db.execute(sql`delete from trace_labels where id = ${hit[0]!.id}`)).rejects.toThrow();
    await expect(listTraces(B.ctx, [est], all)).rejects.toThrow(PermissionDeniedError);
    await expect(readTracePhoto(B.ctx, hit[0]!.id)).rejects.toThrow();
  });
});

describe("plusieurs photos par étiquette (v0.249)", () => {
  it("plusieurs photos à l'enregistrement, ajout et retrait ensuite ; un retrait masque sans effacer", async () => {
    const r = await recordTrace(
      cook,
      { establishmentId: est, productLabel: "Saumon", usage: "reception", lotNumber: "S-1" },
      [jpeg, jpeg, jpeg],
    );
    const row = async () => (await listTraces(A.ctx, [est], all, { search: "S-1" }))[0]!;
    expect((await row()).photoIds).toHaveLength(3);
    await addTracePhotos(cook, r.id, [jpeg, jpeg]);
    const ids = (await row()).photoIds;
    expect(ids).toHaveLength(5);
    expect((await readTracePhoto(A.ctx, ids[4]!)).mime).toBe("image/jpeg");
    await removeTracePhoto(cook, ids[0]!);
    expect((await row()).photoIds).toEqual(ids.slice(1));
    // Gardée en base : ni modifiable, ni effaçable, ni « dé-retirée ».
    await expect(
      db.execute(sql`update trace_label_photos set removed_at = null, removed_by = null where id = ${ids[0]!}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update trace_label_photos set mime = 'image/png' where id = ${ids[1]!}`),
    ).rejects.toThrow();
    await expect(db.execute(sql`delete from trace_label_photos where id = ${ids[1]!}`)).rejects.toThrow();
    await expect(addTracePhotos(B.ctx, r.id, [jpeg])).rejects.toThrow();
    await expect(removeTracePhoto(B.ctx, ids[1]!)).rejects.toThrow();
    await expect(addTracePhotos({ ...A.ctx, role: "viewer" }, r.id, [jpeg])).rejects.toThrow(PermissionDeniedError);
    await expect(addTracePhotos(cook, r.id, [new TextEncoder().encode("%PDF-1.4 x")])).rejects.toThrow(/image/);
    await expect(
      addTracePhotos(
        cook,
        r.id,
        Array.from({ length: 27 }, () => jpeg),
      ),
    ).rejects.toThrow(/30 photos/);
    await cancelTrace(A.ctx, r.id, "Doublon");
    await expect(addTracePhotos(cook, r.id, [jpeg])).rejects.toThrow(/annulée/);
  });
});

describe("températures produit", () => {
  it("refroidissement conforme : 65 °C puis 8 °C en 1 h 30", async () => {
    const s = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "refroidissement",
      productLabel: "Blanquette",
      temperature: "65",
    });
    expect(s.status).toBe("en_cours");
    expect((await listProductTemperatures(A.ctx, [est], all, { inProgressOnly: true })).length).toBe(1);
    const f = await finishProductTemperature(cook, { id: s.id, temperature: "8" }, later(90));
    expect(f.conform).toBe(true);
    expect(f.minutes).toBe(90);
    await expect(finishProductTemperature(cook, { id: s.id, temperature: "5" }, later(100))).rejects.toThrow(
      /déjà terminé/,
    );
    await expect(db.execute(sql`update product_temperatures set end_temp = '1' where id = ${s.id}`)).rejects.toThrow();
  });
  it("refroidissement trop long : action corrective obligatoire", async () => {
    const s = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "refroidissement",
      productLabel: "Fond de veau",
      temperature: "70",
    });
    await expect(finishProductTemperature(cook, { id: s.id, temperature: "9" }, later(150))).rejects.toThrow(
      /plus de 2 h/,
    );
    // Chantier HACCP 23/12 : « ok » ne prouve rien (HX-01), refusé ici comme partout.
    await expect(
      finishProductTemperature(cook, { id: s.id, temperature: "9", correctiveAction: "ok" }, later(150)),
    ).rejects.toThrow(/Action corrective/);
    const f = await finishProductTemperature(
      cook,
      { id: s.id, temperature: "9", correctiveAction: "Produit jeté" },
      later(150),
    );
    expect(f.conform).toBe(false);
    expect(f.correctiveAction).toBe("Produit jeté");
    const ca = await db.execute(
      sql`select source from haccp_corrective_actions where source_id = ${s.id} and source = 'refroidissement'`,
    );
    expect(ca.rows).toHaveLength(1);
  });
  it("remise en température et contrôles à cœur", async () => {
    const s = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Soupe",
      temperature: "4",
    });
    expect((await finishProductTemperature(cook, { id: s.id, temperature: "68,5" }, later(40))).conform).toBe(true);
    const hot = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "coeur_chaud",
      productLabel: "Poulet rôti",
      temperature: "75",
    });
    expect(hot.status).toBe("termine");
    expect(hot.conform).toBe(true);
    await expect(
      startProductTemperature(cook, {
        establishmentId: est,
        kind: "coeur_froid",
        productLabel: "Taboulé",
        temperature: "6",
      }),
    ).rejects.toThrow(/plus de 3 °C/);
    const cold = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "coeur_froid",
      productLabel: "Taboulé",
      temperature: "6",
      correctiveAction: "Remis en chambre froide",
    });
    expect(cold.conform).toBe(false);
    const ca = (
      await db.execute(
        sql`select title from haccp_corrective_actions where source_id = ${cold.id} and source = 'temperature_produit'`,
      )
    ).rows as { title: string }[];
    expect(ca).toHaveLength(1);
    expect(ca[0]!.title).toContain("Taboulé");
    await expect(finishProductTemperature(cook, { id: hot.id, temperature: "70" })).rejects.toThrow(/déjà terminé/);
  });
  it("annulation, synthèse et cloisonnement", async () => {
    const s = await startProductTemperature(cook, {
      establishmentId: est,
      kind: "refroidissement",
      productLabel: "Riz",
      temperature: "64",
    });
    await cancelProductTemperature(A.ctx, s.id, "Doublon");
    await expect(finishProductTemperature(cook, { id: s.id, temperature: "5" })).rejects.toThrow(/est annulé/);
    const st = await traceStats(A.ctx, est);
    expect(st.traces.total).toBe(1);
    expect(st.productTemps.total).toBe(5);
    expect(st.productTemps.inProgress).toBe(0);
    expect(st.nonConform7d).toBe(2);
    await expect(listProductTemperatures(B.ctx, [est], all)).rejects.toThrow(PermissionDeniedError);
    await expect(
      startProductTemperature(B.ctx, {
        establishmentId: est,
        kind: "coeur_chaud",
        productLabel: "X",
        temperature: "70",
      }),
    ).rejects.toThrow();
  });
});

// HACCP-19 : « n » = enregistrements valides, les annulés à part ; ici on compte tout ce qui est au dossier.
const total = (c: { n: number; cancelled: number }) => c.n + c.cancelled;

describe("dossier HACCP", () => {
  it("PDF de la période, cloisonné, période limitée à un an", async () => {
    const { haccpDossier } = await import("@/lib/services/haccp/haccp-dossier");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date()); // jour de Paris (le dossier compte en heure de Paris)
    const d = await haccpDossier(A.ctx, est, { from: addDays(today, -300), to: today });
    expect(new TextDecoder().decode(d.bytes.slice(0, 5))).toBe("%PDF-");
    expect(total(d.counts.find((c) => c.label === "Températures produit")!)).toBe(3);
    expect(total(d.counts.find((c) => c.label === "Refroidissements rapides")!)).toBe(3);
    expect(total(d.counts.find((c) => c.label === "Traçabilité (étiquettes)")!)).toBe(3);
    await expect(haccpDossier(A.ctx, est, { from: "2024-01-01", to: "2026-01-01" })).rejects.toThrow(/un an/);
    await expect(haccpDossier(B.ctx, est, { from: "2026-01-01", to: "2026-02-01" })).rejects.toThrow();
  });

  it("dossier scellé : QR, empreinte conservée, toute retouche détectée", async () => {
    const { sealedHaccpDossier, publicSeal, verifySealedFile, listSealedExports } =
      await import("@/lib/services/haccp/haccp-seal");
    const d = await sealedHaccpDossier(A.ctx, est, { from: "2026-11-01", to: "2026-11-30" }, "https://altair.test/");
    expect(d.verifyUrl).toBe(`https://altair.test/verifier/${d.token}`);
    expect(new TextDecoder().decode(d.bytes.slice(0, 5))).toBe("%PDF-");
    expect(await publicSeal(d.token)).toMatchObject({
      periodFrom: "2026-11-01",
      periodTo: "2026-11-30",
      sha256: d.sha256,
    });
    expect((await verifySealedFile(d.token, d.bytes))!.matches).toBe(true);
    const tampered = new Uint8Array(d.bytes);
    tampered[tampered.length - 20] = (tampered[tampered.length - 20] ?? 0) ^ 1;
    expect((await verifySealedFile(d.token, tampered))!.matches).toBe(false);
    expect(await publicSeal("inconnu-inconnu-inconnu")).toBeNull();
    expect(await publicSeal("../../etc")).toBeNull();
    expect((await listSealedExports(A.ctx, est)).length).toBe(1);
    await expect(listSealedExports(B.ctx, est)).rejects.toThrow();
    await expect(
      sealedHaccpDossier(B.ctx, est, { from: "2026-11-01", to: "2026-11-30" }, "https://x.test"),
    ).rejects.toThrow();
  });

  it("plan de maîtrise sanitaire scellé par QR code (H-15)", async () => {
    const { sealedHaccpPms, publicSeal, verifySealedFile } = await import("@/lib/services/haccp/haccp-seal");
    const d = await sealedHaccpPms(A.ctx, est, "https://altair.test", new Date("2026-12-14T10:00:00Z"));
    expect(new TextDecoder().decode(d.bytes.slice(0, 5))).toBe("%PDF-");
    expect(await publicSeal(d.token)).toMatchObject({ kind: "pms", periodFrom: "2026-12-14", sha256: d.sha256 });
    expect((await verifySealedFile(d.token, d.bytes))!.matches).toBe(true);
    await expect(sealedHaccpPms(B.ctx, est, "https://x.test")).rejects.toThrow();
  });

  it("au-delà du plafond, le dossier est refusé au lieu d'être tronqué en silence", async () => {
    const { haccpDossier } = await import("@/lib/services/haccp/haccp-dossier");
    const { db } = await import("@/lib/db/pool");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
    const period = { from: addDays(today, -300), to: today };
    // 3 températures produit et 3 refroidissements sur la période : plafond 2 → refus explicite ; plafond 3 → dossier complet.
    await expect(haccpDossier(A.ctx, est, period, new Date(), db, 2)).rejects.toThrow(
      /Trop d'enregistrements.*températures produit, refroidissements.*Découpez/,
    );
    const d = await haccpDossier(A.ctx, est, period, new Date(), db, 3);
    expect(total(d.counts.find((c) => c.label === "Températures produit")!)).toBe(3);
    expect(total(d.counts.find((c) => c.label === "Refroidissements rapides")!)).toBe(3);
  });
});

describe("miniatures de la liste (PERF-11, v0.642)", () => {
  it("photo réelle : WebP de 320 px au plus ; image illisible : photo entière ; autre organisation : refus", async () => {
    const { createCanvas } = await import("@napi-rs/canvas");
    const c = createCanvas(1600, 1200);
    const g = c.getContext("2d");
    g.fillStyle = "#c33";
    g.fillRect(0, 0, 1600, 1200);
    const big = new Uint8Array(await c.encode("jpeg", 90));
    const r = await recordTrace(cook, { establishmentId: est, productLabel: "Crème", usage: "reception" }, big);
    const t = await readTracePhotoThumb(A.ctx, r.id);
    expect(t.mime).toBe("image/webp");
    expect(t.data.length).toBeLessThan(big.length);
    const { loadImage } = await import("@napi-rs/canvas");
    expect((await loadImage(Buffer.from(t.data))).width).toBe(320);
    expect((await readTracePhotoThumb(A.ctx, r.id)).data).toBe(t.data);
    const bad = await recordTrace(cook, { establishmentId: est, productLabel: "Lait", usage: "reception" }, jpeg);
    expect((await readTracePhotoThumb(A.ctx, bad.id)).mime).toBe("image/jpeg");
    await expect(readTracePhotoThumb(B.ctx, r.id)).rejects.toThrow();
  });
});
