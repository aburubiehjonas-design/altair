import { expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { ruleTitle } from "@/lib/help/regle-connue";

const tous = guidesFor({ can: () => true, open: () => true });
const chef = (q: string) => searchHelp(q, tous);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS);

it.each([
  ["les titres-restaurant changent en 2027", "25 € par jour"],
  ["plafond ticket restaurant", "25 € par jour"],
  ["code ape changé", "1er janvier 2027"],
])("gérant : « %s »", (q, dit) => expect(chef(q).missing).toContain(dit));

it.each([
  ["mes congés de l'année dernière sont perdus", "1er juin au 31 mai"],
  ["est ce que j'ai droit à des tickets resto", "pas obligé"],
])("salarié : « %s »", (q, dit) => expect(salarie(q).missing).toContain(dit));

it("accepter les titres-restaurant garde sa réponse : ALTAIR ne les encaisse pas", () => {
  expect(chef("comment accepter les tickets resto").missing).toContain("n'encaisse pas");
});

it.each([
  ["un client vient avec sa boîte pour l'emporter", "Le client apporte sa boîte pour la vente à emporter"],
  ["un client veut sa boisson dans sa tasse", "Le client apporte sa boîte pour la vente à emporter"],
  ["un client veut une boîte pour finir son plat", "Un client veut emporter ses restes"],
  ["vaisselle jetable sur place", "La vaisselle et les emballages en plastique"],
  ["gobelets en plastique interdits", "La vaisselle et les emballages en plastique"],
  ["gants jetables obligatoires", "Les gants en cuisine"],
  ["note obligatoire au client", "Donner une note ou une facture"],
  ["service compris c'est obligé", "Le service est toujours compris"],
  ["afficher les prix dehors", "Afficher la carte et les prix dehors"],
])("règle : « %s »", (q, titre) => expect(ruleTitle(q)).toBe(titre));

it.each(["commander des gobelets en plastique", "le client a cassé une tasse", "le service du soir est obligatoire"])(
  "pas de règle hors sujet : « %s »",
  (q) => expect(ruleTitle(q)).toBeNull(),
);
