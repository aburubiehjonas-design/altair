import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Input } from "@/components/ui/primitives";

/** C11-152 : le navigateur glissait les coordonnées de la personne connectée dans la fiche d'un fournisseur ou d'un salarié. */
describe("remplissage automatique du navigateur", () => {
  const html = (x: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(x);

  it("coupé par défaut pour les coordonnées d'un autre", () => {
    for (const x of [
      <Input key="t" type="tel" name="servicePhone" />,
      <Input key="e" type="email" name="contactEmail" />,
      <Input key="c" name="contactName" />,
      <Input key="v" name="city" />,
    ])
      expect(html(x)).toContain('autoComplete="off"');
    expect(html(<Input name="quantity" />)).not.toContain("autoComplete");
  });

  it("gardé là où l'on écrit les siennes", () => {
    expect(html(<Input type="tel" name="phone" autoComplete="tel" />)).toContain('autoComplete="tel"');
    for (const f of ["src/app/mon-planning/moi/fiche-coordonnees.tsx", "src/app/reserver/[jeton]/booking-parties.tsx"])
      expect(readFileSync(f, "utf8")).toContain('autoComplete="tel"');
  });

  it("un champ téléphone ou e-mail écrit sans `Input` dit lui-même ce qu'il attend", () => {
    const oublis = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx"))
      .flatMap((f) =>
        (readFileSync(`src/${f}`, "utf8").match(/<input\b[\s\S]*?\/>/g) ?? [])
          .filter((b) => /type="(tel|email)"/.test(b) && !b.includes("autoComplete"))
          .map(() => f),
      );
    expect(oublis).toEqual([]);
  });
});
