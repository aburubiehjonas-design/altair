import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dossierPartage, dossierPartageOk } from "@/lib/files/dossier-partage";
import { putChunk, startUpload, takeUpload } from "@/lib/fichiers/upload-staging";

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
