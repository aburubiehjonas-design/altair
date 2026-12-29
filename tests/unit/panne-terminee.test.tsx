/** Audit 360°, chantier 06, tour 97 (C06-255) : une panne clôturée ne se lit plus « étape 4 sur 5 » sur téléphone. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Stages } from "@/app/(app)/maintenance/pannes/[id]/panne-etapes";
import { TEAM_STAGES, stagesFor } from "@/lib/maintenance/rules";

const texte = (closed: boolean) =>
  renderToStaticMarkup(<Stages stage="reparee" closed={closed} skipped={new Set()} />).replace(/<[^>]+>/g, "");

it("dit « terminé » une fois close, et l'étape suivante sinon", () => {
  expect(texte(true)).toContain("Réparée · terminé");
  expect(texte(true)).not.toContain("sur 5");
  expect(texte(false)).toContain("Réparée · étape 4 sur 5, ensuite : facture rattachée");
});

it("l'équipe, qui ne voit pas les devis, ne lit rien sur eux (C06-271)", () => {
  const equipe = renderToStaticMarkup(<Stages stage="resolu" closed stages={TEAM_STAGES} />).replace(/<[^>]+>/g, "");
  expect(equipe).toContain("Réparée · terminé");
  expect(equipe).toContain("Prise en charge");
  expect(equipe).not.toMatch(/devis|facture/i);
  const encours = renderToStaticMarkup(<Stages stage="ouvert" closed={false} stages={TEAM_STAGES} />);
  expect(encours).toContain("étape 1 sur 3");
});

it("une panne prise en charge n'est plus dite « Signalée » (C06-444)", () => {
  const html = (status: string) =>
    renderToStaticMarkup(
      <Stages stage="signalee" closed={false} skipped={new Set(["devis", "valide"])} stages={stagesFor(status)} />,
    ).replace(/<[^>]+>/g, "");
  expect(html("en_cours")).toContain("Prise en charge · étape 1 sur 5, ensuite : réparée");
  expect(html("en_cours")).not.toContain("Signalée");
  expect(html("ouvert")).toContain("Signalée · étape 1 sur 5");
});

it("close sans facture : la dernière étape est dite « non », pas en attente (C06-444)", () => {
  expect(texte(true)).toContain("Facture rattachée : non");
  expect(texte(false)).not.toContain("Facture rattachée : non");
});
