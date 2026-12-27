import { describe, expect, it } from "vitest";
import { rhDeadlines, rhReminderText } from "@/lib/team/rh-deadlines";
import type { WatchItem } from "@/lib/team/rh";

const item = (v: Partial<WatchItem>): WatchItem => ({
  key: "x",
  severity: "rouge",
  title: "",
  detail: "",
  href: "",
  action: "",
  ...v,
});
const T = "2027-03-10";

describe("échéances RH à annoncer (C16-112)", () => {
  it("séjour et visite médicale ne nomment personne ; les lignes identiques sont réunies", () => {
    const list = rhDeadlines(
      [
        item({
          key: "visites-retard",
          who: [
            { id: "a", name: "Ana", since: "2027-01-01" },
            { id: "b", name: "Bob", since: "2027-02-01" },
          ],
        }),
        item({ key: "cdd-c", date: "2027-03-31", who: [{ id: "c", name: "Chloé" }] }),
      ],
      T,
    );
    const { title, body } = rhReminderText(list, [], "Le Bistrot");
    expect(title).toBe("3 échéances RH au Bistrot");
    expect(body).toBe("Une visite médicale est en retard (2) · Contrat : Chloé, fin le 31/03");
  });
  it("autour du Nouvel An, l'année est écrite (C16-294)", () => {
    const text = (key: string, since: string, today: string) =>
      rhDeadlines([item({ key, who: [{ id: "a", name: "Ana", since }] })], today)[0]!.text;
    // Oubliée depuis un an : « le 30/12 » se lisait comme dans deux jours.
    expect(text("dpae-a", "2026-01-03", "2026-12-28")).toBe("DPAE à faire : Ana, embauché le 03/01");
    expect(text("dpae-a", "2025-12-30", "2026-12-28")).toBe("DPAE à faire : Ana, embauché le 30/12/2025");
    expect(text("cdd-a", "2027-01-15", "2026-12-28")).toBe("Contrat : Ana, fin le 15/01/2027");
  });
  it("DPAE : pas avant 8 jours, encore après l'embauche ; le reste de la page n'est pas annoncé", () => {
    const dpae = (since: string) => rhDeadlines([item({ key: "dpae-a", who: [{ id: "a", name: "Ana", since }] })], T);
    expect(dpae("2027-03-19")).toEqual([]);
    expect(dpae("2027-03-18")[0]!.text).toBe("DPAE à faire : Ana, embauche le 18/03");
    expect(dpae("2027-03-01")[0]!.text).toBe("DPAE à faire : Ana, embauché le 01/03");
    expect(rhDeadlines([item({ key: "cp-n1" }), item({ key: "visites" })], T)).toEqual([]);
  });
});
