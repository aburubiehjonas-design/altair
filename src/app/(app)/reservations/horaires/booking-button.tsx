import { BOOKING_TARGETS, PARTNER_TARGETS, targetLabel } from "@/lib/reservations/channels";
import { sourceLabel } from "@/lib/reservations/rules";
import type { getBookingChannels } from "@/lib/services/reservations/booking-channels";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, Input, Label, Select } from "@/components/ui/primitives";
import { bookingChannelsAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

type Data = Awaited<ReturnType<typeof getBookingChannels>>;
const URL_FIELD = { thefork: "theforkUrl", opentable: "opentableUrl", zenchef: "zenchefUrl" } as const;

/** Carte « Bouton Réserver » : un lien ALTAIR par emplacement, redirigé vers le canal choisi. */
export function BookingButtonCard({
  data,
  establishmentId,
  origin,
  canEdit,
}: {
  data: Data;
  establishmentId: string;
  origin: string;
  canEdit: boolean;
}) {
  const link = (p: string) => (data.token ? `${origin}/reserver/${data.token}/bouton/${p}` : null);
  const clicksOf = (p: string) => data.clicks.filter((c) => c.placement === p).reduce((a, c) => a + c.clicks, 0);
  return (
    <Card data-booking-button>
      <p className="mb-3 text-sm text-muted">
        Collez une seule fois le lien ALTAIR de chaque emplacement derrière le bouton « Réserver » d&apos;Instagram, de
        Google ou de votre site. Vous choisissez ensuite ici, et changez quand vous voulez, où il mène : votre page
        ALTAIR, TheFork, OpenTable ou Zenchef. Les réservations faites sur la page ALTAIR arrivent toutes seules dans
        l&apos;agenda, marquées Instagram ou Google. Celles prises sur TheFork, OpenTable ou Zenchef restent chez eux :
        leur accès partenaire n&apos;est pas encore vérifié (voir ALTAIR Connect).
      </p>
      {!data.token && (
        <div className="mb-3">
          <Alert
            tone="warning"
            title="Ouvrez d'abord la réservation en ligne ci-dessus une fois : elle crée l'adresse des liens (vous pourrez ensuite la refermer et n'utiliser que TheFork, OpenTable ou Zenchef)."
          />
        </div>
      )}
      <ul className="mb-4 space-y-3">
        {data.placements.map((p) => (
          <li
            key={p.code}
            className="rounded-xl border border-border bg-surface-2/60 p-4 text-sm"
            data-placement={p.code}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{p.label}</strong>
              {p.resolved ? (
                <Badge tone={p.resolved.fallback ? "warning" : "success"}>
                  Mène vers : {targetLabel(p.resolved.target)}
                  {p.resolved.fallback ? " (canal choisi indisponible)" : ""}
                </Badge>
              ) : (
                <Badge tone="danger">Aucun canal disponible</Badge>
              )}
            </div>
            {link(p.code) && (
              <input
                readOnly
                value={link(p.code)!}
                aria-label={`Lien à coller (${p.label})`}
                data-button-link={p.code}
                className="mt-2 h-8 w-full rounded-btn border border-border px-3 font-mono text-xs text-fg"
              />
            )}
            <p className="mt-1 text-xs text-muted">
              {p.howTo} · {pluriel(clicksOf(p.code), "clic")} en 30 jours
            </p>
          </li>
        ))}
      </ul>
      <p className="mb-2 text-sm font-medium">Liens suivis en plus</p>
      <ul className="mb-4 space-y-2" data-extra-placements>
        {data.extraPlacements.map((p) => (
          <li key={p.code} className="rounded-xl border border-border p-3 text-sm" data-placement={p.code}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{p.label}</strong>
              {p.resolved ? (
                <Badge tone="neutral">Mène vers : {targetLabel(p.resolved.target)}</Badge>
              ) : (
                <Badge tone="danger">Aucun canal disponible</Badge>
              )}
            </div>
            {link(p.code) && (
              <input
                readOnly
                value={link(p.code)!}
                aria-label={`Lien à coller (${p.label})`}
                data-button-link={p.code}
                className="mt-2 h-8 w-full rounded-btn border border-border px-3 font-mono text-xs text-fg"
              />
            )}
            <p className="mt-1 text-xs text-muted">
              {p.howTo} · {pluriel(clicksOf(p.code), "clic")} en 30 jours
            </p>
          </li>
        ))}
      </ul>
      <p className="mb-4 text-xs" data-booking-sources>
        Réservations reçues depuis le {data.since.split("-").reverse().join("/")} :{" "}
        {["google", "reseaux", "site", "email", "thefork", "opentable"]
          .map((k) => `${sourceLabel(k)} ${data.reservationsBySource[k] ?? 0}`)
          .join(" · ")}
      </p>
      {canEdit && (
        <ActionForm action={bookingChannelsAction} hidden={{ establishmentId }} submit="Enregistrer les boutons">
          <div className="grid gap-3 sm:grid-cols-3">
            {data.placements.map((p) => (
              <div key={p.code}>
                <Label htmlFor={`bb-${p.code}`}>{p.label}</Label>
                <Select id={`bb-${p.code}`} name={p.code} defaultValue={p.chosen}>
                  {BOOKING_TARGETS.map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.label}
                    </option>
                  ))}
                </Select>
              </div>
            ))}
          </div>
          {PARTNER_TARGETS.map((t) => {
            const def = BOOKING_TARGETS.find((x) => x.code === t)!;
            return (
              <div key={t}>
                <Label htmlFor={`bb-url-${t}`}>Page de votre restaurant sur {def.label}</Label>
                <Input
                  id={`bb-url-${t}`}
                  name={URL_FIELD[t]}
                  type="url"
                  maxLength={500}
                  defaultValue={data.choice.urls[t] ?? ""}
                  placeholder={def.example ?? ""}
                />
              </div>
            );
          })}
        </ActionForm>
      )}
    </Card>
  );
}
