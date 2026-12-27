/** Accueil : icône et couleur de chaque module (voir `packs-home.tsx`). */
import { Boxes, CalendarRange, LineChart, Megaphone, ShieldCheck, type LucideIcon } from "lucide-react";
import { type PackCode } from "@/lib/modules/packs";
import { type TodoModule } from "@/lib/home/todo";

export const PACK_ICON: Record<PackCode, LucideIcon> = {
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: Boxes,
  marketing: Megaphone,
  finance: LineChart,
};
/** Couleur du module (jetons --mod-* de globals.css), transmise aux enfants par variables CSS. */
export const toneStyle = (c: PackCode | TodoModule) =>
  ({ "--tone": `var(--mod-${c})`, "--tone-soft": `var(--mod-${c}-soft)` }) as React.CSSProperties;
