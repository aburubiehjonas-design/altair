import { redirectTo } from "@/lib/http/redirect";
import { openTarget } from "@/lib/notify/notification-href";
import { openCompany } from "@/lib/notify/open-company";

/** Notification touchée, ou lien d'un e-mail : ouvre la société de l'alerte, puis sa page. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const to = await openCompany(
    req.headers,
    q.get("societe") ?? "",
    q.get("cle"),
    openTarget(q.get("vers")),
    q.get("avis"),
  );
  return redirectTo(to, 303, { "Cache-Control": "no-store" });
}
