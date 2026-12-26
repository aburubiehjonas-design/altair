/** À part de `product-vat.ts`, lu aussi par des écrans : ils téléchargeaient toute la bibliothèque de validation (C03-259). */
import { z } from "zod";
import { normalizeProductVat } from "./product-vat";

/** Champ de formulaire : absent = inchangé, vide = retiré, sinon un des 4 taux. */
export const productVatField = z
  .string()
  .optional()
  .nullable()
  .superRefine((v, c) => {
    try {
      if (v !== undefined) normalizeProductVat(v);
    } catch (e) {
      c.addIssue({ code: "custom", message: (e as Error).message });
    }
  })
  .transform((v) => (v === undefined ? undefined : normalizeProductVat(v)));
