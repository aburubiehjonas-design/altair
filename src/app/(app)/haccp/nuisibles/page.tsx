import { PhoneMore } from "@/components/ui/phone-more";
import { OpenedSince } from "@/components/ui/opened-since";
import { cn } from "@/components/ui/cn";
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { Img } from "@/components/ui/img";
import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { ACTIVITIES, PESTS, activityLabel, pestLabel, pestOverview } from "@/lib/services/haccp/pest-control";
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
import { fmtDateTime } from "@/lib/format/date-heure";
import { cancelVisitAction, recordVisitAction, renewSignLinkAction, saveContractAction } from "./actions";
import { PestDocs } from "./pest-docs";
import { formatPhone } from "@/lib/contact";
import { conseilContrat } from "@/lib/haccp/hors-pack";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Nuisibles" };
const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";

export default async function PestPage({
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
  const o = est ? await pestOverview(s.ctx, est.id) : null;
  const c = o?.contract ?? null;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP"
        title="Nuisibles"
        description="Le contrat de votre prestataire (numéro Certibiocide, passages prévus, plan des pièges) et chacun de ses passages, avec le bon que le technicien signe sur un lien. S'il trouve une activité, les responsables sont prévenus. Tout est repris dans le dossier HACCP."
        actions={
          <>
            <EstablishmentPicker
              action="/haccp/nuisibles"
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
                {conseilContrat("absent", "prestataire", canManage)}
                {canManage && (
                  <a href="#contrat" className="flex min-h-11 w-fit items-center font-semibold underline">
                    Ajouter le contrat
                  </a>
                )}
              </Alert>
            )}
            {o.late && (
              <Alert tone="danger" title={`Passage prévu vers le ${fr(o.nextDue)} : en retard`}>
                Appelez le prestataire, puis notez le passage ci-dessous.
              </Alert>
            )}
            {o.contractEndsSoon && (
              <Alert tone="warning" title={`Contrat à renouveler avant le ${fr(c?.endsOn ?? null)}`}>
                {conseilContrat("bientot", "prestataire", canManage)}
              </Alert>
            )}
            {o.contractExpired && (
              <Alert tone="danger" title={`Contrat échu le ${fr(c?.endsOn ?? null)}`}>
                {conseilContrat("echu", "prestataire", canManage)}
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Card>
                <p className="text-xs font-medium text-muted">Passages sur 12&nbsp;mois</p>
                <p className="num mt-2 text-h2 font-bold leading-none tracking-tight text-fg">
                  {c?.visitsPerYear ? o.last12Contract : o.last12}
                  {c?.visitsPerYear ? (
                    <span className="text-sm font-medium tracking-normal text-muted"> / {c.visitsPerYear} prévus</span>
                  ) : null}
                </p>
                {c?.visitsPerYear && o.last12 > o.last12Contract ? (
                  <p className="mt-1.5 text-xs text-muted">
                    et {pluriel(o.last12 - o.last12Contract, "intervention ponctuelle", "interventions ponctuelles")}
                  </p>
                ) : null}
              </Card>
              <Card>
                <p className="text-xs font-medium text-muted">Avec activité</p>
                <p
                  className={`num mt-2 text-h2 font-bold leading-none tracking-tight ${o.withActivity ? "text-danger" : "text-fg"}`}
                >
                  {o.withActivity}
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
            <h2 className="pt-2 text-body font-semibold text-fg">Registre des passages (24&nbsp;mois)</h2>
            {!o.visits.length ? (
              <EmptyState title="Aucun passage enregistré">
                Notez le prochain passage du technicien avec le formulaire.
              </EmptyState>
            ) : (
              // C01-282 : deux ans de passages au même endroit ; dix, puis un bouton. Tout sort à l'impression.
              <PhoneMore count={o.visits.length} step={10} partout>
                <ul className="space-y-4">
                  {o.visits.map((v) => (
                    <li key={v.id}>
                      <Card className={v.cancelledAt ? "ligne-annulee" : ""}>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-fg">
                              {fr(v.visitOn)} ·{" "}
                              {v.kind === "curatif" ? "Intervention ponctuelle" : "Passage du contrat"}
                            </p>
                            <p className="text-xs text-muted">
                              {v.technicianName ? `Technicien : ${v.technicianName} · ` : ""}noté par {v.recordedByName}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {v.cancelledAt ? (
                              <Badge>Annulé</Badge>
                            ) : (
                              <Badge tone={v.activity === "aucune" ? "success" : v.activity ? "danger" : "neutral"}>
                                {activityLabel(v.activity)}
                              </Badge>
                            )}
                            {!v.cancelledAt &&
                              (v.hasSignature ? (
                                <Badge tone="success">Signé</Badge>
                              ) : (
                                <Badge tone="warning">Non signé</Badge>
                              ))}
                          </div>
                        </div>
                        {v.pests.length > 0 && (
                          <p className="mt-2 text-sm text-fg">
                            <span className="font-medium">Nuisibles&nbsp;:</span> {v.pests.map(pestLabel).join(", ")}
                          </p>
                        )}
                        {v.findings && (
                          <p className="mt-1 text-sm text-muted">
                            <span className="font-medium text-fg">Constat&nbsp;:</span> {v.findings}
                          </p>
                        )}
                        {v.actions && (
                          <p className="mt-1 text-sm text-muted">
                            <span className="font-medium text-fg">Mesures prises&nbsp;:</span> {v.actions}
                          </p>
                        )}
                        {v.recommendations && (
                          <p className="mt-1 text-sm text-muted">
                            <span className="font-medium text-fg">Recommandations&nbsp;:</span> {v.recommendations}
                          </p>
                        )}
                        {v.products && (
                          <p className="mt-1 text-sm text-muted">
                            <span className="font-medium text-fg">Produits utilisés&nbsp;:</span> {v.products}
                          </p>
                        )}
                        {v.hasSignature && (
                          <div className="mt-2 flex items-end gap-3">
                            <Img
                              src={`/haccp/nuisibles/signature/${v.id}`}
                              alt={`Signature de ${v.signerName ?? "technicien"}`}
                              className="h-12 rounded-lg border border-border bg-white p-1"
                            />
                            <p className="text-xs text-muted">
                              Signé par {v.signerName} le {fmtDateTime(new Date(v.signedAt!))}
                            </p>
                          </div>
                        )}
                        <div className="mt-1 flex flex-wrap items-end gap-x-3">
                          {(v.documents.length > 0 || (canRecord && !v.cancelledAt)) && (
                            <div className="mt-1">
                              {v.documents.length > 0 && (
                                <p className="text-meta font-medium text-fg">Bon de passage</p>
                              )}
                              <PestDocs
                                kind="bon_passage"
                                targetId={v.id}
                                docs={v.documents}
                                canEdit={canRecord && !v.cancelledAt}
                                addLabel={v.documents.length ? "Ajouter" : "Joindre le bon"}
                              />
                            </div>
                          )}
                          {!v.cancelledAt && (
                            <div className="mt-2 flex grow flex-wrap items-center gap-3">
                              {!v.hasSignature && canRecord && (
                                <ActionForm
                                  action={renewSignLinkAction}
                                  hidden={{ id: v.id }}
                                  submit={
                                    v.signLinkValid
                                      ? "Nouveau lien de signature"
                                      : "Lien de signature pour le technicien"
                                  }
                                  className="space-y-0"
                                  buttonClass="inline-flex h-8 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
                                />
                              )}
                              {/* C01-046 : à droite, le motif d'annulation s'ouvre vers la gauche ; à gauche, il sortait de l'écran du téléphone. */}
                              {canManage && (
                                <div className="ml-auto">
                                  <CancelForm
                                    id={v.id}
                                    action={cancelVisitAction}
                                    quoi={`passage du ${fr(v.visitOn)}`}
                                  />
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        {v.cancelledAt && <p className="mt-2 text-xs text-muted">Annulé&nbsp;: {v.cancelReason}</p>}
                      </Card>
                    </li>
                  ))}
                </ul>
              </PhoneMore>
            )}
          </div>
          <div className="space-y-4 xl:self-start">
            {canRecord && (
              <PhoneFold label="Noter le passage du prestataire">
                <Card id="noter" className="scroll-mt-20">
                  <CardTitle>Noter un passage</CardTitle>
                  <ActionForm
                    uneFois
                    action={recordVisitAction}
                    hidden={{ establishmentId: est.id }}
                    submit="Enregistrer le passage"
                    reset
                  >
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label htmlFor="pv-day" required>
                          Date
                        </Label>
                        <Input
                          id="pv-day"
                          name="visitOn"
                          type="date"
                          required
                          defaultValue={todayParis()}
                          max={todayParis()}
                        />
                      </div>
                      <div>
                        <Label htmlFor="pv-kind">Type</Label>
                        <Select id="pv-kind" name="kind">
                          <option value="contrat">Passage du contrat</option>
                          <option value="curatif">Intervention ponctuelle</option>
                        </Select>
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="pv-tech">Technicien</Label>
                      <Input id="pv-tech" name="technicianName" maxLength={120} />
                    </div>
                    <div>
                      <Label htmlFor="pv-doc">Bon de passage (photo ou PDF)</Label>
                      <PhoneFileInput
                        id="pv-doc"
                        name="doc"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        multiple
                        required={false}
                        hint="Facultatif, 5 Mo en tout"
                      />
                      <p className="mt-1 text-xs text-muted">Vous pourrez en ajouter d&apos;autres sur le passage.</p>
                    </div>
                    <label className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg">
                      <input type="checkbox" name="signLink" value="1" defaultChecked className="mt-1" />{" "}
                      <span>
                        Le technicien complète son constat et signe sur un lien (téléphone ou tablette). Sinon,
                        remplissez ci-dessous.
                      </span>
                    </label>
                    <details>
                      <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
                        Constat (si vous le saisissez vous-même)
                      </summary>
                      <div className="mt-2 space-y-2">
                        <div>
                          <Label htmlFor="pv-act">Activité constatée</Label>
                          <Select id="pv-act" name="activity" defaultValue="">
                            <option value="">Le technicien la renseignera</option>
                            {ACTIVITIES.map((a) => (
                              <option key={a.code} value={a.code}>
                                {a.label}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <fieldset>
                          <legend className="text-meta font-medium text-fg">Nuisibles</legend>
                          <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-sm text-fg">
                            {PESTS.map((p) => (
                              <label key={p.code} className="flex items-center gap-2">
                                <input type="checkbox" name="pests" value={p.code} /> {p.label}
                              </label>
                            ))}
                          </div>
                        </fieldset>
                        <div>
                          <Label htmlFor="pv-f">Constat</Label>
                          <textarea id="pv-f" name="findings" maxLength={2000} rows={2} className={area} />
                        </div>
                        <div>
                          <Label htmlFor="pv-a">Mesures prises</Label>
                          <textarea id="pv-a" name="actions" maxLength={2000} rows={2} className={area} />
                        </div>
                        <div>
                          <Label htmlFor="pv-r">Recommandations</Label>
                          <textarea id="pv-r" name="recommendations" maxLength={2000} rows={2} className={area} />
                        </div>
                        <div>
                          <Label htmlFor="pv-p">Produits utilisés</Label>
                          <Input id="pv-p" name="products" maxLength={1000} />
                        </div>
                      </div>
                    </details>
                  </ActionForm>
                </Card>
              </PhoneFold>
            )}
            <Card id="contrat" className="scroll-mt-20">
              <CardTitle>Contrat du prestataire</CardTitle>
              {c && (
                <ul className="mb-3 space-y-1 text-sm">
                  <li>
                    <span className="font-semibold">{c.providerName}</span>
                    {c.certibiocideNumber
                      ? ` · Certibiocide n° ${c.certibiocideNumber}`
                      : " · n° Certibiocide : Donnée manquante"}
                  </li>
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
                  <li>
                    {c.hasPlan ? (
                      <a
                        href={`/haccp/nuisibles/plan/${c.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-accent hover:underline"
                      >
                        Voir le plan des pièges
                      </a>
                    ) : (
                      <span className="text-muted">Plan des pièges&nbsp;: Donnée manquante</span>
                    )}
                  </li>
                  <li className="pt-1">
                    <span className="text-meta font-medium text-fg">Contrat signé</span>
                    {!c.documents.length && !canManage ? (
                      <span className="text-muted"> : Donnée manquante</span>
                    ) : (
                      <PestDocs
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
                  <ContractForm key={c?.id ?? "nouveau"} establishmentId={est.id} c={c} p="pc" />
                </details>
              ) : (
                !c && <p className="text-sm text-muted">Donnée manquante.</p>
              )}
              {/* C01-158 : corriger le nom du contrat en cours changeait aussi le prestataire écrit sur tous les anciens passages. */}
              {canManage && c && (
                <details className="mt-2" data-nouveau-contrat>
                  <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
                    Changer de prestataire
                  </summary>
                  <p className="mt-2 text-xs text-muted">
                    Les passages déjà notés gardent le nom de {c.providerName}. Son contrat reste consultable
                    ci-dessous.
                  </p>
                  <ContractForm establishmentId={est.id} c={null} p="pc-n" />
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
                        {x.hasPlan && (
                          <a
                            href={`/haccp/nuisibles/plan/${x.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block font-medium text-accent hover:underline"
                          >
                            Voir le plan des pièges
                          </a>
                        )}
                        {x.documents.length > 0 && (
                          <PestDocs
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
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Le n° Certibiocide figure sur le certificat du technicien ou de l&apos;entreprise&nbsp;: demandez-le au
                prestataire. La fréquence des passages est celle du contrat, à valider avec votre plan de maîtrise
                sanitaire.
              </p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

/** Contrat en cours à modifier (`c`), ou contrat d'un nouveau prestataire (null) : l'ancien est alors gardé. */
function ContractForm({
  establishmentId,
  c,
  p,
}: {
  establishmentId: string;
  c: Awaited<ReturnType<typeof pestOverview>>["contract"];
  /** Préfixe des champs : deux formulaires peuvent être sur la page. */
  p: string;
}) {
  return (
    <ActionForm
      action={saveContractAction}
      hidden={{ establishmentId, id: c?.id ?? "" }}
      submit="Enregistrer le contrat"
      className="mt-2"
      reset={!c}
    >
      <OpenedSince />
      <div>
        <Label htmlFor={`${p}-name`} required>
          Prestataire
        </Label>
        <Input id={`${p}-name`} name="providerName" required maxLength={160} defaultValue={c?.providerName ?? ""} />
      </div>
      <div>
        <Label
          htmlFor={`${p}-cert`}
          aide="Le numéro du certificat obligatoire pour utiliser les produits contre les rongeurs et les insectes. Demandez-le à votre prestataire."
        >
          N° Certibiocide
        </Label>
        <Input id={`${p}-cert`} name="certibiocideNumber" maxLength={60} defaultValue={c?.certibiocideNumber ?? ""} />
      </div>
      <div className="grid grid-cols-2 gap-2">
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
        <Label htmlFor={`${p}-plan`}>Plan des pièges (photo ou PDF, 5&nbsp;Mo)</Label>
        <PhoneFileInput
          id={`${p}-plan`}
          name="trapPlan"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          required={false}
          hint="Facultatif, 5 Mo"
        />
      </div>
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
