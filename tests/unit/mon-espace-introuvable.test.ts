import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MySpaceNotFound from "@/app/mon-planning/not-found";

const requirePage = vi.fn();
vi.mock("@/lib/auth/session", () => ({ requirePage: (p: string) => requirePage(p) }));

/** Tour 73 : un vieux lien de Mon espace ouvrait la page introuvable du site, sans les onglets du salarié. */
describe("Mon espace : adresse inconnue", () => {
  beforeEach(() => {
    requirePage.mockReset();
  });

  it("la page ramène au planning du salarié, pas à l'accueil du site", () => {
    const html = renderToStaticMarkup(createElement(MySpaceNotFound));
    expect(html).toContain("Page introuvable");
    expect(html).toContain('href="/mon-planning"');
    expect(html).not.toContain('href="/"');
  });

  it("l'adresse répond « introuvable », après le contrôle d'accès", async () => {
    const { default: Unknown } = await import("@/app/mon-planning/[...inconnue]/page");
    await expect(Unknown()).rejects.toThrow(/404/);
    expect(requirePage).toHaveBeenCalledWith("self.view");
    requirePage.mockImplementation(async () => {
      throw new Error("accès refusé");
    });
    await expect(Unknown()).rejects.toThrow(/accès refusé/);
  });
});
