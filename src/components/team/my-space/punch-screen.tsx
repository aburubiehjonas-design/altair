import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ClockError } from "@/lib/services/team/clock-commun";
import { myPhoneClock } from "@/lib/services/team/clock-telephone";
import { qrOtherCompany, qrPunchInfo } from "@/lib/services/team/clock-qr";
import { COMPANY_PARAM, companyKey, companySwitchUrl } from "@/lib/notify/company-link";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL, CLOCK_STATE_LABEL } from "@/lib/team/clock";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { NotFromCopy } from "@/components/team/my-space/not-from-copy";
import { QrPunch } from "@/app/(app)/moi/pointer/punch";
import { PhonePunch } from "@/app/(app)/moi/pointer/phone";

/** Service commencé depuis une heure sans arrivée (tour 133) : l'heure pointée maintenant ferait perdre le début. */
const ForgottenInNotice = ({ start }: { start: string }) => (
  <p className="mt-2 text-sm" data-forgotten-in>
    Votre service commençait à {start.replace(":", " h ")}. Vous avez travaillé sans pointer votre arrivée ? Dites
    l&apos;heure à votre responsable.
  </p>
);

/** Longue pause encore ouverte (tour 131) : sans fin de pause, tout le reste du service serait compté en pause. */
const LongBreakNotice = () => (
  <p className="mt-2 text-sm" data-long-break>
    Vous avez déjà repris le travail ? Dites l&apos;heure à votre responsable, sinon ce temps compte en pause.
  </p>
);

/** Service fini sans départ pointé (tour 177) : toucher « Départ » maintenant compterait des heures jamais faites. */
const OverdueNotice = ({ end, restart }: { end: string; restart: string | null }) => (
  <p className="mt-2 text-sm" data-overdue-out>
    Votre service finissait à {end.replace(":", "\u00a0h\u00a0")} et votre départ n&apos;est pas pointé.{" "}
    {restart
      ? `Vous commencez celui de ${restart.replace(":", "\u00a0h\u00a0")} ? Touchez « Arrivée », puis dites`
      : "Vous étiez déjà parti ? Ne touchez pas « Départ » : dites"}{" "}
    votre heure de départ dans{" "}
    <Link href="/mon-planning/heures" className="text-accent underline">
      Mes heures
    </Link>
    .
  </p>
);

/** Arrivée d'hier sans départ : quoi toucher selon que le service est fini ou non. */
const EveNotice = () => (
  <p className="mt-3 text-sm" data-eve>
    Votre départ d&apos;hier n&apos;est pas pointé. Vous commencez un nouveau service ? Touchez « Arrivée », puis dites
    votre heure d&apos;hier dans{" "}
    <Link href="/mon-planning/heures" className="text-accent underline">
      Mes heures
    </Link>
    .
  </p>
);

/**
 * Pointage du salarié depuis son téléphone : directement (si l'établissement l'a activé, avec ou sans zone GPS),
 * ou après avoir scanné le QR code de la borne (lien ?b=…&t=…).
 */
export async function PunchScreen({
  sp,
  homeHref,
}: {
  sp: Record<string, string | string[] | undefined>;
  homeHref: string;
}) {
  const s = await requirePage("self.view");
  const est = typeof sp.b === "string" ? sp.b : "",
    token = typeof sp.t === "string" ? sp.t : "";
  if (est || token) {
    // Borne de son autre société : elle s'ouvre, comme avec une alerte, au lieu d'un refus.
    const other =
      s.assistance || s.tablet
        ? null
        : await qrOtherCompany({ id: s.user.id, organizationId: s.ctx.organizationId }, est, token);
    if (other) {
      // Par la route des alertes : la page est relue en entier, le nom de la société affichée aussi.
      const q = new URLSearchParams({ b: est, t: token, [COMPANY_PARAM]: `${other}.${companyKey(other)}` });
      redirect(companySwitchUrl(`${homeHref}/pointer`, q)!);
    }
    let info: Awaited<ReturnType<typeof qrPunchInfo>> | null = null,
      error: string | null = null;
    try {
      info = await qrPunchInfo(s.ctx, est, token);
    } catch (e) {
      if (!(e instanceof ClockError)) console.error("[pointer]", e);
      error =
        e instanceof ClockError
          ? e.message
          : "ALTAIR a eu un problème : pointez sur la borne. Réessayez dans un instant.";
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
              <Link href={homeHref} className="text-accent underline">
                Mon planning
              </Link>
            </Alert>
          ) : (
            <Card data-qr-punch>
              <p className="text-lg font-semibold">Bonjour {info.firstName}</p>
              <p className="text-sm text-muted">{info.establishmentName}</p>
              {info.eve && <EveNotice />}
              {info.overdue && <OverdueNotice {...info.overdue} />}
              {info.longBreak && !info.eve && !info.overdue && <LongBreakNotice />}
              <QrPunch
                userId={s.user.id}
                establishmentId={est}
                token={token}
                next={info.next}
                state={`${CLOCK_STATE_LABEL[info.state]}${info.since ? ` depuis ${info.eve ? "hier, " : ""}${info.since.replace(":", " h ")}` : ""}`}
              />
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
  const preparedAt = new Date().toISOString();
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="Pointer"
        description="Arrivée, pauses et départ. L'heure enregistrée est celle d'ALTAIR, pas du téléphone."
      />
      <div className="max-w-md space-y-4 has-[>.border-dashed]:max-w-none">
        {!spots.length && (
          <EmptyState title="ALTAIR ne trouve pas votre fiche salarié">
            Votre responsable ouvre cet accès depuis votre fiche (Équipe › fiche › Accès salarié).
          </EmptyState>
        )}
        {spots.map((p) => (
          <Card key={p.establishmentId} data-phone-spot>
            <p className="text-lg font-semibold">
              {p.establishmentName}
              {p.loan && <span className="ml-2 text-xs font-medium text-muted">renfort aujourd&apos;hui</span>}
            </p>
            <NotFromCopy preparedAt={preparedAt}>
              <p className="text-sm text-muted">
                {CLOCK_STATE_LABEL[p.state]}
                {p.since ? ` depuis ${p.eve ? "hier, " : ""}${p.since.replace(":", " h ")}` : ""}
              </p>
              {p.phoneEnabled && p.eve && <EveNotice />}
              {p.phoneEnabled && p.forgottenIn && !p.eve && <ForgottenInNotice start={p.forgottenIn} />}
              {p.phoneEnabled && p.overdue && <OverdueNotice {...p.overdue} />}
              {p.phoneEnabled && p.longBreak && !p.eve && !p.overdue && <LongBreakNotice />}
            </NotFromCopy>
            {p.phoneEnabled ? (
              <PhonePunch
                userId={s.user.id}
                orgId={s.ctx.organizationId}
                establishmentId={p.establishmentId}
                next={p.next}
                zoneRadius={p.zone?.radiusM ?? null}
                preparedAt={preparedAt}
              />
            ) : (
              <p className="mt-3 text-sm text-muted">
                Le pointage depuis le téléphone n&apos;est pas activé ici : pointez sur la borne de l&apos;établissement
                {p.qrEnabled ? ", ou scannez le QR code qu'elle affiche" : ""}.
              </p>
            )}
            <NotFromCopy preparedAt={preparedAt}>
              {p.today.length > 0 && (
                <div className="mt-4 border-t border-border pt-3">
                  <p className="mb-1 text-xs font-medium text-muted">{p.eve ? "Hier" : "Aujourd'hui"}</p>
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
            </NotFromCopy>
          </Card>
        ))}
      </div>
    </>
  );
}
