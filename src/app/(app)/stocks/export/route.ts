import { DomainError } from "@/lib/errors";
import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { stockLevels } from "@/lib/services/purchasing/stocks-niveaux";
import { listEstablishments } from "@/lib/services/account/structure";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { csvCell as cell, csvNum as num, fileSlug } from "@/lib/web/csv";

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const ests = await listEstablishments(s.ctx);
  const wanted = new URL(req.url).searchParams.get("e");
  // Restaurant demandé mais inaccessible : refusé, plutôt que le stock d'un autre restaurant sous le même bouton.
  const est = wanted ? ests.find((e) => e.e.id === wanted) : ests[0];
  if (!est) return new Response("Aucun établissement", { status: 404 });
  let rows;
  try {
    rows = await stockLevels(s.ctx, est.e.id);
  } catch (e) {
    // Un refus attendu seulement : une panne de base remonte au lieu de passer pour un manque de droits.
    if (!(e instanceof DomainError)) throw e;
    return new Response("Accès refusé", { status: 403 });
  }
  const cat = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;
  const head = [
    "Produit",
    "Catégorie",
    "Famille",
    "Zone",
    "Unité",
    "Stock",
    "Minimum",
    "Cible",
    "À commander",
    "Prix unitaire HT",
    "Source du prix",
    "Valeur HT",
    "Fournisseur habituel (réf.)",
    "Dernier mouvement",
  ];
  const lines = rows.map((r) =>
    [
      cell(r.item.name),
      cell(cat(r.item.category)),
      cell(r.item.family),
      cell(r.item.storageZone),
      cell(r.item.unit),
      r.quantity === null ? "Donnée manquante" : num(r.quantity),
      num(r.minStock),
      num(r.targetStock),
      num(r.toOrder),
      r.price ? num(String(r.price.price).replace(/(\.\d{2}\d*?)0+$/, "$1")) : "Donnée manquante",
      cell(r.price?.source === "reception" ? "réception" : r.price?.source),
      r.value ? num(r.value.toFixed()) : "Donnée manquante",
      cell(r.item.supplierRef),
      (r.lastMovement ?? "").split("-").reverse().join("/"),
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  const name = `altair-stock-${fileSlug(est.e.name)}-${todayParis()}.csv`;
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
