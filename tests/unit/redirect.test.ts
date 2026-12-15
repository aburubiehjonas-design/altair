import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { redirectTo } from "@/lib/http/redirect";

describe("redirections internes (v0.467)", () => {
  it("donne un en-tête Location relatif, jamais l'adresse d'écoute du serveur", () => {
    const r = redirectTo("/login?suite=%2Fcanva", 302, { "Cache-Control": "no-store" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/login?suite=%2Fcanva");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("refuse une adresse externe ou ambiguë", () => {
    expect(() => redirectTo("https://exemple.fr")).toThrow();
    expect(() => redirectTo("//exemple.fr")).toThrow();
  });
  it("aucune route ne construit une redirection sur l'adresse de la requête (0.0.0.0 derrière le proxy)", () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : []; });
    const bad = walk("src").filter((f) => /redirect\(new URL\([^)]*,\s*(req|request)\.(url|nextUrl)/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
