import { routeSession } from "@/lib/auth/session";
import { HELP_GROUP } from "@/components/shell/org-switcher-groups";
import { organizationSwitchGroups } from "@/app/(app)/switch-groups";

export const dynamic = "force-dynamic";

/**
 * Recherche du sélecteur « Aider un restaurant » quand la plateforme a trop de clients pour tous les envoyer avec chaque page
 * (C14-041). Équipe ALTAIR seulement, assistance comprise ; tout autre compte reçoit « introuvable ».
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(s.user.platformAdmin || s.assistance)) return new Response("Introuvable", { status: 404 });
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const groups = await organizationSwitchGroups(s, q);
  return Response.json(
    { group: groups.find((g) => g.label === HELP_GROUP) ?? null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
