/** AltaïrPDF : icônes, formats acceptés, photos et suivi d'un traitement, communs aux écrans d'un outil. */
import {
  BookOpen,
  ArrowLeftRight,
  BadgeCheck,
  Calculator,
  Combine,
  Crop,
  Eraser,
  EyeOff,
  FileImage,
  FileMinus,
  FileOutput,
  FilePlus,
  FileStack,
  Presentation,
  FileText,
  FileType,
  GitCompare,
  Image as ImageIcon,
  Images,
  KeyRound,
  Layers,
  LayoutGrid,
  ListOrdered,
  Lock,
  LockOpen,
  Minimize2,
  Paperclip,
  Pencil,
  RotateCw,
  ScanText,
  Scissors,
  ShieldCheck,
  ShieldQuestion,
  Stamp,
  Table,
  TextSearch,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { GESTE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { type ToolDef } from "@/lib/pdf-engine/catalog";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import { type EditorImage } from "./editor-items";

export const ICONS: Record<string, LucideIcon> = {
  BookOpen,
  ArrowLeftRight,
  BadgeCheck,
  Calculator,
  Combine,
  Crop,
  Eraser,
  EyeOff,
  FileImage,
  FileMinus,
  FileOutput,
  FilePlus,
  FileStack,
  Presentation,
  FileText,
  FileType,
  GitCompare,
  Image: ImageIcon,
  Images,
  KeyRound,
  Layers,
  LayoutGrid,
  ListOrdered,
  Lock,
  LockOpen,
  Minimize2,
  Paperclip,
  Pencil,
  RotateCw,
  ScanText,
  Scissors,
  ShieldCheck,
  ShieldQuestion,
  Stamp,
  Table,
  TextSearch,
  Wrench,
};
export const Icon = ({ name, className = "h-5 w-5" }: { name: string; className?: string }) => {
  const C = ICONS[name] ?? FileText;
  return <C className={className} aria-hidden />;
};

/** Au-delà, les pages ne s'affichent qu'à la demande : l'envoi d'un gros scan prend du temps. */
export const AUTO_BYTES = 20 * 1024 * 1024;

export type Picked = { id: string; file: File; uploadId: string | null };

export const OFFICE_ACCEPT =
  ".docx,.docm,.doc,.odt,.rtf,.txt,.md,.html,.htm,.xlsx,.xlsm,.xls,.ods,.csv,.pptx,.pptm,.ppt,.odp";
// Pas de HEIC dans la liste d'un iPhone : sans lui, il donne tout seul un JPEG. Ailleurs, le serveur le convertit.
export const HEIC = ",.heic,.heif";
export const onIphone = () => /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 0;
export const acceptOf = (t: ToolDef) =>
  t.accepts === "office"
    ? OFFICE_ACCEPT
    : t.accepts === "pdf"
      ? "application/pdf,.pdf"
      : t.accepts === "image"
        ? "image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/tiff,.jpg,.jpeg,.png,.webp,.gif,.avif,.bmp,.tif,.tiff"
        : "application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/tiff,.tif,.tiff";

/** Photo HEIC d'un iPhone, convertie en JPEG par l'appareil lui-même (Safari sait la lire) ; sinon laissée telle quelle. */
export async function readablePhoto(f: File): Promise<File> {
  if (!/^image\/hei[cf]$/i.test(f.type) && !/\.hei[cf]$/i.test(f.name)) return f;
  const { photoFile, shrinkPhoto } = await import("@/lib/web/shrink-photo");
  const jpeg = await shrinkPhoto(f, { maxSide: 4096, quality: 0.92 });
  return jpeg === f ? f : photoFile(jpeg, f.name.replace(/\.[^.]*$/, ".jpg"), f.lastModified);
}

export function defaults(tool: ToolDef): Record<string, string> {
  const o: Record<string, string> = {};
  for (const s of tool.options) {
    if (s.type === "select") o[s.key] = s.default;
    else if (s.type === "number") o[s.key] = String(s.default);
    else if (s.type === "checkbox") o[s.key] = s.default ? "1" : "0";
    else if (s.type === "text") o[s.key] = s.default ?? "";
    else o[s.key] = "";
  }
  return o;
}

export const UPLOAD_CUT = "envoi interrompu. Vérifiez votre connexion et réessayez.";

export const duration = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** Le fichier déposé n'est plus sur le serveur (effacé après une heure). */
export const expired = (r: { ok: boolean; message?: string }) => !r.ok && !!r.message?.startsWith("Envoi expiré");

/** Image choisie dans l'éditeur : taille lue par le navigateur (orientation de la photo comprise). */
export async function readImage(file: File): Promise<Omit<EditorImage, "uploadId"> | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { file, url, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** Geste d'un bouton : réseau coupé ou panne du serveur, il rend un message ; sans cela, le bouton restait éteint sans rien dire. */
export const sansBlocage = <R extends { ok: boolean }>(envoi: Promise<R>) =>
  envoiSansCoupure<R | { ok: false; message: string }>(envoi, { ok: false, message: GESTE_COUPURE }).catch(() => ({
    ok: false as const,
    message: "Erreur technique : réessayez dans un instant.",
  }));

export type JobEnd = { ok: true; result: PdfToolResult } | { ok: false; message: string; reason?: string | null };

/**
 * Suit un traitement long jusqu'à sa fin. Une coupure de réseau (métro, veille du téléphone) n'arrête pas le travail :
 * la page redemande, et n'abandonne qu'après une minute sans réponse.
 */
export async function followJob(id: string, onStep: (step: string, seconds: number) => void): Promise<JobEnd> {
  let failures = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1200));
    try {
      const res = await fetch(`/altair-pdf/travail?id=${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const j = (await res.json()) as
        { state: "cours"; step: string; seconds: number } | { state: "fini"; value: JobEnd } | { state: "perdu" };
      failures = 0;
      if (j.state === "fini") return j.value;
      if (j.state === "perdu") return { ok: false, message: "Le traitement a été interrompu : relancez-le." };
      onStep(j.step, j.seconds);
    } catch {
      if (++failures > 50) return { ok: false, message: "Connexion perdue : vérifiez le réseau, puis relancez." };
    }
  }
}

export const ACCEPTS_LABEL: Record<ToolDef["accepts"], string> = {
  office: "Word, Excel, PowerPoint, OpenDocument, RTF, texte, CSV",
  pdf: "PDF",
  image: "JPG, PNG, WebP, GIF, AVIF, BMP",
  "pdf-ou-image": "PDF ou image",
};
