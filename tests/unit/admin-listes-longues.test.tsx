import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/(app)/plateforme/phototheque/actions", () => ({}));

import { LibraryManager } from "@/app/(app)/plateforme/phototheque/manager";
import { byDay, num } from "@/app/(app)/plateforme/tabs";
import { docGroups } from "@/lib/platform/code-map";

const photos = (folder: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${folder}-${i}`, name: `${folder} ${i}`, folder, aliases: [] }));
const html = (counts: Record<string, number>) =>
  renderToStaticMarkup(
    <LibraryManager
      photos={Object.entries(counts).flatMap(([f, n]) => photos(f, n))}
      folders={Object.entries(counts).map(([folder, count]) => ({ folder, label: folder, count }))}
      missing={{ total: 0, covered: 0, top: [] }}
    />,
  );

describe("Photothèque : une grande catégorie est repliée (C14-143)", () => {
  it("montre 8 photos et le nombre exact des autres", () => {
    const h = html({ legumes: 60, fruits: 8 });
    expect(h.match(/data-library-photo=/g)).toHaveLength(16);
    expect(h).toContain("60 photos");
    expect(h).toContain("Voir les 52 autres");
    expect(h.match(/data-library-more=/g)).toHaveLength(1);
  });
  it("écrit au singulier quand il n'en reste qu'une", () => {
    expect(html({ legumes: 9 })).toContain("Voir la dernière");
  });
});

describe("Développeurs : documents rangés par dossier (C14-144)", () => {
  it("met la racine d'abord et ne perd aucun document", () => {
    const docs = ["docs/regles/A.md", "README.md", "docs/README.md", "docs/regles/B.md"].map((path) => ({
      path,
      title: path,
      lines: 1,
    }));
    const g = docGroups(docs);
    expect(g.map(([f, d]) => [f, d.length])).toEqual([
      ["Racine du projet", 1],
      ["docs/", 1],
      ["docs/regles/", 2],
    ]);
  });
});

describe("Journal de l'administration : rangé par jour (C14-148)", () => {
  it("coupe à minuit, heure de Paris, sans changer l'ordre", () => {
    const at = (s: string) => ({ at: new Date(s) });
    const days = byDay([at("2026-12-25T08:00:00Z"), at("2026-12-24T23:30:00Z"), at("2026-12-24T22:30:00Z")]);
    expect(days.map(([d, l]) => [d, l.length])).toEqual([
      ["25/12/2026", 2],
      ["24/12/2026", 1],
    ]);
  });
  it("sépare les milliers", () => {
    expect(num(10164)).toMatch(/^10\s164$/);
  });
});
