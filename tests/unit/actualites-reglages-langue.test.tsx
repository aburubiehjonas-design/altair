import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/action-form", () => ({ ActionForm: () => null }));
vi.mock("@/app/(app)/reputation/actualites-actions", () => ({
  saveGooglePostSettingsAction: null,
  setGooglePostAutopublishAction: null,
}));

describe("langue des actualités Google (C07-258)", () => {
  it("n'est proposée qu'avec l'écriture par IA, seule à la suivre", async () => {
    const { BoutonEtLangue } = await import("@/app/(app)/reputation/actualites/reglages/reglages-parties");
    const rendu = (aiReady: boolean) =>
      renderToStaticMarkup(
        <BoutonEtLangue
          st={
            { language: "en", defaultCtaType: null, defaultCtaUrl: null, bookingUrl: null, state: { aiReady } } as never
          }
        />,
      );
    expect(rendu(false)).not.toContain('<select id="language"');
    expect(rendu(false)).toContain('type="hidden" name="language" value="en"');
    expect(rendu(true)).toContain("Anglais");
  });
});
