/** Audit 360°, chantier 06, tour 105 (C06-275) : le même contrôle écrit de deux façons. */
import { expect, it } from "vitest";
import { latestByTopic, topicKey } from "@/lib/admin/registers";

const controle = (title: string, performedOn: string, nextDueOn: string | null = null) => ({
  topic: "autre",
  title,
  performedOn,
  nextDueOn,
});

it("tiret, accent ou espace en trop : un seul contrôle, le plus récent compte", () => {
  const suivis = latestByTopic(
    "controle",
    [
      controle("Monte charge", "2026-06-01", "2027-06-01"),
      controle("Monte-charge", "2025-06-01", "2026-06-01"),
      controle("Élévateur", "2026-05-01"),
      controle("  elevateur ", "2025-05-01"),
    ],
    [],
    "2026-12-27",
  );
  expect(suivis.map((s) => s.last!.performedOn)).toEqual(["2026-06-01", "2026-05-01"]);
  expect(suivis[0]!.state).not.toBe("expired");
});

it("deux contrôles différents, ou écrits en chinois, restent séparés", () => {
  expect(topicKey(controle("Ascenseur", "2026-01-01"))).not.toBe(topicKey(controle("Monte-charge", "2026-01-01")));
  expect(topicKey(controle("电梯", "2026-01-01"))).not.toBe(topicKey(controle("货梯", "2026-01-01")));
});
