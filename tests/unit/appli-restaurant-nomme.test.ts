import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("applis au téléphone : avec « Tous » en haut, la page dit quel restaurant elle règle (appli HACCP, tour 82)", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const regles = css.split("\n").filter((l) => /\.establishment-picker\s*\{\s*display:\s*none/.test(l));
  expect(regles).toHaveLength(1);
  expect(regles[0]).toContain(':not(:has(header [data-restaurant-switcher][data-current-all="true"]))');
});

it("le bandeau dit toujours s'il est sur « Tous »", () => {
  expect(readFileSync("src/components/shell/restaurant-switcher.tsx", "utf8")).toContain(
    'data-current-all={current === "e:all" ? "true" : "false"}',
  );
});

it("téléphone couché : la liste des restaurants laisse sa place au nom du module (C07-195)", () => {
  expect(readFileSync("src/components/shell/restaurant-switcher.tsx", "utf8")).toContain(
    "max-w-36 md:max-w-56 sm:flex",
  );
});
