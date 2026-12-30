import type { Metadata } from "next";
import { PhoneFold } from "@/components/ui/phone-fold";
import Link from "next/link";
import { BellRing, ClipboardCheck, Download, MoonStar, Plug } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listSensors, sensorsDemoMode } from "@/lib/services/haccp/haccp-sensors";
import { SENSOR_SILENT_MINUTES } from "@/lib/haccp/automation";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { archiveSensorAction, createSensorAction, rotateSensorAction, simulateSensorAction } from "../auto-actions";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { fmtDateTime } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Sondes de température" };

/**
 * Les 4 encadrés des sondes connectées (structure du texte de Jonas, 11/12/2026). HX-27 (audit v0.610) : tant qu'aucun
 * matériel n'est vérifié, seulement ce que le logiciel fait réellement (lu dans haccp-sensors.ts et testé) ; plus de
 * « Branchez, c'est parti », « pas de technicien » ni « 24/7 » promis sans sonde validée.
 */
const PROMESSES = [
  {
    icon: MoonStar,
    title: "Relevés en continu, même fermé",
    text: "Une sonde qui envoie ses mesures à ALTAIR les enregistre la nuit et le week-end aussi. Sans sonde, rien n'est relevé quand personne n'est là.",
  },
  {
    icon: Plug,
    title: "Matériel à vérifier",
    text: "Aucun modèle de sonde n'a encore été testé avec ALTAIR. Avant d'acheter, vérifiez avec le fabricant que la sonde sait envoyer ses mesures (voir « Connecteur prêt »).",
  },
  {
    icon: BellRing,
    title: "Alerte en cas d'écart",
    text: `Une mesure hors plage ouvre une action corrective et prévient les responsables HACCP, selon leurs réglages d'alerte. Sans mesure depuis ${SENSOR_SILENT_MINUTES / 60} h, la sonde est signalée muette.`,
  },
  {
    icon: ClipboardCheck,
    title: "Registres HACCP automatiques",
    text: "Chaque mesure reçue devient un relevé signé par la sonde, dans le même registre et le même export que les relevés à la main.",
  },
] as const;

