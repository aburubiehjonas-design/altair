import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/oubli/route";
import { imageRelue } from "@/lib/http/relue";

/** Photos et documents gardés par le navigateur, relus sans connexion sur un appareil partagé (audit 360°, C13-148). */
const demande = (headers: Record<string, string> = {}) => new Request("https://altair.test/x", { headers });
const sources = (motif: string) =>
  execFileSync("git", ["grep", "-l", motif, "--", "src"], { encoding: "utf8" }).trim().split("\n");

describe("fichiers gardés par le navigateur", () => {
  it("une image relue est redemandée au serveur à chaque affichage, sans être renvoyée si elle n'a pas changé", async () => {
    const image = new Uint8Array([1, 2, 3]);
    const r = imageRelue(demande(), image, "image/jpeg");
    expect(r.headers.get("cache-control")).toBe("private, no-cache");
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(image);
    const etag = r.headers.get("etag")!;
    for (const connue of [etag, `W/${etag}`, `"autre", ${etag}`])
      expect(imageRelue(demande({ "if-none-match": connue }), image, "image/jpeg").status).toBe(304);
    expect(imageRelue(demande({ "if-none-match": etag }), new Uint8Array([9]), "image/jpeg").status).toBe(200);
  });

  it("la déconnexion vide la réserve du navigateur, jamais à la demande d'un autre site", () => {
    const oubli = (site?: string) =>
      POST(
        new Request("https://altair.test/api/oubli", {
          method: "POST",
          headers: site ? { "sec-fetch-site": site } : {},
        }),
      );
    expect(oubli("same-origin").headers.get("clear-site-data")).toBe('"cache"');
    expect(oubli().headers.get("clear-site-data")).toBe('"cache"');
    for (const autre of ["cross-site", "same-site", "none"]) {
      expect(oubli(autre).status).toBe(403);
      expect(oubli(autre).headers.get("clear-site-data")).toBeNull();
    }
  });

  it("chaque bouton de déconnexion fait oublier les fichiers", () => {
    for (const f of sources("action={logoutAction}")) {
      const texte = readFileSync(f, "utf8");
      const compte = (m: string) => texte.split(m).length - 1;
      expect(compte("<InstalledAppField />"), f).toBe(compte("action={logoutAction}"));
    }
    for (const f of sources("action={unpairDeviceAction}"))
      expect(readFileSync(f, "utf8"), f).toContain("oublierFichiers");
  });

  it("un document ouvert n'est jamais gardé par le navigateur", () => {
    const routes = sources("Content-Type").filter((f) => /\/(document|plan|fichier|pdf)\/.*route\.ts$/.test(f));
    expect(routes.length).toBeGreaterThan(3);
    for (const f of routes) expect(readFileSync(f, "utf8"), f).not.toMatch(/max-age=[1-9]/);
  });
});
