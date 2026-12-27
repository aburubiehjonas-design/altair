"use client";
import { ChoixHeure, Coordonnees, DateEtCouverts, Refus, ReservationFaite } from "./booking-parties";
import { useReservation, type InfoReservation } from "./booking-etat";

export function PublicBooking({
  token,
  info,
  via = null,
}: {
  token: string;
  info: InfoReservation;
  via?: string | null;
}) {
  const r = useReservation(token, info);
  const { day, covers, time } = r;
  if (r.state.status === "done") return <ReservationFaite r={r} />;
  return (
    <form action={r.action} onSubmit={r.actionSubmit} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {via && <input type="hidden" name="via" value={via} />}
      <input type="hidden" name="day" value={day} />
      <input type="hidden" name="covers" value={covers} />
      <input type="hidden" name="time" value={time} />
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Site web
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <DateEtCouverts r={r} info={info} />
      <ChoixHeure r={r} />
      {!time && !r.loading && <Refus state={r.state} />}
      {r.opened && <Coordonnees r={r} info={info} />}
      {info.whatsapp && (
        <a
          href={`https://wa.me/${info.whatsapp}`}
          target="_blank"
          rel="noreferrer"
          className="block text-center text-sm text-accent underline"
          data-whatsapp-chat
        >
          Une question ? Écrire sur WhatsApp
        </a>
      )}
    </form>
  );
}
