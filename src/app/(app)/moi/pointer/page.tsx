import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { ClockError, myPhoneClock, qrPunchInfo } from "@/lib/services/team/clock";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL, CLOCK_STATE_LABEL } from "@/lib/team/clock";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { QrPunch } from "./punch";
import { PhonePunch } from "./phone";

export const metadata: Metadata = { title: "Pointer" };
export const dynamic = "force-dynamic";

/**
 * Pointage du salarié depuis son téléphone : directement (si l'établissement l'a activé, avec ou sans zone GPS),
 * ou après avoir scanné le QR code de la borne (lien ?b=…&t=…).
 */
export default async function PunchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const est = typeof sp.b === "string" ? sp.b : "",
    token = typeof sp.t === "string" ? sp.t : "";
  if (est || token) {
    let info: Awaited<ReturnType<typeof qrPunchInfo>> | null = null,
      error: string | null = null;
    try {
      info = await qrPunchInfo(s.ctx, est, token);
    } catch (e) {
      if (!(e instanceof ClockError)) console.error("[pointer]", e);
      error = e instanceof ClockError ? e.message : "Erreur technique : pointez sur la borne.";
    }
    return (
      <>
        <PageHeader
          eyebrow="Mon espace"
          title="Pointer"
          description="Scannez le QR code affiché sur la borne de l'établissement avec l'appareil photo de votre téléphone."
        />
        <div className="max-w-md">
          {error || !info ? (
            <Alert tone="warning" title={error ?? "QR code inconnu."}>
              Le code change toutes les 30 secondes : scannez-le à nouveau devant la borne, ou pointez sur la borne.{" "}
              <Link href="/moi" className="text-accent underline">
                Mon planning
              </Link>
            </Alert>
          ) : (
            <Card data-qr-punch>
              <p className="text-lg font-semibold">Bonjour {info.firstName}</p>
              <p className="text-sm text-muted">
                {info.establishmentName} · {CLOCK_STATE_LABEL[info.state]}
                {info.since ? ` depuis ${info.since.replace(":", " h ")}` : ""}
              </p>
              <QrPunch establishmentId={est} token={token} next={info.next} />
              <p className="mt-4 text-xs text-muted">
                L&apos;heure enregistrée est celle du serveur ALTAIR, pas celle du téléphone.
              </p>
            </Card>
          )}
        </div>
      </>
    );
  }

  const spots = await myPhoneClock(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="Pointer"
        description="Votre arrivée, vos pauses et votre départ, depuis votre téléphone. L'heure enregistrée est celle du serveur ALTAIR."
      />
      <div className="max-w-md space-y-4 has-[>.border-dashed]:max-w-none">
        {!spots.length && (
          <EmptyState title="Votre compte n'est relié à aucune fiche salarié">
            Votre responsable ouvre cet accès depuis votre fiche (Équipe › fiche › Accès salarié).
          </EmptyState>
        )}
        {spots.map((p) => (
          <Card key={p.establishmentId} data-phone-spot>
            <p className="text-lg font-semibold">{p.establishmentName}</p>
            <p className="text-sm text-muted">
              {CLOCK_STATE_LABEL[p.state]}
              {p.since ? ` depuis ${p.since.replace(":", " h ")}` : ""}
            </p>
            {p.phoneEnabled ? (
              <PhonePunch establishmentId={p.establishmentId} next={p.next} zoneRadius={p.zone?.radiusM ?? null} />
            ) : (
              <p className="mt-3 text-sm text-muted">
                Le pointage depuis le téléphone n&apos;est pas activé ici : pointez sur la borne de l&apos;établissement
                {p.qrEnabled ? ", ou scannez le QR code qu'elle affiche" : ""}.
              </p>
            )}
            {p.today.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <p className="mb-1 text-xs font-medium text-muted">Aujourd&apos;hui</p>
                <ul className="space-y-0.5 text-sm">
                  {p.today.map((x, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span>{CLOCK_KIND_LABEL[x.kind]}</span>
                      <span className="text-muted">
                        <span className="font-mono">{x.time}</span> · {CLOCK_SOURCE_LABEL[x.source] ?? x.source}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </Card>
        ))}
      </div>
    </>
  );
}
