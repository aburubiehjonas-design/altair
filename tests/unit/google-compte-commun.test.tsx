import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CompteRelie } from "@/components/google/google-connection-parties";

vi.mock("server-only", () => ({}));

// C07-235 : le compte Google sert à tous les restaurants, « Relier à nouveau » n'est proposé qu'à qui sera accepté.
const st = {
  connected: false,
  account: "resto@exemple.fr",
  lastError: "Accès retiré par Google.",
  businessScope: true,
  emergencyStop: false,
  manageHref: "/connect/google",
} as unknown as ComponentProps<typeof CompteRelie>["st"];
const page = (wholeAccount: boolean, canConnect = true) =>
  renderToStaticMarkup(
    <CompteRelie st={st} canConnect={canConnect} wholeAccount={wholeAccount} connectHref="/connect/oauth/google" />,
  );

describe("compte Google commun à tous les restaurants", () => {
  it("bouton pour qui voit tous les restaurants, phrase pour les autres", () => {
    expect(page(true)).toContain('href="/connect/oauth/google"');
    expect(page(true)).not.toContain("data-google-whole-account");
    expect(page(false)).not.toContain("href=");
    expect(page(false)).toContain("seule une personne qui les voit tous peut le relier");
    expect(page(false, false)).not.toContain("data-google-whole-account");
  });
});
