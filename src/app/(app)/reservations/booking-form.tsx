"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Minus, Plus, Search } from "lucide-react";
import { RESERVATION_SOURCES, addDays, formatPhone } from "@/lib/reservations/rules";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { availabilityAction, customersAction, saveReservationAction, tablesAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

type Slot = {
  time: string;
  used: number;
  capacity: number | null;
  left: number | null;
  full: boolean;
  tables: "table" | "assembler" | "aucune" | null;
};
type Svc = {
  id: string;
  name: string;
  closed: boolean;
  closedNote: string | null;
  serviceLeft: number | null;
  durationMinutes: number;
  slots: Slot[];
};
type Table = { id: string; label: string; seats: number; room: string; free: boolean };
type Customer = Awaited<ReturnType<typeof customersAction>>[number];
export type BookingInitial = {
  day: string;
  time: string;
  covers: number;
  serviceId: string | null;
  tableIds: string[];
  name: string;
  firstName: string;
  phone: string;
  email: string;
  source: string;
  status: "confirmee" | "en_attente";
  request: string;
  internalNote: string;
};

const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o }).format(new Date(`${iso}T12:00:00Z`));

export function BookingForm({
  establishmentId,
  today,
  mailActive,
  initial,
  reservationId,
  firstSlots,
}: {
  establishmentId: string;
  today: string;
  mailActive: boolean;
  initial: BookingInitial;
  reservationId?: string;
  firstSlots?: Record<string, { firstTime: string; lastTime: string }>;
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const set = <K extends keyof BookingInitial>(k: K, val: BookingInitial[K]) => setV((x) => ({ ...x, [k]: val }));
  // Créneaux et tables chargés pour une date / un nombre de couverts précis : rien n'est montré tant que la réponse ne correspond pas au choix en cours.
  const [loadedServices, setLoadedServices] = useState<{ key: string; list: Svc[] } | null>(null);
  const [loadedTables, setTables] = useState<Table[] | null>(null);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [force, setForce] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [saving, startSave] = useTransition();
  const [matches, setMatches] = useState<Customer[]>([]);
  const days = useMemo(() => Array.from({ length: 62 }, (_, i) => addDays(today, i)), [today]);
  const stripRef = useRef<HTMLDivElement>(null);
  const servicesKey = `${v.day}|${v.covers}`;
  const services = loadedServices?.key === servicesKey ? loadedServices.list : null;
  const svc = services?.find((s) => s.id === v.serviceId) ?? null;
  const tables = v.time && svc ? loadedTables : null;

  // Créneaux du jour choisi (recalculés quand la date ou le nombre de couverts change).
  useEffect(() => {
    let live = true;
    const key = `${v.day}|${v.covers}`;
    void availabilityAction(establishmentId, v.day, v.covers, reservationId).then((r) => {
      if (!live) return;
      if (!r.ok) {
        setMsg({ tone: "danger", text: r.message ?? "Erreur" });
        setLoadedServices({ key, list: [] });
        return;
      }
      setLoadedServices({ key, list: r.services });
      // Garde le service si l'heure y tombe encore, sinon le premier service ouvert.
      setV((x) => {
        const keep = r.services.find((s) => s.id === x.serviceId && s.slots.some((sl) => sl.time === x.time));
        const byTime = r.services.find((s) => s.slots.some((sl) => sl.time === x.time));
        return {
          ...x,
          serviceId: keep?.id ?? byTime?.id ?? r.services.find((s) => !s.closed)?.id ?? r.services[0]?.id ?? null,
        };
      });
    });
    return () => {
      live = false;
    };
  }, [establishmentId, v.day, v.covers, reservationId]);

  // Tables libres sur le créneau choisi.
  useEffect(() => {
    if (!v.time || !svc) return;
    let live = true;
    const bounds = firstSlots?.[svc.id];
    void tablesAction(
      establishmentId,
      v.day,
      v.time,
      svc.durationMinutes,
      v.covers,
      reservationId,
      bounds?.firstTime,
      bounds?.lastTime,
    ).then((r) => {
      if (!live) return;
      if (!r.ok) {
        setTables([]);
        return;
      }
      setTables(r.tables);
      setSuggested(r.suggested);
    });
    return () => {
      live = false;
    };
  }, [establishmentId, v.day, v.time, v.covers, svc, reservationId, firstSlots]);

  useEffect(() => {
    stripRef.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);

  const searchCustomer = (q: string) => {
    if (q.trim().length >= 3) void customersAction(q).then(setMatches);
    else setMatches([]);
  };
  const pick = (c: Customer) => {
    setV((x) => ({
      ...x,
      name: c.lastName,
      firstName: c.firstName ?? "",
      phone: formatPhone(c.phone),
      email: c.email ?? "",
    }));
    setMatches([]);
  };
  const toggleTable = (id: string) =>
    set("tableIds", v.tableIds.includes(id) ? v.tableIds.filter((x) => x !== id) : [...v.tableIds, id]);
  const chosenSeats = (tables ?? []).filter((t) => v.tableIds.includes(t.id)).reduce((a, t) => a + t.seats, 0);
  const slot = svc?.slots.find((s) => s.time === v.time);
  const needsForce = !!slot && (slot.full || !!svc?.closed);

  const submit = () => {
    setMsg(null);
    if (!v.time) {
      setMsg({ tone: "danger", text: "Choisissez une heure." });
      return;
    }
    startSave(async () => {
      const r = await saveReservationAction(reservationId ?? null, {
        establishmentId,
        day: v.day,
        time: v.time,
        covers: v.covers,
        serviceId: v.serviceId,
        tableIds: v.tableIds,
        name: v.name,
        firstName: v.firstName,
        phone: v.phone,
        email: v.email,
        source: v.source as "telephone",
        status: v.status,
        request: v.request,
        internalNote: v.internalNote,
        force,
        sendEmail,
      });
      if (r.status === "success") {
        setMsg({ tone: "success", text: r.message ?? "Enregistré." });
        router.push(
          reservationId ? `/reservations/${reservationId}` : `/reservations?e=${establishmentId}&d=${v.day}&ok=1`,
        );
        router.refresh();
      } else setMsg({ tone: "danger", text: r.message ?? "Erreur." });
    });
  };

  const card = "rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs";
  const step =
    "grid h-12 w-12 place-items-center rounded-btn border border-border bg-surface shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2 lg:h-10 lg:w-10";
  return (
    <div className="max-w-2xl space-y-4">
      <section className={card} aria-labelledby="b-cov">
        <h2 id="b-cov" className="mb-3 text-body font-semibold text-fg">
          Couverts
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={step}
            aria-label="Un couvert de moins"
            onClick={() => set("covers", Math.max(1, v.covers - 1))}
          >
            <Minus className="h-5 w-5" />
          </button>
          <input
            aria-label="Nombre de couverts"
            inputMode="numeric"
            value={v.covers}
            onChange={(e) => set("covers", Math.max(1, Math.min(500, Number(e.target.value.replace(/\D/g, "")) || 1)))}
            className="num h-12 w-16 rounded-btn border border-border text-center text-lg font-semibold text-fg lg:h-10"
          />
          <button
            type="button"
            className={step}
            aria-label="Un couvert de plus"
            onClick={() => set("covers", Math.min(500, v.covers + 1))}
          >
            <Plus className="h-5 w-5" />
          </button>
          <div className="ml-2 flex flex-wrap gap-1.5">
            {[2, 4, 6, 8].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => set("covers", n)}
                aria-pressed={v.covers === n}
                className={`num h-10 min-w-10 rounded-btn border px-2 text-sm font-semibold ${v.covers === n ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className={card} aria-labelledby="b-date">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="b-date" className="text-body font-semibold text-fg">
            Date
          </h2>
          <input
            type="date"
            aria-label="Autre date"
            value={v.day}
            min={addDays(today, -1)}
            onChange={(e) => e.target.value && set("day", e.target.value)}
            className="h-9 rounded-btn border border-border px-2 text-sm text-fg"
          />
        </div>
        <div
          ref={stripRef}
          className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
          role="group"
          aria-label="Choisir la date"
        >
          {days.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={v.day === d}
              onClick={() => set("day", d)}
              aria-label={fmtDay(d, { weekday: "long", day: "numeric", month: "long" })}
              className={`flex h-[4.5rem] w-14 shrink-0 flex-col items-center justify-center rounded-xl border text-center touch-manipulation ${v.day === d ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
            >
              <span className="text-xs font-medium uppercase text-muted">
                {d === today ? "Auj." : fmtDay(d, { weekday: "short" }).replace(".", "")}
              </span>
              <span className="num text-lg font-bold leading-tight">{fmtDay(d, { day: "numeric" })}</span>
              <span className="text-xs text-muted">{fmtDay(d, { month: "short" }).replace(".", "")}</span>
            </button>
          ))}
        </div>
      </section>

      <section className={card} aria-labelledby="b-time">
        <h2 id="b-time" className="mb-3 text-body font-semibold text-fg">
          Service et heure
        </h2>
        {services === null ? (
          <p className="text-sm text-muted">Chargement des créneaux…</p>
        ) : !services.length ? (
          <Alert tone="warning" title="Aucun service ouvert ce jour-là.">
            Réglez vos services dans « Horaires et capacité », ou saisissez une heure ci-dessous et cochez « Accepter
            quand même ».
          </Alert>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap gap-2">
              {services.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={v.serviceId === s.id}
                  onClick={() =>
                    setV((x) => ({
                      ...x,
                      serviceId: s.id,
                      time: s.slots.some((sl) => sl.time === x.time) ? x.time : "",
                    }))
                  }
                  className={`min-h-11 rounded-btn border px-3 text-sm font-semibold ${v.serviceId === s.id ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"} ${s.closed ? "line-through opacity-60" : ""}`}
                >
                  {s.name}
                  {s.serviceLeft !== null && !s.closed ? (
                    <span className="ml-1.5 text-xs font-normal text-muted">{Math.max(0, s.serviceLeft)} pl.</span>
                  ) : null}
                </button>
              ))}
            </div>
            {svc?.closed && (
              <Alert
                tone="warning"
                title={`Service fermé ce jour-là${svc.closedNote ? ` : ${svc.closedNote}` : ""}.`}
              />
            )}
            {svc && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Heure d'arrivée">
                {svc.slots.map((sl) => (
                  <button
                    key={sl.time}
                    type="button"
                    aria-pressed={v.time === sl.time}
                    onClick={() => set("time", sl.time)}
                    className={`flex min-h-14 flex-col items-center justify-center rounded-xl border touch-manipulation ${v.time === sl.time ? "border-accent bg-accent-soft" : sl.full ? "border-border bg-surface-2 text-muted" : "border-border bg-surface hover:border-accent"}`}
                  >
                    <span className="font-semibold num">{sl.time}</span>
                    <span className={`text-xs ${sl.full ? "text-danger" : "text-success"}`}>
                      {sl.left === null
                        ? `${sl.used} réservé${sl.used > 1 ? "s" : ""}`
                        : sl.full
                          ? "Complet"
                          : `${sl.left} pl.`}
                    </span>
                    {!sl.full && sl.tables === "aucune" && (
                      <span className="text-xs text-danger" data-slot-tables="aucune">
                        Aucune table libre
                      </span>
                    )}
                    {!sl.full && sl.tables === "assembler" && (
                      <span className="text-xs text-warning" data-slot-tables="assembler">
                        Tables à rapprocher
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <div className="mt-3 flex items-center gap-2 text-xs text-muted">
          <label htmlFor="b-other">Autre heure</label>
          <input
            id="b-other"
            type="time"
            value={v.time}
            onChange={(e) => set("time", e.target.value)}
            className="h-9 rounded-btn border border-border px-2 text-sm text-fg"
          />
        </div>
      </section>

      <section className={card} aria-labelledby="b-tab">
        <h2 id="b-tab" className="mb-3 text-body font-semibold text-fg">
          Table <span className="font-normal text-muted">(facultatif)</span>
        </h2>
        {!v.time ? (
          <p className="text-sm text-muted">Choisissez d&apos;abord l&apos;heure.</p>
        ) : tables === null ? (
          <p className="text-sm text-muted">Recherche des tables libres…</p>
        ) : !tables.length ? (
          <p className="text-sm text-muted">
            Aucune table : dessinez votre salle dans{" "}
            <Link className="text-accent underline" href="/salle">
              Plan de salle
            </Link>
            .
          </p>
        ) : (
          <>
            {suggested &&
              !v.tableIds.length &&
              (() => {
                const s = tables.find((t) => t.id === suggested)!;
                return (
                  <button
                    type="button"
                    onClick={() => set("tableIds", [s.id])}
                    className="mb-3 w-full rounded-xl border border-accent/60 bg-accent-soft px-3 py-2 text-left text-sm"
                  >
                    Proposée : <b>table {s.label}</b> ({s.seats} pl., {s.room}) — toucher pour l&apos;attribuer
                  </button>
                );
              })()}
            <div className="flex flex-wrap gap-2" role="group" aria-label="Tables">
              {tables.map((t) => {
                const on = v.tableIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    disabled={!t.free && !on}
                    onClick={() => toggleTable(t.id)}
                    title={t.free ? `${t.seats} places · ${t.room}` : "Déjà réservée sur ce créneau"}
                    className={`min-h-11 min-w-14 rounded-btn border px-2 text-sm touch-manipulation ${on ? "border-accent bg-accent text-white shadow-accent" : t.free ? "border-border bg-surface hover:border-accent" : "border-border bg-surface-3 text-muted line-through"}`}
                  >
                    <span className="font-semibold">{t.label}</span>{" "}
                    <span className={`text-xs ${on ? "text-white/80" : "text-muted"}`}>{t.seats} pl.</span>
                  </button>
                );
              })}
            </div>
            {v.tableIds.length > 0 && chosenSeats < v.covers && (
              <p className="mt-2 text-xs text-warning">
                {pluriel(chosenSeats, "place")} pour {v.covers} couverts : ajoutez une table ou une chaise.
              </p>
            )}
          </>
        )}
      </section>

      <section className={card} aria-labelledby="b-cli">
        <h2 id="b-cli" className="mb-3 text-body font-semibold text-fg">
          Client
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="b-name" required>
              Nom
            </Label>
            <Input
              id="b-name"
              value={v.name}
              maxLength={80}
              onChange={(e) => {
                set("name", e.target.value);
                searchCustomer(e.target.value);
              }}
              autoComplete="off"
            />
          </div>
          <div>
            <Label htmlFor="b-first">Prénom</Label>
            <Input
              id="b-first"
              value={v.firstName}
              maxLength={60}
              onChange={(e) => set("firstName", e.target.value)}
              autoComplete="off"
            />
          </div>
          <div>
            <Label htmlFor="b-phone">Téléphone</Label>
            <Input
              id="b-phone"
              type="tel"
              inputMode="tel"
              value={v.phone}
              maxLength={30}
              onChange={(e) => {
                set("phone", e.target.value);
                searchCustomer(e.target.value);
              }}
              autoComplete="off"
            />
          </div>
          <div>
            <Label htmlFor="b-email">E-mail</Label>
            <Input
              id="b-email"
              type="email"
              inputMode="email"
              value={v.email}
              maxLength={200}
              onChange={(e) => set("email", e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
        {matches.length > 0 && (
          <ul
            className="mt-3 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface-2/60"
            aria-label="Clients connus"
          >
            {matches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => pick(c)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2"
                >
                  <Search className="h-4 w-4 text-muted" aria-hidden />
                  <span className="font-medium">
                    {c.lastName}
                    {c.firstName ? ` ${c.firstName}` : ""}
                  </span>
                  <span className="text-xs text-muted">
                    {formatPhone(c.phone)} {c.email}
                  </span>
                  {c.vip && <span className="text-xs text-warning">VIP</span>}
                  {c.allergies && <span className="text-xs text-danger">Allergies : {c.allergies}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={card} aria-labelledby="b-more">
        <h2 id="b-more" className="mb-3 text-body font-semibold text-fg">
          Détails
        </h2>
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-meta font-medium text-muted">Provenance</legend>
          <div className="flex flex-wrap gap-1.5">
            {RESERVATION_SOURCES.map((s) => (
              <button
                key={s.code}
                type="button"
                aria-pressed={v.source === s.code}
                onClick={() => set("source", s.code)}
                className={`min-h-10 rounded-btn border px-2.5 text-xs font-medium ${v.source === s.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="mb-3">
          <legend className="mb-1.5 text-meta font-medium text-muted">Statut</legend>
          <div className="flex gap-1.5">
            {(
              [
                ["confirmee", "Confirmée"],
                ["en_attente", "À confirmer"],
              ] as const
            ).map(([c, l]) => (
              <button
                key={c}
                type="button"
                aria-pressed={v.status === c}
                onClick={() => set("status", c)}
                className={`min-h-10 rounded-btn border px-3 text-xs font-medium ${v.status === c ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
              >
                {l}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="space-y-3">
          <div>
            <Label htmlFor="b-req">Demande du client</Label>
            <Input
              id="b-req"
              value={v.request}
              maxLength={500}
              onChange={(e) => set("request", e.target.value)}
              placeholder="Anniversaire, chaise haute, terrasse…"
            />
          </div>
          <div>
            <Label htmlFor="b-note">Note interne (jamais envoyée)</Label>
            <Input
              id="b-note"
              value={v.internalNote}
              maxLength={500}
              onChange={(e) => set("internalNote", e.target.value)}
            />
          </div>
        </div>
      </section>

      <div className="space-y-3 pb-4">
        {mailActive ? (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-5 w-5"
              checked={sendEmail}
              onChange={(e) => setSendEmail(e.target.checked)}
            />
            {reservationId
              ? "Prévenir le client par e-mail si la date, l'heure ou les couverts changent"
              : "Envoyer la confirmation par e-mail au client"}
          </label>
        ) : (
          <p className="text-xs text-muted">Envoi d&apos;e-mails non activé (Équipe › E-mails et signature).</p>
        )}
        {needsForce && (
          <label className="flex items-center gap-2 text-sm text-warning">
            <input type="checkbox" className="h-5 w-5" checked={force} onChange={(e) => setForce(e.target.checked)} />
            Accepter quand même (créneau complet ou service fermé)
          </label>
        )}
        <div aria-live="polite">{msg && <Alert tone={msg.tone} title={msg.text} />}</div>
        <Button
          type="button"
          onClick={submit}
          disabled={saving || !v.name.trim() || !v.time}
          className="h-12 w-full text-base"
        >
          {saving
            ? "Enregistrement…"
            : reservationId
              ? "Enregistrer les modifications"
              : `Réserver${v.time ? ` · ${fmtDay(v.day, { weekday: "short", day: "numeric", month: "short" })} à ${v.time}` : ""} · ${v.covers} couv.`}
        </Button>
      </div>
    </div>
  );
}
