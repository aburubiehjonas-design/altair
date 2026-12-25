import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

/**
 * Chantier 11, tour 39 : « Ranger » et « Effacer maintenant » (AltairPDF) appelaient le serveur sans prévoir l'échec. Réseau
 * coupé ou mise en ligne : bouton éteint jusqu'au rechargement, sans message. Une action attendue dans un gestionnaire
 * `async` posé directement sur un bouton passe donc par une garde (`envoiSansCoupure`, `sansBlocage`, `.catch` ou `try`).
 */
const nus = (code: string): string[] => {
  const trouves: string[] = [];
  for (const m of code.matchAll(/on(?:Click|Change)=\{async \([^)]*\) => \{/g)) {
    let i = m.index + m[0].length;
    const debut = i;
    for (let n = 1; n && i < code.length; i++) n += code[i] === "{" ? 1 : code[i] === "}" ? -1 : 0;
    const corps = code.slice(debut, i);
    if (/\btry \{/.test(corps)) continue;
    for (const a of corps.matchAll(/await (\w+Action)\([^;]*;/g)) if (!a[0].includes(".catch(")) trouves.push(a[1]!);
  }
  return trouves;
};

it("le détecteur voit un envoi sans garde, et seulement lui", () => {
  const bouton = (x: string) => `<Button onClick={async () => { setB(true); const r = await ${x}; setB(r.ok); }}>`;
  expect(nus(bouton("eraseAction()"))).toEqual(["eraseAction"]);
  expect(nus(bouton("envoiSansCoupure(eraseAction(), {})"))).toEqual([]);
  expect(nus(bouton("eraseAction().catch(() => ({ ok: false }))"))).toEqual([]);
});

it("aucun bouton ne reste bloqué quand le serveur ne répond pas", () => {
  const fautes = globSync("src/**/*.tsx").flatMap((f) => nus(readFileSync(f, "utf8")).map((a) => `${f} : ${a}`));
  expect(fautes).toEqual([]);
});
