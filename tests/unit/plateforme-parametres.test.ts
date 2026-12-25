import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Un paramètre d'adresse lu sans `param()` garde ses caractères nuls : PostgreSQL les refuse et la page tombait (C14-113). */
describe("Administration ALTAIR : paramètres d'adresse", () => {
  it("aucune page ne lit un paramètre brut", () => {
    const root = "src/app/(app)/plateforme";
    const fautifs = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith("page.tsx"))
      .filter((f) => /typeof \w+(\[\w+\]|\.\w+) === "string"/.test(readFileSync(path.join(root, f), "utf8")));
    expect(fautifs).toEqual([]);
  });
});
