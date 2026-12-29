"use client";
/** Dépôt d'un document : fichiers choisis, lecture, pièce et dates proposées, envoi. */
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { formulaireRefuse } from "@/lib/web/poids-envoi";
import { useActionState, useEffect, useEffectEvent, useRef, useState, useTransition } from "react";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { inViewport, showToast } from "@/components/ui/toast";
import { trierPhotos } from "@/lib/web/photo-lisible";
import { shrinkInputPhoto, shrinkPhoto } from "@/lib/web/shrink-photo";
import { alreadyFiled, stillValid } from "@/lib/administratif/echeances";
import { redresserPages, reunirPhotos } from "@/lib/web/photos-pdf";
import { depositAction, readDocumentAction } from "./actions";

export type Piece = {
  code: string;
  label: string;
  many: boolean;
  /** Pièce à refaire régulièrement : sa date dit si elle est encore bonne. */
  ages?: boolean;
  /** Rapport d'un contrôle de sécurité : son résultat va au registre. */
  control?: boolean;
  /** Contrôle noté au registre, rapport pas encore déposé (AAAA-MM-JJ). */
  notedOn?: string;
  /** Document à remplacer, déjà choisi (venu par « Renouveler »). */
  replace?: string;
  /** `until` : échéance d'un fichier encore valable aujourd'hui (AAAA-MM-JJ). */
  docs: { id: string; label: string; until?: string; issued?: string; expires?: string }[];
};
const isPhoto = (f: File) => f.type.startsWith("image/");
const UNREADABLE = {
  abime:
    "Ce fichier semble abîmé : ALTAIR n'arrive pas à l'ouvrir, un contrôleur non plus. Vérifiez-le, ou déposez une autre copie.",
  format: "Ce fichier ne pourra pas être enregistré. Formats acceptés : PDF, JPEG, PNG ou WebP.",
};
/** Assez net pour lire un papier au format A4. */
const A4 = { maxSide: 2200, quality: 0.82 };
const EMPTY = { issuedOn: "", expiresOn: "" };

/** Le fichier remis droit et ses pages, ou `null` s'il reste tel quel (scan reçu, pages à l'envers sans certitude). */
async function redresser(f: File, from: File[], turn: 90 | 180 | 270) {
  if (isPhoto(f)) {
    const file = new File([await shrinkPhoto(f, { ...A4, turn })], f.name, { type: "image/jpeg" });
    return { file, pages: [file] };
  }
  if (from.length < 2 || turn === 180) return null;
  const pages = await redresserPages(from, turn);
  const done = await reunirPhotos(pages);
  return "file" in done ? { file: done.file, pages } : null;
}

export type DepotProps = {
  establishmentId: string;
  families: { label: string; pieces: Piece[] }[];
  initial: string;
};

export type Depot = ReturnType<typeof useDepot>;

