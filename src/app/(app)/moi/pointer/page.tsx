import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { ClockError, qrPunchInfo } from "@/lib/services/clock";
import { CLOCK_STATE_LABEL } from "@/lib/team/clock";
import { Alert, Card, PageHeader } from "@/components/ui/primitives";
import { QrPunch } from "./punch";

export const metadata: Metadata = { title: "Pointer" };
export const dynamic = "force-dynamic";

/** Page ouverte en scannant le QR code de la borne avec son téléphone. */
export default async function QrPunchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const est = typeof sp.b === "string" ? sp.b : "", token = typeof sp.t === "string" ? sp.t : "";
  let info: Awaited<ReturnType<typeof qrPunchInfo>> | null = null, error: string | null = null;
  try { info = await qrPunchInfo(s.ctx, est, token); } catch (e) {
    if (!(e instanceof ClockError)) console.error("[pointer]", e);
    error = e instanceof ClockError ? e.message : "Erreur technique : pointez sur la borne.";
  }
  return (
    <>
      <PageHeader eyebrow="Mon espace" title="Pointer" description="Scannez le QR code affiché sur la borne de l'établissement avec l'appareil photo de votre téléphone." />
      <div className="max-w-md">
        {error || !info ? (
          <Alert tone="warning" title={error ?? "QR code inconnu."}>Le code change toutes les 30 secondes : scannez-le à nouveau devant la borne, ou pointez avec votre code PIN. <Link href="/moi" className="text-accent underline">Mon planning</Link></Alert>
        ) : (
          <Card data-qr-punch>
            <p className="text-lg font-semibold">Bonjour {info.firstName}</p>
            <p className="text-sm text-muted">{info.establishmentName} · {CLOCK_STATE_LABEL[info.state]}{info.since ? ` depuis ${info.since.replace(":", " h ")}` : ""}</p>
            <QrPunch establishmentId={est} token={token} next={info.next} />
            <p className="mt-4 text-[11px] text-muted">L&apos;heure enregistrée est celle du serveur ALTAIR, pas celle du téléphone.</p>
          </Card>
        )}
      </div>
    </>
  );
}
