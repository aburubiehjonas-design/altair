/** Audit 360°, chantier 10, tour 68 : un formulaire rangé dans un volet fermé ne part plus dans le HTML de la page. */
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DansLeVolet } from "@/components/ui/dans-le-volet";

const volet = (ouvert?: boolean) =>
  renderToStaticMarkup(
    <details open={ouvert}>
      <summary>Modifier</summary>
      <DansLeVolet ouvert={ouvert}>
        <form>
          <input name="label" />
        </form>
      </DansLeVolet>
    </details>,
  );

describe("contenu d'un volet fermé", () => {
  it("fermé : une place cachée, aucun champ ; ouvert d'emblée : tout est là", () => {
    expect(volet()).toBe(
      '<details><summary>Modifier</summary><span hidden="" data-dans-le-volet="true"></span></details>',
    );
    expect(volet(true)).toContain('<input name="label"/>');
  });

  it("jamais des champs seuls : ils manqueraient à l'envoi du formulaire qui entoure le volet", () => {
    const pages = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .map((f) => [f, readFileSync(`src/app/${f}`, "utf8")] as const)
      .filter(([, t]) => t.includes("<DansLeVolet"));
    expect(pages.length).toBeGreaterThanOrEqual(9);
    for (const [f, t] of pages)
      for (const [, dedans] of t.matchAll(/<DansLeVolet[^>]*>([\s\S]*?)<\/DansLeVolet>/g))
        if (/<(Input|Select|Textarea|input|select|textarea|\w*Fields?)\b/.test(dedans!))
          expect(dedans, f).toMatch(/<(ActionForm|form)\b/);
  });
});
