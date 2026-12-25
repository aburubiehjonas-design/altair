import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { proxyRedirectTo, redirectTo } from "@/lib/http/redirect";
import { foreignActionOrigin, proxy, searchWithoutNul, unreadablePath } from "@/proxy";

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
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((f) => {
        const p = path.join(d, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
      });
    const bad = walk("src").filter((f) =>
      /redirect\(new URL\([^)]*,\s*(req|request)\.(url|nextUrl)/.test(readFileSync(f, "utf8")),
    );
    expect(bad).toEqual([]);
  });
  it("le proxy ne renvoie jamais un Location relatif : Next.js le relit sans base et répond 500 (écran blanc Apple, 16/12/2026)", () => {
    expect(readFileSync("src/proxy.ts", "utf8")).not.toMatch(/\bredirectTo\(/);
    const r = proxyRedirectTo(new NextRequest("https://altair.paris/planning?x=1"), "/hors-application?de=1", 303);
    expect(r.status).toBe(303);
    expect(new URL(r.headers.get("location")!).toString()).toBe("https://altair.paris/hors-application?de=1");
    expect(() => proxyRedirectTo(new NextRequest("https://altair.paris/"), "//exemple.fr")).toThrow();
  });
  it("chaque application des stores ouverte sur « / » part sur la page de départ de son module, par une adresse absolue", () => {
    for (const [code, start] of [
      ["commande", "/achats/accueil"],
      ["haccp", "/haccp"],
      ["planning", "/planning"],
      ["pointeuse", "/pointeuse"],
      ["marketing", "/marketing-aujourdhui"],
    ]) {
      const req = new NextRequest("https://altair.paris/", {
        headers: {
          "user-agent": `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) AltairApp/${code}`,
        },
      });
      const r = proxy(req);
      expect(r.status, code).toBe(303);
      expect(r.headers.get("location"), code).toBe(`https://altair.paris${start}`);
    }
  });
});

describe("adresse illisible", () => {
  it("lien coupé au milieu d'une lettre accentuée : page introuvable, jamais une erreur serveur", () => {
    expect(unreadablePath("/avis/%E0%A4%A")).toBe(true);
    expect(unreadablePath("/avis/caf%C3%A9")).toBe(false);
    expect(unreadablePath("/")).toBe(false);
  });

  it("un caractère nul dans la recherche est retiré par une redirection, au lieu d'une page en erreur", () => {
    expect(searchWithoutNul("?q=a%00b&p=2")).toBe("?q=ab&p=2");
    expect(searchWithoutNul("?q=caf%C3%A9")).toBeNull();
    const r = proxy(new NextRequest("https://altair.paris/haccp/etiquettes?q=a%00b&p=2"));
    expect(r.status).toBe(307);
    const u = new URL(r.headers.get("location")!, "https://altair.paris");
    expect(u.pathname + u.search).toBe("/haccp/etiquettes?q=ab&p=2");
    // « //site » n'est jamais renvoyé : le navigateur y lirait une autre adresse.
    const doubled = proxy(new NextRequest("https://altair.paris//exemple.test?q=%00"));
    expect(doubled.headers.get("location") ?? "").not.toContain("exemple.test?q=");
  });
  it("route /api illisible (%C0%AF) : 400 en texte, jamais une erreur serveur ; une route lisible passe (v0.878)", () => {
    const bad = proxy(new NextRequest("https://altair.paris/api/social/image/%C0%AF"));
    expect(bad.status).toBe(400);
    expect(bad.headers.get("content-type")).toContain("text/plain");
    const ok = proxy(new NextRequest("https://altair.paris/api/health"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-middleware-next")).toBe("1");
    expect(ok.headers.get("content-security-policy")).toBeNull();
  });
});

describe("action serveur envoyée depuis un autre site (v0.886)", () => {
  const h = (o: Record<string, string>) => new Headers({ host: "altair.paris", "next-action": "abc", ...o });
  it("même règle que Next : origine comparée à x-forwarded-host puis host", () => {
    expect(foreignActionOrigin(h({ origin: "https://altair.paris" }))).toBe(false);
    expect(foreignActionOrigin(h({}))).toBe(false);
    expect(foreignActionOrigin(h({ origin: "https://evil.example" }))).toBe(true);
    expect(foreignActionOrigin(h({ origin: "null" }))).toBe(true);
    expect(
      foreignActionOrigin(h({ origin: "https://altair.klencio.fr", "x-forwarded-host": "altair.klencio.fr" })),
    ).toBe(false);
    expect(foreignActionOrigin(new Headers({ host: "altair.paris", origin: "https://evil.example" }))).toBe(false);
  });
  it("le proxy répond 403 en texte, sans rendu", () => {
    const r = proxy(
      new NextRequest("https://altair.paris/achats", {
        method: "POST",
        headers: { host: "altair.paris", origin: "https://evil.example", "next-action": "abc" },
      }),
    );
    expect(r.status).toBe(403);
  });
});
