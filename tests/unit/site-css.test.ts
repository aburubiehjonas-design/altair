import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Optimisation du site vitrine (v0.686) : le site public ne télécharge plus les 196 Ko de CSS de toute l'application.
 * La mise en page racine n'importe plus globals.css ; chaque espace de l'application importe application.css (globals.css
 * sans les classes du site) dans sa propre mise en page, et /decouvrir charge site-tailwind.css (mêmes règles, générées seulement depuis les fichiers du site).
 */
const APP = "src/app";
const SRC = resolve("src");

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

describe("CSS du site public séparée de celle de l'application", () => {
  it("la mise en page racine ne charge plus la CSS de l'application", () => {
    expect(readFileSync(join(APP, "layout.tsx"), "utf8")).not.toMatch(
      /import\s+["']\.\/(?:globals|application)\.css["']/,
    );
  });

  it("chaque espace de l'application (hors site public) importe application.css dans sa mise en page", () => {
    const missing: string[] = [];
    for (const d of readdirSync(APP)) {
      const dir = join(APP, d);
      if (!statSync(dir).isDirectory() || d === "api" || d === "decouvrir") continue;
      if (!walk(dir).some((f) => /[/\\]page\.tsx$/.test(f))) continue; // routes sans page (fichiers, redirections)
      const layout = join(dir, "layout.tsx");
      if (!existsSync(layout) || !/import\s+["']\.\.\/application\.css["']/.test(readFileSync(layout, "utf8")))
        missing.push(d);
    }
    expect(missing).toEqual([]);
    // Page introuvable : rendue dans la seule mise en page racine. Une feuille importée là part avec chaque écran (site et
    // application) : la sienne, écrite à la main, est demandée par cette seule page.
    const nf = readFileSync(join(APP, "not-found.tsx"), "utf8");
    expect(nf).not.toMatch(/import\s+["'][^"']+\.css["']/);
    // Un <link> non plus : React le fait précharger par chaque écran (tour 42 du site).
    expect(nf).not.toMatch(/<link\b/);
    expect(nf).toMatch(/@import url\(\/brand\/page-introuvable\.css\?v=\d+\);/);
    const css = readFileSync("public/brand/page-introuvable.css", "utf8");
    expect(css).not.toMatch(/@import|@source|@tailwind/);
    expect(css.length).toBeLessThan(4000);
    // Seule feuille de cette page : sans police écrite ici, le navigateur prenait la sienne, à empattements (tour 15).
    expect(css).toMatch(/font-family: var\(--font-inter\)[^;]*sans-serif/);
  });

  it("le site public charge sa feuille allégée avant site.css", () => {
    const l = readFileSync(join(APP, "decouvrir/layout.tsx"), "utf8");
    expect(l.indexOf('import "./site-tailwind.css"')).toBeGreaterThan(-1);
    expect(l.indexOf('import "./site-tailwind.css"')).toBeLessThan(l.indexOf('import "./site.css"'));
    const css = readFileSync(join(APP, "decouvrir/site-tailwind.css"), "utf8");
    expect(css).toMatch(/@import "\.\.\/globals\.css" source\(none\);/);
  });

  it("la feuille de l'application laisse au site ses classes, sans les retirer à celle du site (tour 44)", () => {
    const css = readFileSync(join(APP, "application.css"), "utf8");
    expect(css).toContain('@import "./globals.css";');
    expect(css).toContain('@source not "../components/site";');
    expect(css).toContain('@source not "./decouvrir";');
    // Écrite dans globals.css, que le site importe, l'exclusion viderait la feuille du site sans aucune erreur.
    expect(readFileSync(join(APP, "globals.css"), "utf8")).not.toMatch(/@source not "/);
    // Un écran qui emprunterait un composant du site le montrerait sans mise en forme : seule une adresse d'icône est prise.
    const emprunts = walk(SRC)
      .filter((f) => /\.tsx?$/.test(f) && !/[/\\](decouvrir|site)[/\\]/.test(relative(SRC, f)))
      .flatMap((f) => [
        ...readFileSync(f, "utf8").matchAll(/import\s+([^;]*?)\s+from\s+["']@\/components\/site\/[^"']+["']/g),
      ])
      .map((m) => m[1]);
    expect([...new Set(emprunts)]).toEqual(["{ storeAppIcon }"]);
  });

  it("la feuille du site est repérable et coupée hors du site (v0.798.2, page vide après reconnexion)", () => {
    const css = readFileSync(join(APP, "decouvrir/site-tailwind.css"), "utf8");
    const mark = readFileSync("src/components/site/site-stylesheet.tsx", "utf8").match(
      /SITE_SHEET_MARK = "([^"]+)"/,
    )![1]!;
    expect(css).toContain(`${mark} {`);
    expect(readFileSync(join(APP, "globals.css"), "utf8")).not.toContain(mark);
    expect(readFileSync(join(APP, "decouvrir/layout.tsx"), "utf8")).toContain("<SiteStylesheet />");
  });

  it("chaque fichier utilisé par le site est lu par site-tailwind.css (aucune classe oubliée)", () => {
    const cssFile = resolve(APP, "decouvrir/site-tailwind.css");
    const sources = [...readFileSync(cssFile, "utf8").matchAll(/@source "([^"]+)";/g)].map((m) =>
      resolve(dirname(cssFile), m[1]!),
    );
    const covered = (f: string) => sources.some((s) => f === s || f.startsWith(s + "/"));

    const resolveImport = (from: string, spec: string): string | null => {
      let p: string;
      if (spec.startsWith("@/")) p = join(SRC, spec.slice(2));
      else if (spec.startsWith(".")) p = resolve(dirname(from), spec);
      else return null;
      for (const c of [p, `${p}.ts`, `${p}.tsx`, join(p, "index.ts"), join(p, "index.tsx")])
        if (existsSync(c) && statSync(c).isFile()) return c;
      return null;
    };
    const seen = new Set<string>();
    const visit = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(
        /(?:import|export)\s[^'"]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
      )) {
        const r = resolveImport(f, (m[1] ?? m[2])!);
        // Seuls les composants (.tsx) portent des classes ; les modules serveur de la racine (session, base) n'en ont pas.
        if (r && r.endsWith(".tsx")) visit(r);
        else if (r && r.startsWith(join(SRC, "lib/site"))) visit(r);
      }
    };
    visit(resolve(APP, "layout.tsx"));
    for (const f of walk(join(APP, "decouvrir")).filter((x) => x.endsWith(".tsx"))) visit(resolve(f));

    const uncovered = [...seen].filter((f) => !covered(f)).map((f) => relative(SRC, f));
    expect(uncovered).toEqual([]);
  });
});

describe("animations en pause hors de l'écran (site.css)", () => {
  it("chaque animation en boucle du site est dans la liste mise en pause par [data-rest]", () => {
    const css = readFileSync(join(APP, "decouvrir/site.css"), "utf8");
    const rest = css.match(/\.site \[data-rest\] :is\(([^)]*)\)/);
    expect(rest).not.toBeNull();
    const paused = new Set(rest![1]!.split(",").map((c) => c.trim()));
    const animated = [...css.matchAll(/(\.st-[a-z-]+) \{ animation: st-/g)].map((m) => m[1]!);
    expect(animated.length).toBeGreaterThan(5);
    // Audit total v0.700 AX-11 (v0.703) : .st-tab-in est un fondu unique (0,5 s), pas une boucle ; en pause hors écran,
    // il figeait le texte de l'onglet à opacité 0 (grand vide au téléphone). Il doit au contraire rester hors de la liste.
    expect(animated.filter((c) => !paused.has(c) && c !== ".st-tab-in")).toEqual([]);
    expect(paused.has(".st-tab-in")).toBe(false);
  });
});
