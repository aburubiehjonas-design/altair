import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * `Badge` tient sur une ligne (`whitespace-nowrap`). « whitespace-normal » seul ne gagne pas contre lui : le badge débordait
 * encore de 40 px sur un petit téléphone (C14-071). Il faut « whitespace-normal! », ou une variante comme `max-sm:`.
 */
describe("badge long sur un petit écran", () => {
  it("le passage à la ligne est forcé", () => {
    const faulty = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) =>
        [...readFileSync(join("src", f), "utf8").matchAll(/<Badge\b[^<]*?className="([^"]*)"/g)]
          .filter((m) => m[1]!.split(/\s+/).includes("whitespace-normal"))
          .map(() => f),
      );
    expect(faulty).toEqual([]);
  });
});
