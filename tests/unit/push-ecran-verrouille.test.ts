import { describe, expect, it } from "vitest";
import { privatePushBody as body, privatePushTitle as title } from "@/lib/notify/private-push";
import { describeRequest } from "@/lib/services/team/employee-commun";
import { ABSENCE_KINDS } from "@/lib/team/planning";

describe("alerte lue sur un écran verrouillé (C16-154)", () => {
  it("aucun motif d'absence n'apparaît, les dates restent", () => {
    for (const k of ABSENCE_KINDS) {
      const what = describeRequest({ kind: k.code, startDate: "2026-12-28", endDate: "2026-12-30", part: "journee" });
      expect(what).toContain(k.label);
      const said = body("absence_demande", `Le Bistrot · Sans réponse depuis 2 jours · ${what}`);
      expect(said).toBe(`Le Bistrot · Sans réponse depuis 2 jours · Absence ${what.slice(k.label.length + 1)}`);
      // La réponse perd aussi le mot du responsable.
      expect(body("absence_reponse", `${what} · Bon rétablissement`)).toBe(`Absence ${what.slice(k.label.length + 1)}`);
    }
  });
  it("ni montant d'acompte, ni nature d'un document, ni donnée à corriger", () => {
    expect(body("acompte_demande", "300,00 € sur 12/2026")).toBe("Ouvrez ALTAIR pour lire le détail.");
    expect(body("document_refuse", "Avertissement")).toBe("Ouvrez ALTAIR pour lire le détail.");
    expect(title("document_a_signer", "Document à signer : Rupture de la période d'essai")).toBe("Document à signer");
    expect(title("fiche_correction", "Léa Martin demande une correction : IBAN")).toBe(
      "Léa Martin demande une correction",
    );
  });
  it("le reste ne change pas : une chambre froide hors plage se lit sans ouvrir le téléphone", () => {
    expect(title("temperature_hors_plage", "Chambre froide : 11 °C hors plage")).toBe(
      "Chambre froide : 11 °C hors plage",
    );
    expect(body("temperature_hors_plage", "Action indiquée : appeler")).toBe("Action indiquée : appeler");
    expect(body("absence_demande", "")).toBe("");
  });
});
