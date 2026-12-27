import { expect, it } from "vitest";
import { suiteNonConforme, tonReponse } from "@/lib/haccp/ton-reponse";
import { avisDatePassee } from "@/lib/haccp/date-passee";

it("une saisie gardée qui demande d'agir n'est pas écrite en vert (tour 149)", () => {
  for (const m of [
    "Enregistré : non conforme, avec l'action corrective.",
    "8 relevés enregistrés, dont 1 hors plage : action corrective ouverte.",
    "Étiquette enregistrée. Attention, lot L1 rappelé par le fournisseur : ne pas l'utiliser, le mettre à part.",
    `Étiquette enregistrée. ${avisDatePassee("2026-12-20", "2026-12-27")}`,
  ])
    expect(tonReponse("success", m)).toBe("warning");
  for (const m of ["Enregistré : conforme.", "8 relevés enregistrés, tous conformes.", "Étiquette enregistrée."])
    expect(tonReponse("success", m)).toBe("success");
  expect(tonReponse("error", "Hors ligne")).toBe("danger");
});

it("l'envoi des mesures prises sans réseau annonce les écarts (tour 153)", () => {
  expect(suiteNonConforme(0)).toBe("");
  expect(tonReponse("success", `3 relevés envoyés${suiteNonConforme(1)}.`)).toBe("warning");
  expect(suiteNonConforme(2)).toBe(", dont 2 non conformes : action corrective ouverte");
});
