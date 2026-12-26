import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoneMore } from "@/components/ui/phone-more";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { lirePage } from "../lire-page";

const ROOT = "src/app/(app)/haccp";
const pages = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => ({ f, src: readFileSync(join(ROOT, f), "utf8") }));

describe("audit 360° : HACCP au téléphone", () => {
  it("C01-048 : aucun bouton de fichier brut du navigateur (« Choose File »)", () => {
    const bruts = pages.flatMap(({ f, src }) =>
      [...src.matchAll(/<(?:input|Input)\b(?:(?!\/>)[\s\S])*?type="file"[\s\S]*?\/>/g)]
        .filter((m) => !/sr-only|opacity-0|hidden/.test(m[0]))
        .map(() => f),
    );
    expect(bruts).toEqual([]);
  });

  it("C01-048 : la zone de dépôt accepte un fichier facultatif et plusieurs fichiers", () => {
    const html = renderToStaticMarkup(
      createElement(PhoneFileInput, { id: "x", name: "doc", hint: "Facultatif", required: false, multiple: true }),
    );
    expect(html).toMatch(/multiple/);
    expect(html).not.toMatch(/required/);
    // Mon espace garde un fichier obligatoire par défaut.
    expect(renderToStaticMarkup(createElement(PhoneFileInput, { id: "x", name: "f", hint: "h" }))).toMatch(/required/);
  });

  it("C01-046 : dans une rangée de boutons, « Annuler » reste à droite (son panneau s'ouvre vers la gauche)", () => {
    for (const page of ["nuisibles/page.tsx", "laboratoire/page.tsx"]) {
      expect(lirePage(join(ROOT, page)), page).toMatch(/<div className="ml-auto">\s*<CancelForm/);
    }
  });

  it("C01-052 : un registre de plus de 20 lignes se replie sur tous les écrans, jamais à l'impression", () => {
    const html = renderToStaticMarkup(
      createElement(PhoneMore, { count: 128, partout: true } as ComponentProps<typeof PhoneMore>, "liste"),
    );
    expect(html).toContain("data-more-partout");
    expect(html).toContain("Afficher les 108 suivantes");
    expect(html).not.toMatch(/sm:hidden|1200px/);
    const css = readFileSync("src/app/(app)/haccp/haccp.css", "utf8");
    expect(css).toMatch(/@media screen \{\s*\[data-phone-more="closed"\]\[data-more-partout\]/);
  });

  it("C01-051 et C01-053 : pas de zéro ni de vert quand rien n'a été vérifié", () => {
    const page = (f: string) => pages.find((p) => p.f === f)!.src;
    expect(page("rappels/page.tsx")).toContain('{neverRead ? "Donnée manquante" : data.last30}');
    expect(page("groupe/page.tsx")).toMatch(/"vert" && !x\.readings\.expected \? \(\s*<Badge>À configurer/);
  });

  it("C01-054 et C01-057 : la croix ne recouvre plus le document, aucun message technique affiché", () => {
    expect(readFileSync("src/components/haccp/doc-strip.tsx", "utf8")).not.toMatch(/absolute -right/);
    expect(pages.find((p) => p.f === "controle-officiel/page.tsx")!.src).not.toContain("${h.lastError}");
  });
});
