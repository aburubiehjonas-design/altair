import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/planning/actions", () => ({ saveTemplateAction: vi.fn() }));
const { SuggestionButton } = await import("@/app/(app)/planning/modeles/suggestion");

describe("horaires proposés : chaque bouton « Garder » a son nom (tour 146)", () => {
  it("dit l'horaire au lecteur d'écran, après l'intitulé visible", () => {
    const html = (name: string, startTime: string) =>
      renderToStaticMarkup(
        createElement(SuggestionButton, {
          c: { establishmentId: "e" },
          s: { name, team: "salle", startTime, endTime: "23:00", breakMinutes: 30, tag: null },
        }),
      );
    expect(html("Soir", "18:00")).toContain('aria-label="Garder : Soir, 18:00 à 23:00"');
    expect(html("Coupure", "17:30")).toContain('aria-label="Garder : Coupure, 17:30 à 23:00"');
  });
});
