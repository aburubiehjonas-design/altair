/** AltaïrPDF : état et gestes de l'écran d'un outil (fichiers, envoi, pages, traitement). */
import { useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import { useClientValue } from "@/lib/react/use-client-value";
import { optionShown, type ToolDef } from "@/lib/pdf-engine/catalog";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import { previewPdfPagesAction } from "./actions";
import { type EditorImage } from "./editor-items";
import { useHistory } from "./history";
import { type AtRisk } from "./leaving";
import type { Edit } from "@/lib/pdf-engine/annotate";
import { AUTO_BYTES, type Picked, onIphone, readablePhoto, defaults, ACCEPTS_LABEL } from "./outil-commun";
import { envoyerImage, trierFichiers } from "./outil-ajouts";
import { useApercus } from "./outil-apercus";
import { useEnvoi } from "./outil-envoi";
import { lancerTraitement } from "./outil-traitement";

export interface ReglagesPanneau {
  tool: ToolDef;
  onBack: () => void;
  /** Ce que quitter l'outil ferait perdre, tenu à jour pour l'écran qui l'entoure. */
  riskRef: RefObject<AtRisk | null>;
  maxFileBytes: number;
  canSave: boolean;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
  fav: boolean;
  onFav: () => void;
}

export function usePanneau(props: ReglagesPanneau) {
  const { tool, riskRef, maxFileBytes } = props;
  const [files, setFiles] = useState<Picked[]>([]);
  const [opts, setOpts] = useState<Record<string, string>>(() => defaults(tool));
  const [needPassword, setNeedPassword] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PdfToolResult | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [over, setOver] = useState(false);
  const [order, setOrder] = useState<number[] | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [pageCount, setPageCount] = useState(0);
  const history = useHistory<Edit[]>([]);
  const { value: edits, set: setEdits, reset: resetEdits } = history;
  const [images, setImages] = useState<EditorImage[]>([]);
  const startOver = () => {
    resetEdits([]);
    for (const m of images) URL.revokeObjectURL(m.url);
    setImages([]);
  };
  const input = useRef<HTMLInputElement>(null);
  const heic = !useClientValue(onIphone, true);
  const resultBox = useRef<HTMLDivElement>(null);
  // Le résultat s'affiche au-dessus du bouton : sur un téléphone, il était hors de l'écran.
  useEffect(() => {
    if (result) resultBox.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [result]);
  const busy = step !== null;
  /** Dernier état enregistré : s'il n'a pas changé depuis, quitter ne perd rien. */
  const [saved, setSaved] = useState<{ edits: Edit[]; order: number[] | null } | null>(null);
  const moved = !!order && (order.length !== pageCount || order.some((p, i) => p !== i + 1));
  /** Texte en cours de frappe dans l'éditeur : il compte déjà comme un ajout. */
  const [writing, setWriting] = useState(false);
  const lost =
    writing || (edits.length && edits !== saved?.edits)
      ? "Vos ajouts sur ce PDF seront perdus."
      : tool.pageOrder && moved && order !== saved?.order
        ? "Le nouvel ordre des pages sera perdu."
        : null;
  useEffect(() => {
    riskRef.current = { files: files.length > 0, lost };
    return () => {
      riskRef.current = null;
    };
  }, [riskRef, files.length, lost]);

  /** Tout ce qui décide du résultat : s'il change après coup, le fichier proposé n'est plus le bon. */
  const asked = JSON.stringify([files.map((f) => f.id), opts, tool.pageOrder ? order : null, edits]);
  const [made, setMade] = useState<string | null>(null);
  const outdated = !!result && made !== null && made !== asked;

  const addFiles = async (list: FileList | File[]) => {
    // Ajouté pendant un envoi, un fichier disparaissait de la liste.
    if (busy) return;
    const arr: File[] = [];
    for (const f of [...list]) arr.push(tool.accepts === "pdf" ? f : await readablePhoto(f));
    const { ok, message } = trierFichiers(arr, tool, files.length, maxFileBytes);
    setError(message);
    // Rien de gardé : le travail en cours sur les fichiers déjà là n'a pas à être effacé.
    if (!ok.length) return;
    setFiles((cur) => [
      ...cur,
      ...ok.map((file) => ({ id: `${file.name}-${file.size}-${Math.random()}`, file, uploadId: null })),
    ]);
    setResult(null);
    setOrder(null);
    setThumbs([]);
    startOver();
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) void addFiles(e.dataTransfer.files);
  };

  const envoi = useEnvoi({ files, setFiles, setStep, setError });
  const { upload, resend, arreterEnvoi } = envoi;

  /** `quiet` : ouverture automatique ; seul un mot de passe manquant est dit, les numéros peuvent toujours être écrits. */
  const loadThumbs = async (quiet = false) => {
    setError(null);
    setStep("Envoi…");
    try {
      const ids = await upload();
      if (!ids) return;
      setStep("Miniatures…");
      const r = await previewPdfPagesAction({ uploadId: ids[0]!, password: opts.password });
      if (!r.ok) {
        if (r.reason === "mot_de_passe") setNeedPassword(true);
        if (!quiet || r.reason === "mot_de_passe") setError(r.message);
        return;
      }
      setThumbs(r.preview.thumbs);
      setPageCount(r.preview.pages);
      setOrder(Array.from({ length: r.preview.pages }, (_, i) => i + 1));
    } catch {
      setError("L'envoi a été interrompu : vérifiez votre connexion et réessayez.");
    } finally {
      setStep(null);
    }
  };

  const firstUpload = files[0]?.uploadId ?? null;
  const { loadPage, readPage, checkFont, previewEdits } = useApercus({
    firstUpload,
    password: opts.password,
    images,
    resend,
    setStep,
  });
  const addImage = async (picked: File) => {
    const image = await envoyerImage(picked, tool, images.length, maxFileBytes);
    if (typeof image === "string") return image;
    setImages((c) => [...c, image]);
    return { i: images.length, image };
  };
  // « Modifier » ouvre le PDF tout de suite, comme les outils où l'on choisit des pages : envoi + miniatures dès le choix du fichier.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const file = files[0];
    const always = !!(tool.editor || tool.reader);
    if (!file || files.length !== 1 || order || busy || error || opened.current === file.id) return;
    if (!always && !((tool.pageOrder || tool.pickPages) && file.file.size < AUTO_BYTES)) return;
    opened.current = file.id;
    queueMicrotask(() => void loadThumbs(!always));
  });

  const run = async () => {
    if (busy || (tool.editor && !edits.length)) return;
    if (files.length < tool.minFiles) {
      setError(tool.minFiles > 1 ? `Choisissez au moins ${tool.minFiles} fichiers.` : "Choisissez un fichier.");
      return;
    }
    setError(null);
    setResult(null);
    setStep("Envoi…");
    await lancerTraitement({
      tool,
      opts,
      order,
      edits,
      images,
      envoi,
      setStep,
      setSeconds,
      setJobId,
      setError,
      setNeedPassword,
      renommer: (url, uploadId) => setImages((c) => c.map((x) => (x.url === url ? { ...x, uploadId } : x))),
      done: (result) => {
        setResult(result);
        setMade(asked);
        if (result.files.length) setSaved({ edits, order });
      },
    });
  };

  const move = (i: number, d: -1 | 1) =>
    setFiles((cur) => {
      const n = [...cur];
      const j = i + d;
      if (j < 0 || j >= n.length) return cur;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });

  const pagesOpt = tool.options.find((o) => o.type === "pages" && optionShown(o, opts));
  const hasPasswordOpt = tool.options.some((o) => o.key === "password");

  const dropProps = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop,
  };
  const kindLabel = ACCEPTS_LABEL[tool.accepts];

  return {
    ...props,
    files,
    setFiles,
    opts,
    setOpts,
    needPassword,
    step,
    setStep,
    error,
    result,
    setResult,
    jobId,
    seconds,
    over,
    order,
    setOrder,
    thumbs,
    setThumbs,
    history,
    edits,
    setEdits,
    images,
    startOver,
    input,
    heic,
    resultBox,
    busy,
    writing,
    setWriting,
    lost,
    outdated,
    addFiles,
    loadThumbs,
    loadPage,
    readPage,
    checkFont,
    previewEdits,
    addImage,
    run,
    move,
    pagesOpt,
    hasPasswordOpt,
    dropProps,
    kindLabel,
    arreterEnvoi,
  };
}
export type Panneau = ReturnType<typeof usePanneau>;
