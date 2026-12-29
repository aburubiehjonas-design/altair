"use client";
import { useCallback, useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin } from "lucide-react";
import { CLOCK_KINDS, CLOCK_KIND_LABEL, nextAfterKept, serviceDay, type ClockKind } from "@/lib/team/clock";
import { offlinePunchBlocked } from "@/lib/team/geofence";
import { usePageGardee } from "@/lib/pwa/use-page-gardee";
import { useStored } from "@/lib/react/use-stored";
import { SignaturePad } from "@/components/ui/signature-pad";
import { lirePosition, type PositionTelephone } from "@/lib/web/position";
import { SessionPerdue, demanderJson } from "@/lib/web/demande-json";
import { KeptNotice } from "@/components/team/my-space/kept-punches";
import {
  ENVOYE,
  envoyerGardes,
  garder,
  heure,
  keptKey,
  pourSociete,
  readKept,
  reprendreAncienne,
  surveillerEnvoi,
} from "@/lib/web/pointages-gardes";
import { PUNCH_WAIT_MS, ROUTE_POINTAGE, type EnvoiPointage } from "./types";

/** Après un pointage réussi, l'écran repropose les boutons : l'appli reste souvent ouverte jusqu'à la pause ou au départ. */
const DONE_MS = 60_000;

const KIND_CLASS: Record<ClockKind, string> = {
  in: "bg-success",
  out: "bg-danger",
  break_start: "bg-warning",
  break_end: "bg-accent",
};

const SESSION =
  "Vous êtes déconnecté : votre pointage est gardé sur ce téléphone. Reconnectez-vous ici pour l'envoyer.";
/** ALTAIR a répondu mais n'a pas pu enregistrer (panne, pas un refus). */
class Panne extends Error {}

/** Appli laissée ouverte la nuit : la journée de service se relit au réveil de l'écran et chaque minute. */
const chaqueMinute = (onChange: () => void) => {
  const t = setInterval(onChange, 60_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(t);
    document.removeEventListener("visibilitychange", onChange);
  };
};
const journeeEnCours = () => serviceDay(new Date());

