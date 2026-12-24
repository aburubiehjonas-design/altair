import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AppTemplate from "@/app/(app)/template";

describe("ouverture d'une page (C15-019)", () => {
  it("le contenu envoyé par le serveur est visible tout de suite, sans fondu depuis l'invisible", () => {
    const html = renderToStaticMarkup(createElement(AppTemplate, null, "Bonjour"));
    expect(html).toBe("<div>Bonjour</div>");
  });
});
