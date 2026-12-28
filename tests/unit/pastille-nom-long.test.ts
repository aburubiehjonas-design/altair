import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/** C11-169 : une pastille ne passe pas à la ligne ; avec un nom choisi par le restaurant, sa fin sortait de l'écran du téléphone. */
it("une pastille qui montre un nom tapé par l'utilisateur peut passer à la ligne", () => {
  const fautes: string[] = [];
  for (const f of globSync("src/{app,components}/**/*.tsx")) {
    const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/<Badge([^>]*)>\s*\{([^{}]*)\}/g))
      if (/(\.|\b)(\w*Name|name|title)\b/.test(m[2]!) && !m[1]!.includes("!whitespace-normal"))
        fautes.push(`${f} : ${m[2]}`);
  }
  expect(fautes).toEqual([]);
});

it("C11-170 : « estimé » n'est jamais écrit dans un libellé coupé par des points de suspension", () => {
  const fautes = globSync("src/{app,components}/**/*.tsx").filter((f) =>
    /className="[^"]*\btruncate\b[^"]*"[^<]*<span[^>]*>[^<]*estimé/.test(readFileSync(f, "utf8")),
  );
  expect(fautes).toEqual([]);
});
