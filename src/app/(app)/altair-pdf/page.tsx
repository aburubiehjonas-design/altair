import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { TOOLS, TOOL_CATEGORIES } from "@/lib/pdf-engine/catalog";
import { PDF_MAX_FILE_BYTES, PDF_MAX_FILES } from "@/lib/pdf-engine/limits";
import { FILE_KINDS } from "@/lib/fichiers/rules";
import { loadStudioRecent } from "@/lib/services/marketing/altair-pdf";
import { frDateTime } from "@/lib/format/date-heure";
import { PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { Studio } from "./studio";

export const metadata: Metadata = { title: "AltairPDF" };

/**
 * Marketing › ALTAÏR PDF (v0.664) : studio documentaire. Tout se fait sur le serveur ALTAIR (aucun service extérieur,
 * aucune clé payante) ; chaque fichier produit est contrôlé avant d'être proposé ; rien n'est gardé au-delà de 30 minutes,
 * sauf ce que l'utilisateur range lui-même dans Mes fichiers.
 */
export default async function AltairPdfPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const [scope, recent] = await Promise.all([loadScope(s.ctx, sp, { allowAll: false }), loadStudioRecent(s.ctx)]);
  const tool = typeof sp.outil === "string" && TOOLS.some((t) => t.id === sp.outil) ? sp.outil : null;
  return (
    <>
      <PageHeader eyebrow="Marketing · AltairPDF" title="AltairPDF" />
      <Studio
        tools={TOOLS}
        categories={TOOL_CATEGORIES}
        initialTool={tool}
        recent={recent.files}
        history={recent.history.map((h) => ({ ...h, at: frDateTime(h.at) }))}
        maxFileBytes={PDF_MAX_FILE_BYTES}
        maxFiles={PDF_MAX_FILES}
        canSave={hasPermission(s.ctx, "marketing.manage")}
        establishments={scope.establishments.map((e) => ({ id: e.id, name: e.name }))}
        defaultEstablishment={scope.selection ?? scope.establishments[0]?.id ?? null}
        kinds={FILE_KINDS.map((k) => ({ code: k.code, label: k.label }))}
      />
    </>
  );
}
