/** Demande d'avoir : types et dates communs (voir `page.tsx`). */
import { getCreditRequest } from "@/lib/services/finance/credit-requests-lecture";
import { listCreditPhotos } from "@/lib/services/finance/credit-requests-photos";

export const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export type Demande = NonNullable<Awaited<ReturnType<typeof getCreditRequest>>>;
export type Photos = Awaited<ReturnType<typeof listCreditPhotos>>;
