/** AltaïrPDF : écran d'un outil, ses fichiers et ses pages au centre, ses réglages à droite. */
import { ArrowDown, ArrowUp, ChevronLeft, FileText, LoaderCircle, Star, Upload, X } from "lucide-react";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { Alert, Button, buttonClass } from "@/components/ui/primitives";
import { optionShown } from "@/lib/pdf-engine/catalog";
import { frBytes } from "@/lib/pdf-engine/limits";
import { cancelPdfJobAction } from "./actions";
import { PdfEditor } from "./editor";
import { editLabel } from "./editor-commun";
import { PdfReader } from "./reader";
import { Icon, HEIC, acceptOf, duration } from "./outil-commun";
import { usePanneau, type Panneau, type ReglagesPanneau } from "./outil-etat";
import { OptionField, PageOrder } from "./outil-champs";
import { EraseNow, ResultView } from "./resultats";

/** Titre de l'outil, fichiers choisis, retour et favori. */
function EnTete({ p }: { p: Panneau }) {
  const { tool, onBack, fav, onFav, files } = p;
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2">
      <button type="button" onClick={onBack} className={buttonClass("ghost", "sm")} data-pdf-back>
        <ChevronLeft className="h-4 w-4" aria-hidden /> Outils
      </button>
      <span className="grid h-8 w-8 place-items-center rounded-btn bg-accent-soft text-accent">
        <Icon name={tool.icon} />
      </span>
      <h2 className="min-w-0 truncate max-sm:flex-1 font-semibold">{tool.label}</h2>
      {files.length > 0 && (
        <span className="hidden min-w-0 truncate text-sm text-muted sm:block">
          {files.length === 1
            ? `${files[0]!.file.name} · ${frBytes(files[0]!.file.size)}`
            : `${files.length} fichiers · ${frBytes(files.reduce((n, f) => n + f.file.size, 0))}`}
        </span>
      )}
      <button
        type="button"
        onClick={onFav}
        aria-pressed={fav}
        aria-label={fav ? "Retirer des favoris" : "Ajouter aux favoris"}
        className="ml-auto grid h-11 w-11 place-items-center rounded-full text-muted hover:text-warning lg:h-8 lg:w-8"
      >
        <Star className={`h-4 w-4 ${fav ? "fill-warning text-warning" : ""}`} aria-hidden />
      </button>
    </div>
  );
}

/** Un seul gros bouton tant qu'aucun fichier n'est choisi. */
function PremierChoix({ p }: { p: Panneau }) {
  const { tool, maxFileBytes, error, over, input, dropProps, kindLabel } = p;
  return (
    <div
      {...dropProps}
      className={`grid min-h-104 place-items-center p-8 text-center transition ${over ? "bg-accent-soft" : "bg-surface-2"}`}
      data-pdf-drop
    >
      <div>
        <span className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-btn bg-accent text-white">
          <Icon name={tool.icon} className="h-7 w-7" />
        </span>
        <p className="mb-1 text-2xl font-semibold">{tool.label}</p>
        <p className="mb-6 text-muted">{tool.hint}</p>
        <Button type="button" className="h-14 px-8 text-base" onClick={() => input.current?.click()}>
          <Upload className="h-5 w-5" aria-hidden /> {tool.maxFiles > 1 ? "Choisir les fichiers" : "Choisir le fichier"}
        </Button>
        <p className="mt-3 text-sm text-muted">
          ou glissez-{tool.maxFiles > 1 ? "les" : "le"} ici · {kindLabel} · {frBytes(maxFileBytes)} au plus
          {tool.maxFiles > 1 ? ` · ${tool.maxFiles} fichiers` : ""}
        </p>
        {error && (
          <div className="mx-auto mt-4 max-w-md text-left">
            <Alert tone="danger" title={error} />
          </div>
        )}
      </div>
    </div>
  );
}

