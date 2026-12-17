import { describe, expect, it } from "vitest";
import { publicOrigin } from "@/lib/http/public-origin";

const h = (m: Record<string, string>) => ({ get: (k: string) => m[k] ?? null });

describe("publicOrigin", () => {
  it("prend APP_URL sans la barre finale", () => {
    expect(publicOrigin(h({ host: "127.0.0.1:3000" }), { APP_URL: "https://altair.exemple.fr/" })).toBe(
      "https://altair.exemple.fr",
    );
  });
  it("APP_URL vide (docker-compose) : retombe sur ALTAIR_DOMAIN, jamais un lien relatif", () => {
    expect(publicOrigin(h({ host: "127.0.0.1:3000" }), { APP_URL: "", ALTAIR_DOMAIN: "altair.exemple.fr" })).toBe(
      "https://altair.exemple.fr",
    );
  });
  it("sans configuration : en-têtes transmis par le proxy", () => {
    expect(
      publicOrigin(h({ "x-forwarded-proto": "https", "x-forwarded-host": "site.fr", host: "x" }), { APP_URL: "" }),
    ).toBe("https://site.fr");
  });
});
