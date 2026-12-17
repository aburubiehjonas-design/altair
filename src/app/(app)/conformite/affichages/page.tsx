import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  AUDIENCE_LABEL,
  OFFICIAL_MODEL_NOTE,
  POSTING_DISCLAIMER,
  POSTING_STATE_LABEL,
  POSTING_STATE_TONE,
  renderPostingBody,
  type PostingAudience,
} from "@/lib/compliance/postings";
import { listPostings } from "@/lib/services/compliance/compliance-postings";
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
import { postingPhotoAction, savePostingAction, validatePostingAction } from "./actions";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Affichages" };
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";

/** Générateur d'affichages (§15.10) : affiches à préparer, imprimer (A4, A3), photographier une fois posées et valider. */
export default async function AffichagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const manage = hasPermission(s.ctx, "compliance.manage");
  const est = scope.establishments.find((e) => e.id === scope.selection);
  const l = est ? await listPostings(s.ctx, est.id) : null;
  const pdf = (q: string) => `/conformite/affichages/pdf?e=${est?.id}&${q}`;
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Affichages"
        description="Préparez, imprimez et suivez les affiches destinées aux salariés et aux clients."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="af-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="af-e" name="e" defaultValue={scope.selection} className="min-w-48 text-meta">
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button className={buttonClass("secondary", "sm") + " h-10"}>Afficher</button>
            </form>
          ) : undefined
        }
      />
      <div className="mb-5">
        <Alert tone="warning" title="Modèles à valider par un professionnel">
          {POSTING_DISCLAIMER} Cette liste vient du cahier des charges d&apos;ALTAIR : elle n&apos;est ni officielle ni
          exhaustive, et aucune affiche n&apos;est déclarée obligatoire par ALTAIR. Un champ vide s&apos;imprime « À
          compléter ».
        </Alert>
      </div>
      {!l ? (
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
      ) : (
        <>
          <Card className="mb-5" data-testid="postings-download">
            <CardTitle hint="Une affiche par page">Télécharger tous mes affichages</CardTitle>
            <div className="flex flex-wrap gap-2">
              <a href={pdf("format=A4")} className={buttonClass("primary", "sm")}>
                Tout en A4
              </a>
              <a href={pdf("format=A3")} className={buttonClass("secondary", "sm")}>
                Tout en A3
              </a>
              <a href={pdf("format=A4&public=salaries")} className={small}>
                Salariés (A4)
              </a>
              <a href={pdf("format=A4&public=clients")} className={small}>
                Clients (A4)
              </a>
            </div>
          </Card>
          {(["salaries", "clients"] as PostingAudience[]).map((aud) => (
            <Card key={aud} className="mb-5">
              <CardTitle>{AUDIENCE_LABEL[aud]}</CardTitle>
              <ul className="divide-y divide-border">
                {l.postings
                  .filter((p) => p.model.audience === aud)
                  .map((p) => {
                    const k = `${aud}-${p.model.code}`;
                    return (
                      <li key={p.model.code} className="py-3 text-sm" data-posting={p.model.code}>
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                          <div className="min-w-0 sm:flex-1">
                            <p className="font-medium">{p.model.title}</p>
                            <p className="mt-0.5 text-xs text-muted">
                              {renderPostingBody(p.model, p.values).join(" · ")}
                            </p>
                            <p className="mt-0.5 text-xs text-muted">
                              Référence légale : à documenter · Emplacement : {p.record?.location ?? "à préciser"}
                              {p.record?.installedOn
                                ? ` · posée le ${p.record.installedOn.split("-").reverse().join("/")}`
                                : ""}
                            </p>
                            {p.model.officialModelWarning && (
                              <p className="mt-0.5 text-xs text-warning">{OFFICIAL_MODEL_NOTE}</p>
                            )}
                            {p.record?.validatedAt && (
                              <p className="mt-0.5 text-xs">
                                Validée par {p.record.validatedByName} le{" "}
                                {p.record.validatedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                              </p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={POSTING_STATE_TONE[p.state]}>{POSTING_STATE_LABEL[p.state]}</Badge>
                            <a href={pdf(`code=${p.model.code}&format=A4`)} className={small}>
                              A4
                            </a>
                            <a href={pdf(`code=${p.model.code}&format=A3`)} className={small}>
                              A3
                            </a>
                            {p.hasPhoto && (
                              <a
                                href={`/conformite/affichages/photo?e=${l.establishment.id}&code=${p.model.code}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={small}
                              >
                                Photo
                              </a>
                            )}
                          </div>
                        </div>
                        {manage && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-accent">
                              Personnaliser, photographier, valider
                            </summary>
                            <div className="mt-2 grid gap-3 lg:grid-cols-[2fr_1fr]">
                              <ActionForm
                                action={savePostingAction}
                                hidden={{ establishmentId: l.establishment.id, code: p.model.code }}
                                submit="Enregistrer"
                                className="rounded-xl border border-border bg-surface-2/60 p-4"
                                buttonClass={small}
                              >
                                {p.model.fields.map((f) => (
                                  <div key={f.key}>
                                    <Label htmlFor={`${k}-${f.key}`}>
                                      {f.label}
                                      {f.prefill ? " (automatique depuis ALTAIR, modifiable)" : ""}
                                    </Label>
                                    {f.long ? (
                                      <textarea
                                        id={`${k}-${f.key}`}
                                        name={`v_${f.key}`}
                                        rows={3}
                                        maxLength={4000}
                                        className={area}
                                        defaultValue={p.values[f.key] ?? ""}
                                        placeholder={f.placeholder}
                                      />
                                    ) : (
                                      <Input
                                        id={`${k}-${f.key}`}
                                        name={`v_${f.key}`}
                                        maxLength={4000}
                                        defaultValue={p.values[f.key] ?? ""}
                                        placeholder={f.placeholder}
                                      />
                                    )}
                                  </div>
                                ))}
                                <div className="grid gap-2 sm:grid-cols-2">
                                  <div>
                                    <Label htmlFor={`${k}-loc`}>Emplacement</Label>
                                    <Input
                                      id={`${k}-loc`}
                                      name="location"
                                      maxLength={200}
                                      defaultValue={p.record?.location ?? ""}
                                      placeholder="Ex. : vestiaire, entrée, comptoir"
                                    />
                                  </div>
                                  <div>
                                    <Label htmlFor={`${k}-inst`}>Posée le</Label>
                                    <Input
                                      id={`${k}-inst`}
                                      name="installedOn"
                                      type="date"
                                      defaultValue={p.record?.installedOn ?? ""}
                                    />
                                  </div>
                                </div>
                              </ActionForm>
                              <div className="space-y-3">
                                <ActionForm
                                  action={postingPhotoAction}
                                  hidden={{ establishmentId: l.establishment.id, code: p.model.code }}
                                  submit="Enregistrer la photo"
                                  className="rounded-xl border border-border bg-surface-2/60 p-4"
                                  buttonClass={small}
                                >
                                  <div>
                                    <Label htmlFor={`${k}-photo`}>Photo de l&apos;affiche posée</Label>
                                    <input
                                      id={`${k}-photo`}
                                      name="photo"
                                      type="file"
                                      accept="image/jpeg,image/png,image/webp"
                                      capture="environment"
                                      className="block w-full text-xs"
                                    />
                                  </div>
                                </ActionForm>
                                <ActionForm
                                  action={validatePostingAction}
                                  hidden={{ establishmentId: l.establishment.id, code: p.model.code }}
                                  submit="Valider en tant que responsable"
                                  className="rounded-xl border border-border bg-surface-2/60 p-4"
                                  buttonClass={small}
                                >
                                  <p className="text-xs text-muted">
                                    Exige la photo et tous les champs. Une modification ultérieure retire la validation.
                                  </p>
                                </ActionForm>
                              </div>
                            </div>
                          </details>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </Card>
          ))}
        </>
      )}
    </>
  );
}
