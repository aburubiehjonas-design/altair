/**
 * Contrôle des autorisations de travail saisies. À part de `work-permits.ts`, que la fiche salarié lit : la bibliothèque zod
 * ne part pas dans le navigateur avec elle (C10-071).
 */
import { anneePlausible } from "@/lib/team/date-plausible";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";

const date = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
const text = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus`)
    .optional()
    .nullable()
    .transform((v) => v || null);

const workPermitSchema = z
  .object({
    type: text(160, "Type de document"),
    number: text(40, "Numéro du document"),
    validFrom: date.superRefine(anneePlausible({ apres: 2 })),
    // Les titres les plus longs valent dix ans, une pièce d'identité européenne quinze.
    expiry: date.superRefine(anneePlausible({ apres: 20 })),
    authorizationDate: date.superRefine(anneePlausible({ apres: 1 })),
    pending: z.boolean().optional().default(false),
  })
  .superRefine((p, c) => {
    if (!p.type && (p.number || p.validFrom || p.expiry || p.authorizationDate))
      c.addIssue({
        code: "custom",
        path: ["type"],
        message: "Choisissez le type de document de l'autorisation de travail",
      });
    if (p.validFrom && p.expiry && p.expiry < p.validFrom)
      c.addIssue({ code: "custom", path: ["expiry"], message: "La date d'expiration précède le début de validité" });
  });

export const workPermitsSchema = z
  .array(workPermitSchema)
  .max(10, "10 autorisations de travail au plus")
  // Une carte vide (ajoutée puis laissée blanche) n'est pas enregistrée.
  .transform((list) =>
    list.filter((p) => p.type || p.number || p.validFrom || p.expiry || p.authorizationDate || p.pending),
  );
