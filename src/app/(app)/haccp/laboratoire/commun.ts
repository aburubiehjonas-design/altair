/** Prélèvements laboratoire : types, date et zone de texte communs aux blocs de la page (voir `page.tsx`). */
import type { labOverview } from "@/lib/services/haccp/lab-sampling";

export type Suivi = Awaited<ReturnType<typeof labOverview>>;
export type Contrat = Suivi["contract"];
export type Passage = Suivi["visits"][number];

export const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
export const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
