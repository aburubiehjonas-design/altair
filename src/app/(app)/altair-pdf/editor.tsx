"use client";
/**
 * ALTAÏR PDF, outil « Modifier » (v0.683) : la page en grand, les ajouts posés à la souris ou au doigt. Les positions sont
 * gardées en fractions de la page affichée ; le serveur les dessine dans le PDF (src/lib/pdf-engine/annotate.ts).
 * Rien n'est envoyé tant que l'utilisateur n'a pas appuyé sur « Enregistrer le PDF ».
 */
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, LoaderCircle } from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import type { Edit } from "@/lib/pdf-engine/annotate";
import type { PageRender } from "@/lib/pdf-engine/preview";
import type { FontVerdict, TextLine } from "@/lib/pdf-engine/text-edit";
import { HINT } from "./editor-commun";
import { useEtatEditeur, type EtatEditeur } from "./editor-etat";
import { FontSummary, SignaturePad } from "./editor-formes";
import {
  useGestesAjouts,
  useGestesLignes,
  useGestesObjets,
  useGestesPage,
  type GestesLignes,
  type GestesObjets,
  type GestesPage,
} from "./editor-gestes";
import type { EditorImage } from "./editor-items";
import { BarreOutils } from "./editor-outils";
import { PageEditee } from "./editor-page";
import type { EditHistory } from "./history";

/** Sous les outils : ce qui empêche ou complète le geste en cours. */
function Avis({ s, l, o, g }: { s: EtatEditeur; l: GestesLignes; o: GestesObjets; g: GestesPage }) {
  const { mode, r, edits, fixKey, shot, error } = s;
  const { sending, choisirImage } = o;
  return (
    <>
      {mode === "corriger" && r?.noted && (
        <Alert
          tone="warning"
          title="Le texte des tampons et des notes de cette page ne se corrige pas ici : changez-le dans le logiciel qui les a posés."
        />
      )}
      {mode === "corriger" && r && !r.lines.length && !r.noted && (
        <Alert
          tone="warning"
          title={
            r.sideways
              ? "Le texte de cette page est affiché couché : passez d'abord par « Pivoter », puis corrigez-le ici."
              : "Aucune ligne de texte sur cette page : c'est sans doute une image (scan). Passez d'abord par « Rendre un scan cherchable », ou ajoutez du texte par-dessus."
          }
        />
      )}
      <FontSummary edits={edits} verdicts={l.verdicts} />
      {fixKey && shot?.key === fixKey && shot.error && (
        <Alert tone="warning" title={`Aperçu exact indisponible : ${shot.error} Le PDF enregistré reste contrôlé.`} />
      )}
      {mode === "signer" && <SignaturePad strokes={g.sig} setStrokes={g.setSig} />}
      {mode === "image" && (
        <Button type="button" variant="secondary" disabled={sending} onClick={() => choisirImage(null)}>
          <ImagePlus className="h-4 w-4" aria-hidden /> Choisir une image
        </Button>
      )}
      {sending && (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Envoi de l&apos;image…
        </p>
      )}
      {error && <Alert tone="danger" title={error} />}
    </>
  );
}

function Vignettes({ s, pages, thumbs }: { s: EtatEditeur; pages: number; thumbs: string[] }) {
  const { page, setPage } = s;
  return (
    <ol className="hidden max-h-184 w-24 shrink-0 space-y-2 overflow-y-auto lg:block" aria-label="Pages">
      {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
        <li key={n}>
          <button
            type="button"
            onClick={() => setPage(n)}
            aria-current={page === n}
            className={`w-full rounded-btn bg-surface p-1 text-center text-xs ${page === n ? "ring-2 ring-accent" : "ring-1 ring-border"}`}
          >
            {thumbs[n - 1] ? (
              // eslint-disable-next-line @next/next/no-img-element -- vignette en data: URL produite par le serveur
              <img src={thumbs[n - 1]} alt={`Page ${n}`} className="mx-auto h-28 w-auto object-contain" />
            ) : (
              <span className="grid h-28 place-items-center text-muted">Page {n}</span>
            )}
            <span className="num">{n}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function ChangerDePage({ s, pages }: { s: EtatEditeur; pages: number }) {
  const { page, setPage } = s;
  return (
    <div className="mt-3 flex items-center justify-center gap-2 text-sm">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={page <= 1}
        onClick={() => setPage(page - 1)}
        aria-label="Page précédente"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Button>
      <span className="num">
        Page {page} / {pages}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={page >= pages}
        onClick={() => setPage(page + 1)}
        aria-label="Page suivante"
      >
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}

export function PdfEditor({
  pages,
  thumbs,
  loadPage,
  history,
  images,
  addImage,
  imageAccept,
  saveButton,
  checkFont,
  previewEdits,
  onTyping,
}: {
  pages: number;
  thumbs: string[];
  loadPage: (page: number) => Promise<PageRender | string>;
  history: EditHistory<Edit[]>;
  /** Images envoyées pour ce document : un ajout les désigne par leur rang. */
  images: EditorImage[];
  /** Envoie une image ; renvoie son rang et sa taille, ou un message. */
  addImage: (file: File) => Promise<{ i: number; image: EditorImage } | string>;
  /** Formats proposés au choix d'une image. */
  imageAccept: string;
  /** « Enregistrer », à portée de pouce sur téléphone (le grand bouton est tout en bas). */
  saveButton: ReactNode;
  /** Police qui écrira une ligne corrigée (demandée au serveur, montrée avant l'enregistrement). */
  checkFont: (line: TextLine, text: string) => Promise<FontVerdict | string>;
  /** Page rendue par le serveur avec ses lignes corrigées : exactement ce qui sera enregistré. */
  previewEdits: (page: number, edits: Edit[]) => Promise<{ image: string } | { error: string }>;
  /** Un texte est en cours de frappe, pas encore dans les ajouts. */
  onTyping: (on: boolean) => void;
}) {
  const s = useEtatEditeur({ loadPage, history, previewEdits, onTyping });
  const a = useGestesAjouts(s);
  const l = useGestesLignes(s, checkFont);
  const o = useGestesObjets(s, a, addImage);
  const g = useGestesPage(s, a, l);
  const { r } = s;
  return (
    <div className="space-y-3" data-pdf-editor>
      <BarreOutils s={s} a={a} o={o} imageAccept={imageAccept} saveButton={saveButton} />
      <p className="text-sm text-muted">{HINT[s.mode]}</p>
      <Avis s={s} l={l} o={o} g={g} />

      <div className="flex gap-3">
        {pages > 1 && <Vignettes s={s} pages={pages} thumbs={thumbs} />}
        <div className="min-w-0 flex-1">
          {!r ? (
            <div className="grid h-96 place-items-center text-sm text-muted">
              {s.unread ? (
                <div className="space-y-3 p-4 text-center" role="alert">
                  <p className="text-danger">
                    Page {s.page} : {s.unread}
                  </p>
                  <Button type="button" variant="secondary" onClick={s.retryPage} data-pdf-retry>
                    Réessayer
                  </Button>
                </div>
              ) : (
                <LoaderCircle className="h-5 w-5 animate-spin" aria-label="Page en cours d'affichage" />
              )}
            </div>
          ) : (
            <PageEditee s={s} r={r} a={a} l={l} o={o} g={g} images={images} />
          )}
          {pages > 1 && <ChangerDePage s={s} pages={pages} />}
        </div>
      </div>
    </div>
  );
}
