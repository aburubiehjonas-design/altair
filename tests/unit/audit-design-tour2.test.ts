import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Audit design, tour 2 : une seule pastille « sélectionnée » (fond bleu clair), le bleu plein reste aux boutons principaux.
const CHIPS = [
  "src/components/shell/period-filter.tsx",
  "src/components/ui/filter-chips.tsx",
  "src/app/(app)/rh/rh-shell.tsx",
  "src/app/(app)/rh/controle/page.tsx",
  "src/app/(app)/rh/acomptes/page.tsx",
  "src/app/(app)/finance/benefice/page.tsx",
  "src/app/(app)/administration/journal/journal-filtres.tsx",
];

describe("audit design tour 2 : pastilles", () => {
  it.each(CHIPS)("%s : pastille sélectionnée en bleu clair, 32 px au bureau", (file) => {
    const src = readFileSync(file, "utf8");
    expect(src).toContain("bg-accent-soft font-semibold text-accent");
    expect(src).not.toMatch(/"border-accent bg-accent text-white"|"bg-fg text-white"|"border-fg bg-fg text-white"/);
    expect(src).toMatch(
      /rounded-full border px-3(\.5)? text-(sm|meta)[^"`]*lg:h-8|h-8 shrink-0 items-center whitespace-nowrap rounded-full/,
    );
  });
});
