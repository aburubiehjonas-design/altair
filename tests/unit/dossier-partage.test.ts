import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dossierPartage, dossierPartageOk, dossierTravail } from "@/lib/files/dossier-partage";
import { putChunk, startUpload, takeUpload, takeUploads } from "@/lib/fichiers/upload-staging";
import { sweepWorkDirs } from "@/lib/pdf-engine/exec";
import { readJob, runJob } from "@/lib/pdf-engine/jobs";
import { readResult, storeResults } from "@/lib/pdf-engine/results";

// C12-125 : avec deux serveurs, un envoi commencé sur l'un et poursuivi sur l'autre répondait « Envoi expiré ou interrompu ».
describe("dossier partagé entre serveurs", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("dossier précis, sinon partagé, sinon temporaire", () => {
    expect(dossierPartage("/precis", { ALTAIR_DOSSIER_PARTAGE: "/commun" })).toBe("/precis");
    expect(dossierPartage(undefined, { ALTAIR_DOSSIER_PARTAGE: "/commun" })).toBe("/commun");
    expect(dossierPartage(undefined, {})).toBe(tmpdir());
  });

  it("un envoi commencé sur un serveur se termine sur l'autre", async () => {
    const [a, b, commun] = await Promise.all(["a-", "b-", "c-"].map((n) => mkdtemp(join(tmpdir(), n))));
    const moi = { organizationId: "o", userId: "u" };
    const essai = async () => {
      vi.stubEnv("TMPDIR", a);
      const d = await startUpload(moi, { size: 3, fileName: "menu.pdf" });
      vi.stubEnv("TMPDIR", b);
      await putChunk(moi, d.uploadId, 0, new Uint8Array([1, 2, 3]));
      return [...(await takeUpload(moi, d.uploadId)).bytes];
    };
    await expect(essai()).rejects.toThrow("Envoi expiré ou interrompu");
    vi.stubEnv("ALTAIR_DOSSIER_PARTAGE", commun);
    expect(await essai()).toEqual([1, 2, 3]);
    expect(await dossierPartageOk()).toBe(true);
    expect(await readdir(commun!)).toEqual(["altair-fichiers"]);
    await Promise.all([a, b, commun].map((d) => rm(d!, { recursive: true, force: true })));
    expect(await dossierPartageOk()).toBe(false);
  });
});

// C12-347 : en ligne, /tmp est en mémoire et compte dans le plafond du conteneur.
describe("fichiers de passage sur le disque", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("créé au besoin, après le dossier partagé ; refusé, repli sur le dossier temporaire", async () => {
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    const base = await mkdtemp(join(tmpdir(), "passage-"));
    const passage = join(base, "a", "b");
    expect(dossierPartage(undefined, { ALTAIR_DOSSIER_PASSAGE: passage })).toBe(passage);
    expect(await readdir(passage)).toEqual([]);
    expect(dossierPartage(undefined, { ALTAIR_DOSSIER_PASSAGE: passage, ALTAIR_DOSSIER_PARTAGE: "/commun" })).toBe(
      "/commun",
    );
    expect(dossierTravail("/precis", { ALTAIR_DOSSIER_PASSAGE: passage })).toBe("/precis");
    await writeFile(join(base, "fichier"), "");
    const refuse = { ALTAIR_DOSSIER_PASSAGE: join(base, "fichier", "x") };
    expect([dossierTravail(undefined, refuse), dossierTravail(undefined, refuse)]).toEqual([tmpdir(), tmpdir()]);
    expect(erreurs).toHaveBeenCalledTimes(1);
    expect(dossierTravail(undefined, { ALTAIR_DOSSIER_PASSAGE: "relatif" })).toBe(tmpdir());
    await rm(base, { recursive: true, force: true });
  });

  it("le ménage efface aussi les bons laissés par une lecture arrêtée net, et rien d'autre", async () => {
    const passage = await mkdtemp(join(tmpdir(), "passage-"));
    vi.stubEnv("ALTAIR_DOSSIER_PASSAGE", passage);
    for (const n of ["altair-ocr-abc123", "altair-pdf-abc123", "autre"]) await mkdir(join(passage, n));
    await sweepWorkDirs(Date.now());
    expect(await readdir(passage)).toHaveLength(3);
    await sweepWorkDirs(Date.now() + 61 * 60_000);
    expect(await readdir(passage)).toEqual(["autre"]);
    await rm(passage, { recursive: true, force: true });
  });
});

