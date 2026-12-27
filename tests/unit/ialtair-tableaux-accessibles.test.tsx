import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReponseVue } from "@/app/(app)/ialtair/reponse";
import type { Reponse } from "@/lib/ialtair/reponse";

it("le tableau d'une réponse se nomme, sans créer de région répétée dans la conversation (C06-252)", () => {
  const r = {
    v: 1,
    blocs: [
      {
        sujet: "pannes",
        titre: "Devis refusés",
        texte: "1 devis refusé.",
        certitude: "sure",
        tableau: { colonnes: ["Équipement"], lignes: [["Four"]] },
      },
    ],
    suites: [],
    contexte: null,
  } as unknown as Reponse;
  const html = renderToStaticMarkup(<ReponseVue r={r} pdf="/x" />);
  expect(html).toContain('role="group" aria-label="Détail : Devis refusés"');
  expect(html).not.toContain('role="region"');
});
