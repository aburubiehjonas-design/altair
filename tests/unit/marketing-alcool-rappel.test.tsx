import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";
import { HintedTextarea } from "@/components/marketing/hinted-textarea";
import { CaptionField } from "@/components/social/caption-field";

const hint = (text: string, google = false) =>
  renderToStaticMarkup(<AlcoholHint text={text} onAdd={() => {}} google={google} />);

describe("texte écrit à la main qui parle d'alcool (C04-220)", () => {
  it("rappelle le message de santé, et l'ajoute d'un geste", () => {
    expect(hint("Nos cocktails du soir")).toMatch(/La loi demande un message de santé.*Ajouter le message/);
    expect(hint("Nos cocktails", true)).toMatch(/Google refuse un bouton/);
  });
  it("déjà écrit : seul le rappel pour l'image reste ; un plat au vin ne dit rien", () => {
    const t = hint("Nos cocktails.\n\nL'abus d'alcool est dangereux pour la santé.");
    expect(t).toMatch(/aussi sur/);
    expect(t).not.toMatch(/Ajouter le message/);
    expect(hint("Coq au vin du dimanche")).toBe("");
  });
  it("présent sous la légende Instagram et Facebook", () => {
    expect(renderToStaticMarkup(<CaptionField defaultValue="Pinte de bière" />)).toContain("data-alcohol-hint");
    expect(renderToStaticMarkup(<CaptionField defaultValue="Blanquette" />)).not.toContain("data-alcohol-hint");
  });
  it("newsletter et campagne du groupe : même rappel, sans parler d'image dans un e-mail (C04-223)", () => {
    const area = (t: string, noImage = false) =>
      renderToStaticMarkup(<HintedTextarea name="body" defaultValue={t} noImage={noImage} />);
    expect(area("Nos cocktails du soir")).toMatch(/aussi sur l&#x27;image/);
    expect(area("Nos cocktails du soir", true)).toMatch(/message de santé\..*Ajouter le message/);
    expect(area("Nos cocktails du soir", true)).not.toMatch(/image/);
    expect(area("Cocktails. L'abus d'alcool est dangereux pour la santé.", true)).not.toContain("data-alcohol-hint");
  });
});
