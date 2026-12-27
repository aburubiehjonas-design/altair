/** Réglages des ventes : horaires de service d'un restaurant. */
import { listServicePeriods } from "@/lib/services/finance/sales-settings";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { SettingsSummary } from "@/components/ui/settings-list";
import { deleteServiceAction, saveServiceAction } from "./actions";
import { input, small } from "./styles";

type Horaire = Awaited<ReturnType<typeof listServicePeriods>>[number];

export function HorairesDuRestaurant({
  e,
  mine,
  canEdit,
  replie,
}: {
  e: { id: string; name: string };
  mine: Horaire[];
  canEdit: boolean;
  /** Plusieurs restaurants : une ligne chacun avec ses horaires, le formulaire s'ouvre au toucher (C07-149). */
  replie: boolean;
}) {
  const contenu = (
    <>
      {mine.length === 0 ? (
        <p className="text-xs text-muted">Aucun horaire : le service n&apos;est pas déduit de l&apos;heure.</p>
      ) : (
        <ul className="mt-1 divide-y divide-border">
          {mine.map((p) => (
            <LigneHoraire key={p.id} p={p} establishmentId={e.id} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit && <NouvelHoraire e={e} />}
    </>
  );
  if (!replie)
    return (
      <div className="py-4" data-service-establishment={e.id}>
        <h3 className="text-body font-semibold text-fg">{e.name}</h3>
        {contenu}
      </div>
    );
  return (
    <details className="group -mx-4" data-service-establishment={e.id}>
      <SettingsSummary
        label={e.name}
        hint={mine.map((p) => `${p.name} ${p.startTime} à ${p.endTime}`).join(" · ") || "Aucun horaire"}
      />
      <div className="px-4 pb-4">{contenu}</div>
    </details>
  );
}

function LigneHoraire({ p, establishmentId, canEdit }: { p: Horaire; establishmentId: string; canEdit: boolean }) {
  return (
    <li className="flex flex-wrap items-end gap-2 py-2">
      {canEdit ? (
        <>
          <ActionForm
            action={saveServiceAction}
            hidden={{ id: p.id, establishmentId }}
            submit="Modifier"
            className="flex flex-1 flex-wrap items-end gap-2 space-y-0"
            buttonClass={small}
          >
            <OpenedSince />
            <input
              aria-label="Nom"
              name="name"
              defaultValue={p.name}
              maxLength={40}
              required
              className={`${input} w-32`}
            />
            <input
              aria-label="Début"
              name="start"
              type="time"
              defaultValue={p.startTime}
              required
              className={`${input} w-28`}
            />
            <input
              aria-label="Fin"
              name="end"
              type="time"
              defaultValue={p.endTime}
              required
              className={`${input} w-28`}
            />
          </ActionForm>
          <ActionForm
            action={deleteServiceAction}
            hidden={{ id: p.id, establishmentId }}
            submit="Supprimer"
            confirm={`Supprimer « ${p.name} » ? Les ventes, passées comprises, ne seront plus rangées dans ce service d'après leur heure.`}
            className="space-y-0"
            buttonClass={small}
          />
        </>
      ) : (
        <span className="text-sm">
          {p.name} : {p.startTime} → {p.endTime}
        </span>
      )}
    </li>
  );
}

function NouvelHoraire({ e }: { e: { id: string } }) {
  return (
    <ActionForm
      action={saveServiceAction}
      hidden={{ establishmentId: e.id }}
      submit="Ajouter le service"
      reset
      className="mt-3 flex flex-wrap items-end gap-2 space-y-0 [&>button]:h-10 max-sm:[&>div]:flex-1"
      buttonClass={small}
    >
      <div>
        <label htmlFor={`sv-n-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
          Service
        </label>
        <input id={`sv-n-${e.id}`} name="name" maxLength={40} required placeholder="Midi" className={`${input} w-32`} />
      </div>
      <div>
        <label htmlFor={`sv-s-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
          Début
        </label>
        <input id={`sv-s-${e.id}`} name="start" type="time" required className={`${input} w-28`} />
      </div>
      <div>
        <label htmlFor={`sv-e-${e.id}`} className="mb-1.5 block text-meta font-medium text-fg">
          Fin
        </label>
        <input id={`sv-e-${e.id}`} name="end" type="time" required className={`${input} w-28`} />
      </div>
    </ActionForm>
  );
}
