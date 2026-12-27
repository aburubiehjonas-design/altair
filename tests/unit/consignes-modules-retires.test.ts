import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pathRemoved } from "@/lib/modules/removed";
import { buildDeadlines } from "@/lib/admin/calendar";

/** C07-053 et C07-054 : une consigne ou un bouton n'envoie jamais vers une page retirée du site (v0.747). */
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return p.endsWith("releases") ? [] : files(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
// Anciens noms de menus : « Conformité › Calendrier », « Intelligence › Réglages », « Réservations › Horaires »…
const DISPARUS =
  /(Conformité|Intelligence|(?<!Marketing › )Réservations|Réputation|Équipe › E-mails|Administration › Membres)( ›|$)/;
const commentaire = (l: string) => /^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l);

describe("consignes vers des modules retirés", () => {
  it("aucun texte affiché ne nomme un menu disparu", () => {
    const trouves = files("src").flatMap((f) =>
      f.endsWith("admin/calendar.ts") // Durées de conservation : règles sans écran.
        ? []
        : readFileSync(f, "utf8")
            .split("\n")
            .flatMap((l, i) =>
              !commentaire(l) && l.includes(" ›") && DISPARUS.test(l.match(/[^«("`>]* ›[^»)"`<]*/)?.[0] ?? "")
                ? [`${f}:${i + 1} ${l.trim().slice(0, 100)}`]
                : [],
            ),
    );
    expect(trouves).toEqual([]);
  });

  it("C07-077 : aucun texte affiché n'envoie vers « Comptes à relier », page masquée", () => {
    const trouves = files("src")
      .filter((f) => !f.includes("connect/comptes"))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .flatMap((l, i) => (!commentaire(l) && l.includes("Comptes à relier") ? [`${f}:${i + 1}`] : [])),
      );
    expect(trouves).toEqual([]);
  });

  it("chaque réglage manquant du calendrier mène à une page ouverte", () => {
    const { missing } = buildDeadlines(
      [
        {
          id: "c",
          name: "Société fictive",
          settings: null,
          headcount: 0,
          employed: 0,
          establishments: [{ id: "e", name: "Bistrot", vatRegime: null, vatDueDay: null }],
        },
      ],
      "2026-12-01",
      "2027-12-01",
    );
    expect(missing).toHaveLength(3);
    for (const m of missing) expect(pathRemoved(m.href.split(/[?#]/)[0]!), m.href).toBe(false);
  });
});
