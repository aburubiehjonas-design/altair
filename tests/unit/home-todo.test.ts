import { describe, expect, it } from "vitest";
import { fitInTime, formatMinutes, fromHaccpNow, fromWatchItem, parseTimeChoice, rankTodos, totalMinutes, type TodoTask } from "@/lib/home/todo";
import type { NowTask } from "@/lib/haccp/now";

const t = (o: Partial<TodoTask> & { key: string }): TodoTask => ({
  module: "rh", level: "temps", title: o.key, detail: "", date: null, amount: null, minutes: 5, href: "/", action: "Voir", ...o,
});

describe("accueil « À faire » : règle de priorité", () => {
  it("range par niveau, puis date la plus proche, puis plus gros montant", () => {
    const list = rankTodos([
      t({ key: "temps" }),
      t({ key: "semaine-tard", level: "semaine", date: "2026-12-20" }),
      t({ key: "semaine-petit", level: "semaine", date: "2026-12-15", amount: "10.00" }),
      t({ key: "semaine-gros", level: "semaine", date: "2026-12-15", amount: "1240.50" }),
      t({ key: "semaine-sans-date", level: "semaine" }),
      t({ key: "urgent", level: "urgent" }),
    ]);
    expect(list.map((x) => x.key)).toEqual(["urgent", "semaine-gros", "semaine-petit", "semaine-tard", "semaine-sans-date", "temps"]);
  });

  it("« J'ai 15 min » garde les plus importantes qui tiennent, saute celles trop longues", () => {
    const ranked = rankTodos([
      t({ key: "a", level: "urgent", minutes: 5 }), t({ key: "b", level: "urgent", minutes: 30 }),
      t({ key: "c", level: "semaine", minutes: 8 }), t({ key: "d", level: "temps", minutes: 3 }),
    ]);
    const r = fitInTime(ranked, 15);
    expect(r.shown.map((x) => x.key)).toEqual(["a", "c"]);
    expect(r.hidden).toBe(2);
    expect(totalMinutes(r.shown)).toBe(13);
    expect(fitInTime(ranked, null).shown).toHaveLength(4);
  });

  it("si même la première tâche ne tient pas, elle est montrée seule", () => {
    const r = fitInTime([t({ key: "long", minutes: 30 })], 15);
    expect(r.shown.map((x) => x.key)).toEqual(["long"]);
    expect(r.hidden).toBe(0);
  });

  it("lit le choix de temps et écrit les durées simplement", () => {
    expect(parseTimeChoice("15")).toBe(15);
    expect(parseTimeChoice("60")).toBe(60);
    expect(parseTimeChoice("45")).toBeNull();
    expect(parseTimeChoice(undefined)).toBeNull();
    expect(formatMinutes(5)).toBe("5 min");
    expect(formatMinutes(60)).toBe("1 h");
    expect(formatMinutes(75)).toBe("1 h 15");
    expect(formatMinutes(125)).toBe("2 h 05");
  });
});

describe("accueil « À faire » : sources", () => {
  it("une alerte RH garde son lien, prend le niveau de sa couleur et une durée par type", () => {
    const dpae = fromWatchItem({ key: "dpae-1", severity: "rouge", title: "DPAE non enregistrée", detail: "Lucas", href: "/equipe/1?onglet=contrats", action: "Contrat" });
    expect(dpae).toMatchObject({ level: "urgent", minutes: 5, action: "Déclarer", href: "/equipe/1?onglet=contrats", module: "rh" });
    const essai = fromWatchItem({ key: "essai-2", severity: "orange", title: "Fin de période d'essai", detail: "Sarah", date: "2026-12-18", href: "/equipe/2", action: "Fiche" });
    expect(essai).toMatchObject({ level: "semaine", minutes: 10, date: "2026-12-18", action: "Fiche" });
    const cp = fromWatchItem({ key: "cp-n1", severity: "orange", title: "CP N-1", detail: "", href: "/rh/conges", action: "Congés" });
    expect(cp.minutes).toBe(10);
    const sig = fromWatchItem({ key: "signatures", severity: "bleu", title: "Documents non signés", detail: "", href: "/equipe/signatures", action: "Voir" });
    expect(sig).toMatchObject({ level: "temps", minutes: 2 });
  });

  it("HACCP : en retard = urgent, maintenant = cette semaine, plus tard = rien ; regroupé par type", () => {
    const task = (key: string, kind: NowTask["kind"], state: NowTask["state"], dueBy: string | null = null): NowTask =>
      ({ key, kind, state, title: key, detail: null, dueBy, href: `/haccp/${key}`, why: {} as NowTask["why"] });
    const out = fromHaccpNow([
      task("Chambre froide 1", "releve", "en_retard", "11:00"), task("Chambre froide 2", "releve", "en_retard", "11:00"),
      task("Plonge", "nettoyage", "maintenant", "15:00"), task("Soir", "releve", "plus_tard", "19:00"),
    ], "2026-12-14", { homeHref: "/haccp" });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ level: "urgent", title: "2 relevés de température en retard", minutes: 4, href: "/haccp", action: "Relever" });
    expect(out[0]!.detail).toContain("prévu à 11:00");
    expect(out[1]).toMatchObject({ level: "semaine", title: "Nettoyage", href: "/haccp/Plonge", minutes: 5 });
  });
});

describe("Accueil : une tâche regroupée pour tous les restaurants (UX-28, lot 4)", () => {
  it("même module, niveau et titre : une ligne, établissements comptés, durées additionnées, échéance la plus proche", async () => {
    const { groupAcrossPlaces } = await import("@/lib/home/todo");
    const t = (key: string, place: string | undefined, date: string | null, title = "CP N-1 à solder") =>
      ({ key, module: "rh" as const, level: "semaine" as const, title, detail: "x", date, amount: null, minutes: 10, href: `/rh?k=${key}`, action: "Voir", place });
    const out = groupAcrossPlaces([t("a", "Brasserie", "2027-05-31"), t("b", "Café", "2027-05-20"), t("c", "Brasserie", null), t("d", undefined, null), t("e", "Café", null, "Autre")]);
    expect(out.map((x) => x.key)).toEqual(["a-groupe", "d", "e"]);
    expect(out[0]).toMatchObject({ detail: "Brasserie (2), Café", minutes: 30, date: "2027-05-20", href: "/rh?k=a" });
  });
});
