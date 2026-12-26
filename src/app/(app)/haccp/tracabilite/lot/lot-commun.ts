/** Retrouver un lot : type et date communs (voir `page.tsx`). */
import { searchLot } from "@/lib/services/haccp/haccp-lot-search";

export const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");

export type LotTrouve = Awaited<ReturnType<typeof searchLot>>;
