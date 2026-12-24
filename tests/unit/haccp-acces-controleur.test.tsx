import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DownloadForm } from "@/components/ui/download-form";
import { ShareButton } from "@/components/ui/share-button";

describe("appli HACCP, tour 32 : accès du contrôleur", () => {
  it("n'annonce aucune préparation avant l'appui et garde le jeton hors de l'adresse", () => {
    const html = renderToStaticMarkup(
      <DownloadForm action="/controle/haccp" fields={{ token: "abc" }} buttonClass="">
        Dossier
      </DownloadForm>,
    );
    expect(html).toContain('method="post"');
    expect(html).toContain('action="/controle/haccp"');
    expect(html).not.toContain("data-download-sent");
  });

  it("n'affiche pas « Partager » quand l'appareil ne sait pas partager", () => {
    expect(renderToStaticMarkup(<ShareButton url="https://exemple.test/controle" />)).toBe("");
  });
});
