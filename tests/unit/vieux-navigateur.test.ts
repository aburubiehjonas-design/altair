import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { vieillesTeintesScript } from "@/components/shell/theme-toggle";
import { completeForms } from "@/lib/web/vieux-navigateur";

/** Audit du 23/12, tour 23 : les iPad et iPhone restés sous iOS 15 lisent ALTAIR (tablettes de cuisine souvent anciennes). */
describe("anciens navigateurs", () => {
  it("la construction vise iOS 15 : sans cela, un fichier commun est illisible sous Safari 15 et plus rien ne réagit", () => {
    const { browserslist } = JSON.parse(readFileSync("package.json", "utf8")) as { browserslist: string[] };
    expect(browserslist).toContain("ios_saf 15.4");
    expect(browserslist).toContain("safari 15.4");
  });
  it("requestSubmit absent : le formulaire part par un vrai bouton d'envoi, retiré ensuite", () => {
    const button = { type: "", hidden: false, click: vi.fn(), remove: vi.fn() };
    const proto: { requestSubmit?: (b?: unknown) => void } = {};
    completeForms(proto);
    const form = { ownerDocument: { createElement: () => button }, append: vi.fn() };
    proto.requestSubmit!.call(form);
    expect(button.type).toBe("submit");
    expect(form.append).toHaveBeenCalledWith(button);
    expect(button.click).toHaveBeenCalledOnce();
    expect(button.remove).toHaveBeenCalledOnce();
    const chosen = { click: vi.fn() };
    proto.requestSubmit!.call(form, chosen);
    expect(chosen.click).toHaveBeenCalledOnce();
  });
  it("requestSubmit présent : rien n'est remplacé", () => {
    const own = () => {};
    const proto = { requestSubmit: own };
    completeForms(proto);
    expect(proto.requestSubmit).toBe(own);
  });
  it("chaque teinte pâle des écrans a sa couleur de secours (sinon fond plein, texte illisible)", () => {
    const css = readFileSync("public/brand/teintes-anciennes.css", "utf8");
    const used = new Set<string>();
    for (const f of readdirSync("src", { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(f)) continue;
      const src = readFileSync(`src/${f}`, "utf8");
      for (const m of src.matchAll(
        /(?<![\w:-])(?:hover:|peer-checked:|backdrop:)?bg-(?:accent|demo|fg|muted|coal)\/(?:\d+|\[[\d.]+\])/g,
      ))
        used.add(m[0]);
    }
    expect(used.size).toBeGreaterThan(15);
    expect([...used].filter((c) => !css.includes(`[class~="${c}"]`))).toEqual([]);
    // Les quatre fonds d'état sont écrits en dur dans le thème : leur teinte pâle est calculée à la construction, pour tous.
    const theme = readFileSync("src/app/globals.css", "utf8");
    for (const c of ["danger", "warning", "success", "info"])
      expect(theme).toMatch(new RegExp(`--background-color-${c}: #[0-9a-f]{6};`));
  });
});

describe("teintes de secours", () => {
  const demande = (connue: boolean) => {
    const head = { appendChild: vi.fn() };
    new Function("CSS", "document", vieillesTeintesScript)(
      { supports: () => connue },
      { createElement: () => ({}) as Record<string, string>, head },
    );
    return head.appendChild.mock.calls.map(([l]) => (l as { href: string }).href);
  };
  it("sont demandées par un ancien Safari seulement", () => {
    expect(demande(true)).toEqual([]);
    expect(demande(false)).toEqual(["/brand/teintes-anciennes.css?v=3"]);
  });
});

describe("page traduite par le navigateur", () => {
  it("le suivi de la traduction est lancé avant l'affichage interactif", () => {
    expect(readFileSync("src/instrumentation-client.ts", "utf8")).toContain("followTranslation(window)");
  });
});