/** Boutons de pointage depuis le téléphone, avec contrôle de la zone quand l'établissement en a posé une. */
export function PhonePunch({
  userId,
  orgId,
  establishmentId,
  next,
  zoneRadius,
  preparedAt,
}: {
  userId: string;
  orgId: string;
  establishmentId: string;
  next: ClockKind[];
  zoneRadius: number | null;
  /** Quand ALTAIR a préparé l'écran : sans réseau, c'est une copie, et les boutons proposés datent de ce moment-là. */
  preparedAt: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [step, setStep] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  // RH-08 (v0.542) : signature au doigt à chaque pointage, comme à la borne.
  const [signature, setSignature] = useState("");
  const today = useSyncExternalStore(chaqueMinute, journeeEnCours, () => "");
  const kept = useStored(keptKey(userId));
  const queue = kept ? pourSociete(readKept(userId), orgId) : [];
  // Un pointage gardé compte déjà : après une arrivée sans réseau, la suite est la pause ou le départ, pas une 2e arrivée.
  const lastKept = queue.filter((x) => x.establishmentId === establishmentId).at(-1);
  // Copie ouverte sans réseau : un pointage fait depuis (borne, hier soir) n'y est pas. Le salarié choisit, le responsable valide.
  const unsure = usePageGardee(preparedAt) && !lastKept;
  const choices = lastKept ? nextAfterKept(lastKept, today) : unsure ? CLOCK_KINDS : next;
  const flush = useCallback(async () => {
    const r = await envoyerGardes(userId, orgId);
    if (r.envoyes) setResult({ ok: true, message: ENVOYE });
    if (r.deconnecte) setResult({ ok: false, message: SESSION });
    if (r.envoyes || r.refuses) router.refresh();
  }, [router, userId, orgId]);
  const punch = (kind: ClockKind) =>
    start(async () => {
      setResult(null);
      // L'heure du geste, pas celle de la fin de la recherche de position.
      const at = new Date().toISOString();
      let position: PositionTelephone | null = null;
      if (zoneRadius !== null) {
        setStep("Vérification de votre position…");
        position = await lirePosition(navigator.geolocation);
      }
      setStep("Enregistrement…");
      let r: EnvoiPointage;
      try {
        if (!navigator.onLine) throw new Error("hors ligne");
        // Les pointages gardés partent d'abord : l'ordre arrivée, pause, départ est conservé.
        await flush();
        if (pourSociete(readKept(userId), orgId).length) throw new Error("file en attente");
        r = await demanderJson<EnvoiPointage>(
          ROUTE_POINTAGE,
          { demande: "pointer", userId, establishmentId, kind, position, signature },
          PUNCH_WAIT_MS,
        );
        if (r.panne) throw new Panne();
      } catch (e) {
        const lost = e instanceof SessionPerdue;
        const cause = e instanceof Panne ? "ALTAIR a eu un problème" : "Pas de réseau";
        const blocked = lost ? null : offlinePunchBlocked(zoneRadius, position);
        if (blocked) {
          setStep(null);
          setResult({ ok: false, message: `${cause} et ${blocked}` });
          return;
        }
        // Réseau coupé, panne d'ALTAIR (ou réponse perdue) : le pointage est gardé et envoyé dès le retour du réseau.
        // Mémoire du téléphone pleine ou refusée (navigation privée) : jamais « gardée » quand elle ne l'est pas.
        const saved = garder(userId, { societe: orgId, establishmentId, kind, at, position, signature });
        r = saved
          ? {
              ok: !lost,
              message: lost
                ? SESSION
                : `${cause} : pointage « ${CLOCK_KIND_LABEL[kind]} » de ${heure(at)} gardé sur le téléphone. Il partira tout seul (à valider par votre responsable).`,
            }
          : {
              ok: false,
              message: `${cause}, et le téléphone n'a pas pu garder le pointage : pointez sur la borne ou prévenez votre responsable.`,
            };
      }
      setStep(null);
      setResult(r);
      if (r.ok) setSignature(""); // la zone de signature repart vide
      // Un refus aussi : les boutons dataient d'avant un pointage fait sur la borne, et proposaient encore le même.
      if (navigator.onLine) router.refresh();
    });
  useEffect(() => {
    if (!result?.ok) return;
    const t = setTimeout(() => setResult(null), DONE_MS);
    return () => clearTimeout(t);
  }, [result]);
  useEffect(() => {
    // Appli rouverte après une veille : l'état affiché peut dater de plusieurs heures.
    let hiddenAt = 0;
    const onVisible = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > DONE_MS) {
        setResult(null);
        if (navigator.onLine) router.refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [router]);
  useEffect(() => {
    reprendreAncienne(userId);
    return surveillerEnvoi(() => void flush());
  }, [flush, userId]);
  return (
    <div className="mt-4 grid gap-3" data-phone-punch>
      {zoneRadius !== null && (
        <p className="flex items-start gap-1.5 text-xs text-muted">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {/* Un seul bloc : traduite par le navigateur, la phrase se coupait en trois colonnes (tour 224). */}
          <span>
            Pointage accepté sur place seulement (zone de {zoneRadius} m). Votre position sert à ce contrôle puis
            n&apos;est pas gardée : seule la distance à l&apos;établissement est notée.
          </span>
        </p>
      )}
      <KeptNotice userId={userId} orgId={orgId} />
      {result && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`rounded-tile border px-4 py-3 text-sm font-medium ${result.ok ? "border-success/25 bg-success/8 text-success" : "border-danger/25 bg-danger/8 text-danger"}`}
          data-phone-result={result.ok ? "ok" : "error"}
        >
          {result.message}
          {result.message === SESSION && (
            <a href="/login?suite=/mon-planning/pointer" className="mt-1 flex min-h-11 items-center underline">
              Se reconnecter
            </a>
          )}
        </p>
      )}
      {step && (
        <p role="status" className="text-sm text-muted">
          {step}
        </p>
      )}
      {!result?.ok && choices.length > 0 && (
        <SignaturePad name="signature" label="Signez pour pointer" onChange={setSignature} />
      )}
      {!result?.ok && unsure && (
        <p className="text-sm text-muted" data-phone-unsure>
          Sans réseau, vos derniers pointages ne sont pas connus ici : choisissez ce que vous faites maintenant.
        </p>
      )}
      {!result?.ok &&
        choices.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => punch(k)}
            disabled={pending || !signature}
            className={`h-14 w-full rounded-2xl text-lg font-semibold text-white ${KIND_CLASS[k]} touch-manipulation disabled:opacity-50`}
          >
            {CLOCK_KIND_LABEL[k]}
          </button>
        ))}
      {!choices.length && (
        <p className="text-sm text-muted">Journée terminée : plus de pointage possible aujourd&apos;hui.</p>
      )}
    </div>
  );
}
