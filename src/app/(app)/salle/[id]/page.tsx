import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { FloorError, establishmentTables, getRoom, listRooms } from "@/lib/services/reservations/floor-plan";
import { shapeLabel } from "@/lib/floor/rules";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, PageHeader, tableClass } from "@/components/ui/primitives";
import { archiveRoomAction, deleteRoomAction, duplicateRoomAction } from "../actions";
import { FloorCanvas } from "../floor-canvas";
import { toCanvas } from "../to-canvas";
import { FloorEditor } from "./floor-editor";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Plan de salle" };

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("floor.view");
  const { id } = await params;
  let r;
  try {
    r = await getRoom(s.ctx, id);
  } catch (e) {
    if (e instanceof FloorError || e instanceof PermissionDeniedError) notFound();
    throw e;
  }
  const canManage = hasPermission(s.ctx, "floor.manage");
  const siblings = (await listRooms(s.ctx, r.room.establishmentId)).map((x) => x.room);
  const items = toCanvas(r.items);
  const otherLabels = canManage
    ? (await establishmentTables(s.ctx, r.room.establishmentId))
        .filter((t) => t.roomId !== r.room.id)
        .map((t) => ({ label: t.label ?? "", room: t.room }))
    : [];
  const tables = items
    .filter((i) => i.kind === "table")
    .sort((a, b) => (a.label ?? "").localeCompare(b.label ?? "", "fr", { numeric: true }));
  const small =
    "inline-flex h-9 items-center justify-center rounded-btn border border-border px-3 text-xs font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Plan de salle"
        title={r.room.name}
        meta={`${pluriel(r.tables, "table")} · ${pluriel(r.seats, "couvert")} · ${String(r.room.widthCm / 100).replace(".", ",")} × ${String(r.room.heightCm / 100).replace(".", ",")} m`}
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              {!r.room.archivedAt && (
                <ActionForm
                  action={duplicateRoomAction}
                  hidden={{ id: r.room.id }}
                  submit="Dupliquer la salle"
                  pending="Copie…"
                  className="space-y-1"
                  buttonClass={small}
                />
              )}
              {!r.room.archivedAt && (
                <ActionForm
                  action={archiveRoomAction}
                  hidden={{ id: r.room.id, archived: "1" }}
                  submit="Archiver"
                  className="space-y-1"
                  buttonClass={small}
                  confirm="Archiver cette salle ? Ses tables seront retirées du plan."
                />
              )}
              <ActionForm
                action={deleteRoomAction}
                hidden={{ id: r.room.id }}
                submit="Supprimer le plan"
                pending="Suppression…"
                className="space-y-1"
                buttonClass="inline-flex h-9 items-center justify-center rounded-btn border border-danger/40 bg-surface px-3 text-xs font-semibold text-danger shadow-xs hover:border-danger hover:bg-danger/8 disabled:cursor-not-allowed disabled:opacity-50"
                confirm={`Supprimer définitivement la salle « ${r.room.name} » et tout son plan (tables, murs, zones) ? Impossible si des réservations ont déjà utilisé ses tables.`}
              />
            </div>
          ) : undefined
        }
      />
      <nav aria-label="Salles" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:px-0">
        <Link
          href={`/salle?e=${r.room.establishmentId}`}
          className="shrink-0 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"
        >
          Toutes les salles
        </Link>
        {siblings.map((x) => (
          <Link
            key={x.id}
            href={`/salle/${x.id}`}
            aria-current={x.id === r.room.id ? "page" : undefined}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium ${x.id === r.room.id ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-fg/80 hover:border-border-strong hover:bg-surface-2"}`}
          >
            {x.name}
          </Link>
        ))}
      </nav>
      {r.room.archivedAt ? (
        <Alert
          tone="warning"
          title="Cette salle est archivée : réactivez-la depuis la liste des salles pour la modifier."
        />
      ) : canManage ? (
        <FloorEditor
          key={r.room.id}
          roomId={r.room.id}
          version={r.room.version}
          initial={{ name: r.room.name, widthCm: r.room.widthCm, heightCm: r.room.heightCm, items }}
          otherLabels={otherLabels}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
          <div className="overflow-auto rounded-[var(--radius-card)] border border-border bg-surface-2 p-2 shadow-xs">
            <FloorCanvas
              width={r.room.widthCm}
              height={r.room.heightCm}
              items={items}
              className="block h-auto w-full"
              title={`Plan : ${r.room.name}`}
            />
          </div>
          <Card>
            <h2 className="mb-2 text-body font-semibold text-fg">Tables</h2>
            {tables.length ? (
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>Forme</th>
                    <th className="text-right">Couverts</th>
                  </tr>
                </thead>
                <tbody>
                  {tables.map((t) => (
                    <tr key={t.key}>
                      <td className="font-medium">{t.label}</td>
                      <td>{shapeLabel(t.shape)}</td>
                      <td className="text-right num">{t.seats}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-muted">Aucune table dans cette salle.</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
