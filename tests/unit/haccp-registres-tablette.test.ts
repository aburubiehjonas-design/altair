import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(f, "utf8");
const css = lire("src/app/globals.css") + lire("src/app/(app)/haccp/haccp.css");

describe("appli HACCP, tour 7 : registres sur tablette et téléphone couché", () => {
  it.each(["temperatures", "nettoyage", "historique"])(
    "%s : la liste du téléphone et le tableau de la tablette se replient ensemble",
    (page) => {
      const src = lire(`src/app/(app)/haccp/${page}/page.tsx`);
      const bloc =
        /<PhoneMore (?:key=\{page\} )?count=\{\w+\.length\} tablet partout>([\s\S]*?)<\/PhoneMore>/.exec(src)?.[1] ??
        "";
      expect(bloc).toContain("<ul");
      expect(bloc).toContain("<table");
    },
  );

  it("les lignes d'un tableau se replient aussi sur tablette", () => {
    expect(css).toContain('[data-phone-more="closed"][data-more-tablet] tbody > tr:nth-child(n + 21)');
  });

  it("un registre imprimé garde toutes ses lignes", () => {
    const regles = [...css.matchAll(/@media ([^{]+)\{\s*\[data-phone-more="closed"\]/g)].map((m) => m[1]!.trim());
    expect(regles).toHaveLength(4);
    for (const r of regles) expect(r).toMatch(/^screen\b/);
    expect(lire("src/components/ui/phone-more.tsx")).toContain("print:hidden");
  });

  it("le bandeau des prénoms se colle en haut de l'écran, pas 64 px plus bas", () => {
    const src = lire("src/app/tablette/haccp-who-bar.tsx");
    expect(src).toContain("sticky top-[var(--encoche-haut,env(safe-area-inset-top))]");
    expect(src).not.toContain("top-[calc(4rem");
  });
});

describe("appli HACCP, tour 9 : saisie gardée et listes repliées", () => {
  it("la tablette remet la saisie après un envoi refusé, comme le téléphone", () => {
    const tablette = lire("src/app/(app)/cadre-tablette.tsx");
    expect(tablette).toMatch(/<KeepInput\s+owner=/);
  });

  it("les photos d'une étiquette gardent leur vraie hauteur au défilement", () => {
    expect(css).toContain("[data-phone-more][data-more-tablet] ul > li:not(li li) {");
    expect(css).not.toMatch(/\[data-more-tablet\] ul > li \{\s*content-visibility/);
  });

  it("le plan de maîtrise sanitaire se lit en fiches au téléphone", () => {
    const src = lire("src/app/(app)/haccp/pms/page.tsx");
    expect(src).toContain("data-cartes");
    expect(src).toContain("data-label={j ? b.columns[j] : undefined}");
  });

  it("historique au téléphone : une valeur longue passe sous le nom au lieu de l'écraser (tour 254)", () => {
    const src = lire("src/app/(app)/haccp/historique/page.tsx");
    expect(src).toContain('<p className="min-w-0 grow basis-40 font-medium text-fg">{r.item}</p>');
    expect(src).not.toMatch(/shrink-0[^"]*">\{insecable\(r\.value/);
  });
});
