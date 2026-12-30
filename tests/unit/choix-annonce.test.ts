import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

/** Balise ouvrante complète (accolades comprises) à partir de sa position. */
function balise(t: string, debut: number) {
  let n = 0;
  for (let i = debut; i < t.length; i++) {
    if (t[i] === "{") n++;
    else if (t[i] === "}") n--;
    else if (t[i] === ">" && n === 0 && t[i - 1] !== "=") return t.slice(debut, i);
  }
  return t.slice(debut);
}

/** C11-203 : un onglet ou un choix rempli de couleur, sans le dire, est muet au lecteur d'écran et en contraste élevé. */
it("un choix allumé par une fonction de style (pill, seg…) annonce aussi son état", () => {
  const muets: string[] = [];
  for (const f of readdirSync("src", { recursive: true }) as string[]) {
    if (!f.endsWith(".tsx")) continue;
    const t = readFileSync(path.join("src", f), "utf8");
    for (const m of t.matchAll(/<(Link|button|a)\b/g)) {
      const s = balise(t, m.index);
      if (!/className=\{(?!cn\b|buttonClass\b)\w+\([^)]*===/.test(s)) continue;
      if (!/aria-(current|pressed|selected|checked)/.test(s)) muets.push(`${f} : ${s.slice(0, 80)}`);
    }
  }
  expect(muets).toEqual([]);
});

it("les choix repérés au tour 165 annoncent leur état", () => {
  const lire = (f: string) => readFileSync(path.join("src/app/(app)", f), "utf8");
  expect(lire("equipe/contract-paie.tsx")).toContain("aria-pressed={heuresSaisies(pay.weeklyHours) === h}");
  expect(lire("planning/grille/nouvelle-absence.tsx")).toContain("aria-pressed={kind === k.code}");
  expect(lire("finance/factures/page.tsx")).toContain('aria-current={active ? "true" : undefined}');
});
