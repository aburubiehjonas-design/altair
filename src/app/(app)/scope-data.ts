import "server-only";
import type { AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/structure";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { parseScope } from "@/lib/web/scope";

export async function loadScope(ctx: AccessContext, sp: Record<string, string | string[] | undefined>, opts: { allowAll?: boolean } = {}) {
  const ests = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name, companyName: r.companyName, city: r.e.city }));
  const parsed = parseScope(sp, ests.map((e) => e.id));
  let selection = parsed.selection;
  if (opts.allowAll === false && selection === "all") selection = ests[0]?.id ?? "all";
  const establishmentIds = ests.length ? await resolveEstablishmentScope(ctx, selection) : [];
  return { establishments: ests, selection, period: parsed.period, error: parsed.error, establishmentIds };
}
