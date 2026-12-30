import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { StagedRows } from "@/components/ui/staged-rows";
import { OpenedSince } from "@/components/ui/opened-since";
import type { Metadata } from "next";
import Link from "next/link";
import { Download, FileText, Printer } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { photoPage } from "@/lib/social/photo-order";
import { parisDay } from "@/lib/social/rules";
import { Pager } from "@/components/ui/pager";
import { listArchivedMarketingFiles, listMarketingFiles } from "@/lib/services/marketing/marketing-files";
import { FILE_KINDS, frSize, isFileKind, kindLabel, matchesSearch } from "@/lib/fichiers/rules";
import { ActionForm } from "@/components/ui/action-form";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import { Badge, Card, EmptyState, Input, Label, PageHeader, Select } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { archiveFileAction, restoreFileAction, updateFileAction } from "./actions";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Mes fichiers" };

const frDate = (d: string) => d.split("-").reverse().join("/");
const chip = "inline-flex h-11 lg:h-8 items-center gap-1.5 rounded-full border px-3 text-sm";
const small =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-10";

/**
 * Mes fichiers (Marketing, v0.523) : menus, affiches et visuels d'événement finis (faits ailleurs),
 * rangés au même endroit pour les réimprimer. Rien ne se modifie ici : on dépose, on retrouve, on ouvre, on télécharge.
 */
