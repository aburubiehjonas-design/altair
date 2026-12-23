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

  it("aucune route ne lit req.formData() sans readForm", () => {
    const bad = routes("src/app").filter((f) => /\breq(uest)?\.formData\(\)/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
