import { NextResponse, type NextRequest } from "next/server";
import { requirePage } from "@/lib/auth/session";
import { readStudioJob } from "@/lib/services/marketing/altair-pdf";

/** Où en est un traitement long d'AltairPDF : étape en cours, résultat, ou travail perdu. Propriétaire seulement. */
export async function GET(req: NextRequest) {
  const s = await requirePage("marketing.view");
  const job = await readStudioJob(s.ctx, req.nextUrl.searchParams.get("id") ?? "");
  return NextResponse.json(job, { headers: { "Cache-Control": "private, no-store" } });
}
