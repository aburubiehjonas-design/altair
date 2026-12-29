import { expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const gerant = guidesFor({ can: () => true, open: () => true });
const chef = (q: string) => searchHelp(q, gerant);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing ?? "";

it.each([
  ["la même caisse pour deux restaurants", "un seul restaurant"],
  ["relier ma balance", "ne se relie pas à une balance"],
  ["le salarié n'a pas d'adresse mail", "adresse gratuite"],
  ["serveur occupé", "se recharge toute seule"],
])("gérant : « %s »", (q, dit) => expect(chef(q).missing).toContain(dit));

it("le nom de la société a son guide", () =>
  expect(chef("je change le nom de ma société").guides[0]?.slug).toBe("changer-le-nom-de-la-societe"));

it.each([
  ["on me filme en cuisine", "CNIL"],
  ["il fait froid en salle", "chauffer"],
  ["j'ai pas de vestiaire", "vous changer"],
  ["je passe mon permis j'ai le droit de m'absenter", "permis"],
  ["je suis convoqué au tribunal", "convocation"],
  ["je paie trop d'impôts sur ma paie", "impots.gouv.fr"],
  ["mon acompte est accepté mais pas reçu", "ne veut pas dire versé"],
  ["on me surveille avec le gps", "la distance"],
  ["qui voit ma photo", "Vous seul"],
  ["je veux pas signer", "pas obligé"],
])("équipe : « %s »", (q, dit) => expect(salarie(q)).toContain(dit));

it("aide : les nouvelles réponses ne prennent pas les questions voisines", () => {
  expect(salarie("le congélateur il fait trop froid")).not.toContain("chauffer");
  expect(salarie("le chauffage est en panne et ça sent le gaz")).not.toContain("chauffer");
  expect(salarie("la caméra de la tablette marche pas")).not.toContain("préfecture");
  expect(salarie("un client bloque les toilettes")).not.toContain("interdire");
  expect(chef("la balance comptable").missing ?? "").not.toContain("Pesez");
  expect(chef("mon client n'a pas de mail").missing ?? "").not.toContain("adresse gratuite");
});
