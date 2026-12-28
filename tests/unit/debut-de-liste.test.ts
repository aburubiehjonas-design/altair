import { describe, expect, it } from "vitest";
import { debutDeListe } from "@/lib/web/debut-de-liste";

type Bloc = Parameters<typeof debutDeListe>[0];
/** Blocs d'une page, de haut en bas, les pages en dernier : [balise, classe, hauteur]. */
const page = (...blocs: [string, string, number][]) => {
  let avant: Bloc | null = null;
  for (const [tagName, className, height] of [...blocs, ["NAV", "", 48] as [string, string, number]])
    avant = {
      tagName,
      className,
      getBoundingClientRect: () => ({ height }) as DOMRect,
      previousElementSibling: avant,
    };
  return avant!;
};
const trouve = (...blocs: [string, string, number][]) => {
  const e = debutDeListe(page(...blocs));
  return e && [e.tagName, e.getBoundingClientRect().height];
};

describe("« Suivant » ouvre la page suivante sur sa première ligne (C11-186)", () => {
  it("la liste juste au-dessus des pages, pas l'en-tête", () => {
    expect(trouve(["HEADER", "", 120], ["DIV", "carte", 2400])).toEqual(["DIV", 2400]);
  });
  it("saute une légende ou un lien de téléchargement", () => {
    expect(trouve(["HEADER", "", 120], ["TABLE", "", 900], ["P", "", 20])).toEqual(["TABLE", 900]);
  });
  it("remonte à la première de fiches posées l'une après l'autre", () => {
    expect(trouve(["H2", "", 30], ["DIV", "fiche", 301], ["DIV", "fiche", 302], ["DIV", "fiche", 303])).toEqual([
      "DIV",
      301,
    ]);
  });
  it("rien au-dessus : la position ne change pas", () => {
    expect(trouve()).toBeNull();
  });
});
