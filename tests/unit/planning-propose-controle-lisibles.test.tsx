/** Planning proposé et contrôle URSSAF : ce qui n'est pas couvert ou manque se lit, sans infobulle (audit 360°, C12-242, 243, 245). */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/planning/proposition/actions", () => ({ applyAutoPlanningAction: async () => ({}) }));
vi.mock("@/app/(app)/rh/controle/share-form", () => ({ RevokeRhShare: () => null }));

import { Besoin, ShiftsProposes } from "@/app/(app)/planning/proposition/parties";
import { AFaire, ParSalarie, groupes } from "@/app/(app)/rh/controle/parties";
import { PACK_PIECES, packGaps, type PieceStatus } from "@/lib/team/inspection-pack";
import { weekDates } from "@/lib/team/planning";

const texte = (n: React.ReactNode) =>
  renderToStaticMarkup(n)
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/[\u00a0\u202f]/g, " ");

type Jour = Parameters<typeof ShiftsProposes>[0]["p"]["days"][number];
const semaine = (parJour: (i: number) => Partial<Jour>, today = "2026-12-28") =>
  texte(
    <ShiftsProposes
      est="e1"
      monday="2027-01-04"
      today={today}
      canManage
      p={{
        monday: "2027-01-04",
        source: {},
        productivity: { value: "80", source: "parametre" },
        shifts: [],
        unassigned: 0,
        warnings: [],
        days: weekDates("2027-01-04").map((date, i) => ({
          date,
          forecastHt: "1200",
          closed: false,
          labels: [],
          neededMinutes: 480,
          usualMinutes: 480,
          existingMinutes: 480,
          proposedMinutes: 0,
          note: null,
          ...parJour(i),
        })),
      }}
    />,
  );

it("planning proposé : « couvre déjà » seulement quand chaque jour l'est", () => {
  expect(semaine(() => ({}))).toContain("couvre déjà le besoin prévu");
  const inconnu = semaine((i) => (i === 1 ? { neededMinutes: null, existingMinutes: 0 } : {}));
  expect(inconnu).toContain("des ventes sont prévues sans aucun shift posé ni habituel : Mardi 05/01.");
  expect(inconnu).not.toContain("couvre déjà");
  const court = semaine((i) => (i === 2 ? { neededMinutes: 600 } : {}));
  expect(court).toContain("trop court pour un shift de plus (Mercredi 06/01 : 2h)");
  expect(semaine(() => ({ closed: true, neededMinutes: 0 }))).toContain("fermé toute la semaine");
  // Jour sans vente prévue ni habitude : la fermeture hebdomadaire ne demande rien.
  expect(semaine((i) => (i === 0 ? { neededMinutes: null, existingMinutes: 0, forecastHt: null } : {}))).toContain(
    "couvre déjà",
  );
  // Un jour déjà passé ne se rattrape pas.
  expect(semaine((i) => (i === 0 ? { neededMinutes: 600 } : {}), "2027-01-06")).toContain("couvre déjà");
});

const salarie = (id: string, name: string, dpae: PieceStatus, detail: string) => ({
  id,
  name,
  position: "Commis",
  contractKind: "cdi",
  hiredOn: "2026-09-01",
  leftOn: null,
  filesUntil: null,
  filed: [],
  pieces: PACK_PIECES.map((p) =>
    p.code === "dpae"
      ? { code: p.code, status: dpae, detail }
      : { code: p.code, status: "ok" as const, detail: "Prêt" },
  ),
});
const equipe = [
  salarie("a", "Zoé", "manquant", "Aucune DPAE pour l'embauche du 01/09/2026"),
  salarie("b", "Ali", "alerte", "Déclarée, accusé à ranger"),
];

it("contrôle URSSAF : chaque pastille a un nom et la légende dit le sens des couleurs présentes", () => {
  const html = renderToStaticMarkup(<ParSalarie rows={equipe} pieces={PACK_PIECES} />);
  expect(html).toContain('role="img" aria-label="À vérifier : Déclarée, accusé à ranger"');
  const legende = html.split("data-controle-legend")[1]!;
  for (const mot of ["Prêt", "À vérifier", "Manquant"]) expect(legende).toContain(mot);
  expect(legende).not.toContain("Réservé");
});

it("contrôle URSSAF : ce qui manque à chacun est écrit, pas seulement en infobulle", () => {
  const liste = (rows: typeof equipe) =>
    texte(<AFaire groups={groupes(PACK_PIECES, packGaps(rows))} href={() => "/equipe"} />);
  const t = liste(equipe);
  expect(t).toContain("Zoé : Aucune DPAE pour l'embauche du 01/09/2026");
  expect(t).toContain("Ali : Déclarée, accusé à ranger");
  expect(liste([equipe[0]!])).not.toContain("Ce qui manque à chacun");
});

it("contrôle URSSAF : au-delà de quinze noms, la suite se replie et aucun ne se perd (C02-275)", () => {
  const html = (n: number) => {
    const rows = Array.from({ length: n }, (_, i) => salarie(`e${i}`, `Nom${i}x`, "manquant", "Aucune DPAE"));
    return renderToStaticMarkup(<AFaire groups={groupes(PACK_PIECES, packGaps(rows))} href={() => "/equipe"} />);
  };
  expect(html(15)).not.toContain("data-gap-more");
  const [avant, repli] = html(50).split("data-gap-more");
  expect(avant!.match(/Nom\d+x/g)).toHaveLength(12);
  expect(repli!.match(/Nom\d+x/g)).toHaveLength(38);
  expect(repli).toContain("Voir les 38 autres");
});

it("planning proposé : six avertissements visibles, les autres repliés, aucun perdu (C02-317)", () => {
  const p = (n: number) => ({
    monday: "2027-01-04",
    source: {},
    productivity: { value: "80", source: "parametre" as const },
    shifts: [],
    unassigned: 0,
    warnings: Array.from({ length: n }, (_, i) => `Fictif ${i} : trop d'heures`),
    days: [],
  });
  const huit = renderToStaticMarkup(<Besoin p={p(8)} est="e1" />);
  const [avant, apres] = huit.split("<details");
  expect(avant!.match(/Fictif \d/g)).toHaveLength(6);
  expect(apres!.match(/Fictif \d/g)).toHaveLength(2);
  expect(apres).toContain("Voir 2 autres avertissements");
  expect(renderToStaticMarkup(<Besoin p={p(6)} est="e1" />)).not.toContain("<details");
});
