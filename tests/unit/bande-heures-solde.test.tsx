/** Bande d'heures : le solde affiché s'explique, et les jours demandés tiennent compte du report (audit 360°, C12-239 à C12-241). */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/(app)/planning/bande-heures/actions", () => ({ toggleHourBankAction: async () => {} }));

import { Detail, JoursAPoser } from "@/app/(app)/planning/bande-heures/parties";
import { MaBande } from "@/app/mon-planning/heures/parties";
import { daysLeftToPost, type HourBankEmployee } from "@/lib/services/team/hour-bank";

const texte = (n: React.ReactNode) =>
  renderToStaticMarkup(n)
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\s+/g, " ");
const salarie = (p: Partial<HourBankEmployee>): HourBankEmployee => ({
  id: "a",
  name: "Karim Exemple",
  team: "Salle",
  contractMinutes: 2100,
  weeks: [],
  balance: 960,
  daysToPost: 2,
  rbPlanned: 0,
  opening: 0,
  corrections: 0,
  reportedOut: null,
  projected: 960,
  adjustments: [],
  ...p,
});
const bande = (p: object, ends: string | null = null) =>
  texte(
    <MaBande
      today="2026-12-20"
      ends={ends}
      bank={{
        balance: 960,
        daysToPost: 2,
        year: 2026,
        opening: 0,
        corrections: 0,
        reportedOut: null,
        until: "2026-12-20",
        previous: null,
        contractMinutes: 2100,
        weeks: [],
        ...p,
      }}
    />,
  );

it("jours restant à poser : demi-journée supérieure, report et RB placés déduits, jamais négatif", () => {
  expect(daysLeftToPost(540, null, 0)).toBe(1.5);
  expect(daysLeftToPost(540, null, 1)).toBe(0.5);
  expect(daysLeftToPost(540, 540, 0)).toBe(0);
  expect(daysLeftToPost(540, 60, 0)).toBe(1);
  expect(daysLeftToPost(240, null, 3)).toBe(0);
  expect(daysLeftToPost(-600, null, 0)).toBe(0);
  // Un manque reporté ne crée pas de jours à poser.
  expect(daysLeftToPost(480, -480, 0)).toBe(1);
});

it("rappel du planning : dit ce qui est déjà placé et déjà reporté", () => {
  expect(texte(<JoursAPoser staff={[salarie({})]} />)).toContain(
    "Karim Exemple doit poser 2 jours (journées de 8 h, solde +16h) de RB",
  );
  const t = texte(<JoursAPoser staff={[salarie({ daysToPost: 0.5, rbPlanned: 1, reportedOut: 240 })]} />);
  expect(t).toContain("doit encore poser 0,5 jour");
  expect(t).toContain("solde +16h, déjà 1 jour au planning, 4h reporté sur l'année suivante) de RB");
});

it("détail du planning : report et corrections expliquent l'écart entre semaines et solde", () => {
  const t = texte(<Detail year={2026} today="2026-12-20" sel={salarie({ opening: 180, corrections: -60 })} />);
  expect(t).toContain("S'ajoute aux écarts des semaines : +3h reporté de 2025 et −1h de corrections.");
  expect(texte(<Detail year={2026} today="2026-12-20" sel={salarie({})} />)).not.toContain("S'ajoute aux écarts");
});

it("espace du salarié : solde expliqué, report annoncé au lieu d'une remise à 0", () => {
  expect(bande({})).toContain("Nouveau compteur, à 0, le 04/01/2027 (premier lundi de l'année).");
  const t = bande({ opening: 180, corrections: -60, reportedOut: 240 });
  expect(t).toContain("S'ajoute aux écarts des semaines : +3h reporté de 2025 et −1h de corrections.");
  expect(t).toContain("Nouveau compteur le 04/01/2027 : il repart de +4h (reporté sur 2027).");
  expect(t).not.toContain("à 0,");
  // Janvier : ce qui restait de l'an passé se lit encore (tour 191).
  expect(bande({ year: 2027, previous: { balance: 720, reported: 0 } })).toContain(
    "Fin 2026 : +12h, pas reporté sur 2027.",
  );
  expect(bande({ year: 2027, opening: 300, previous: { balance: 720, reported: 300 } })).toContain(
    "Fin 2026 : +12h, dont +5h reporté sur 2027.",
  );
});

it("contrat qui se termine : les heures restantes sont à régler, et rien n'est à ramener à 0 en janvier (tour 218)", () => {
  expect(bande({}, "2026-12-31")).toMatch(/se termine le 31\/12\/2026.*comment ces heures seront réglées/);
  expect(bande({}, "2026-12-31")).not.toContain("Ces heures sont à prendre avant");
  expect(bande({}, "2026-12-15")).toContain("s'est terminé le 15/12/2026");
  expect(bande({ balance: 0, daysToPost: 0 }, "2026-12-31")).not.toContain("réglées");
  expect(bande({}, "2027-06-30")).not.toContain("réglées");
  expect(bande({}, "2027-06-30")).toContain("Ces heures sont à prendre avant");
});
