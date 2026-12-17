"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRightLeft, RefreshCw, Star, UserPlus, X } from "lucide-react";
import type { liveFloor } from "@/lib/services/reservations/reservations";
import { TABLE_STATES, sinceLabel, tableStateLabel, type TableState } from "@/lib/reservations/live";
import { formatPhone, sourceLabel } from "@/lib/reservations/rules";
import { Badge } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { FloorCanvas, type CanvasItem, type LiveMark } from "../../salle/floor-canvas";
import { assignAction, liveStatusAction, walkInAction } from "../actions";

type Live = Awaited<ReturnType<typeof liveFloor>>;
type Table = Live["tables"][number];
type Booking = Live["unassigned"][number];
const hm = (d: Date | string) =>
  new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(new Date(d))
    .replace(":", " h ");
const TONE: Record<TableState, string> = {
  libre: "bg-surface-2 border-border-strong",
  reservee: "bg-accent/15 border-accent",
  attendue: "bg-warning/25 border-warning",
  retard: "bg-danger/20 border-danger",
  occupee: "bg-success/30 border-success",
};
const btn =
  "inline-flex h-12 items-center justify-center gap-1.5 rounded-btn border px-4 text-sm font-semibold touch-manipulation disabled:cursor-not-allowed disabled:opacity-50 lg:h-10";

