import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readForm } from "@/lib/web/read-form";

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? routes(p) : n === "route.ts" ? [p] : [];
  });
}

describe("Routes : corps de formulaire illisible (v0.864)", () => {
  it("un envoi JSON ou vide donne null, pas une exception", async () => {
    const json = new Request("http://x/controle/rh", {
      method: "POST",
      body: '{"a":1}',
      headers: { "Content-Type": "application/json" },
    });
    expect(await readForm(json)).toBeNull();
    expect(await readForm(new Request("http://x/", { method: "POST" }))).toBeNull();
    const ok = new Request("http://x/", { method: "POST", body: new URLSearchParams({ token: "t" }) });
    expect((await readForm(ok))?.get("token")).toBe("t");
  });

  it("un formulaire trop gros, même envoyé sans annoncer sa taille, donne null", async () => {
    const big = new Request("http://x/controle/rh", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new ReadableStream({
        start(c) {
          for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode("token=" + "a".repeat(8_000)));
          c.close();
        },
      }),
      // @ts-expect-error option Node pour un corps en flux
      duplex: "half",
    });
    expect(await readForm(big)).toBeNull();
  });

  it("aucune route ne lit le corps sans borne : readForm, readLimitedText ou readLimitedBytes", () => {
    const bad = routes("src/app").filter((f) =>
      /\breq(uest)?\.(formData|json|text|arrayBuffer|blob)\(\)/.test(readFileSync(f, "utf8")),
    );
    expect(bad).toEqual([]);
  });
});
