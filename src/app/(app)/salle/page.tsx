import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listRooms } from "@/lib/services/reservations/floor-plan";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, PageHeader, Alert } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { archiveRoomAction, createRoomAction } from "./actions";
import { FloorCanvas } from "./floor-canvas";
import { toCanvas } from "./to-canvas";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Plan de salle" };

export default async function FloorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("floor.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "floor.manage");
  const all = est ? await listRooms(s.ctx, est.id, { includeArchived: canManage }) : [];
  const rooms = all.filter((r) => !r.room.archivedAt),
    archived = all.filter((r) => r.room.archivedAt);
  const total = rooms.reduce((a, r) => ({ tables: a.tables + r.tables, seats: a.seats + r.seats }), {
    tables: 0,
    seats: 0,
  });
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Clients"
        title="Plan de salle"
        description={
          rooms.length
            ? `${pluriel(rooms.length, "salle")} · ${pluriel(total.tables, "table")} · ${pluriel(total.seats, "couvert")} au total.`
            : "Dessinez vos salles et placez vos tables : rondes, carrées ou rectangulaires, avec le numéro de votre choix."
        }
        actions={<EstablishmentPicker action="/salle" establishments={scope.establishments} selected={est?.id ?? ""} />}
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {sp.supprime === "1" && <Alert tone="success" title="Salle supprimée avec tout son plan." />}
          {rooms.length === 0 && (
            <EmptyState title="Aucune salle pour l'instant">
              {canManage
                ? "Créez votre première salle ci-dessous (salle principale, terrasse, étage…), puis dessinez-la."
                : "La direction n'a pas encore dessiné le plan de salle."}
            </EmptyState>
          )}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {rooms.map((r) => (
              <Link
                key={r.room.id}
                href={`/salle/${r.room.id}`}
                className="lift group block min-w-0 rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6"
              >
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <h2 className="truncate text-body font-semibold text-fg">{r.room.name}</h2>
                  <span className="shrink-0 text-xs text-muted">
                    {pluriel(r.tables, "table")} · {r.seats} couv.
                  </span>
                </div>
                <FloorCanvas
                  width={r.room.widthCm}
                  height={r.room.heightCm}
                  items={toCanvas(r.items)}
                  className="block h-auto w-full rounded-xl"
                  title={`Aperçu : ${r.room.name}`}
                />
                <p className="mt-3 text-meta font-medium text-accent group-hover:underline">
                  {canManage ? "Ouvrir et modifier" : "Ouvrir"}
                </p>
              </Link>
            ))}
          </div>
          {canManage && (
            <Card className="max-w-xl md:max-w-[calc(50%-0.5rem)]">
              <h2 className="mb-3 text-body font-semibold text-fg">Nouvelle salle</h2>
              <ActionForm action={createRoomAction} hidden={{ establishmentId: est.id }} submit="Créer et dessiner">
                <div>
                  <Label htmlFor="n-name" required>
                    Nom
                  </Label>
                  <Input id="n-name" name="name" required maxLength={60} placeholder="Ex. Salle, Terrasse, Étage" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="n-w" required>
                      Largeur (m)
                    </Label>
                    <Input id="n-w" name="width" inputMode="decimal" required defaultValue="12" />
                  </div>
                  <div>
                    <Label htmlFor="n-h" required>
                      Profondeur (m)
                    </Label>
                    <Input id="n-h" name="height" inputMode="decimal" required defaultValue="8" />
                  </div>
                </div>
                <p className="text-xs text-muted">
                  Des mesures approximatives suffisent : vous pourrez les changer à tout moment dans l&apos;éditeur.
                </p>
              </ActionForm>
            </Card>
          )}
          {canManage && archived.length > 0 && (
            <Card className="max-w-xl md:max-w-[calc(50%-0.5rem)]">
              <h2 className="mb-3 text-body font-semibold text-fg">Salles archivées</h2>
              <ul className="divide-y divide-border">
                {archived.map((r) => (
                  <li key={r.room.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>{r.room.name}</span>
                    <ActionForm
                      action={archiveRoomAction}
                      hidden={{ id: r.room.id, archived: "0" }}
                      submit="Réactiver"
                      className="space-y-1"
                      buttonClass="inline-flex h-9 items-center justify-center rounded-btn border border-border px-3 text-xs font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50"
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
    </>
  );
}
