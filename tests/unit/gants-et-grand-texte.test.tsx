import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { sansSecondes } from "@/lib/format/sans-secondes";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/notifications/actions", () => ({}));

/** Tours 262 et 263 : l'appli Planning avec des gants, en très grande police et au retour du réseau. */
describe("appli Planning en plein service", () => {
  it("« Effacer » est au-dessus du cadre de signature, loin du bouton « Arrivée »", async () => {
    const { SignaturePad } = await import("@/components/ui/signature-pad");
    const html = renderToStaticMarkup(<SignaturePad name="signature" label="Signez pour pointer" />);
    expect(html.indexOf("Effacer")).toBeGreaterThan(-1);
    expect(html.indexOf("Effacer")).toBeLessThan(html.indexOf("<canvas"));
    expect(html).toMatch(/<button[^>]*min-h-11 min-w-11/);
  });

  it("le titre d'un réglage vise la case qui le porte", async () => {
    const { PrefToggle } = await import("@/app/(app)/notifications/preferences/client");
    const { prefId } = await import("@/lib/notify/pref-id");
    const html = renderToStaticMarkup(<PrefToggle category="nuit" channel="push" enabled label="La nuit" />);
    expect(html).toContain(`id="${prefId("nuit", "push")}"`);
  });

  it("bandeau de la copie gardée : l'heure sans les secondes, avec ou sans elles dans la page", () => {
    expect(sansSecondes("30/12 à 14:10:32")).toBe("30/12 à 14:10");
    expect(sansSecondes("30/12 à 14:10")).toBe("30/12 à 14:10");
  });
});
