import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { ArchiveStep } from "@/components/admin/archive-step";
import { archiveAncienne } from "@/lib/services/account/export-archive-gate";

const now = new Date("2026-12-27T12:00:00Z");
const ilYA = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe("archive prise avant une suppression (C07-173)", () => {
  it("de plus d'une heure : les saisies faites depuis n'y sont pas", () => {
    expect(archiveAncienne(ilYA(59), now)).toBe(false);
    expect(archiveAncienne(ilYA(61), now)).toBe(true);
    expect(archiveAncienne(ilYA(6 * 1440), now)).toBe(true);
    expect(archiveAncienne(null, now)).toBe(false);
  });
  it("la page le dit, seulement dans ce cas", () => {
    const html = (ancienne: boolean) =>
      renderToStaticMarkup(<ArchiveStep archivedAt="21/12/2026 10:00" ancienne={ancienne} />);
    expect(html(true)).toContain("data-archive-ancienne");
    expect(html(false)).not.toContain("data-archive-ancienne");
  });
});
