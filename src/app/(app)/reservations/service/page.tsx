import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { liveFloor } from "@/lib/services/reservations/reservations";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { toCanvas } from "../../salle/to-canvas";
import { LiveFloor } from "./live-floor";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Service en direct" };
export const dynamic = "force-dynamic";

export default async function LiveServicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("reservations.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const live = await liveFloor(s.ctx, est.id);
  const canManage = hasPermission(s.ctx, "reservations.manage");
  const canCustomers = hasPermission(s.ctx, "customers.view");
  const room = (typeof sp.salle === "string" && live.rooms.find((r) => r.id === sp.salle)) || live.rooms[0];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Réservations"
        title="Service en direct"
        description={`${pluriel(live.totals.seated, "couvert installé")} · ${pluriel(live.totals.expected, "attendu")} aujourd'hui${live.totals.done ? ` · ${live.totals.done} déjà parti(s)` : ""}`}
        actions={
          <EstablishmentPicker action="/reservations/service" establishments={scope.establishments} selected={est.id} />
        }
      />
      {!room ? (
        <EmptyState
          title="Dessinez d'abord votre salle"
          action={
            hasPermission(s.ctx, "floor.manage") ? (
              <Link href={`/salle?e=${est.id}`} className="text-sm text-accent hover:underline">
                Plan de salle
              </Link>
            ) : undefined
          }
        >
          Le service en direct affiche vos tables sur le plan, avec qui est installé et qui est attendu.
        </EmptyState>
      ) : (
        <>
          {live.rooms.length > 1 && (
            <nav aria-label="Salles" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
              {live.rooms.map((x) => (
                <Link
                  key={x.id}
                  href={`/reservations/service?e=${est.id}&salle=${x.id}`}
                  aria-current={x.id === room.id ? "page" : undefined}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium ${x.id === room.id ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-fg/80 hover:border-border-strong hover:bg-surface-2"}`}
                >
                  {x.name}
                </Link>
              ))}
            </nav>
          )}
          <LiveFloor
            key={room.id}
            establishmentId={est.id}
            room={{ id: room.id, name: room.name, widthCm: room.widthCm, heightCm: room.heightCm }}
            items={toCanvas(live.items.filter((i) => i.roomId === room.id))}
            tables={live.tables.filter((t) => t.roomId === room.id)}
            unassigned={live.unassigned}
            clashes={live.clashes}
            customers={live.customers}
            now={live.now.toISOString()}
            canManage={canManage}
            canCustomers={canCustomers}
          />
        </>
      )}
    </>
  );
}
