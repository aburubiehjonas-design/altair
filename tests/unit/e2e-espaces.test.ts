import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Les messages collent le signe au mot (`insecable`). `getByText("a : b")` accepte toute espace, `getByText(/a : b/)` seulement
 * l'espace ordinaire : le parcours attendait 30 s une phrase affichée (appli HACCP, tour 196). Écrire `\s`.
 */
it("les parcours acceptent l'espace insécable dans une expression régulière", () => {
  const dir = "tests/e2e/parcours";
  const fautes = readdirSync(dir).flatMap((f) =>
    [...readFileSync(`${dir}/${f}`, "utf8").matchAll(/getByText\(\s*(\/(?:\\.|[^/\\\n])+\/)/g)]
      .map((m) => m[1]!)
      .filter((r) => / (?=[:;!?%€»](?!\w)|°C)|« /.test(r))
      .map((r) => `${f} : ${r}`),
  );
  expect(fautes).toEqual([]);
});