export default async function MesFichiersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("marketing.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "marketing.manage");
  const kind = isFileKind(sp.t) ? sp.t : null;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const all = await listMarketingFiles(s.ctx, est.id);
  const removed = manage ? await listArchivedMarketingFiles(s.ctx, est.id) : [];
  const rows = all.filter((f) => (!kind || f.kind === kind) && matchesSearch(`${f.title} ${f.fileName}`, q));
  const { items, page, pages } = photoPage(rows, sp.p);
  const count = (k: string | null) => all.filter((f) => !k || f.kind === k).length;
  const href = (t: string | null) => {
    const p = new URLSearchParams({ e: est.id });
    if (t) p.set("t", t);
    if (q) p.set("q", q);
    return `/mes-fichiers?${p.toString()}`;
  };

  return (
    <>
      <PageHeader
        eyebrow="Marketing · Mes fichiers"
        title="Mes fichiers"
        description="Menus et affiches prêts à réimprimer. Photos à publier : Google › Mes photos."
        actions={<EstablishmentPicker action="/mes-fichiers" establishments={scope.establishments} selected={est.id} />}
      />

      {manage && (
        <Card className="mb-6" data-files-add>
          <UploadForm establishmentId={est.id} defaultKind={kind} />
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <nav className="flex flex-wrap gap-2" aria-label="Rangement">
          {[{ code: null, label: "Tous" }, ...FILE_KINDS].map((k) => (
            <Link
              key={k.code ?? "tous"}
              href={href(k.code)}
              aria-current={k.code === kind ? "page" : undefined}
              data-files-kind={k.code ?? "tous"}
              className={`${chip} ${k.code === kind ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:bg-surface-2"}`}
            >
              {k.label}
              <span className="num text-xs opacity-80">{count(k.code)}</span>
            </Link>
          ))}
        </nav>
        <form
          method="get"
          action="/mes-fichiers"
          className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto"
          role="search"
        >
          <input type="hidden" name="e" value={est.id} />
          {kind && <input type="hidden" name="t" value={kind} />}
          <label htmlFor="mf-q" className="sr-only">
            Rechercher
          </label>
          <Input
            key={q}
            id="mf-q"
            name="q"
            enterKeyHint="search"
            maxLength={80}
            defaultValue={q}
            type="search"
            placeholder="Rechercher"
            className="w-full sm:w-48"
          />
        </form>
      </div>

      {rows.length === 0 ? (
        <EmptyState title={all.length ? "Aucun fichier ne correspond" : "Aucun fichier rangé"}>
          {all.length ? (
            <>
              {q ? `Rien pour « ${q} »${kind ? " dans ce rangement" : ""}. ` : "Rien dans ce rangement. "}
              <Link href={`/mes-fichiers?e=${est.id}`} className="text-accent underline">
                Revoir tous les fichiers
              </Link>
            </>
          ) : (
            "Déposez vos menus, affiches et visuels d'événement en PDF ou en image : vous les retrouverez ici pour les réimprimer."
          )}
        </EmptyState>
      ) : (
        <ul
          id="fichiers"
          className="grid scroll-mt-20 grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4"
          data-files-list
        >
          <StagedRows
            first={8}
            rows={items.map((f) => (
              <li
                key={f.id}
                className="flex min-w-0 overflow-hidden rounded-card sm:flex-col border border-border bg-surface shadow-xs"
                data-file
              >
                <a
                  href={`/mes-fichiers/${f.id}`}
                  target="_blank"
                  rel="noopener"
                  className="relative grid min-h-32 w-24 shrink-0 place-items-center overflow-hidden bg-surface-2 sm:aspect-[4/3] sm:min-h-0 sm:w-auto"
                  aria-label={`${f.mime.startsWith("image/") ? "Ouvrir" : "Ouvrir le PDF"} ${f.title}`}
                >
                  {f.mime.startsWith("image/") ? (
                    <PhotoOuMot
                      src={`/mes-fichiers/${f.id}?vignette=1`}
                      alt=""
                      loading="lazy"
                      className="absolute inset-0 h-full w-full object-contain"
                    />
                  ) : (
                    <span className="flex flex-col items-center gap-1 text-muted">
                      <FileText className="h-10 w-10" aria-hidden />
                      <span className="text-xs font-semibold">PDF</span>
                    </span>
                  )}
                </a>
                <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                  <div className="min-w-0">
                    <p className="line-clamp-3 font-semibold wrap-anywhere" title={f.title}>
                      {f.title}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <Badge tone="neutral">{kindLabel(f.kind)}</Badge>
                      {f.fileDate && <span className="num">{frDate(f.fileDate)}</span>}
                      <span className="num">{frSize(f.size)}</span>
                    </p>
                  </div>
                  <div className="mt-auto flex flex-wrap gap-2">
                    <a href={`/mes-fichiers/${f.id}`} target="_blank" rel="noopener" className={small} data-file-open>
                      <Printer className="h-4 w-4" aria-hidden />
                      Ouvrir
                    </a>
                    <a href={`/mes-fichiers/${f.id}?dl=1`} className={small} data-file-download>
                      <Download className="h-4 w-4" aria-hidden />
                      Télécharger
                    </a>
                  </div>
                  {manage && (
                    <details className="text-sm">
                      <summary className="cursor-pointer text-muted hover:text-fg">Modifier</summary>
                      <DansLeVolet>
                        <div className="mt-2 space-y-3">
                          <ActionForm action={updateFileAction} hidden={{ id: f.id }} submit="Enregistrer">
                            <OpenedSince />
                            <div>
                              <Label htmlFor={`t-${f.id}`}>Nom</Label>
                              <Input id={`t-${f.id}`} name="title" defaultValue={f.title} maxLength={120} required />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <Label htmlFor={`k-${f.id}`}>Rangement</Label>
                                <Select id={`k-${f.id}`} name="kind" defaultValue={f.kind}>
                                  {FILE_KINDS.map((k) => (
                                    <option key={k.code} value={k.code}>
                                      {k.one}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div>
                                <Label htmlFor={`d-${f.id}`}>Date</Label>
                                <Input id={`d-${f.id}`} name="fileDate" type="date" defaultValue={f.fileDate ?? ""} />
                              </div>
                            </div>
                          </ActionForm>
                          <ActionForm
                            action={archiveFileAction}
                            hidden={{ id: f.id }}
                            submit="Retirer"
                            pending="…"
                            confirm={`Retirer « ${f.title} » de Mes fichiers ? Vous pourrez le remettre depuis « Fichiers retirés », en bas de la page.`}
                            buttonClass="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-danger hover:bg-surface-2 lg:h-10"
                          />
                        </div>
                      </DansLeVolet>
                    </details>
                  )}
                </div>
              </li>
            ))}
          />
        </ul>
      )}
      <Pager
        page={page}
        pages={pages}
        href={(n) => `${href(kind)}${n > 1 ? `&p=${n}` : ""}#fichiers`}
        label="Pages des fichiers"
        className="mt-4"
      />
      {removed.length > 0 && (
        <details className="mt-6 text-sm" data-files-removed>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted hover:text-fg">
            Fichiers retirés ({removed.length === 30 ? "30 derniers" : removed.length})
          </summary>
          <ul className="mt-2 divide-y divide-border rounded-card border border-border bg-surface px-3">
            {removed.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{f.title}</span>
                  <span className="block text-xs text-muted">Retiré le {frDate(parisDay(f.archivedAt))}</span>
                </span>
                <ActionForm
                  action={restoreFileAction}
                  hidden={{ id: f.id }}
                  submit="Remettre"
                  pending="…"
                  className="shrink-0"
                  buttonClass="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:bg-surface-2 lg:h-10"
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
