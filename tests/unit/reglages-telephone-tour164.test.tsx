import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Etape, Etapes } from "@/components/admin/etapes";
import { ActionForm, IDLE } from "@/components/ui/action-form";

const lire = (p: string) => readFileSync(`src/${p}`, "utf8");

describe("Réglages au téléphone, tour 164", () => {
  it("supprimer et fermer montrent les mêmes étapes (C07-263)", () => {
    for (const p of ["etablissements/[id]/supprimer", "societes/[id]/supprimer", "fermer"]) {
      const s = lire(`app/(app)/administration/${p}/page.tsx`);
      expect(s.match(/<Etape n=/g), p).toHaveLength(2);
      expect(s, p).not.toMatch(/["`>][12]\. /);
    }
    const html = renderToStaticMarkup(
      <Etapes>
        <Etape n={1} title="Gardez une archive" done>
          a
        </Etape>
        <Etape n={2} title="Confirmez" waiting>
          b
        </Etape>
      </Etapes>,
    );
    expect(html).toContain("Étape 1 : ");
    expect(html).toContain("Étape 2 : ");
  });

  it("aucun exemple coupé dans la fiche employeur : 30 signes au plus dans une case (C07-264)", () => {
    for (const p of [
      "app/(app)/administration/forms.tsx",
      "app/(app)/equipe/employeur/employer-form.tsx",
      "components/team/dpae-login-card.tsx",
    ]) {
      const s = lire(p);
      const longs = [...s.matchAll(/placeholder(?:=|: )"([^"]+)"/g), ...s.matchAll(/<option[^>]*>([^<]+)</g)]
        .map((m) => m[1]!.replaceAll("&apos;", "'"))
        .filter((t) => !t.includes("{") && t.trim().length > 30);
      expect(longs, p).toEqual([]);
      expect(s, p).not.toMatch(/placeholder: values\./);
    }
  });

  it("le bouton principal prend la largeur du téléphone quand la fiche le demande (C07-266)", () => {
    const bouton = (large: boolean) =>
      renderToStaticMarkup(<ActionForm action={async () => IDLE} submit="Enregistrer" large={large} />);
    expect(bouton(true)).toContain("max-sm:w-full");
    expect(bouton(false)).not.toContain("max-sm:w-full");
  });
});
