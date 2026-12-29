import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { installerRefusEnFrancais } from "@/lib/format/refus-saisie";
import { MOTIF_MAX, motifSaisi } from "@/lib/format/motif";
import { optInt } from "@/lib/services/reservations/reservations-commun";
import { parseEuro } from "@/lib/ops/service";

const message = (schema: z.ZodType, v: unknown) => schema.safeParse(v).error?.issues[0]?.message;

describe("Refus de saisie en français (audits, tour 41)", () => {
  const avant = z.config().customError;
  beforeAll(installerRefusEnFrancais);
  afterAll(() => void z.config({ customError: avant }));

  it("textes, nombres, listes et formats sans message écrit dans le schéma", () => {
    expect(message(z.string().max(120), "é".repeat(3000))).toBe(
      "Texte trop long : 120 caractères au plus (3\u00a0000 tapés).",
    );
    expect(message(z.string().min(1), "")).toBe("Un champ obligatoire est vide.");
    expect(message(z.string().min(3), "ab")).toBe("Texte trop court : 3 caractères au moins.");
    expect(message(z.string(), undefined)).toBe("Un champ obligatoire est vide.");
    expect(message(z.number().max(240), 500)).toBe("Nombre trop grand : 240 au plus.");
    expect(message(z.coerce.number().int(), "99999999999999999999")).toBe("Nombre trop grand.");
    expect(message(z.number().min(1), 0)).toBe("Nombre trop petit : 1 au moins.");
    expect(message(z.array(z.string()).min(1), [])).toBe("Choisissez au moins un élément.");
    expect(message(z.email(), "abc")).toBe("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).");
    expect(message(z.enum(["a", "b"]), "c")).toBe(
      "Un choix n'est plus possible : rechargez la page, puis recommencez.",
    );
  });
  it("le champ fautif est nommé, avec sa ligne dans une liste (C07-102)", () => {
    const societe = z.object({ legalName: z.string().max(3), legalForm: z.string().min(1) });
    const refus = societe.safeParse({ legalName: "abcd", legalForm: "" }).error?.issues.map((i) => i.message);
    expect(refus).toEqual([
      "Raison sociale : texte trop long, 3 caractères au plus (4 tapés).",
      "Forme juridique : à remplir.",
    ]);
    const lignes = z.object({ lines: z.array(z.object({ quantity: z.number().max(5) })) });
    expect(message(lignes, { lines: [{ quantity: 1 }, { quantity: 9 }] })).toBe(
      "Quantité (ligne 2) : nombre trop grand, 5 au plus.",
    );
    // Sans nom français, le message reste général : jamais un nom technique à l'écran.
    expect(message(z.object({ zzInconnu: z.string().max(1) }), { zzInconnu: "ab" })).toBe(
      "Texte trop long : 1 caractère au plus (2 tapés).",
    );
  });
  it("un nombre mal tapé ne demande pas de recharger la page (C07-252)", () => {
    const service = z.object({ slotCapacity: optInt(1, 2000, "1 à 2 000"), durationMinutes: z.coerce.number().int() });
    const refus = (v: string) =>
      service.safeParse({ slotCapacity: v, durationMinutes: v }).error?.issues.map((i) => i.message);
    expect(refus("abc")).toEqual([
      "Couverts par créneau : nombre attendu, en chiffres et sans virgule.",
      "Durée (minutes) : nombre attendu, en chiffres et sans virgule.",
    ]);
    expect(refus("12.5")).toEqual([
      "Couverts par créneau : nombre entier attendu, sans virgule.",
      "Durée (minutes) : nombre entier attendu, sans virgule.",
    ]);
  });
  it("le message écrit dans le schéma garde la priorité", () => {
    expect(message(z.string().max(2, "Deux lettres au plus"), "abc")).toBe("Deux lettres au plus");
    expect(
      message(
        z.string().refine(() => false, "Date incomplète : choisissez le jour, le mois et l'année."),
        "x",
      ),
    ).toBe("Date incomplète : choisissez le jour, le mois et l'année.");
  });
  it("un motif trop long est coupé, la coupure se voit", () => {
    expect(motifSaisi("  jeté  ")).toBe("jeté");
    const m = motifSaisi("é".repeat(30_000));
    expect([m.length, m.endsWith("…")]).toEqual([MOTIF_MAX, true]);
  });
  it("un budget démesuré est refusé clairement", () => {
    expect(parseEuro("999999999,99", "Budget")).toBe("999999999.99");
    expect(() => parseEuro("99999999999999999999", "Budget")).toThrow("Budget : montant trop grand.");
  });
});
