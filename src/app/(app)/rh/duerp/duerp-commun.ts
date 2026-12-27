/** Document unique : écriture des dates et données lues (voir `page.tsx`). */
import type { duerpReview, getDuerp } from "@/lib/services/compliance/compliance-duerp";

export const fr = (iso: string) => iso.split("-").reverse().join("/");

export type Duerp = Awaited<ReturnType<typeof getDuerp>>;
export type Review = Awaited<ReturnType<typeof duerpReview>>;
