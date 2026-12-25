import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CarteInconnue from "@/app/carte/[code]/not-found";
import InscriptionInconnue from "@/app/fidelite/[code]/not-found";
import { smsCsv } from "@/lib/web/csv";

it("fichier SMS : le numéro est accepté tel quel par le logiciel d'envoi, le reste reste protégé (C04-204)", () => {
  const lignes = smsCsv([
    { phone: "+33612345678", firstName: "Léa", message: "Léa, soirée jazz ; jeudi" },
    { phone: '+1+cmd|"x"', firstName: "=1+1", message: "ok" },
  ]).split("\r\n");
  expect(lignes[0]).toBe("\ufeffTéléphone;Prénom;Message");
  expect(lignes[1]).toBe('+33612345678;Léa;"Léa, soirée jazz ; jeudi"');
  expect(lignes[2]).toBe(`"'+1+cmd|""x""";'=1+1;ok`);
});

it("lien de carte inconnu : la page a un titre, annoncé par le lecteur d'écran (C04-206)", () => {
  for (const Page of [CarteInconnue, InscriptionInconnue])
    expect(renderToStaticMarkup(Page())).toMatch(/<h1[^>]*>Carte de fidélité<\/h1>/);
});
