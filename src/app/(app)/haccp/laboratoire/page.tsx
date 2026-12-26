import { PhoneMore } from "@/components/ui/phone-more";
import { OpenedSince } from "@/components/ui/opened-since";
import { cn } from "@/components/ui/cn";
import type { Metadata } from "next";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { LAB_RESULTS, labOverview, labResultLabel } from "@/lib/services/haccp/lab-sampling";
import { todayParis } from "@/lib/web/scope";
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
  buttonClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { CancelForm } from "../cancel-form";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { cancelLabVisitAction, recordLabVisitAction, saveLabContractAction, setLabResultAction } from "./actions";
import { LabDocs } from "./lab-docs";
import { formatPhone } from "@/lib/contact";
import { conseilContrat } from "@/lib/haccp/hors-pack";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Prélèvements laboratoire" };
const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const tone = (r: string) =>
  (r === "conforme" ? "success" : r === "non_conforme" ? "danger" : "warning") as "success" | "danger" | "warning";

/** Prélèvements laboratoire (v0.252) : passages, rapports et contrat, sur le modèle des nuisibles. */
export default async function LabPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const canRecord = hasPermission(s.ctx, "haccp.record"),
    canManage = hasPermission(s.ctx, "haccp.manage");
  const o = est ? await labOverview(s.ctx, est.id) : null;
  const c = o?.contract ?? null;
  // Venu de l'accueil pour noter un résultat (C08-212) : le passage est visé, son formulaire ouvert, la liste dépliée s'il est plus bas.
  const vise = typeof sp.resultat === "string" ? (o?.visits.findIndex((v) => v.id === sp.resultat) ?? -1) : -1;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Prélèvements laboratoire"
        description="Le contrat du laboratoire et chaque passage : date, ce qui a été prélevé, le rapport (photo ou PDF) et le résultat. Tout reste au registre."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/laboratoire"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {/* C01-056 : le formulaire est sous le registre au téléphone et sur tablette ; un bouton y mène directement. */}
            {canRecord && est && (
              <a href="#noter" className={cn(buttonClass("primary"), "xl:hidden")}>
                Noter un passage
              </a>
            )}
          </>
        }
      />
      {!est || !o ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
          <div className="space-y-4">
            {!c && (
              <Alert tone="warning" title="Aucun contrat enregistré">
                {conseilContrat("absent", "laboratoire", canManage)}
                {canManage && (
                  <a href="#contrat" className="flex min-h-11 w-fit items-center font-semibold underline">
                    Ajouter le contrat
                  </a>
                )}
              </Alert>
            )}
            {o.late && (
              <Alert tone="danger" title={`Passage prévu vers le ${fr(o.nextDue)} : en retard`}>
                Appelez le laboratoire, puis notez le passage.
              </Alert>
            )}
            {o.contractEndsSoon && (
              <Alert tone="warning" title={`Contrat à renouveler avant le ${fr(c?.endsOn ?? null)}`}>
                {conseilContrat("bientot", "laboratoire", canManage)}
              </Alert>
            )}
            {o.contractExpired && (
              <Alert tone="danger" title={`Contrat échu le ${fr(c?.endsOn ?? null)}`}>
                {conseilContrat("echu", "laboratoire", canManage)}
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Card>
                <p className="text-xs font-medium text-muted">Passages sur 12&nbsp;mois</p>
                <p className="num mt-2 text-h2 font-bold leading-none tracking-tight text-fg">
                  {o.last12}
                  {c?.visitsPerYear ? (
                    <span className="text-sm font-medium tracking-normal text-muted"> / {c.visitsPerYear} prévus</span>
                  ) : null}
                </p>
              </Card>
              <Card>
                <p className="text-xs font-medium text-muted">Non conformes</p>
                <p
                  className={`num mt-2 text-h2 font-bold leading-none tracking-tight ${o.nonConform ? "text-danger" : "text-fg"}`}
                >
                  {o.nonConform}
                </p>
              </Card>
              <Card className="max-sm:col-span-2">
                <p className="text-xs font-medium text-muted">Prochain passage</p>
                <p className="num mt-2 text-sm font-bold tracking-tight sm:text-lg text-fg">
                  {o.nextDue ? (
                    <>
                      {/* Au plus étroit, la date se coupe avant l'année, jamais au milieu. */}
                      {fr(o.nextDue).slice(0, 6)}
                      <wbr />
                      {fr(o.nextDue).slice(6)}
                    </>
                  ) : (
                    "Donnée manquante"
                  )}
                </p>
              </Card>
            </div>
            <h2 className="pt-2 text-body font-semibold text-fg">Registre des passages (3&nbsp;ans)</h2>
            {!o.visits.length ? (
              <EmptyState title="Aucun passage enregistré">
                Notez le prochain passage du laboratoire avec le formulaire.
              </EmptyState>
            ) : (
              // C01-282 : trois ans de passages faisaient plus de 13 000 px ; dix, puis un bouton. Tout sort à l'impression.
              <PhoneMore count={o.visits.length} step={10} partout ouvert={vise >= 10}>
                <ul className="space-y-4">
                  {o.visits.map((v) => (
                    <li key={v.id} id={`passage-${v.id}`} className="scroll-mt-20">
                      <Card className={v.cancelledAt ? "ligne-annulee" : ""}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-fg">
                              {fr(v.visitOn)}
                              {v.technicianName ? ` · ${v.technicianName}` : ""}
                            </p>
                            <p className="text-xs text-muted">noté par {v.recordedByName}</p>
                          </div>
                          {v.cancelledAt ? (
                            <Badge>Annulé</Badge>
                          ) : (
                            <Badge tone={tone(v.result)}>{labResultLabel(v.result)}</Badge>
                          )}
                        </div>
                        {v.samples && (
                          <p className="mt-2 text-sm text-fg">
                            <span className="font-medium">Prélèvements&nbsp;:</span> {v.samples}
                          </p>
                        )}
                        {v.resultNote && (
                          <p className="mt-1 text-sm text-muted">
                            <span className="font-medium text-fg">Résultat&nbsp;:</span> {v.resultNote}
                          </p>
                        )}
                        {(v.documents.length > 0 || (canRecord && !v.cancelledAt)) && (
                          <div className="mt-3">
                            <p className="text-meta font-medium text-fg">Rapport du passage</p>
                            <LabDocs
                              kind="rapport"
                              targetId={v.id}
                              docs={v.documents}
                              canEdit={canRecord && !v.cancelledAt}
                              addLabel={v.documents.length ? "Ajouter" : "Joindre le rapport"}
                            />
                          </div>
                        )}
                        {v.cancelledAt && <p className="mt-2 text-xs text-muted">Annulé&nbsp;: {v.cancelReason}</p>}
                        {!v.cancelledAt && (canRecord || canManage) && (
                          <div className="mt-3 flex flex-wrap items-start gap-3">
                            {(v.result === "en_attente" ? canRecord : canManage) && (
                              <details open={v.id === sp.resultat || undefined}>
                                <summary className="cursor-pointer text-meta font-medium text-accent">
                                  {v.result === "en_attente" ? "Noter le résultat" : "Corriger le résultat"}
                                </summary>
                                <ActionForm
                                  action={setLabResultAction}
                                  hidden={{ id: v.id }}
                                  submit="Enregistrer le résultat"
                                  className="mt-2 space-y-2"
                                >
                                  <Select name="result" defaultValue={v.result} aria-label="Résultat">
                                    {LAB_RESULTS.map((r) => (
                                      <option key={r.code} value={r.code}>
                                        {r.label}
                                      </option>
                                    ))}
                                  </Select>
                                  <textarea
                                    name="resultNote"
                                    maxLength={2000}
                                    rows={2}
                                    className={area}
                                    defaultValue={v.resultNote ?? ""}
                                    aria-label="Commentaire du résultat"
                                    placeholder="Ex. listeria absente, flore totale conforme"
                                  />
                                  {v.result !== "en_attente" && (
                                    <input
                                      name="correctionReason"
                                      required
                                      minLength={10}
                                      maxLength={500}
                                      className={area}
                                      aria-label="Motif de la correction"
                                      placeholder="Motif de la correction (obligatoire)"
                                    />
                                  )}
                                </ActionForm>
                              </details>
                            )}
                            {canManage && (
                              <div className="ml-auto">
                                <CancelForm
                                  id={v.id}
                                  action={cancelLabVisitAction}
                                  quoi={`passage du ${fr(v.visitOn)}`}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </Card>
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </div>
          <div id="noter" className="scroll-mt-20 space-y-4 xl:self-start">
            {canRecord && (
              <Card>
                <CardTitle>Noter un passage</CardTitle>
                <ActionForm
                  uneFois
                  action={recordLabVisitAction}
                  hidden={{ establishmentId: est.id }}
                  submit="Enregistrer le passage"
                  reset
                >
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label htmlFor="lv-day" required>
                        Date
                      </Label>
                      <Input
                        id="lv-day"
                        name="visitOn"
                        type="date"
                        required
                        defaultValue={todayParis()}
                        max={todayParis()}
                      />
                    </div>
                    <div>
                      <Label htmlFor="lv-res">Résultat</Label>
                      <Select id="lv-res" name="result" defaultValue="en_attente">
                        {LAB_RESULTS.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                  <div>
                    <Label htmlFor="lv-tech">Technicien</Label>
                    <Input id="lv-tech" name="technicianName" maxLength={120} />
                  </div>
                  <div>
                    <Label htmlFor="lv-s">Prélèvements</Label>
                    <textarea
                      id="lv-s"
                      name="samples"
                      maxLength={2000}
                      rows={2}
                      className={area}
                      placeholder="Ex. blanquette, surface plan de travail, eau"
                    />
                  </div>
                  <div>
                    <Label htmlFor="lv-doc">Rapport ou dossier du passage (photo ou PDF)</Label>
                    <PhoneFileInput
                      id="lv-doc"
                      name="doc"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      multiple
                      required={false}
                      hint="Facultatif, 5 Mo en tout"
                    />
                    <p className="mt-1 text-xs text-muted">Vous pourrez l&apos;ajouter quand le rapport arrive.</p>
                  </div>
                </ActionForm>
              </Card>
            )}
            <Card id="contrat" className="scroll-mt-20">
              <CardTitle>Contrat du laboratoire</CardTitle>
              {c && (
                <ul className="mb-3 space-y-1 text-sm">
                  <li className="font-semibold">{c.providerName}</li>
                  <li className="text-muted">
                    {c.visitsPerYear ? `${pluriel(c.visitsPerYear, "passage")} par an` : "Fréquence : Donnée manquante"}
                    {c.startsOn ? ` · du ${fr(c.startsOn)}` : ""}
                    {c.endsOn ? ` au ${fr(c.endsOn)}` : ""}
                  </li>
                  {(c.contactPhone || c.contactEmail) && (
                    <li className="text-muted">
                      {[formatPhone(c.contactPhone), c.contactEmail].filter(Boolean).join(" · ")}
                    </li>
                  )}
                  <li className="pt-1">
                    <span className="text-meta font-medium text-fg">Contrat signé</span>
                    {!c.documents.length && !canManage ? (
                      <span className="text-muted"> : Donnée manquante</span>
                    ) : (
                      <LabDocs
                        kind="contrat"
                        targetId={c.id}
                        docs={c.documents}
                        canEdit={canManage}
                        addLabel={c.documents.length ? "Ajouter" : "Déposer le contrat"}
                      />
                    )}
                  </li>
                </ul>
              )}
              {canManage ? (
                <details open={!c}>
                  <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
                    {c ? "Modifier le contrat" : "Ajouter le contrat"}
                  </summary>
                  <LabContractForm key={c?.id ?? "nouveau"} establishmentId={est.id} c={c} p="lc" />
                </details>
              ) : (
                !c && <p className="text-sm text-muted">Donnée manquante.</p>
              )}
              {/* C01-158 : corriger le nom du contrat en cours changeait aussi le laboratoire écrit sur tous les anciens passages. */}
              {canManage && c && (
                <details className="mt-2" data-nouveau-contrat>
                  <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
                    Changer de laboratoire
                  </summary>
                  <p className="mt-2 text-xs text-muted">
                    Les passages déjà notés gardent le nom de {c.providerName}. Son contrat reste consultable
                    ci-dessous.
                  </p>
                  <LabContractForm establishmentId={est.id} c={null} p="lc-n" />
                </details>
              )}
              {o.formerContracts.length > 0 && (
                <details className="mt-2" data-anciens-contrats>
                  <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
                    {pluriel(o.formerContracts.length, "ancien contrat", "anciens contrats")}
                  </summary>
                  <ul className="mt-2 space-y-2 text-sm">
                    {o.formerContracts.map((x) => (
                      <li key={x.id}>
                        <span className="font-semibold text-fg">{x.providerName}</span>
                        <span className="text-muted">
                          {x.startsOn ? ` · du ${fr(x.startsOn)}` : ""}
                          {x.endsOn ? ` au ${fr(x.endsOn)}` : ""} · remplacé le {fr(todayParis(x.archivedAt!))}
                        </span>
                        {x.documents.length > 0 && (
                          <LabDocs
                            kind="contrat"
                            targetId={x.id}
                            docs={x.documents}
                            canEdit={false}
                            addLabel="Ajouter"
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

/** Contrat en cours à modifier (`c`), ou contrat d'un nouveau laboratoire (null) : l'ancien est alors gardé. */
function LabContractForm({
  establishmentId,
  c,
  p,
}: {
  establishmentId: string;
  c: Awaited<ReturnType<typeof labOverview>>["contract"];
  /** Préfixe des champs : deux formulaires peuvent être sur la page. */
  p: string;
}) {
  return (
    <ActionForm
      action={saveLabContractAction}
      hidden={{ establishmentId, id: c?.id ?? "" }}
      submit="Enregistrer le contrat"
      className="mt-2"
      reset={!c}
    >
      <OpenedSince />
      <div>
        <Label htmlFor={`${p}-name`} required>
          Laboratoire
        </Label>
        <Input id={`${p}-name`} name="providerName" required maxLength={160} defaultValue={c?.providerName ?? ""} />
      </div>
      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`${p}-tel`}>Téléphone</Label>
          <Input
            id={`${p}-tel`}
            name="contactPhone"
            type="tel"
            autoComplete="off"
            maxLength={40}
            defaultValue={formatPhone(c?.contactPhone)}
          />
        </div>
        <div>
          <Label htmlFor={`${p}-mail`}>E-mail</Label>
          <Input
            id={`${p}-mail`}
            name="contactEmail"
            autoComplete="off"
            type="email"
            maxLength={160}
            defaultValue={c?.contactEmail ?? ""}
          />
        </div>
        <div>
          <Label htmlFor={`${p}-from`}>Début</Label>
          <Input id={`${p}-from`} name="startsOn" type="date" defaultValue={c?.startsOn ?? ""} />
        </div>
        <div>
          <Label htmlFor={`${p}-to`}>Fin</Label>
          <Input id={`${p}-to`} name="endsOn" type="date" defaultValue={c?.endsOn ?? ""} />
        </div>
      </div>
      <div>
        <Label htmlFor={`${p}-n`}>Passages par an</Label>
        <Input
          id={`${p}-n`}
          name="visitsPerYear"
          type="number"
          min={1}
          max={52}
          defaultValue={c?.visitsPerYear ?? ""}
        />
      </div>
      {!c && (
        <div>
          <Label htmlFor={`${p}-doc`}>Contrat (photo ou PDF)</Label>
          <PhoneFileInput
            id={`${p}-doc`}
            name="doc"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            required={false}
            hint="Facultatif, 5 Mo en tout"
          />
        </div>
      )}
      <div>
        <Label htmlFor={`${p}-notes`}>Notes</Label>
        <textarea
          id={`${p}-notes`}
          name="notes"
          maxLength={1000}
          rows={2}
          className={area}
          defaultValue={c?.notes ?? ""}
        />
      </div>
    </ActionForm>
  );
}
