import { SALES_TEMPLATE_EXAMPLE } from "@/lib/imports/sales-csv";
import { currentSession } from "@/lib/auth/session";

export async function GET() {
  if (!(await currentSession())) return new Response("Non authentifié", { status: 401 });
  return new Response("﻿" + SALES_TEMPLATE_EXAMPLE, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="altair-modele-ventes.csv"' },
  });
}
