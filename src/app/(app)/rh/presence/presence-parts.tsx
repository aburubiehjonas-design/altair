/** Morceaux communs aux trois vues de la feuille de présence, au tableau comme au téléphone. */
import { Camera, PenLine } from "lucide-react";
import { Img } from "@/components/ui/img";
import { cn } from "@/components/ui/cn";
import {
  PROOF_LABELS,
  type PresenceDay,
  type PresencePunch,
  type PresenceProof,
  type PresenceSignature,
} from "@/lib/services/team/presence-sheet";
import { CLOCK_KIND_LABEL } from "@/lib/team/clock";
import { absenceLabel, fmtHours } from "@/lib/team/planning";
import { gridStyle } from "@/lib/team/planning-month-grille";
import type { MonthCellData } from "./month-rows";

export const WD = ["D", "L", "M", "M", "J", "V", "S"];
export const WD_LONG = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
export const wd = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/** Couleur de la preuve du jour (pastille). */
export const PROOF_DOT: Record<PresenceProof, string> = {
  emarge: "bg-ok",
  pointe: "bg-accent",
  valide: "bg-accent",
  absent: "bg-ko-bright",
  a_trancher: "bg-rust",
  a_valider: "bg-rust",
  manquant: "bg-ko-bright",
  a_venir: "bg-stone",
  absence: "",
  repos: "",
  aucun: "",
};
const SIGN_TONE = (s: PresenceSignature["status"]) =>
  s === "signe"
    ? "text-ok"
    : s === "aucun"
      ? "text-muted"
      : s === "partiel" || s === "envoye"
        ? "text-rust"
        : "text-ko-bright";
