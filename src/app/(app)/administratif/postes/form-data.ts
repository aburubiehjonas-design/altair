import type { AccessContext } from "@/lib/auth/permissions";
import { HCR_POSITIONS } from "@/lib/team/hr";
import { SHEET_TEMPLATES, positionKey } from "@/lib/administratif/job-sheets";
import { listJobSheets, sheetChoices } from "@/lib/services/administratif/administratif-postes";

/** Équipes et postes proposés : ceux du restaurant d'abord, sans les postes déjà rattachés à une autre fiche. */
export async function formChoices(ctx: AccessContext, establishmentId: string, current: string | null) {
  const [c, { sheets }] = await Promise.all([sheetChoices(ctx, establishmentId), listJobSheets(ctx, establishmentId)]);
  const taken = new Set(sheets.filter((s) => s.id !== current).flatMap((s) => s.positions.map(positionKey)));
  const by = new Map<string, { label: string; mine: boolean }>();
  for (const p of c.positions) by.set(positionKey(p), { label: p, mine: true });
  for (const p of [...HCR_POSITIONS.map((x) => x.label), ...SHEET_TEMPLATES.flatMap((t) => t.positions)])
    if (!by.has(positionKey(p))) by.set(positionKey(p), { label: p, mine: false });
  return { teams: c.teams, positions: [...by].filter(([k]) => !taken.has(k)).map(([, v]) => v), taken };
}
