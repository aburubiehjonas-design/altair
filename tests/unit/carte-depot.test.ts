import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CARD_CHUNK_BYTES, MAX_CARD_BYTES, cardChunkCount, frMegabytes } from "@/lib/carte/rules";
import { CardUploadError, putCardChunk, startCardUpload, takeCardUpload } from "@/lib/carte/upload-staging";

// Dépôt en morceaux (v0.278) : une carte de 6,8 Mo était refusée par la limite d'envoi de 5 Mo.
const dir = mkdtempSync(join(tmpdir(), "carte-depot-"));
beforeAll(() => { process.env.ALTAIR_CARD_STAGING_DIR = dir; });
afterAll(() => { delete process.env.ALTAIR_CARD_STAGING_DIR; rmSync(dir, { recursive: true, force: true }); });

const me = { organizationId: "org-a", userId: "user-a" };
const fake = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31) % 251; return b; };

describe("Ma carte v0.278 : dépôt en morceaux", () => {
  it("morceaux de 3 Mo, sous la limite d'une action serveur ; 25 Mo au plus", () => {
    expect(CARD_CHUNK_BYTES).toBeLessThan(4.5 * 1024 * 1024);
    expect(MAX_CARD_BYTES).toBe(25 * 1024 * 1024);
    expect(cardChunkCount(1)).toBe(1);
    expect(cardChunkCount(CARD_CHUNK_BYTES)).toBe(1);
    expect(cardChunkCount(6_777_946)).toBe(3);
    expect(frMegabytes(6_777_946)).toBe("6,5 Mo");
  });

  it("une carte de 6,8 Mo arrive en 3 morceaux et se réassemble à l'identique, puis le dépôt est effacé", async () => {
    const file = fake(6_777_946);
    const up = await startCardUpload(me, { size: file.length, fileName: "carte.pdf" });
    expect(up.chunks).toBe(3);
    for (let i = up.chunks - 1; i >= 0; i--) await putCardChunk(me, up.uploadId, i, file.subarray(i * up.chunkBytes, (i + 1) * up.chunkBytes));
    const got = await takeCardUpload(me, up.uploadId);
    expect(got.fileName).toBe("carte.pdf");
    expect(Buffer.from(got.bytes).equals(Buffer.from(file))).toBe(true);
    await expect(takeCardUpload(me, up.uploadId)).rejects.toThrow(/expiré/);
  });

  it("refus : trop lourd, morceau de mauvaise taille, morceau manquant, autre utilisateur, identifiant forgé", async () => {
    await expect(startCardUpload(me, { size: MAX_CARD_BYTES + 1, fileName: "x.pdf" })).rejects.toThrow(/25 Mo au plus/);
    await expect(startCardUpload(me, { size: 0, fileName: "x.pdf" })).rejects.toBeInstanceOf(CardUploadError);
    const file = fake(CARD_CHUNK_BYTES + 10);
    const up = await startCardUpload(me, { size: file.length, fileName: "x.pdf" });
    await expect(putCardChunk(me, up.uploadId, 0, file.subarray(0, 100))).rejects.toThrow(/incomplet/);
    await expect(putCardChunk(me, up.uploadId, 2, file.subarray(0, 10))).rejects.toThrow(/inattendu/);
    await expect(putCardChunk({ ...me, userId: "user-b" }, up.uploadId, 0, file.subarray(0, CARD_CHUNK_BYTES))).rejects.toThrow(/inconnu/);
    await expect(putCardChunk(me, "../../etc", 0, file)).rejects.toThrow(/inconnu/);
    await putCardChunk(me, up.uploadId, 0, file.subarray(0, CARD_CHUNK_BYTES));
    await expect(takeCardUpload(me, up.uploadId)).rejects.toThrow(/incomplet/);
  });
});
