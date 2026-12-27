/** Audit 360°, chantier 06, tour 97 (C06-255) : une panne clôturée ne se lit plus « étape 4 sur 5 » sur téléphone. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Stages } from "@/app/(app)/maintenance/pannes/[id]/panne-etapes";

const texte = (closed: boolean) =>
  renderToStaticMarkup(<Stages stage="reparee" closed={closed} skipped={new Set()} />).replace(/<[^>]+>/g, "");

it("dit « terminé » une fois close, et l'étape suivante sinon", () => {
  expect(texte(true)).toContain("Réparée · terminé");
  expect(texte(true)).not.toContain("sur 5");
  expect(texte(false)).toContain("Réparée · étape 4 sur 5, ensuite : facture rattachée");
});
