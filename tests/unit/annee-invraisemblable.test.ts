import { describe, expect, it } from "vitest";
import { anneeInvraisemblable } from "@/lib/team/date-plausible";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";
import { jourParis } from "@/lib/format/date-heure";

const J = "2026-12-29";
describe("année tapée de travers dans un geste RH (C02-308)", () => {
  it("refuse 2062 pour 2026 et dit la date lue", () => {
    expect(anneeInvraisemblable("2062-12-26", { avant: 3, apres: 1 }, J)).toBe(
      "Le 26/12/2062 est dans plus d'un an : vérifiez l'année.",
    );
    expect(anneeInvraisemblable("2016-12-26", { avant: 3, apres: 1 }, J)).toBe(
      "Le 26/12/2016 remonte à plus de 3 ans : vérifiez l'année.",
    );
  });
  it("accepte les deux bornes et refuse le jour d'après", () => {
    const m = { avant: 3, apres: 1 };
    expect(anneeInvraisemblable("2027-12-29", m, J)).toBeNull();
    expect(anneeInvraisemblable("2027-12-30", m, J)).toMatch(/plus d'un an/);
    expect(anneeInvraisemblable("2023-12-29", m, J)).toBeNull();
    expect(anneeInvraisemblable("2023-12-28", m, J)).toMatch(/plus de 3 ans/);
  });
  it("lit aussi un mois, laisse passer le vide et un passé sans borne", () => {
    expect(anneeInvraisemblable("2062-01", { apres: 10 }, J)).toBe(
      "Le mois 01/2062 est dans plus de 10 ans : vérifiez l'année.",
    );
    expect(anneeInvraisemblable("2027-12", { apres: 1 }, J)).toBeNull();
    expect(anneeInvraisemblable(null, { apres: 1 }, J)).toBeNull();
    expect(anneeInvraisemblable("", { apres: 1 }, J)).toBeNull();
    expect(anneeInvraisemblable("1998-01-01", { apres: 1 }, J)).toBeNull();
  });
  it("titre de séjour : dix ans passent, 2062 est refusé sur sa case", () => {
    const an = Number(jourParis(new Date()).slice(0, 4));
    const lire = (expiry: string) => workPermitsSchema.safeParse([{ type: "Carte de résident", expiry }]);
    expect(lire(`${an + 10}-01-15`).success).toBe(true);
    const r = lire(`${an + 36}-01-15`);
    expect(r.error?.issues[0]).toMatchObject({ path: [0, "expiry"] });
    expect(r.error?.issues[0]?.message).toMatch(/vérifiez l'année/);
  });
});
