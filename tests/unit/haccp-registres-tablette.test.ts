import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(f, "utf8");
const css = lire("src/app/globals.css") + lire("src/app/(app)/haccp/haccp.css");

describe("appli HACCP, tour 7 : registres sur tablette et téléphone couché", () => {
  it.each(["temperatures", "nettoyage", "historique"])(
    "%s : la liste du téléphone et le tableau de la tablette se replient ensemble",
    (page) => {
      const src = lire(`src/app/(app)/haccp/${page}/page.tsx`);
      const bloc = /<PhoneMore count=\{\w+\.length\} tablet partout>([\s\S]*?)<\/PhoneMore>/.exec(src)?.[1] ?? "";
      expect(bloc).toContain("<ul");
      expect(bloc).toContain("<table");
    },
  );

  it("les lignes d'un tableau se replient aussi sur tablette", () => {
    expect(css).toContain('[data-phone-more="closed"][data-more-tablet] tbody > tr:nth-child(n + 21)');
  });

  it("un registre imprimé garde toutes ses lignes", () => {
    const regles = [...css.matchAll(/@media ([^{]+)\{\s*\[data-phone-more="closed"\]/g)].map((m) => m[1]!.trim());
    expect(regles).toHaveLength(3);
    for (const r of regles) expect(r).toMatch(/^screen\b/);
    expect(lire("src/components/ui/phone-more.tsx")).toContain("print:hidden");
  });

  it("le bandeau des prénoms se colle en haut de l'écran, pas 64 px plus bas", () => {
    const src = lire("src/app/tablette/haccp-who-bar.tsx");
    expect(src).toContain("sticky top-[env(safe-area-inset-top)]");
    expect(src).not.toContain("top-[calc(4rem");
  });
});