describe("place prise par les fichiers en attente (C12-347, C12-348)", () => {
  const moi = { organizationId: "o", userId: "u" };
  const elle = { organizationId: "o", userId: "v" };
  let dossier = "";
  beforeEach(async () => {
    dossier = await mkdtemp(join(tmpdir(), "attente-"));
    vi.stubEnv("ALTAIR_UPLOAD_STAGING_DIR", dossier);
    vi.stubEnv("ALTAIR_PDF_RESULTS_DIR", dossier);
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await rm(dossier, { recursive: true, force: true });
  });
  const deposer = async (qui: typeof moi, size: number, most?: { owner: number; all: number }) => {
    const d = await startUpload(qui, { size, fileName: "a.pdf" }, 1000, most);
    await putChunk(qui, d.uploadId, 0, new Uint8Array(size).fill(size));
    return d.uploadId;
  };

  it("total vérifié avant de lire : le même fichier cité plusieurs fois compte autant de fois", async () => {
    const id = await deposer(moi, 40);
    await expect(takeUploads(moi, [id, id, id], 100, { keep: true })).rejects.toThrow("au plus");
    const deux = await takeUploads(moi, [id, id], 100, { keep: true });
    expect(deux.map((f) => f.bytes.length)).toEqual([40, 40]);
    await expect(takeUploads(elle, [id], 100, { keep: true })).rejects.toThrow("Envoi inconnu");
  });

  it("au-delà de la place d'une personne, ses plus anciens partent, jamais ceux d'une autre", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const most = { owner: 100, all: 250 };
    const autre = await deposer(elle, 90, most);
    const ids = [];
    for (const taille of [40, 41, 42]) {
      vi.setSystemTime(Date.now() + 1000);
      ids.push(await deposer(moi, taille, most));
    }
    await expect(takeUpload(moi, ids[0]!)).rejects.toThrow("Envoi expiré ou interrompu");
    expect((await takeUploads(moi, [ids[1]!, ids[2]!], 100, { keep: true })).map((f) => f.bytes.length)).toEqual([
      41, 42,
    ]);
    expect((await takeUpload(elle, autre, { keep: true })).bytes.length).toBe(90);
  });

  it("plus de place pour personne : refus clair, les fichiers des autres restent", async () => {
    const autre = await deposer(elle, 90, { owner: 100, all: 100 });
    await expect(deposer(moi, 20, { owner: 100, all: 100 })).rejects.toThrow("réessayez dans quelques minutes");
    expect((await takeUpload(elle, autre)).bytes.length).toBe(90);
    expect((await deposer(moi, 20, { owner: 100, all: 100 })).length).toBe(36);
  });

  it("résultats : les plus anciens de la personne partent, le dernier reste ; un rangement raté ne laisse rien", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    const f = join(dossier, "produit.pdf");
    await writeFile(f, new Uint8Array(60));
    const ranger = (qui: typeof moi, path = f) => {
      vi.setSystemTime(Date.now() + 1000);
      return storeResults(qui, [{ name: "a.pdf", mime: "application/pdf", path, checks: [] }], "fusionner", 100);
    };
    const [a, b, c] = [await ranger(moi), await ranger(elle), await ranger(moi)];
    expect(await readResult(moi, a.token, 0)).toBeNull();
    expect((await readResult(elle, b.token, 0))?.size).toBe(60);
    expect((await readResult(moi, c.token, 0))?.size).toBe(60);
    const avant = await readdir(join(dossier, "altair-pdf-resultats"));
    await expect(ranger(moi, join(dossier, "absent.pdf"))).rejects.toThrow();
    expect(await readdir(join(dossier, "altair-pdf-resultats"))).toEqual(avant);
  });
});

// C12-350 : le délai d'attente tombait parfois pendant que le travail fini s'effaçait ; la page suivait un travail « perdu ».
it("travail d'AltairPDF fini à l'instant où l'attente s'arrête : jamais un numéro déjà effacé", async () => {
  const dossier = await mkdtemp(join(tmpdir(), "travaux-"));
  vi.stubEnv("ALTAIR_PDF_RESULTS_DIR", dossier);
  const moi = { organizationId: "o", userId: "u" };
  const rendus = await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const r = await runJob(moi, () => new Promise<number>((fin) => setTimeout(() => fin(i), 60)), 56 + (i % 60));
      if ("value" in r) return r.value === i;
      await new Promise((fin) => setTimeout(fin, 300));
      const vu = await readJob<number>(moi, r.jobId);
      return vu.state === "fini" && vu.value === i;
    }),
  );
  expect(rendus.filter((ok) => !ok)).toHaveLength(0);
  vi.unstubAllEnvs();
  await rm(dossier, { recursive: true, force: true });
});
