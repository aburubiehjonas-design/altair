import { cn } from "@/components/ui/cn";
import type { Subject, XhsFacts } from "@/lib/xiaohongshu/rules";

export type Dish = { id: string; name: string; price: string | null; zh: string | null };
type Menu = { id: string; subject: Extract<Subject, { kind: "menu" }> };
export type Photo = { id: string; title: string | null; recipeId: string | null; used: boolean };
export type Initial = {
  id: string;
  vue: string;
  kind: string;
  label: string;
  title: string;
  body: string;
  french: string | null;
  tags: string[];
  media: string[];
  day: string;
  time: string;
};

export type ComposerProps = {
  establishmentId: string;
  facts: XhsFacts;
  dishes: Dish[];
  menus: Menu[];
  photos: Photo[];
  /** Photos en tout, au-delà de celles proposées ici. */
  photosTotal: number;
  nowIso: string;
  today: string;
  initial: Initial | null;
};

export const chip = (on: boolean) =>
  cn(
    "inline-flex min-h-11 flex-wrap items-center gap-x-2 rounded-lg border px-3.5 py-1.5 text-left text-sm",
    on
      ? "border-accent bg-accent-soft font-semibold text-accent"
      : "border-border bg-surface font-medium text-fg hover:border-border-strong",
  );
export const area =
  "w-full rounded-btn border border-border bg-surface px-3 py-2 text-base leading-relaxed text-fg shadow-xs lg:text-sm";
