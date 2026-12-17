import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission } from "@/lib/auth/permissions";
import { stockLevels } from "@/lib/services/purchasing/products";
import { listEstablishments } from "@/lib/services/account/structure";
import { EXPENSE_CATEGORIES } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";

const cell = (v: string | null | undefined) => {
  const s = v ?? "";
  // Neutralise les formules (injection CSV) et échappe les guillemets.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const num = (v: { toString(): string } | null | undefined) => (v == null ? "" : v.toString().replace(".", ","));

export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "stock.view")) return new Response("Accès refusé", { status: 403 });
  const ests = await listEstablishments(s.ctx);
  const wanted = new URL(req.url).searchParams.get("e");
  const est = ests.find((e) => e.e.id === wanted) ?? ests[0];
  if (!est) return new Response("Aucun établissement", { status: 404 });
  let rows;
  try {
    rows = await stockLevels(s.ctx, est.e.id);
  } catch {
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
      r.price ? num(r.price.price) : "",
      r.price?.source ?? "",
      r.value ? num(r.value.toFixed()) : "",
      cell(r.item.supplierRef),
      r.lastMovement ?? "",
    ].join(";"),
  );
  const body = "﻿" + [head.join(";"), ...lines].join("\r\n");
  const name = `altair-stock-${est.e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${todayParis()}.csv`;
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