const SOURCE: Record<string, string> = {
  manuel: "saisi par le responsable",
  telephone: "téléphone",
  qr: "QR code",
  hors_ligne: "hors ligne",
};
const pngUrl = (png: Uint8Array) => `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
const stamp = (d: Date) =>
  new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);

export function SignatureCell({ sig }: { sig: PresenceSignature }) {
  return (
    <div className="flex flex-col items-start gap-0.5" data-presence-signature={sig.status}>
      {sig.png && sig.status === "signe" && (
        <Img src={pngUrl(sig.png)} alt="Signature du salarié" className="h-7 w-auto max-w-[80px] object-contain" />
      )}
      <div className="leading-tight">
        <p className={cn("text-xs font-semibold", SIGN_TONE(sig.status))}>{sig.label}</p>
        {(sig.signedAt || sig.detail) && (
          <p className="text-xs text-muted">
            {[sig.signedAt ? `le ${stamp(sig.signedAt)}` : "", sig.status === "partiel" ? sig.detail : ""]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </div>
    </div>
  );
}

/** Case d'un jour (vue mois) : heures réalisées, sinon prévues en gris, code d'absence, pastille de preuve (données compactes, rendu dans month-rows.tsx). */
export function monthCell(d: PresenceDay): MonthCellData {
  if (d.absences.length && !d.planned.length && !d.punches.length) {
    const g = gridStyle(d.absences[0]!.kind === "repos_hebdo" ? "rest" : d.absences[0]!.kind);
    return ["a", g.code, g.bg, g.fg, d.absences.map((a) => absenceLabel(a.kind)).join(", ")];
  }
  if (d.proof === "aucun") return null;
  const text = d.workedMin != null ? fmtHours(d.workedMin) : fmtHours(d.plannedMin);
  const label = d.incomplete ? `${PROOF_LABELS[d.proof]}, ${INCOMPLETE.toLowerCase()}` : PROOF_LABELS[d.proof];
  return ["h", text, d.workedMin != null, d.proof === "absent", PROOF_DOT[d.incomplete ? "a_valider" : d.proof], label];
}

export function ProofIcons({ p, proof }: { p: PresencePunch | null; proof: boolean }) {
  if (!p) return null;
  const cls = "inline-flex h-5 w-5 items-center justify-center rounded text-ok hover:bg-surface-2";
  return (
    <span className="ml-1 inline-flex gap-0.5 align-middle">
      {p.photo &&
        (proof ? (
          <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener" className={cls} title="Voir la photo">
            <Camera className="h-3.5 w-3.5" aria-label="Photo" />
          </a>
        ) : (
          <Camera className="h-3.5 w-3.5 text-ok" aria-label="Photo prise" />
        ))}
      {p.signature &&
        (proof ? (
          <a
            href={`/pointeuse/signature/${p.id}`}
            target="_blank"
            rel="noopener"
            className={cls}
            title="Voir la signature"
          >
            <PenLine className="h-3.5 w-3.5" aria-label="Signature" />
          </a>
        ) : (
          <PenLine className="h-3.5 w-3.5 text-ok" aria-label="Signature tracée" />
        ))}
    </span>
  );
}

/** Une journée de la vue semaine : prévu, absence, pointages, heures et ce qui manque. */
export function DayContent({ d, proof }: { d: PresenceDay; proof: boolean }) {
  return (
    <>
      {d.planned.length > 0 && (
        <p className="whitespace-nowrap text-muted" title="Prévu au planning">
          {d.planned.map((x) => `${x.start}–${x.end}`).join(" / ")}
        </p>
      )}
      {d.absences.map((a, i) => (
        <p key={i} className="font-semibold" style={{ color: gridStyle(a.kind).fg }}>
          {absenceLabel(a.kind)}
          {a.part !== "journee" ? " (½ j)" : ""}
        </p>
      ))}
      {(d.arrival || d.departure) && (
        <>
          <p className="mt-0.5 whitespace-nowrap">
            <span className="text-muted">Arr.</span> <span className="font-semibold">{d.arrival?.time ?? "?"}</span>
            <ProofIcons p={d.arrival} proof={proof} />
          </p>
          <p className="whitespace-nowrap">
            <span className="text-muted">Dép.</span> <span className="font-semibold">{d.departure?.time ?? "…"}</span>
            <ProofIcons p={d.departure} proof={proof} />
          </p>
        </>
      )}
      {d.workedMin != null && (
        <p className="num font-semibold">
          {fmtHours(d.workedMin)}
          {d.validated ? <span className="ml-1 font-normal text-muted">validé</span> : null}
        </p>
      )}
      {(d.proof === "manquant" || d.proof === "absent") && (
        <p className="font-semibold text-ko-bright">{PROOF_LABELS[d.proof]}</p>
      )}
      {d.proof === "a_trancher" && <p className="font-semibold text-rust">{PROOF_LABELS[d.proof]}</p>}
      <PendingPunches d={d} />
    </>
  );
}

/** Départ ou arrivée oublié : les heures montrées ne comptent que les périodes entières (tour 37). */
const INCOMPLETE = "Pointage incomplet";

/** Pointage incomplet, ou pointages faits hors ligne encore à accepter dans l'Émargement. */
export function PendingPunches({ d }: { d: PresenceDay }) {
  if (d.incomplete)
    return (
      <p className="font-semibold text-rust" data-presence-incomplete>
        {INCOMPLETE}
      </p>
    );
  if (!d.pending.length) return null;
  return (
    <p className="font-semibold text-rust" data-presence-pending={d.pending.length}>
      À valider : {d.pending.map((x) => `${CLOCK_KIND_LABEL[x.kind].toLowerCase()} ${x.time}`).join(", ")}
    </p>
  );
}

/** Un pointage de la vue jour, avec sa photo et sa signature. */
export function Punch({ p, proof }: { p: PresencePunch | null; proof: boolean }) {
  if (!p) return <span className="text-muted">—</span>;
  return (
    <div className="flex items-center gap-2">
      <span className="num font-semibold">{p.time}</span>
      {proof && p.photo && (
        <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
          <Img
            src={`/pointeuse/photo/${p.id}`}
            alt="Photo au pointage"
            className="h-10 w-10 rounded-md border border-border object-cover"
            loading="lazy"
          />
        </a>
      )}
      {proof && p.signature && (
        <a href={`/pointeuse/signature/${p.id}`} target="_blank" rel="noopener">
          <Img
            src={`/pointeuse/signature/${p.id}`}
            alt="Signature au pointage"
            className="h-10 w-20 rounded-md border border-border bg-white object-contain"
            loading="lazy"
          />
        </a>
      )}
      {!proof && (p.photo || p.signature) && <ProofIcons p={p} proof={false} />}
      {p.source !== "borne" && <span className="text-xs text-muted">({SOURCE[p.source] ?? p.source})</span>}
    </div>
  );
}

export function ProofBadge({ d }: { d: PresenceDay }) {
  return (
    <>
      <span
        className={cn(
          "inline-flex items-center gap-1.5 font-semibold",
          d.proof === "emarge"
            ? "text-ok"
            : d.proof === "manquant" || d.proof === "absent"
              ? "text-ko-bright"
              : d.proof === "a_valider" || d.proof === "a_trancher"
                ? "text-rust"
                : "text-fg",
        )}
      >
        {PROOF_DOT[d.proof] && <span className={cn("h-2 w-2 rounded-full", PROOF_DOT[d.proof])} aria-hidden />}
        {PROOF_LABELS[d.proof]}
      </span>
      <PendingPunches d={d} />
    </>
  );
}