function Promesses() {
  return (
    <section aria-labelledby="capteurs-24-7" className="space-y-4">
      <div>
        <h2 id="capteurs-24-7" className="text-lg font-semibold text-fg">
          Capteurs connectés
        </h2>
        <p className="mt-1 text-sm text-muted">
          Les sondes remplissent seules le registre des températures. Nettoyage, réceptions et huiles se notent toujours
          à la main.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        {PROMESSES.map(({ icon: Icon, title, text }) => (
          <div
            key={title}
            className="flex gap-3 rounded-2xl border border-border bg-surface p-3 shadow-xs sm:block sm:p-5"
          >
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
              <Icon className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <h3 className="text-base sm:mt-4 font-semibold text-fg">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted max-sm:mt-0.5 max-sm:leading-snug">{text}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function SensorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canManage = hasPermission(s.ctx, "haccp.manage");
  const [sensors, equipment, demo] = est
    ? await Promise.all([listSensors(s.ctx, est.id), listEquipment(s.ctx, [est.id]), sensorsDemoMode(s.ctx)])
    : [[], [], false];
  const tracked = equipment.filter((e) => e.tempTracked);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Sondes de température"
        description="Une sonde envoie toute seule la température d'un frigo ou d'un congélateur. Chaque mesure devient un relevé HACCP. Trop chaud ou trop froid ? Une action corrective s'ouvre. Vous pouvez toujours relever à la main."
        actions={
          <EstablishmentPicker action="/haccp/sondes" establishments={scope.establishments} selected={est?.id ?? ""} />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-6">
          {!sensors.length && <Promesses />}
          <div className="flex flex-wrap gap-2">
            <a
              href={`/haccp/temperatures/export?e=${est.id}`}
              className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              <Download className="h-4 w-4" aria-hidden />
              Exporter les relevés (CSV)
            </a>
            {!s.tablet && (
              <Link
                href={`/haccp/dossier?e=${est.id}`}
                className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Dossier HACCP en PDF
              </Link>
            )}
            <Link
              href="/notifications/preferences"
              className="inline-flex h-10 items-center gap-2 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              <BellRing className="h-4 w-4" aria-hidden />
              Choisir où recevoir les alertes
            </Link>
          </div>
          <Alert tone="info" title="Connecteur prêt, aucun fabricant vérifié">
            ALTAIR reçoit les mesures sur une adresse sécurisée (une requête HTTPS par mesure, avec la clé de la sonde).
            Il faut une sonde ou une passerelle capable d&apos;envoyer ce type de requête&nbsp;: à vérifier sur la
            documentation du fabricant avant tout achat. Une sonde muette depuis plus de {SENSOR_SILENT_MINUTES / 60} h
            ouvre une action corrective.
          </Alert>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card className="xl:self-start">
              <CardTitle hint={est.name}>
                {pluriel(sensors.filter((x) => !x.sensor.archivedAt).length, "sonde active")}
              </CardTitle>
              {!sensors.length ? (
                <EmptyState title="Aucune sonde">
                  Sans sonde, l&apos;équipe fait les relevés sur téléphone (HACCP › Aujourd&apos;hui).
                </EmptyState>
              ) : (
                <ul className="divide-y divide-border" data-sondes>
                  {sensors.map(({ sensor: x, equipmentName, range, refused, silent, lastConform }) => (
                    <li
                      key={x.id}
                      className={`py-4 ${x.archivedAt ? "ligne-annulee rounded-btn px-3" : "first:pt-0 last:pb-0"}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="min-w-0 break-words text-body font-semibold text-fg">{x.name}</h3>
                        {x.archivedAt ? (
                          <Badge>Archivée</Badge>
                        ) : refused ? (
                          <Badge tone="warning" className="whitespace-normal!">
                            Équipement plus suivi, mesures refusées
                          </Badge>
                        ) : silent ? (
                          <Badge tone="danger">Muette</Badge>
                        ) : lastConform === false ? (
                          <Badge tone="danger">Hors plage</Badge>
                        ) : !x.lastSeenAt ? (
                          <Badge tone="warning">En attente de mesure</Badge>
                        ) : (
                          <Badge tone="success">Active</Badge>
                        )}
                      </div>
                      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Dernière mesure</dt>
                          {x.lastSeenAt ? (
                            <dd className="text-fg">
                              <strong className="text-lead font-semibold">
                                {x.lastTemperature?.replace(".", ",")} °C
                              </strong>{" "}
                              <span className="text-xs text-muted">{fmtDateTime(new Date(x.lastSeenAt))}</span>
                            </dd>
                          ) : (
                            <dd className="text-muted">jamais reçue</dd>
                          )}
                        </div>
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Équipement</dt>
                          <dd className="break-words text-fg">
                            {equipmentName} <span className="whitespace-nowrap text-xs text-muted">({range})</span>
                          </dd>
                        </div>
                        <div className="min-w-0">
                          <dt className="text-xs text-muted">Réglage</dt>
                          <dd className="text-fg">
                            1 relevé conforme gardé / {x.keepEveryMinutes} min{" "}
                            <span className="whitespace-nowrap text-xs text-muted">(clé …{x.tokenHint})</span>
                          </dd>
                        </div>
                      </dl>
                      {canManage && (
                        <div className="mt-3 flex flex-wrap items-start gap-2">
                          {!x.archivedAt && (
                            <ActionForm
                              action={rotateSensorAction}
                              hidden={{ id: x.id }}
                              submit="Nouvelle clé"
                              quoi={x.name}
                              confirm="Créer une nouvelle clé ? L'ancienne cesse aussitôt de fonctionner : la sonde n'enverra plus de température tant que la nouvelle n'y sera pas réglée."
                              buttonClass="min-h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                            />
                          )}
                          <ActionForm
                            action={archiveSensorAction}
                            hidden={{ id: x.id, archived: x.archivedAt ? "0" : "1" }}
                            submit={x.archivedAt ? "Réactiver" : "Archiver"}
                            quoi={x.name}
                            confirm={
                              x.archivedAt
                                ? undefined
                                : "Archiver cette sonde ? Ses températures ne seront plus enregistrées. Les relevés déjà faits sont gardés et vous pourrez la réactiver."
                            }
                            buttonClass="min-h-11 rounded-btn px-3 text-sm font-semibold text-muted hover:bg-surface-2 hover:text-fg"
                          />
                          {!x.archivedAt && demo && (
                            <ActionForm
                              action={simulateSensorAction}
                              hidden={{ id: x.id }}
                              submit="Envoyer une mesure de démonstration"
                              className="flex flex-wrap items-center gap-2 space-y-0"
                              buttonClass="min-h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                            >
                              <Input
                                name="temperature"
                                aria-label="Température de démonstration"
                                placeholder="Ex. 3,5"
                                className="h-11 w-24 text-sm"
                              />
                            </ActionForm>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {canManage && (
              <PhoneFold label="Brancher une nouvelle sonde" className="xl:self-start">
                <Card className="xl:self-start">
                  <CardTitle>Ajouter une sonde</CardTitle>
                  {!tracked.length ? (
                    <EmptyState title="Aucun équipement suivi">
                      Ajoutez d&apos;abord vos frigos et congélateurs dans HACCP › Équipements.
                    </EmptyState>
                  ) : (
                    <ActionForm action={createSensorAction} uneFois submit="Créer la sonde et sa clé" reset>
                      <div>
                        <Label htmlFor="sn-eq" required>
                          Équipement surveillé
                        </Label>
                        <Select id="sn-eq" name="equipmentId" required>
                          {tracked.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="sn-name" required>
                          Nom de la sonde
                        </Label>
                        <Input id="sn-name" name="name" required maxLength={80} placeholder="Ex. Sonde frigo 1" />
                      </div>
                      <div>
                        <Label htmlFor="sn-keep">Garder un relevé conforme toutes les (minutes)</Label>
                        <Input id="sn-keep" name="keepEveryMinutes" inputMode="numeric" defaultValue="15" />
                      </div>
                      <p className="text-xs text-muted">
                        Toute mesure hors plage est toujours gardée, sauf une valeur impossible pour un frigo (sonde
                        débranchée). Adresse à donner à la passerelle&nbsp;: <code>/api/haccp/sondes</code> (POST, JSON{" "}
                        {'{ "temperature": "3.4" }'}).
                      </p>
                    </ActionForm>
                  )}
                </Card>
              </PhoneFold>
            )}
          </div>
          {sensors.length > 0 && <Promesses />}
        </div>
      )}
    </>
  );
}