export function useDepot({ families, initial }: Omit<DepotProps, "establishmentId">) {
  const pieces = families.flatMap((f) => f.pieces);
  const wanted = pieces.some((p) => p.code === initial) ? initial : "";
  // Venue par « Ajouter » ou « Renouveler » d'une pièce : son choix tient jusqu'au premier dépôt, la lecture ne le change pas.
  const fixed = useRef(!!wanted);
  // La pièce affichée vient de la lecture du fichier : elle ne vaut plus rien pour le fichier suivant.
  const guessed = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<string | null>(null);
  const [piece, setPiece] = useState(wanted);
  // Contrôle déjà noté au registre : sa date est proposée, le papier lu la remplace, la personne la corrige (C06-180).
  const notedOn = (code: string) => pieces.find((p) => p.code === code)?.notedOn ?? "";
  const [dates, setDates] = useState({ ...EMPTY, issuedOn: notedOn(wanted) });
  // Résultat du contrôle : `seen` si le rapport semble relever des défauts, à confirmer par la personne (C06-423).
  const [result, setResult] = useState("");
  const [seen, setSeen] = useState(false);
  const [over, setOver] = useState(false);
  const [found, setFound] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  // Plusieurs fichiers choisis d'un coup : le premier est dans le champ, les suivants attendent ici.
  const waiting = useRef<File[]>([]);
  const [left, setLeft] = useState(0);
  // Photos des pages du document en cours, d'origine : ajouter une page refait le PDF sans perdre en netteté.
  const [pages, setPages] = useState<File[]>([]);
  // Plusieurs photos d'un coup : les pages d'un même papier, ou des documents différents ? Seule la personne le sait.
  const [several, setSeveral] = useState<File[]>([]);
  const [merging, setMerging] = useState(false);
  const live = useRef<HTMLDivElement>(null);
  const [lit, startReading] = useTransition();
  // Lire un scan prend plusieurs secondes : la personne peut remplir elle-même, la lecture en cours ne touche alors plus à rien.
  const [skipped, setSkipped] = useState(false);
  const turn = useRef(0);
  const reading = lit && !skipped;
  const chosen = pieces.find((p) => p.code === piece);
  const proposed = !!chosen?.notedOn && dates.issuedOn === chosen.notedOn;
  // Renouvelé en avance : remplacer l'attestation en cours laisserait au contrôleur un papier pas encore valable (C05-105).
  const early = stillValid(chosen?.docs ?? [], dates.expiresOn);
  // Factures, bulletins : plusieurs papiers portent la même date, rien à en dire.
  const filed = alreadyFiled(chosen?.many ? [] : (chosen?.docs ?? []), dates);
  const pick = (from: File[] = []) => {
    const kept = guessed.current ? "" : piece;
    if (guessed.current) setPiece("");
    guessed.current = false;
    setResult("");
    setSeen(false);
    startReading(async () => {
      const el = input.current;
      const mine = ++turn.current;
      setWarn(null);
      if (!el?.files?.[0]) return setFile(null);
      await shrinkInputPhoto(el, A4);
      const f = el.files[0];
      setFile(f.name);
      const data = new FormData();
      data.set("file", f);
      // Trop lourd ou vide : pas de lecture, le message vient à l'enregistrement.
      const refused = formulaireRefuse(data);
      const g = refused ? null : await readDocumentAction(data).catch(() => null);
      if (mine !== turn.current) return;
      if (g?.turn) {
        // Photo couchée ou à l'envers : lue droite par le serveur, rangée droite aussi (C05-157, C05-158).
        const droit = await redresser(f, from, g.turn).catch(() => null);
        if (mine !== turn.current) return;
        if (droit) {
          const dt = new DataTransfer();
          dt.items.add(droit.file);
          el.files = dt.files;
          setPages(droit.pages);
        }
      }
      setWarn(
        refused ??
          (g?.locked
            ? "Ce PDF demande un mot de passe : un contrôleur ne pourra pas l'ouvrir. Déposez plutôt une copie sans mot de passe."
            : g?.unreadable
              ? UNREADABLE[g.unreadable]
              : !g?.duplicate
                ? null
                : "hidden" in g.duplicate
                  ? "Ce fichier est déjà dans ALTAIR, dans un document que votre accès ne montre pas."
                  : `Ce fichier est déjà dans ALTAIR : « ${g.duplicate.title} ». Inutile de le déposer à nouveau.`),
      );
      const known = g?.piece && pieces.some((p) => p.code === g.piece) ? g.piece : null;
      if (known && !fixed.current) {
        setPiece(known);
        guessed.current = true;
      }
      setDates({
        issuedOn: g?.issuedOn ?? notedOn(known && !fixed.current ? known : kept),
        expiresOn: g?.expiresOn ?? "",
      });
      setResult(g?.result ?? "");
      setSeen(!!g?.result);
      setFound(!!((known && !fixed.current) || g?.issuedOn || g?.expiresOn));
    });
  };
  /** Met un seul fichier dans le champ (l'envoi en porte un à la fois) puis le lit. */
  function put(f: File, from: File[] = isPhoto(f) ? [f] : []) {
    if (!input.current) return;
    const dt = new DataTransfer();
    dt.items.add(f);
    input.current.files = dt.files;
    setPages(from);
    setSkipped(false);
    // Page ajoutée : le document est déjà nommé et daté, une nouvelle lecture ferait attendre et effacerait la saisie.
    if (from.length > 1 && pages.length > 0) {
      setWarn(null);
      setFile(f.name);
    } else pick(from);
  }
  /** Réunit les photos en un seul document ; en cas d'échec, rien ne change et la raison s'affiche. */
  const join = async (photos: File[]) => {
    setMerging(true);
    const done = await reunirPhotos(photos).catch(() => ({
      probleme: "Les photos n'ont pas pu être réunies : réessayez, ou déposez-les une par une.",
    }));
    setMerging(false);
    if ("probleme" in done) return setWarn(done.probleme);
    setSeveral([]);
    put(done.file, photos);
  };
  /** Fichiers glissés à la souris : mêmes photos refusées qu'avec le bouton (`FileWeightGuard`). */
  const drop = async (files: FileList) => {
    const { bonnes, message } = await trierPhotos(Array.from(files));
    if (message) showToast(message, "erreur");
    if (bonnes.length) choose(bonnes);
  };
  const choose = (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []);
    setWarn(null);
    if (list.length > 1 && list.every(isPhoto)) {
      if (input.current) input.current.value = "";
      setFile(null);
      setPages([]);
      return setSeveral(list);
    }
    open(list);
  };
  const open = (list: File[]) => {
    const [first, ...rest] = list;
    setSeveral([]);
    waiting.current = rest;
    setLeft(rest.length);
    if (first) put(first);
    else {
      setPages([]);
      pick();
    }
  };
  const loadNext = useEffectEvent(() => {
    const next = waiting.current.shift();
    if (!next) return;
    setLeft(waiting.current.length);
    put(next);
  });
  const [s, action, pending] = useActionState(async (p: FormState, f: FormData) => {
    const r = await sansCoupure(depositAction, { uneFois: true })(p, f);
    if (r.status === "success") {
      if (input.current) input.current.value = "";
      setFile(null);
      setPages([]);
      setPiece("");
      fixed.current = false;
      guessed.current = false;
      setDates(EMPTY);
      setResult("");
      setSeen(false);
      setWarn(null);
    }
    return r;
  }, IDLE);
  useEffect(() => {
    if (s.status !== "success") return;
    // Le message du formulaire suffit s'il se voit ; il disparaît quand un autre fichier attend.
    if (s.message && (waiting.current.length || !inViewport(live.current))) showToast(s.message);
    // Fichier suivant : après la remise à zéro du formulaire que React fait à la fin de l'envoi, sinon elle le viderait.
    loadNext();
  }, [s]);
  /** Pièce choisie par la personne : la date notée au registre suit, sauf si elle en a déjà tapé une. */
  const choisirPiece = (code: string) => {
    guessed.current = false;
    setPiece(code);
    if (!dates.issuedOn || proposed) setDates({ ...dates, issuedOn: notedOn(code) });
  };
  /** Ne plus attendre la lecture : la personne remplit elle-même. */
  const sansAttendre = () => {
    turn.current++;
    setFound(false);
    setDates(EMPTY);
    setSkipped(true);
  };

  return {
    input,
    live,
    file,
    piece,
    dates,
    setDates,
    result,
    setResult,
    seen,
    over,
    setOver,
    found,
    warn,
    left,
    pages,
    several,
    merging,
    reading,
    chosen,
    proposed,
    early,
    filed,
    join,
    choose,
    drop,
    open,
    choisirPiece,
    sansAttendre,
    s,
    action,
    pending,
  };
}
