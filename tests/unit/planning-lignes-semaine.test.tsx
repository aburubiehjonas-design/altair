import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// La grille interactive (glisser, sélection, fenêtres) n'est pas l'objet du test : seul le contenu dessiné compte.
vi.mock("@/app/(app)/planning/grille/case", () => ({
  GridCell: ({ cell, disabled, children }: { cell: { date: string }; disabled?: boolean; children: ReactNode }) => (
    <td data-jour={cell.date} data-bloque={disabled || undefined}>
      {children}
    </td>
  ),
}));
vi.mock("@/app/(app)/planning/grille/shift", () => ({
  ShiftCard: ({ shift, children }: { shift: { title: string }; children: ReactNode }) => (
    <div title={shift.title}>{children}</div>
  ),
}));
vi.mock("@/app/(app)/planning/grille/absence", () => ({
  AbsenceBar: ({ a, children }: { a: { ids: string[] }; children: ReactNode }) => (
    <div data-bande={a.ids.length}>{children}</div>
  ),
}));

const { EmployeeRow, WeekShift } = await import("@/app/(app)/planning/week-row");
const DAYS = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"];
const shift = { id: "s1", date: DAYS[0]!, start: "09:00", end: "15:30", team: "Salle" };
const text = (html: string) => html.replace(/<[^>]*>/g, "");

describe("grille de la semaine : cartes et lignes dessinées à partir des données", () => {
  it("un shift simple montre ses horaires, sans mention inutile", () => {
    const html = renderToStaticMarkup(<WeekShift x={shift} employeeId="e1" />);
    expect(html).toContain('title="9h00 - 15h30"');
    expect(text(html)).toBe("Shift9h00 - 15h30");
  });

  it("pause, repas, note, heures réelles et écart restent affichés", () => {
    const html = renderToStaticMarkup(
      <WeekShift
        x={{
          ...shift,
          tag: "Midi",
          pause: 30,
          meals: 2,
          note: "Terrasse",
          validated: true,
          real: { label: "9h05 - 15h30", delta: -5 },
        }}
        employeeId="e1"
      />,
    );
    expect(html).toContain('title="Midi · 9h00 - 15h30, pause 30 min · 2 repas · Terrasse"');
    expect(text(html)).toBe("Midi×29h00 - 15h30 (30mn)9h05 - 15h30-05mn");
    expect(html).toContain("data-shift-validated-mark");
  });

  it("une absence au shift remplace la pastille de validation et le repas", () => {
    const html = renderToStaticMarkup(
      <WeekShift x={{ ...shift, validated: true, noShow: true, meals: 1 }} employeeId="e1" />,
    );
    expect(text(html)).toContain("absent");
    expect(html).not.toContain("data-shift-validated-mark");
    expect(html).not.toContain("data-shift-meal");
  });

  it("ligne d'un salarié : bande d'absence d'un seul tenant, jour sans contrat bloqué, fins de contrat", () => {
    const html = renderToStaticMarkup(
      <table>
        <tbody>
          <EmployeeRow
            r={{
              id: "e1",
              firstName: "Léa",
              lastName: "Martin",
              minutes: 390,
              worked: 0,
              diffMinutes: null,
              contractMinutes: null,
              dueMinutes: null,
              absences: DAYS.slice(1, 3).map((date) => ({ id: date, date, kind: "conge_paye", part: "journee" })),
              shifts: [shift],
              alerts: ["Repos trop court"],
              noContract: [DAYS[3]!],
              contractEnds: [DAYS[2]!],
            }}
            days={DAYS}
            team="Salle"
            canManage
            establishmentId="r1"
          />
        </tbody>
      </table>,
    );
    expect(html).toContain('data-employee-name="lea martin"');
    expect(html).toContain("Léa MARTIN");
    expect(html).toContain('title="Repos trop court"');
    expect(html.match(/data-bande="2"/g)).toHaveLength(2);
    expect(html.match(/Congé payé \(2 jours\)/g)).toHaveLength(1);
    expect(html).toContain(`data-jour="${DAYS[3]}" data-bloque="true"`);
    expect(html.match(/Fin de contrat/g)).toHaveLength(1);
    expect(html).not.toContain("data-cumul");
  });
});
