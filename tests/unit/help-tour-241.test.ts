import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";

const ALL = guidesFor({ can: () => true, open: () => true } as never);
const gerant = (q: string) => searchHelp(q, ALL, 3).missing ?? "";
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS).missing ?? "";

/** Audit 360°, chantier 17, tour 241 : coups et gestes déplacés, des deux côtés. */
describe("tour 241 : coups et gestes déplacés", () => {
  const graves = [
    "un client m'a frappé",
    "mon serveur m'a touchée",
    "un client m'a mis une main aux fesses",
    "il m'a donné un coup de poing",
    "il m'a tapé dans le dos",
    "mon chef m'a tapé sur la tête",
  ];
  it.each(graves)("responsable : « %s »", (q) => expect(gerant(q)).toMatch(/116 006/));
  it.each(graves)("salarié : « %s »", (q) => expect(salarie(q)).toMatch(/116 006/));
  it.each([
    "le chef m'a tapé le planning à l'ordinateur",
    "on m'a tapé dans la voiture",
    "mon chef m'a touché un mot du planning",
    "il m'a donné un coup de main",
    "le client m'a donné un pourboire",
    "mon chef m'a mis au repos",
  ])("sujet courant : « %s »", (q) => {
    expect(gerant(q)).not.toMatch(/116 006/);
    expect(salarie(q)).not.toMatch(/116 006/);
  });
  it("une coupure qui fait encore mal est un accident", () => {
    expect(salarie("je me suis coupé, j'ai mal à la main depuis")).not.toMatch(/maladie du travail/);
  });
});