/** Fichiers choisis : ordre et retrait. */
function ListeFichiers({ p }: { p: Panneau }) {
  const { files, setFiles, setResult, setOrder, setThumbs, startOver, busy, lost, move } = p;
  return (
    <ul className="divide-y divide-border rounded-card border border-border bg-surface" data-pdf-files>
      {files.map((p, i) => (
        <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
          <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{p.file.name}</span>
          <span className="num text-xs text-muted">{frBytes(p.file.size)}</span>
          {files.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={busy || i === 0}
                aria-label={`Monter ${p.file.name}`}
                className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-8 lg:w-8"
              >
                <ArrowUp className="h-4 w-4" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={busy || i === files.length - 1}
                aria-label={`Descendre ${p.file.name}`}
                className="grid h-11 w-11 place-items-center rounded-btn hover:bg-surface-2 disabled:opacity-30 lg:h-8 lg:w-8"
              >
                <ArrowDown className="h-4 w-4" aria-hidden />
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (lost && !(await askConfirm({ message: `Retirer ce fichier ? ${lost}`, confirmLabel: "Retirer" })))
                return;
              setFiles((cur) => cur.filter((x) => x.id !== p.id));
              setResult(null);
              setOrder(null);
              setThumbs([]);
              startOver();
            }}
            aria-label={`Retirer ${p.file.name}`}
            className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger disabled:opacity-30 lg:h-8 lg:w-8"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Éditeur du PDF, avec son bouton Enregistrer. */
function Editeur({ p }: { p: Panneau }) {
  const {
    order,
    thumbs,
    history,
    edits,
    images,
    heic,
    busy,
    writing,
    setWriting,
    loadPage,
    checkFont,
    previewEdits,
    addImage,
    run,
  } = p;
  if (!order) return null;
  return (
    <PdfEditor
      pages={order.length}
      thumbs={thumbs}
      loadPage={loadPage}
      history={history}
      images={images}
      addImage={addImage}
      imageAccept={`image/jpeg,image/png,image/webp${heic ? `,image/tiff,.tif,.tiff${HEIC}` : ""}`}
      saveButton={
        <Button
          type="button"
          size="sm"
          className="h-11"
          onClick={run}
          disabled={busy || (!edits.length && !writing)}
          data-pdf-save
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-label="Enregistrement" /> : "Enregistrer"}
        </Button>
      }
      checkFont={checkFont}
      previewEdits={previewEdits}
      onTyping={setWriting}
    />
  );
}

/** Pages à ranger, à choisir ou à regarder. */
function Pages({ p }: { p: Panneau }) {
  const { tool, opts, setOpts, order, setOrder, thumbs, busy, loadThumbs, pagesOpt } = p;
  return (
    <PageOrder
      thumbs={thumbs}
      order={order}
      setOrder={setOrder}
      onLoad={() => loadThumbs()}
      busy={busy}
      pick={
        tool.pageOrder
          ? undefined
          : pagesOpt
            ? {
                value: opts[pagesOpt.key] ?? "",
                onChange: (v) => setOpts((c) => ({ ...c, [pagesOpt.key]: v })),
              }
            : null
      }
    />
  );
}

/** Résultat, avec un avertissement s'il n'est plus à jour. */
function Resultat({ p }: { p: Panneau }) {
  const { tool, canSave, establishments, defaultEstablishment, kinds, result, resultBox, outdated } = p;
  if (!result) return null;
  return (
    <div ref={resultBox} className="scroll-mt-24 space-y-3">
      {outdated && (
        <Alert tone="warning" title="Ce résultat date d'avant vos derniers changements.">
          Touchez « {tool.editor ? "Enregistrer le PDF" : tool.label} » pour en tenir compte.
        </Alert>
      )}
      <ResultView
        result={result}
        canSave={canSave}
        establishments={establishments}
        defaultEstablishment={defaultEstablishment}
        kinds={kinds}
      />
    </div>
  );
}

/** Fichiers, pages et résultat. */
function Centre({ p }: { p: Panneau }) {
  const { tool, files, error, result, over, order, input, busy, readPage, dropProps } = p;
  return (
    <div
      {...dropProps}
      className={`min-w-0 space-y-4 p-4 transition lg:p-6 ${over ? "bg-accent-soft" : "bg-surface-2"}`}
      data-pdf-drop
    >
      {files.length > 0 && <ListeFichiers p={p} />}
      {files.length < tool.maxFiles && (
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          <Upload className="h-4 w-4" aria-hidden /> Ajouter {tool.maxFiles > 1 ? "des fichiers" : "un fichier"}
        </Button>
      )}
      {tool.editor && order && <Editeur p={p} />}
      {tool.reader && order && <PdfReader pages={order.length} loadPage={readPage} />}
      {(tool.editor || tool.reader) && !order && busy && (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Ouverture du PDF…
        </p>
      )}
      {!tool.editor && !tool.reader && (tool.pageOrder || (tool.accepts === "pdf" && files.length === 1)) && (
        <Pages p={p} />
      )}
      {error && <Alert tone="danger" title={error} />}
      {result && <Resultat p={p} />}
    </div>
  );
}

/** Ce qui a été ajouté dans l'éditeur, à retirer d'un geste. */
function Ajouts({ p }: { p: Panneau }) {
  const { edits, setEdits } = p;
  return (
    <div data-pdf-edits>
      <p className="mb-2 text-sm font-semibold">Ajouts ({edits.length})</p>
      {edits.length === 0 ? (
        <p className="text-sm text-muted">Rien pour l&apos;instant : choisissez un outil au-dessus de la page.</p>
      ) : (
        <ul className="max-h-72 divide-y divide-border overflow-auto rounded-card border border-border text-sm">
          {edits.map((e, i) => (
            <li key={i} className="flex items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1 truncate">
                {editLabel(e)}
                {"v" in e && e.t !== "champ" && e.v ? ` · ${e.v}` : ""}
                {e.t === "champ" ? ` · ${e.q ?? e.n}` : ""}
                {e.t === "remplacer" && !e.v ? " · ligne effacée" : ""}
              </span>
              <button
                type="button"
                onClick={() => setEdits((c) => c.filter((_, j) => j !== i))}
                aria-label={`Retirer ${editLabel(e)}`}
                className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-surface-2 hover:text-danger lg:h-8 lg:w-8"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Réglages de l'outil. Entrée dans un champ le lance, comme dans un formulaire. */
function Reglages({ p }: { p: Panneau }) {
  const { tool, files, opts, setOpts, needPassword, order, edits, busy, loadThumbs, run, hasPasswordOpt } = p;
  return (
    <div
      className="flex-1 space-y-3"
      onKeyDown={(e) => {
        const field = e.target;
        if (e.key !== "Enter" || !(field instanceof HTMLInputElement) || field.type === "checkbox") return;
        e.preventDefault();
        if (busy || files.length < tool.minFiles) return;
        if (!order && (tool.reader || tool.editor)) void loadThumbs();
        else if (!tool.reader && (!tool.editor || edits.length)) void run();
      }}
    >
      {tool.editor && <Ajouts p={p} />}
      {tool.options
        .filter((o) => optionShown(o, opts) && !(tool.pageOrder && o.key === "ordre" && order))
        .map((o) => (
          <OptionField
            key={o.key}
            spec={o}
            value={opts[o.key] ?? ""}
            onChange={(v) => setOpts((c) => ({ ...c, [o.key]: v }))}
          />
        ))}
      {needPassword && !hasPasswordOpt && (
        <OptionField
          spec={{ key: "password", label: "Mot de passe du document", type: "password" }}
          value={opts.password ?? ""}
          onChange={(v) => setOpts((c) => ({ ...c, password: v }))}
        />
      )}
    </div>
  );
}

/** Traitement long : durée et annulation. */
function TravailLong({ p }: { p: Panneau }) {
  const { setStep, jobId, seconds } = p;
  if (!jobId) return null;
  return (
    <div className="space-y-2" data-pdf-job>
      <p className="text-xs text-muted" role="status">
        En cours depuis {duration(seconds)}. Vous pouvez continuer à utiliser ALTAIR dans un autre onglet.
      </p>
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        data-pdf-cancel
        onClick={() => {
          setStep("Annulation");
          void cancelPdfJobAction(jobId);
        }}
      >
        Annuler
      </Button>
    </div>
  );
}

/** Lancer, annuler, effacer. */
function Boutons({ p }: { p: Panneau }) {
  const {
    tool,
    files,
    setFiles,
    needPassword,
    step,
    result,
    setResult,
    jobId,
    order,
    setOrder,
    setThumbs,
    edits,
    startOver,
    busy,
    writing,
    loadThumbs,
    run,
    arreterEnvoi,
  } = p;
  return (
    <div className="space-y-2">
      {!tool.reader && (
        <Button
          type="button"
          onClick={run}
          disabled={busy || files.length < tool.minFiles || (tool.editor && !edits.length && !writing)}
          className="h-12 w-full text-base"
          data-pdf-run
        >
          {busy ? (
            <>
              <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> {step}
            </>
          ) : tool.editor ? (
            "Enregistrer le PDF"
          ) : (
            tool.label
          )}
        </Button>
      )}
      {tool.reader && needPassword && !order && (
        <Button type="button" onClick={() => loadThumbs()} disabled={busy} className="h-12 w-full text-base">
          Ouvrir
        </Button>
      )}
      {busy && step?.startsWith("Envoi ") && (
        <Button type="button" variant="secondary" className="w-full" data-pdf-stop onClick={arreterEnvoi}>
          Annuler l&apos;envoi
        </Button>
      )}
      {busy && jobId && <TravailLong p={p} />}
      {!busy && (files.length > 0 || result) && (
        <EraseNow
          onErased={() => {
            setFiles([]);
            setResult(null);
            setOrder(null);
            setThumbs([]);
            startOver();
          }}
        />
      )}
      <p className="text-center text-xs text-muted">L&apos;original est gardé tel quel.</p>
    </div>
  );
}

export function ToolPanel(props: ReglagesPanneau) {
  const p = usePanneau(props);
  const { tool, files, input, heic, addFiles } = p;
  // Écran d'un outil (maquette validée par Jonas le 20/12) : d'abord un seul gros bouton pour choisir le fichier, puis
  // les fichiers et les pages au centre, les réglages à droite et le gros bouton en bas.
  return (
    <div data-pdf-panel={tool.id} className="rounded-card border border-border bg-surface" style={{ overflow: "clip" }}>
      <EnTete p={p} />
      <input
        ref={input}
        type="file"
        data-fichier-abime
        className="sr-only"
        accept={acceptOf(tool) + (heic && /image/.test(acceptOf(tool)) ? HEIC : "")}
        multiple={tool.maxFiles > 1}
        onChange={(e) => {
          if (e.target.files) void addFiles([...e.target.files]);
          e.target.value = "";
        }}
        data-pdf-input
        aria-label="Choisir des fichiers"
      />
      {files.length === 0 ? (
        <PremierChoix p={p} />
      ) : (
        <div className={tool.reader ? "" : "grid xl:grid-cols-[minmax(0,1fr)_22rem]"}>
          <Centre p={p} />
          <aside
            className={`border-t border-border p-5 ${tool.reader ? "" : "xl:border-l xl:border-t-0"}`}
            data-pdf-options
          >
            <div className={`flex flex-col gap-4 xl:sticky xl:top-24 ${tool.reader ? "" : "xl:min-h-112"}`}>
              {/* Entrée dans un champ lance l'outil, comme dans un formulaire. */}
              <Reglages p={p} />
              <Boutons p={p} />
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