export function LiveFloor({
  establishmentId,
  room,
  items,
  tables,
  unassigned,
  customers,
  now,
  canManage,
  canCustomers,
  clashes = [],
}: {
  establishmentId: string;
  room: { id: string; name: string; widthCm: number; heightCm: number };
  items: CanvasItem[];
  tables: Table[];
  unassigned: Booking[];
  clashes?: Live["clashes"];
  customers: Live["customers"];
  now: string;
  canManage: boolean;
  canCustomers: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<string | null>(null);
  const [moving, setMoving] = useState<Booking | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const panelRef = useRef<HTMLDivElement>(null);
  const nowDate = new Date(now);

  // Mise à jour automatique toutes les 30 secondes (une autre personne peut installer un client).
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 30_000);
    return () => clearInterval(t);
  }, [router]);

  const byId = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);
  const marks = useMemo(
    () =>
      Object.fromEntries(
        tables.map((t): [string, LiveMark] => {
          const caption =
            t.state === "occupee"
              ? `${t.current!.covers} p. · ${t.current!.arrivedAt ? sinceLabel(new Date(t.current!.arrivedAt), nowDate) : ""}`
              : t.state === "libre"
                ? null
                : t.next
                  ? hm(t.next.startsAt)
                  : null;
          return [t.id, { state: t.state, caption, title: tableStateLabel(t.state) }];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `now` (minute courante) recalcule les durées affichées ; nowDate en découle
    [tables, now],
  );
  const counts = TABLE_STATES.map((s) => ({ ...s, n: tables.filter((t) => t.state === s.code).length }));
  const table = picked ? (byId.get(picked) ?? null) : null;

  function run(p: Promise<{ ok: boolean; message: string }>, after?: () => void) {
    start(async () => {
      const r = await p;
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });
  }
  function tap(key: string) {
    setMsg(null);
    if (moving) {
      const target = byId.get(key);
      if (!target) return;
      const who = moving;
      run(assignAction(who.id, [key]), () => {
        setMoving(null);
        setPicked(key);
      });
      return;
    }
    setPicked(key);
    requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs" aria-label="Légende">
          {counts.map((c) => (
            <span key={c.code} className="inline-flex items-center gap-1.5">
              <span className={`h-3 w-3 rounded-sm border ${TONE[c.code]}`} aria-hidden />
              {c.label} <b className="num">{c.n}</b>
            </span>
          ))}
          <button
            type="button"
            onClick={() => router.refresh()}
            className="ml-auto inline-flex h-9 items-center gap-1 rounded-btn border border-border bg-surface px-2.5 font-medium text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"
            aria-label="Actualiser"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} aria-hidden />
            {hm(now)}
          </button>
        </div>
        {clashes.length > 0 && (
          <section className="space-y-2" aria-label="Tables encore occupées">
            {clashes.map((c) => (
              <div
                key={c.booking.id}
                data-clash={c.table.label}
                className="flex flex-wrap items-center gap-2 rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-danger" aria-hidden />
                <span className="min-w-0 flex-1">
                  Table <b>{c.table.label}</b> encore occupée ({c.seated.name}) : <b>{c.booking.name}</b> (
                  {c.booking.covers} couv.) est attendu à {hm(c.booking.startsAt)}.{" "}
                  {c.options.length ? (
                    <>Libres jusqu&apos;à la fin : {c.options.map((o) => `${o.label} (${o.seats} pl.)`).join(", ")}.</>
                  ) : (
                    "Aucune table assez grande n'est libre jusqu'à la fin de la réservation."
                  )}
                </span>
                {canManage && c.table.roomId === room.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoving(c.booking);
                      setMsg(null);
                    }}
                    className="inline-flex h-10 items-center gap-1 rounded-btn border border-danger bg-surface px-3 text-xs font-semibold text-danger shadow-xs touch-manipulation hover:bg-danger/8"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden />
                    Changer de table
                  </button>
                )}
              </div>
            ))}
          </section>
        )}
        {moving && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-tile border border-accent bg-accent-soft px-4 py-3 text-sm"
          >
            <ArrowRightLeft className="h-4 w-4 shrink-0 text-accent" aria-hidden />
            <span className="flex-1">
              Touchez la nouvelle table pour <b>{moving.name}</b> ({moving.covers} couv.).
            </span>
            <button
              type="button"
              onClick={() => setMoving(null)}
              className="grid h-9 w-9 place-items-center rounded-btn border border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"
              aria-label="Annuler le changement de table"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        <div className="overflow-auto rounded-[var(--radius-card)] border border-border bg-surface-2 p-2 shadow-xs">
          <FloorCanvas
            width={room.widthCm}
            height={room.heightCm}
            items={items}
            live={marks}
            onTableClick={tap}
            picked={picked}
            className="block h-auto w-full max-sm:min-w-[40rem]"
            title={`Service en direct : ${room.name}`}
          />
        </div>
        {msg && (
          <p
            role={msg.ok ? "status" : "alert"}
            className={`rounded-tile border px-4 py-3 text-sm ${msg.ok ? "border-success/25 bg-success/8" : "border-danger/25 bg-danger/8 text-danger"}`}
          >
            {msg.text}
          </p>
        )}
      </div>

      <div ref={panelRef} className="space-y-4">
        {table ? (
          <TablePanel
            key={table.id}
            table={table}
            customers={customers}
            unassigned={unassigned}
            establishmentId={establishmentId}
            now={nowDate}
            canManage={canManage}
            canCustomers={canCustomers}
            pending={pending}
            run={run}
            onMove={(b) => {
              setMoving(b);
              setMsg(null);
            }}
            onClose={() => setPicked(null)}
          />
        ) : (
          <section className="rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface/60 px-6 py-10 text-center text-sm leading-relaxed text-muted">
            Touchez une table pour voir qui est installé ou attendu
            {canManage ? ", installer un client sans réservation ou changer de table" : ""}.
          </section>
        )}
        <section
          className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
          aria-label="Réservations sans table"
        >
          <h2 className="mb-2 text-body font-semibold text-fg">
            Sans table <span className="text-sm font-normal text-muted">({unassigned.length})</span>
          </h2>
          {unassigned.length ? (
            <ul className="divide-y divide-border">
              {unassigned.map((b) => (
                <li key={b.id} className="flex items-center gap-2 py-2 text-sm">
                  <Link href={`/reservations/${b.id}`} className="min-w-0 flex-1">
                    <span className="font-semibold num">{b.time}</span> {b.name} · {b.covers} couv.
                    {b.customerId && customers[b.customerId]?.allergies && (
                      <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-danger" aria-label="Allergies" />
                    )}
                  </Link>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoving(b);
                        setMsg(null);
                      }}
                      className="inline-flex h-10 items-center rounded-btn border border-accent bg-surface px-3 text-xs font-semibold text-accent shadow-xs hover:bg-accent-soft"
                    >
                      Placer
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Toutes les réservations du jour ont une table.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function Guest({
  b,
  customers,
  canCustomers,
  now,
}: {
  b: Booking;
  customers: Live["customers"];
  canCustomers: boolean;
  now: Date;
}) {
  const c = b.customerId ? customers[b.customerId] : undefined;
  return (
    <div className="space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Link href={`/reservations/${b.id}`} className="text-base font-semibold hover:text-accent">
          {b.name}
        </Link>
        {c?.vip && (
          <Badge tone="accent">
            <Star className="mr-0.5 inline h-3 w-3" aria-hidden />
            VIP
          </Badge>
        )}
        <Badge tone="neutral">{b.covers} couv.</Badge>
      </p>
      <p className="text-muted">
        {b.status === "arrivee" && b.arrivedAt
          ? `Installé(e) à ${hm(b.arrivedAt)} (depuis ${sinceLabel(new Date(b.arrivedAt), now)})`
          : `Attendu(e) à ${b.time.replace(":", " h ")}`}
        {" · "}
        {sourceLabel(b.source)}
        {b.phone ? (
          <>
            {" "}
            ·{" "}
            <a href={`tel:${b.phone}`} className="text-accent">
              {formatPhone(b.phone)}
            </a>
          </>
        ) : null}
      </p>
      {c?.allergies && (
        <p className="rounded-lg bg-danger/10 px-2 py-1 font-medium text-danger">
          <AlertTriangle className="mr-1 inline h-4 w-4" aria-hidden />
          Allergies : {c.allergies}
        </p>
      )}
      {c?.preferences && <p>Préférences : {c.preferences}</p>}
      {b.request && <p>Demande : {b.request}</p>}
      {b.internalNote && <p className="text-muted">Note : {b.internalNote}</p>}
      {canCustomers && b.customerId && (
        <Link href={`/clients/${b.customerId}`} className="text-xs text-accent hover:underline">
          Fiche client
        </Link>
      )}
    </div>
  );
}

function TablePanel({
  table,
  customers,
  unassigned,
  establishmentId,
  now,
  canManage,
  canCustomers,
  pending,
  run,
  onMove,
  onClose,
}: {
  table: Table;
  customers: Live["customers"];
  unassigned: Booking[];
  establishmentId: string;
  now: Date;
  canManage: boolean;
  canCustomers: boolean;
  pending: boolean;
  run: (p: Promise<{ ok: boolean; message: string }>, after?: () => void) => void;
  onMove: (b: Booking) => void;
  onClose: () => void;
}) {
  const [covers, setCovers] = useState(String(Math.max(1, table.seats || 2)));
  const [name, setName] = useState("");
  const [duration, setDuration] = useState("90");
  const cur = table.current;
  const later = table.later.filter((b) => b.id !== cur?.id);
  const canSeatWalkIn = canManage && (table.state === "libre" || table.state === "reservee");
  const fits = unassigned.filter((b) => b.covers <= Math.max(table.seats, 1) + 2);
  return (
    <section
      className="rounded-[var(--radius-card)] border border-accent bg-surface p-5 shadow-xs"
      aria-label={`Table ${table.label}`}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-lead font-bold tracking-[-0.02em] text-fg">
            Table {table.label} <span className="text-sm font-normal text-muted">· {table.seats} pl.</span>
          </h2>
          <p className="text-sm">
            <span className={`mr-1.5 inline-block h-2.5 w-2.5 rounded-sm border ${TONE[table.state]}`} aria-hidden />
            {tableStateLabel(table.state)}
            {table.freeUntil && table.state !== "occupee" ? ` · libre jusqu'à ${hm(table.freeUntil)}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="grid h-10 w-10 place-items-center rounded-btn border border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2 hover:text-fg"
          aria-label="Fermer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {cur && (
        <div className="space-y-3 rounded-xl border border-border bg-surface-2/60 p-4">
          <Guest b={cur} customers={customers} canCustomers={canCustomers} now={now} />
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {cur.status === "arrivee" ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(liveStatusAction(cur.id, "terminee"))}
                  className={`${btn} flex-1 border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                >
                  Partie : libérer la table
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => run(liveStatusAction(cur.id, "arrivee"))}
                    className={`${btn} flex-1 border-success bg-success/15 text-success`}
                  >
                    Arrivée
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => run(liveStatusAction(cur.id, "no_show"))}
                    className={`${btn} border-danger/50 bg-surface text-danger shadow-xs hover:bg-danger/8`}
                  >
                    Non venue
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={pending}
                onClick={() => onMove(cur)}
                className={`${btn} border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
              >
                <ArrowRightLeft className="h-4 w-4" aria-hidden />
                Changer de table
              </button>
            </div>
          )}
        </div>
      )}

      {canSeatWalkIn && (
        <form
          className="mt-3 space-y-3 rounded-xl border border-border bg-surface-2/60 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              walkInAction({
                establishmentId,
                tableIds: [table.id],
                covers: Number(covers) || 1,
                name: name.trim() || undefined,
                durationMinutes: Number(duration),
              }),
              () => setName(""),
            );
          }}
        >
          <h3 className="flex items-center gap-1.5 font-semibold">
            <UserPlus className="h-4 w-4" aria-hidden />
            Client sans réservation
          </h3>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <span className="mb-1 block text-xs text-muted">Couverts</span>
              <Stepper value={covers} onChange={setCovers} label="Couverts du client sans réservation" />
            </div>
            <label className="text-xs text-muted">
              Durée
              <select
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                className="mt-1 block h-11 rounded-btn border border-border px-3 text-sm text-fg lg:h-9"
              >
                {[
                  ["45", "45 min"],
                  ["60", "1 h"],
                  ["90", "1 h 30"],
                  ["120", "2 h"],
                  ["180", "3 h"],
                ].map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Nom (facultatif)"
            aria-label="Nom du client (facultatif)"
            className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg lg:h-9"
          />
          <button
            type="submit"
            disabled={pending}
            className={`${btn} w-full border-accent bg-accent text-white shadow-accent hover:bg-accent-strong`}
          >
            Installer à la table {table.label}
          </button>
        </form>
      )}

      {canManage && !cur && fits.length > 0 && (
        <div className="mt-3">
          <h3 className="mb-1.5 text-meta font-semibold text-fg">Placer une réservation sans table</h3>
          <ul className="space-y-1.5">
            {fits.slice(0, 6).map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(assignAction(b.id, [table.id]))}
                  className="flex min-h-11 w-full items-center justify-between rounded-btn border border-border bg-surface px-3 text-left text-sm shadow-xs hover:border-accent hover:bg-surface-2"
                >
                  <span>
                    <span className="font-semibold num">{b.time}</span> {b.name}
                  </span>
                  <span className="text-muted">{b.covers} couv.</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {later.length > 0 && (
        <div className="mt-3">
          <h3 className="mb-1.5 text-meta font-semibold text-fg">Plus tard sur cette table</h3>
          <ul className="divide-y divide-border text-sm">
            {later.map((b) => (
              <li key={b.id} className="py-1.5">
                <Link href={`/reservations/${b.id}`} className="hover:text-accent">
                  <span className="font-semibold num">{b.time}</span> {b.name} · {b.covers} couv.
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
