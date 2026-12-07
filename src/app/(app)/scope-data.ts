import "server-only";
import { redirect } from "next/navigation";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/structure";
import { resolveEstablishmentScope } from "@/lib/services/scope";
import { parseScope } from "@/lib/web/scope";

export async function loadScope(ctx: AccessContext, sp: Record<string, string | string[] | undefined>, opts: { allowAll?: boolean; allowEmpty?: boolean; closedDays?: boolean } = {}) {
  const ests = (await listEstablishments(ctx)).map((r) => ({ id: r.e.id, name: r.e.name, companyName: r.companyName, city: r.e.city, postalCode: r.e.postalCode }));
  // Compte sans établissement (le dernier a été supprimé, v0.156) : les modules n'ont rien à afficher ; la direction est
  // conduite à l'administration pour en créer un, les autres voient l'accueil (allowEmpty) ou leur profil.
  if (!ests.length && !opts.allowEmpty) redirect(hasPermission(ctx, "structure.manage") ? "/administration?vide=1" : "/profil");
  const parsed = parseScope(sp, ests.map((e) => e.id), { closedDays: opts.closedDays });
  let selection = parsed.selection;
  if (opts.allowAll === false && selection === "all") selection = ests[0]?.id ?? "all";
  const establishmentIds = ests.length ? await resolveEstablishmentScope(ctx, selection) : [];
  return { establishments: ests, selection, period: parsed.period, error: parsed.error, defaulted: parsed.defaulted, establishmentIds };
}
