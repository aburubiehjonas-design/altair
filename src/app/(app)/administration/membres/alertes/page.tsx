import type { Metadata } from "next";
import { Fragment } from "react";
import { Bell } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { quiEstPrevenu, type Joint } from "@/lib/services/core/notification-equipe";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { SettingsGroup, SettingsPage } from "@/components/ui/settings-list";
import { loadScope } from "../../../scope-data";

export const metadata: Metadata = { title: "Qui est prévenu" };

const MOYENS: readonly [string, (p: Joint) => boolean][] = [
  ["Téléphone et e-mail", (p) => p.telephone && p.email],
  ["Téléphone", (p) => p.telephone && !p.email],
  ["E-mail", (p) => !p.telephone && p.email],
  ["Dans ALTAIR seulement", (p) => !p.telephone && !p.email && p.cloche],
  ["Rien", (p) => !p.telephone && !p.email && !p.cloche],
];

/** Qui est prévenu, sujet par sujet (C07-301). Chacun garde la main sur ses propres notifications : ici, on lit. */
export default async function QuiEstPrevenuPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("members.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const sujets = est ? await quiEstPrevenu(s.ctx, est.id) : [];
  const muets = sujets.filter((x) => !x.joints);
  return (
    <SettingsPage>
      <PageHeader
        eyebrow="Équipe et accès"
        title="Qui est prévenu"
        description="Les membres que chaque alerte joint, et par quel moyen."
        actions={
          <EstablishmentPicker
            action="/administration/membres/alertes"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {est ? (
        <Fragment key={est.id}>
          {muets.length > 0 && (
            <Alert tone="warning" title="Des alertes ne joignent personne">
              {muets.length === sujets.length ? "Tous les sujets" : muets.map((x) => x.label).join(", ")} : ni téléphone
              ni e-mail. Une personne concernée doit les activer dans Mon compte › Mes notifications.
            </Alert>
          )}
          <SettingsGroup
            title="Alertes de l'équipe"
            icon={Bell}
            tone="reglages"
            hint="Chacun règle les siennes dans Mon compte › Mes notifications."
          >
            {sujets.map((x) => (
              <div key={x.code} className="px-4 py-3" data-sujet={x.code}>
                <h3 className="text-sm font-semibold text-fg">{x.label}</h3>
                {x.personnes.length ? (
                  <dl className="mt-1 space-y-1 text-sm text-muted">
                    {MOYENS.map(([moyen, joint]) => {
                      const noms = x.personnes.filter(joint).map((p) => p.name);
                      return noms.length ? (
                        <div key={moyen} className="wrap-anywhere">
                          <dt className="inline font-medium">{moyen} : </dt>
                          <dd className="inline">{noms.join(", ")}</dd>
                        </div>
                      ) : null;
                    })}
                  </dl>
                ) : (
                  <p className="mt-1 text-sm text-muted">Aucun membre n&apos;a ce droit pour ce restaurant.</p>
                )}
              </div>
            ))}
          </SettingsGroup>
        </Fragment>
      ) : (
        <EmptyState title="Aucun restaurant">Créez d&apos;abord votre restaurant dans Mes restaurants.</EmptyState>
      )}
    </SettingsPage>
  );
}
