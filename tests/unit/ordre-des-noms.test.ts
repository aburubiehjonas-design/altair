import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("listes rangées par nom (C11-164)", () => {
  it("aucune requête ne range avec `lower(nom)` : « Épicerie » passait après « Zoé »", () => {
    const fautes = readdirSync("src/lib", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => join("src/lib", f))
      .filter((f) => /asc\(sql`lower\(/.test(readFileSync(f, "utf8")));
    expect(fautes).toEqual([]);
  });
});
