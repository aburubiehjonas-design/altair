import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PhoneFold } from "@/components/ui/phone-fold";

describe("PhoneFold (bloc replié au téléphone)", () => {
  const html = (open?: boolean) =>
    renderToStaticMarkup(
      createElement(PhoneFold, { label: "Organismes", open } as ComponentProps<typeof PhoneFold>, "champ"),
    );

  it("est replié par défaut, son contenu restant dans la page", () => {
    expect(html()).not.toMatch(/<details[^>]* open/);
    expect(html()).toContain("champ");
  });

  it("s'ouvre d'emblée quand quelque chose reste à remplir ou à corriger", () => {
    expect(html(true)).toMatch(/<details[^>]* open/);
  });
});
