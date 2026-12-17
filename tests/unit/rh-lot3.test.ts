import { describe, expect, it } from "vitest";
import { staffByHour } from "@/lib/team/planning";
import {
  EMPLOYEE_FIELDS,
  parseCddReason,
  parseContractKind,
  parseFrDecimal,
  parseSetupFile,
} from "@/lib/imports/setup-files";

describe("RH lot 3 : présents par heure (R-21)", () => {
  const s = (startTime: string, endTime: string, team = "Salle", employeeId: string | null = "e") => ({
    startTime,
    endTime,
    team,
    employeeId,
  });
  it("compte une heure couverte au moins 30 minutes, par équipe", () => {
    const r = staffByHour([s("11:00", "15:00"), s("11:30", "14:00", "Cuisine"), s("11:40", "12:40")], 11, 15);
    expect(r.map((x) => x.count)).toEqual([2, 3, 2, 1]);
    expect(r[1]!.teams).toEqual({ Salle: 2, Cuisine: 1 });
  });
  it("suit les shifts après minuit et met les shifts à pourvoir à part", () => {
    const r = staffByHour([s("22:00", "01:00"), s("23:00", "00:30", "Bar", null)], 22, 26);
    expect(r.map((x) => [x.hour, x.count, x.open])).toEqual([
      [22, 1, 0],
      [23, 1, 1],
      [24, 1, 1],
      [25, 0, 0],
    ]);
  });
});

describe("RH lot 3 : import de l'équipe avec contrats (R-22)", () => {
  it("lit le type de contrat, le motif et les nombres écrits à la française", () => {
    expect(["CDI", "c.d.d.", "Extra", "CDD d'usage", "Apprenti", "Contrat pro", ""].map(parseContractKind)).toEqual([
      "cdi",
      "cdd",
      "extra",
      "extra",
      "apprentissage",
      "professionnalisation",
      null,
    ]);
    expect(parseContractKind("intérim")).toBeUndefined();
    expect(["Remplacement de Léa", "Surcroît d'activité", ""].map(parseCddReason)).toEqual([
      "remplacement",
      "accroissement",
      null,
    ]);
    expect(["35", "39 h", "11,88 €", "42 heures", "", "abc"].map(parseFrDecimal)).toEqual([
      "35",
      "39",
      "11.88",
      "42",
      null,
      undefined,
    ]);
  });
  it("reconnaît les colonnes du modèle téléchargeable", () => {
    const head =
      "Prénom;Nom;E-mail;Téléphone;Date de naissance;Poste;Type de contrat;Date d'entrée;Date de fin;Motif du CDD;Heures par semaine;Taux horaire brut";
    const p = parseSetupFile(
      "m.csv",
      new TextEncoder().encode(`${head}\nCamille;EXEMPLE;;;;Serveur;CDI;01/01/2027;;;35;12,02\n`),
      EMPLOYEE_FIELDS,
    );
    expect(Object.keys(p.columns).sort()).toEqual(
      [
        "birthDate",
        "birthName",
        "cddReason",
        "contractKind",
        "email",
        "endDate",
        "firstName",
        "hourlyRateGross",
        "phone",
        "position",
        "startDate",
        "weeklyHours",
      ].sort(),
    );
    expect(p.rows[0]!.values).toMatchObject({ position: "Serveur", contractKind: "CDI", hourlyRateGross: "12,02" });
  });
});
