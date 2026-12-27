"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { bookAction, nextDayAction, timesAction, type BookState } from "./actions";
import { Button, Input, Label, Select } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { estCoupureReseau, sansCoupure } from "@/lib/web/coupure-reseau";
import { premierDuMois } from "@/lib/format/premier-du-mois";

type Info = {
  restaurant: string;
  maxCovers: number;
  firstDay: string;
  lastDay: string;
  autoConfirm: boolean;
  whatsapp?: string | null;
  mails: boolean;
};
const frDay = (d: string) =>
  premierDuMois(
    new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }),
  );

export function PublicBooking({ token, info, via = null }: { token: string; info: Info; via?: string | null }) {
  /** Case « nouvelles par e-mail » cochée sans adresse : dit avant l'envoi, la réservation n'est jamais bloquée (C04-184). */
  const [hasMail, setHasMail] = useState(false);
  const [wantsMail, setWantsMail] = useState(false);
  const [day, setDay] = useState(info.firstDay);
  const [covers, setCovers] = useState(Math.min(2, info.maxCovers));
  const [times, setTimes] = useState<{ time: string; service: string }[] | null>(null);
  const [time, setTime] = useState("");
  const [loading, start] = useTransition();
  const [offline, setOffline] = useState<false | "coupure" | "panne">(false);
  const [attempt, setAttempt] = useState(0);
  /** Coordonnées affichées dès la première heure choisie, puis gardées : changer de date ne les efface plus. */
  const [opened, setOpened] = useState(false);
  const [searching, search] = useTransition();
  const [noNext, setNoNext] = useState<string | null>(null);
  const [state, action, pending] = useActionState<BookState, FormData>(sansCoupure(bookAction), {
    status: "idle",
    message: null,
  });
  const actionSubmit = useKeptSubmit(state, action);
  // Autre jour ou autre nombre de couverts : l'heure choisie n'est plus valable.
  if (useChanged(`${day}|${covers}`)) {
    setTime("");
    setNoNext(null);
  }
  useEffect(() => {
    if (state.status === "done") return;
    start(async () => {
      try {
        const free = await timesAction(token, day, covers);
        if (!free) {
          setOffline("panne");
          setTimes([]);
          return;
        }
        setTimes(free);
        setTime((t) => (free.some((x) => x.time === t) ? t : ""));
        setOffline(false);
      } catch (e) {
        // Coupure de réseau : on le dit au lieu d'une page d'erreur ; le choix du jour et des couverts reste.
        if (!estCoupureReseau(e)) throw e;
        setOffline("coupure");
        setTimes([]);
      }
    });
    // Refus (heure prise entre-temps) : les heures sont relues, celles qui ne sont plus libres disparaissent.
  }, [token, day, covers, state, attempt]);
  if (state.status === "done")
    return (
      <div role="status" className="space-y-2 text-sm" data-booking-done>
        <p className="text-base font-semibold">{state.confirmed ? "Réservation confirmée" : "Demande envoyée"}</p>
        <p>
          {covers} personne{covers > 1 ? "s" : ""}, {frDay(day)} à {time.replace(":", " h ")}.
        </p>
        <p className="text-muted">
          {state.confirmed
            ? state.emailed
              ? "À bientôt ! Une confirmation vous est envoyée par e-mail."
              : "À bientôt ! Aucun e-mail ne vous est envoyé : gardez le lien ci-dessous."
            : `Le restaurant vous confirme votre table très vite, par téléphone${state.emailed ? " ou par e-mail" : ""}. Le lien ci-dessous montre aussi sa réponse.`}
        </p>
        {state.manage && (
          <p>
            <a href={state.manage} className="inline-flex min-h-11 items-center text-accent underline" data-manage-link>
              Voir ou annuler ma réservation
            </a>
          </p>
        )}
      </div>
    );
  const refused = state.status === "error" && (
    <p role="alert" className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger">
      {state.message}
    </p>
  );
  const services = [...new Set((times ?? []).map((t) => t.service))];
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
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
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        <div>
          <Label htmlFor="bk-day" required>
            Date
          </Label>
          <Input
            id="bk-day"
            type="date"
            min={info.firstDay}
            max={info.lastDay}
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor="bk-covers" required>
            Personnes
          </Label>
          <Select id="bk-covers" value={covers} onChange={(e) => setCovers(Number(e.target.value))}>
            {Array.from({ length: info.maxCovers }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-meta font-medium text-fg">Heure</legend>
        {loading || times === null ? (
          <p className="text-sm text-muted">Recherche des disponibilités…</p>
        ) : offline ? (
          <div role="alert" className="space-y-2 text-sm" data-offline={offline}>
            <p className="text-danger">
              {offline === "coupure"
                ? "Pas de connexion : impossible de lire les disponibilités. Vérifiez le réseau, puis réessayez."
                : "Les disponibilités ne s'affichent pas pour le moment. Réessayez, ou appelez le restaurant."}
            </p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-3 font-semibold text-fg shadow-xs hover:border-accent"
            >
              Réessayer
            </button>
          </div>
        ) : !times.length ? (
          <div className="space-y-2 text-sm text-muted" data-no-times>
            <p>
              Aucune disponibilité ce jour-là pour {covers} personne{covers > 1 ? "s" : ""}. Essayez une autre date ou
              appelez le restaurant.
            </p>
            {noNext ? (
              <p role="status">{noNext}</p>
            ) : (
              <button
                type="button"
                disabled={searching}
                onClick={() =>
                  search(async () => {
                    try {
                      const next = await nextDayAction(token, day, covers);
                      if (next.day) setDay(next.day);
                      else setNoNext(next.refus ?? "Rien de libre dans le mois qui suit : appelez le restaurant.");
                    } catch (e) {
                      if (!estCoupureReseau(e)) throw e;
                      setOffline("coupure");
                    }
                  })
                }
                className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-3 font-semibold text-fg shadow-xs hover:border-accent disabled:opacity-50"
                data-next-day
              >
                {searching ? "Recherche…" : "Prochaine date libre"}
              </button>
            )}
          </div>
        ) : (
          services.map((sv) => (
            <div key={sv} className="mb-2">
              <p className="mb-1 text-xs text-muted">{sv}</p>
              <div className="flex flex-wrap gap-2">
                {times
                  .filter((t) => t.service === sv)
                  .map((t) => (
                    <button
                      key={t.time}
                      type="button"
                      onClick={() => {
                        setTime(t.time);
                        setOpened(true);
                      }}
                      aria-pressed={time === t.time}
                      data-time={t.time}
                      className={`num h-11 min-w-16 rounded-btn border px-3 text-sm font-semibold ${time === t.time ? "border-accent bg-accent text-white shadow-accent" : "border-border bg-surface shadow-xs hover:border-accent"}`}
                    >
                      {t.time.replace(":", " h ")}
                    </button>
                  ))}
              </div>
            </div>
          ))
        )}
      </fieldset>
      {!time && !loading && refused}
      {opened && (
        <div className={time ? "space-y-3 border-t border-border pt-4" : "hidden"} data-contact>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="bk-name" required>
                Nom
              </Label>
              <Input id="bk-name" name="name" required autoComplete="family-name" />
            </div>
            <div>
              <Label htmlFor="bk-first">Prénom</Label>
              <Input id="bk-first" name="firstName" autoComplete="given-name" />
            </div>
          </div>
          <div>
            <Label htmlFor="bk-phone" required>
              Téléphone
            </Label>
            <Input id="bk-phone" name="phone" type="tel" required autoComplete="tel" />
          </div>
          <div>
            <Label htmlFor="bk-email">{info.mails ? "E-mail (pour recevoir la confirmation)" : "E-mail"}</Label>
            <Input
              id="bk-email"
              name="email"
              type="email"
              autoComplete="email"
              onChange={(e) => setHasMail(e.target.value.trim() !== "")}
            />
          </div>
          <div>
            <Label htmlFor="bk-req">Une demande particulière ?</Label>
            <Input id="bk-req" name="request" maxLength={300} placeholder="Anniversaire, chaise haute, allergie…" />
          </div>
          <fieldset className="space-y-1" data-consents>
            <legend className="mb-1 text-meta font-medium text-fg">
              Les nouvelles du restaurant (soirées, menus, événements)
            </legend>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="consentEmail"
                value="1"
                className="h-5 w-5 shrink-0"
                onChange={(e) => setWantsMail(e.target.checked)}
              />
              Par e-mail
            </label>
            {wantsMail && !hasMail && (
              <p role="status" className="text-xs font-semibold text-fg" data-mail-missing>
                Indiquez votre e-mail plus haut pour recevoir les nouvelles.
              </p>
            )}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" name="consentWhatsapp" value="1" className="h-5 w-5 shrink-0" />
              Par WhatsApp
            </label>
            <label className="flex min-h-11 items-start gap-2 py-1 text-sm" data-consent-tracking>
              <input type="checkbox" name="consentEmailTracking" value="1" className="mt-0.5 h-5 w-5 shrink-0" />
              <span>
                J&apos;accepte que le restaurant mesure si j&apos;ouvre ses e-mails et clique sur leurs liens
                <span className="block text-xs text-muted">Facultatif, sans effet sur la réception des e-mails.</span>
              </span>
            </label>
          </fieldset>
          <p className="text-xs text-muted">
            Vos coordonnées servent à gérer cette réservation avec {info.restaurant}. Les nouvelles ne vous sont
            envoyées que si vous cochez une case ; vous pouvez arrêter à tout moment (lien dans chaque e-mail, ou en le
            demandant au restaurant). Vos droits et la durée de conservation :{" "}
            <a href="/confidentialite#clients" className="underline" target="_blank" rel="noopener">
              confidentialité
            </a>
            .
          </p>
          {refused}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending
              ? "Envoi…"
              : info.autoConfirm
                ? `Réserver pour ${covers} à ${time.replace(":", " h ")}`
                : `Demander une table pour ${covers} à ${time.replace(":", " h ")}`}
          </Button>
        </div>
      )}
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
