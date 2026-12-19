import { describe, expect, it } from "vitest";
import {
  activeFileStore,
  fileStorageConfig,
  s3FileStore,
  signS3Request,
  type S3Config,
} from "@/lib/storage/file-store";

const S3_ENV = {
  ALTAIR_FILE_STORAGE: "s3",
  ALTAIR_FILE_S3_ENDPOINT: "https://s3.exemple.test/",
  ALTAIR_FILE_S3_BUCKET: "altair-fichiers",
  ALTAIR_FILE_S3_ACCESS_KEY: "CLE",
  ALTAIR_FILE_S3_SECRET_KEY: "SECRET",
};

describe("stockage des fichiers (ARC-01, éteint par défaut)", () => {
  it("reste en mode base sans réglage : aucun magasin actif", () => {
    expect(fileStorageConfig({})).toEqual({ mode: "base" });
    expect(activeFileStore({})).toBeNull();
    expect(activeFileStore({ ALTAIR_FILE_STORAGE: "base" })).toBeNull();
  });

  it("refuse un mode s3 incomplet ou non https", () => {
    expect(() => fileStorageConfig({ ALTAIR_FILE_STORAGE: "s3" })).toThrow(/obligatoires/);
    expect(() => fileStorageConfig({ ...S3_ENV, ALTAIR_FILE_S3_ENDPOINT: "http://s3.exemple.test" })).toThrow();
    expect(fileStorageConfig(S3_ENV)).toMatchObject({
      mode: "s3",
      endpoint: "https://s3.exemple.test",
      region: "auto",
    });
  });

  it("signe comme AWS (vecteur officiel « GET Object » de la documentation S3 SigV4)", () => {
    const cfg: S3Config = {
      endpoint: "https://examplebucket.s3.amazonaws.com",
      region: "us-east-1",
      bucket: "examplebucket",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    };
    const h = signS3Request(
      cfg,
      {
        method: "GET",
        host: "examplebucket.s3.amazonaws.com",
        path: "/test.txt",
        headers: { Range: "bytes=0-9" },
        payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      },
      new Date("2013-05-24T00:00:00Z"),
    );
    expect(h.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("envoie, lit et supprime via un faux S3", async () => {
    const objets = new Map<string, Uint8Array>();
    const appels: string[] = [];
    const fauxFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      appels.push(`${method} ${u}`);
      expect((init?.headers as Record<string, string>).authorization).toMatch(/^AWS4-HMAC-SHA256 /);
      if (method === "PUT") {
        objets.set(u, new Uint8Array(init?.body as Buffer));
        return new Response(null, { status: 200 });
      }
      if (method === "DELETE") {
        objets.delete(u);
        return new Response(null, { status: 204 });
      }
      const o = objets.get(u);
      return o ? new Response(Buffer.from(o), { status: 200 }) : new Response(null, { status: 404 });
    }) as typeof fetch;
    const cfg = fileStorageConfig(S3_ENV);
    if (cfg.mode !== "s3") throw new Error("mode s3 attendu");
    const store = s3FileStore(cfg, fauxFetch);
    await store.put("etiquettes/org-1/photo.jpg", new Uint8Array([1, 2, 3]), "image/jpeg");
    expect(Array.from((await store.get("etiquettes/org-1/photo.jpg")) ?? [])).toEqual([1, 2, 3]);
    await store.remove("etiquettes/org-1/photo.jpg");
    expect(await store.get("etiquettes/org-1/photo.jpg")).toBeNull();
    expect(appels[0]).toBe("PUT https://s3.exemple.test/altair-fichiers/etiquettes/org-1/photo.jpg");
    await expect(store.put("../evasion", new Uint8Array(), "text/plain")).rejects.toThrow(/invalide/);
  });
});
