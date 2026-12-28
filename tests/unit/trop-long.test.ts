import { describe, expect, it } from "vitest";
import { z } from "zod";
import { texteTropLong, tropLong } from "@/lib/format/trop-long";
import { onlineSettingsSchema } from "@/lib/services/reservations/online-booking";
import { optText } from "@/lib/services/reservations/reservations-commun";

const refus = (s: z.ZodType, v: unknown) => s.safeParse(v).error?.issues.map((i) => i.message);

describe("texte trop long : refusé avec le nombre de caractères à retirer (tour 151)", () => {
  it("dit le champ, le surplus et la limite", () => {
    expect(texteTropLong("Message", 1012, 1000)).toMatch(
      /^Message trop long : retirez 12 caractères \(1\s000 au maximum\)\.$/,
    );
    expect(refus(z.string().max(3, tropLong("Nom", 3)), "abcd")).toEqual([
      "Nom trop long : retirez 1 caractère (3 au maximum).",
    ]);
  });
  it("demande d'une réservation et message aux clients", () => {
    const s = optText(500, "Texte de la demande");
    expect(refus(s, "a".repeat(507))).toEqual([
      "Texte de la demande trop long : retirez 7 caractères (500 au maximum).",
    ]);
    // Les espaces autour ne comptent pas.
    expect(s.parse(`  ${"a".repeat(500)}  `)).toHaveLength(500);
    expect(refus(onlineSettingsSchema.shape.message, "a".repeat(405))).toEqual([
      "Message affiché aux clients trop long : retirez 5 caractères (400 au maximum).",
    ]);
  });
});
