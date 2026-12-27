import { describe, expect, it } from "vitest";
import { fromOpenNotices, RULES, type OpenNotice } from "@/lib/home/todo-alertes";
import { FAIT_UNE_FOIS_LUE } from "@/lib/services/core/notification-settle";
import { fromWeekToPublish, groupAcrossPlaces } from "@/lib/home/todo";

const E1 = "11111111-1111-4111-8111-111111111111",
  E2 = "22222222-2222-4222-8222-222222222222",
  ID = "33333333-3333-4333-8333-333333333333";
const n = (kind: string, title: string, href: string): OpenNotice => ({ id: ID, kind, title, href });
const read = (rows: OpenNotice[], shown = [E1, E2]) =>
  fromOpenNotices(rows, { shown, place: (id) => (id === E1 ? "Café fictif" : "Bar fictif") });

describe("accueil « À faire » : alertes dites une seule fois (C08-259)", () => {
  it("une seule : le titre de l'alerte et le geste", () => {
    expect(read([n("planning_non_remis", "Planning non remis à Léa Fictive", `/equipe/x?e=${E1}`)])).toMatchObject([
      {
        title: "Planning non remis à Léa Fictive",
        detail: "donnez les horaires, puis corrigez l'adresse · Café fictif",
        level: "urgent",
        href: `/equipe/x?e=${E1}`,
      },
    ]);
  });

  it("plusieurs : un nombre, les noms, et la page qui les montre", () => {
    const avoirs = [
      n("avoir_non_remis", "Demande d'avoir DA-1 non remise à Primeur", `/achats/avoirs/1?e=${E1}`),
      n("avoir_non_remis", "Demande d'avoir DA-2 non remise à Marée", `/achats/avoirs/2?e=${E1}`),
    ];
    expect(read(avoirs)).toMatchObject([
      {
        title: "2 demandes d'avoir non remises aux fournisseurs",
        detail: "Primeur, Marée · Café fictif",
        href: `/achats/avoirs?e=${E1}`,
        minutes: 6,
      },
    ]);
    const deux = [avoirs[0]!, { ...avoirs[1]!, href: `/achats/avoirs/2?e=${E2}` }];
    expect(groupAcrossPlaces(read(deux))).toMatchObject([{ title: "2 demandes d'avoir non remises aux fournisseurs" }]);
  });

  it("restaurant non regardé ou genre inconnu : rien", () => {
    expect(read([n("planning_non_remis", "Planning non remis à Léa", `/equipe/x?e=${E2}`)], [E1])).toEqual([]);
    expect(read([n("test", "Essai", "/profil")])).toEqual([]);
  });

  it("aucune preuve du geste : ouvrir la ligne la règle, comme ouvrir l'alerte", () => {
    const [t] = read([
      n("reservation_non_remise", "Réservation sans e-mail reçu : Fictif, 4 pers.", "/r?j=2026-12-30"),
    ]);
    expect(t!.href).toBe(`/r?j=2026-12-30&avis=${ID}`);
    const once = Object.keys(RULES).filter((k) => RULES[k]!.once);
    expect(once.sort()).toEqual([...FAIT_UNE_FOIS_LUE].sort());
  });
});

it("planning vide : urgent la veille du lundi, pas trois jours avant (C08-262)", () => {
  const week = (today: string) =>
    fromWeekToPublish({ establishmentId: E1, weekStart: "2026-12-28", empty: true }, today, null);
  expect(week("2026-12-27")).toMatchObject({ level: "urgent", detail: "commence demain, aucun horaire posé" });
  expect(week("2026-12-25")).toMatchObject({ level: "semaine", detail: "aucun horaire posé" });
  expect(week("2026-12-28").level).toBe("urgent");
});
