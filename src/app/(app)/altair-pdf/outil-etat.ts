/** AltaïrPDF : état et gestes de l'écran d'un outil (fichiers, envoi, pages, traitement). */
import { useCallback, useEffect, useRef, useState, type DragEvent, type RefObject } from "react";
import { pluriel } from "@/lib/format/pluriel";
import { useClientValue } from "@/lib/react/use-client-value";
import { optionShown, type ToolDef } from "@/lib/pdf-engine/catalog";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import { frBytes } from "@/lib/pdf-engine/limits";
import {
  previewPdfPagesAction,
  previewPdfPhotoAction,
  renderPdfPageAction,
  checkTextEditAction,
  previewTextEditsAction,
  runPdfToolAction,
} from "./actions";
import { packImages, type EditorImage } from "./editor-items";
import { useHistory } from "./history";
import { type AtRisk } from "./leaving";
import { STOPPED, sendFile } from "./sending";
import { wrongFile } from "./wrong-file";
import type { Edit } from "@/lib/pdf-engine/annotate";
import {
  AUTO_BYTES,
  type Picked,
  onIphone,
  readablePhoto,
  defaults,
  UPLOAD_CUT,
  expired,
  readImage,
  followJob,
  ACCEPTS_LABEL,
} from "./outil-commun";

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
    const room = tool.maxFiles - files.length;
    const wrong = arr.map((f) => wrongFile(f.name, tool)).find((m) => m !== null);
    const fit = arr.filter((f) => wrongFile(f.name, tool) === null);
    const tooBig = fit.filter((f) => f.size > maxFileBytes);
    setError(
      wrong
        ? wrong
        : tooBig.length
          ? `${tooBig.map((f) => f.name).join(", ")} : ${frBytes(maxFileBytes)} au plus.`
          : fit.length > room
            ? `${pluriel(tool.maxFiles, "fichier")} au plus pour cet outil.`
            : null,
    );
    const ok = fit.filter((f) => f.size <= maxFileBytes).slice(0, Math.max(0, room));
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

  const stop = useRef(false);
  /** Envoie chaque fichier en morceaux (une seule fois : il est gardé pour relancer). Progression réelle. */
  const upload = useCallback(
    async (again = false): Promise<string[] | null> => {
      const ids: string[] = [];
      const todo = files.filter((f) => again || !f.uploadId);
      const total = todo.reduce((s, f) => s + f.file.size, 0) || 1;
      let sent = 0;
      const next = [...files];
      stop.current = false;
      const failed = (message: string) => {
        // Les fichiers déjà arrivés ne sont pas renvoyés au prochain essai.
        setFiles(next);
        setError(message);
        return null;
      };
      for (const [n, p] of next.entries()) {
        if (p.uploadId && !again) {
          ids.push(p.uploadId);
          continue;
        }
        const got = await sendFile(
          p.file,
          (bytes) => {
            sent += bytes;
            setStep(`Envoi ${Math.round((sent / total) * 100)} %`);
          },
          { stopped: () => stop.current, onWait: () => setStep("Envoi : réseau coupé, nouvel essai…") },
        ).catch(() => ({ error: stop.current ? STOPPED : UPLOAD_CUT }));
        if ("error" in got) return failed(got.error === STOPPED ? STOPPED : `${p.file.name} : ${got.error}`);
        next[n] = { ...p, uploadId: got.uploadId };
        ids.push(got.uploadId);
      }
      setFiles(next);
      return ids;
    },
    [files],
  );

  // Un envoi est effacé du serveur après une heure : le navigateur a encore le fichier, il le renvoie sans rien demander
  // (sinon les ajouts en cours seraient perdus). Un seul renvoi à la fois.
  const resending = useRef<Promise<string[] | null> | null>(null);
  const resend = useCallback(
    () => (resending.current ??= upload(true).finally(() => (resending.current = null))),
    [upload],
  );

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
  const askPage = useCallback(
    async (page: number, reading: boolean) => {
      if (!firstUpload) return "Rechargez le fichier.";
      const ask = (uploadId: string) =>
        renderPdfPageAction({ uploadId, page, password: opts.password, ...(reading ? { reading } : {}) });
      try {
        let r = await ask(firstUpload);
        const ids = expired(r) ? await resend() : null;
        if (ids) {
          setStep(null);
          r = await ask(ids[0]!);
        }
        return r.ok ? r.render : r.message;
      } catch {
        return "La page n'a pas pu être chargée : vérifiez votre connexion.";
      }
    },
    [firstUpload, opts.password, resend],
  );
  const loadPage = useCallback((page: number) => askPage(page, false), [askPage]);
  const readPage = useCallback((page: number) => askPage(page, true), [askPage]);
  const checkFont = useCallback(
    async (line: { font: string; text: string }, text: string) => {
      if (!firstUpload) return "Rechargez le fichier.";
      try {
        const r = await checkTextEditAction({
          uploadId: firstUpload,
          password: opts.password,
          font: line.font,
          original: line.text,
          text,
        });
        return r.ok ? r.verdict : r.message;
      } catch {
        return "Police non vérifiée : vérifiez votre connexion.";
      }
    },
    [firstUpload, opts.password],
  );
  const previewEdits = useCallback(
    async (page: number, list: Edit[]) => {
      if (!firstUpload) return { error: "Rechargez le fichier." };
      const packed = packImages(list, images);
      try {
        const r = await previewTextEditsAction({
          uploadId: firstUpload,
          password: opts.password,
          page,
          modifs: JSON.stringify(packed.edits),
          imageIds: packed.images.map((m) => m.uploadId),
        });
        return r.ok ? { image: r.image } : { error: r.message };
      } catch {
        return { error: "Aperçu interrompu : vérifiez votre connexion." };
      }
    },
    [firstUpload, opts.password, images],
  );
  const addImage = async (picked: File) => {
    const file = await readablePhoto(picked);
    const max = tool.extraImages ?? 0;
    if (images.length >= max) return `${pluriel(max, "image")} au plus par document.`;
    if (file.size > maxFileBytes) return `${file.name} : ${frBytes(maxFileBytes)} au plus.`;
    let read = await readImage(file);
    const sent = await sendFile(file).catch(() => ({ error: "envoi interrompu, vérifiez votre connexion." }));
    if ("error" in sent) {
      if (read) URL.revokeObjectURL(read.url);
      return `${file.name} : ${sent.error}`;
    }
    if (!read) {
      const seen = await previewPdfPhotoAction(sent.uploadId);
      if (!seen.ok) return seen.message;
      read = { file, url: seen.photo.image, w: seen.photo.w, h: seen.photo.h };
    }
    const image = { ...read, uploadId: sent.uploadId };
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
    try {
      const ids = await upload();
      if (!ids) return;
      setStep("Traitement en cours…");
      const options = { ...opts };
      if (tool.pageOrder && order) options.ordre = order.join(",");
      const packed = packImages(edits, images);
      if (tool.editor) options.modifs = JSON.stringify(packed.edits);
      const send = (uploadIds: string[]) => runPdfToolAction({ tool: tool.id, uploadIds, options });
      let r = await send([...ids, ...packed.images.map((m) => m.uploadId)]);
      if (expired(r)) {
        const again = await resend();
        if (!again) return;
        for (const m of packed.images) {
          const got = await sendFile(m.file);
          if ("error" in got) return setError(`${m.file.name} : ${got.error}`);
          again.push(got.uploadId);
          setImages((c) => c.map((x) => (x.url === m.url ? { ...x, uploadId: got.uploadId } : x)));
        }
        setStep("Traitement en cours…");
        r = await send(again);
      }
      if (!r.ok) {
        if (r.reason === "mot_de_passe") setNeedPassword(true);
        setError(r.message);
        return;
      }
      const done = (result: PdfToolResult) => {
        setResult(result);
        setMade(asked);
        if (result.files.length) setSaved({ edits, order });
      };
      if ("result" in r) return done(r.result);
      setJobId(r.jobId);
      const end = await followJob(r.jobId, (s, n) => {
        setStep(s);
        setSeconds(n);
      });
      if (end.ok) return done(end.result);
      if (end.reason === "mot_de_passe") setNeedPassword(true);
      setError(end.message);
    } catch {
      setError("Le traitement a été interrompu : vérifiez votre connexion et réessayez.");
    } finally {
      setStep(null);
      setJobId(null);
      setSeconds(0);
    }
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
  const arreterEnvoi = () => {
    stop.current = true;
    setStep("Annulation");
  };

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
