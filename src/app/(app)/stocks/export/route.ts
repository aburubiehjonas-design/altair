import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { incomingQuantities } from "@/lib/services/purchasing/supplier-usage";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { listEstablishments } from "@/lib/services/account/structure";
import { listSuppliers } from "@/lib/services/purchasing/purchases-fournisseurs";
import { stockCsv } from "@/lib/purchasing/stock-export";
import { filterStock, isFiltered, stockFilter } from "@/lib/purchasing/stock-filter";
import { todayParis } from "@/lib/web/scope";
import { fileSlug } from "@/lib/web/csv";

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const ests = await listEstablishments(s.ctx);
  const params = new URL(req.url).searchParams;
  const wanted = params.get("e");
  // Restaurant demandé mais inaccessible : refusé, plutôt que le stock d'un autre restaurant sous le même bouton.
  const est = wanted ? ests.find((e) => e.e.id === wanted) : ests[0];
  if (!est) return new Response("Aucun établissement", { status: 404 });
  let rows, incoming;
  try {
    rows = await stockLevels(s.ctx, est.e.id);
    incoming = await incomingQuantities(s.ctx, est.e.id, todayParis());
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  const suppliers = hasPermission(s.ctx, "purchases.view")
    ? new Map((await listSuppliers(s.ctx, { includeArchived: true })).map((x) => [x.id, x.name]))
    : null;
  const filter = stockFilter((k) => params.get(k));
  const body = stockCsv(filterStock(rows, filter, todayParis()).rows, suppliers, incoming);
  // Le nom dit qu'il manque des produits : un extrait gardé ne passe pas plus tard pour tout le stock.
  const name = `altair-stock-${fileSlug(est.e.name)}-${isFiltered(filter) ? "extrait-" : ""}${todayParis()}.csv`;
  await logGeneratedDownload(s.ctx, {
    permission: "stock.view",
    source: "data_export",
    fileName: name,
    disposition: "attachment",
    bytes: body,
    ip: requestIp(req),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
