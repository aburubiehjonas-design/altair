import { NextResponse, type NextRequest } from "next/server";
import { requirePage } from "@/lib/auth/session";
import { EXPORT_PERMISSION, exportStatus } from "@/lib/services/finance/accounting-ledger";
import { logged } from "@/lib/fallback";

/** Redirige vers le fichier d'export Pennylane (lien signé, 30 minutes), relu à chaque clic. */
export async function GET(req: NextRequest) {
  const s = await requirePage(EXPORT_PERMISSION);
  const q = req.nextUrl.searchParams;
  const est = q.get("e") ?? "";
  const id = q.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est) || !/^\d+$/.test(id)) return new NextResponse("Introuvable", { status: 404 });
  const st = await exportStatus(s.ctx, est, q.get("k") === "gl" ? "gl" : "fec", id).catch(
    logged("exports/telecharger", null),
  );
  // Lien expiré ou Pennylane muet : retour sur la page de suivi, qui dit où en est l'export (avant : page blanche).
  if (!st?.url)
    return new NextResponse(null, {
      status: 303,
      headers: {
        Location: `/finance/comptable/exports?${new URLSearchParams({ e: est, k: q.get("k") === "gl" ? "gl" : "fec", id })}`,
      },
    });
  return NextResponse.redirect(st.url, 303);
}
