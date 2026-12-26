/**
 * Champs Zod des identifiants d'un établissement. À part de `identifiers.ts` : la fiche fournisseur y prend seulement le contrôle
 * du SIRET, et chaque téléphone téléchargeait toute la bibliothèque de validation (C03-259).
 */
import { z } from "zod";
import { compactDigits, normalizeApe, siretError } from "./identifiers";
import { apeExample } from "./naf";

/** Champs Zod partagés (fiche établissement, mentions employeur). Vide = null. */
export const siretField = z
  .string()
  .optional()
  .nullable()
  .transform((v) => compactDigits(v))
  .superRefine((v, c) => {
    const e = siretError(v);
    if (e) c.addIssue({ code: "custom", message: e });
  });
export const apeField = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    if (!v || !v.trim()) return null;
    const n = normalizeApe(v);
    if (!n) {
      c.addIssue({ code: "custom", message: `Code APE : format NN.NNL attendu (ex. ${apeExample()}).` });
      return z.NEVER;
    }
    return n;
  });
