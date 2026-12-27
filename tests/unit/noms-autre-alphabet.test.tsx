/** Audit 360°, chantier 06, tour 108 (C06-276) : les PDF savent écrire ces noms, seuls le contrat et la DPAE les refusent. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LatinNamesNotice } from "@/components/team/latin-names-notice";

it("dit la vraie raison des lettres latines", () => {
  const html = renderToStaticMarkup(
    <LatinNamesNotice
      people={[
        { id: "1", name: "李雷" },
        { id: "2", name: "Łukasz Fictif" },
      ]}
    />,
  );
  expect(html).toContain("demandent ce nom en lettres latines");
  expect(html).not.toContain("PDF");
  expect(html.match(/<a /g)).toHaveLength(1);
});
