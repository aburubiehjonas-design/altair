import type { Metadata } from "next";
import QRCode from "qrcode";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getSettings } from "@/lib/services/reputation";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { settingsAction } from "../actions";

export const metadata: Metadata = { title: "Lien et QR code d'avis" };

export default async function ReviewLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("reviews.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const cfg = await getSettings(s.ctx, est.id);
  const manage = hasPermission(s.ctx, "reviews.manage");
  const qr = cfg.reviewUrl ? await QRCode.toString(cfg.reviewUrl, { type: "svg", margin: 1 }) : null;
  return (
    <>
      <PageHeader eyebrow={`Marketing · Google · ${est.name}`} title="Lien et QR code d'avis" description="Collez le lien « Demander des avis » de votre fiche Google (ou d'une autre plateforme) : ALTAIR en fait un QR code à imprimer pour la salle, l'addition ou le comptoir." />
      <div className="grid gap-6 lg:grid-cols-2">
        {manage && (
          <Card>
            <CardTitle>Réglages</CardTitle>
            <ActionForm action={settingsAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" buttonClass="inline-flex h-11 items-center rounded-[10px] bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white disabled:opacity-50 lg:h-10">
              <div><Label htmlFor="rs-url">Lien pour laisser un avis</Label><Input id="rs-url" name="reviewUrl" type="url" defaultValue={cfg.reviewUrl ?? ""} placeholder="https://g.page/r/…/review" />
                <p className="mt-1 text-xs text-muted">Dans Google : votre fiche d&apos;établissement, « Demander des avis », puis copier le lien.</p></div>
              <div><Label htmlFor="rs-sig">Signature des réponses</Label><Input id="rs-sig" name="signature" defaultValue={cfg.signature ?? ""} placeholder={`L'équipe de ${est.name}`} /></div>
            </ActionForm>
          </Card>
        )}
        <Card>
          <CardTitle>QR code</CardTitle>
          {qr ? (
            <div className="space-y-3">
              <div className="mx-auto w-56 rounded-xl bg-white p-3" aria-label="QR code vers la page d'avis" role="img" dangerouslySetInnerHTML={{ __html: qr }} />
              <p className="break-all text-center text-xs text-muted">{cfg.reviewUrl}</p>
              <p className="text-center text-sm">Votre avis compte ! Scannez pour nous laisser un mot.</p>
            </div>
          ) : <p className="text-sm text-muted">Renseignez le lien pour obtenir le QR code.</p>}
        </Card>
      </div>
    </>
  );
}
