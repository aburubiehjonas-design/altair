import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { vieuxNavigateurScript } from "@/lib/web/vieux-navigateur";

/** C11-201 : une tablette jamais mise à jour voyait une page sans mise en page, sans un mot d'explication. */
function jouer(ua: string, recent = false, maxTouchPoints = 0) {
  const poses: { avant: unknown; texte: string }[] = [];
  const noeud = () => {
    const n = {
      textContent: "",
      style: {},
      attrs: {} as Record<string, string>,
      enfants: [] as { textContent: string }[],
    };
    return Object.assign(n, {
      setAttribute: (k: string, v: string) => (n.attrs[k] = v),
      appendChild: (e: { textContent: string }) => n.enfants.push(e),
    });
  };
  const body = {};
  const doc = {
    body,
    createElement: noeud,
    createTextNode: (textContent: string) => ({ textContent }),
    documentElement: {
      insertBefore: (n: ReturnType<typeof noeud>, avant: unknown) =>
        poses.push({ avant, texte: n.enfants.map((e) => e.textContent).join(" ") }),
    },
  };
  new Function("window", "document", "navigator", vieuxNavigateurScript)(
    recent ? { CSSLayerBlockRule: class {} } : {},
    doc,
    { userAgent: ua, maxTouchPoints },
  );
  return poses.map((p) => ({ ...p, horsDeReact: p.avant === body }));
}

describe("navigateur trop vieux pour afficher ALTAIR", () => {
  it("se tait sur un navigateur assez récent", () => {
    expect(jouer("Android 15 Chrome/140", true)).toEqual([]);
  });

  it("dit quoi mettre à jour sur Android, iPhone, iPad et ordinateur", () => {
    const [android] = jouer("Linux; Android 10 Chrome/74 AltairApp/pointeuse");
    expect(android).toMatchObject({ horsDeReact: true });
    expect(android!.texte).toContain("Android System WebView");
    expect(jouer("iPhone OS 14_8")[0]!.texte).toContain("Mise à jour logicielle");
    expect(jouer("Macintosh; Intel Mac OS X 10_15", false, 5)[0]!.texte).toContain("Mise à jour logicielle");
    expect(jouer("Windows NT 10.0 Chrome/90")[0]!.texte).toContain("Mettez à jour votre navigateur");
  });

  it("reste lisible par un vieux moteur, et passe avant les autres scripts", () => {
    expect(vieuxNavigateurScript).not.toMatch(/=>|\?\.|\?\?|`|\b(let|const)\b/);
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("vieuxNavigateurScript + themeInitScript");
  });
});
