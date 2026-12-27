/** AltaïrPDF : résultat d'un outil, contrôles et enregistrement. */
import { useMemo, useState, type ReactNode } from "react";
import { CircleCheck, CircleX, Download, ExternalLink, FolderInput, Trash2, TriangleAlert } from "lucide-react";
import { useChanged } from "@/lib/react/use-changed";
import { pluriel } from "@/lib/format/pluriel";
import { Alert, Badge, Button, Card, Select, buttonClass } from "@/components/ui/primitives";
import type { PdfToolResult } from "@/lib/pdf-engine/run";
import type { CheckStatus, QcCheck } from "@/lib/pdf-engine/qc";
import { outOfDate, signatureVerdict, type SignatureCheck } from "@/lib/pdf-engine/signature-verdict";
import type { FinanceReport } from "@/lib/pdf-engine/finance-check";
import type { PdfInspection } from "@/lib/pdf-engine/inspect";
import { frBytes } from "@/lib/pdf-engine/limits";
import { eraseMyPdfFilesAction, saveToFilesAction } from "./actions";
import { sansBlocage } from "./outil-commun";

/** Montant décimal du moteur (« 160.30 ») affiché à la française (« 160,30 € »), sans passer par un flottant. */
const fr = (v: string | null | undefined) => (v ? `${v.replace(".", ",")} €` : "Donnée manquante");

const STATUS_ICON: Record<CheckStatus, ReactNode> = {
  ok: <CircleCheck className="h-4 w-4 text-success" aria-label="Contrôle réussi" />,
  attention: <TriangleAlert className="h-4 w-4 text-warning" aria-label="À vérifier" />,
  echec: <CircleX className="h-4 w-4 text-danger" aria-label="Échec" />,
};

const VERDICT: Record<CheckStatus, { tone: "success" | "warning" | "danger"; label: string }> = {
  ok: { tone: "success", label: "Contrôle qualité réussi" },
  attention: { tone: "warning", label: "Prêt, avec des points à vérifier" },
  echec: { tone: "danger", label: "Un fichier n'a pas passé le contrôle : il n'est pas proposé" },
};

function Checks({ checks }: { checks: QcCheck[] }) {
  const list = (
    <ul className="mt-2 space-y-1 text-xs" data-pdf-checks>
      {checks.map((c, i) => (
        <li key={i} className="flex items-start gap-1.5">
          {STATUS_ICON[c.status]}
          <span>
            <span className="font-medium">{c.label}</span>
            {c.detail ? <span className="text-muted"> · {c.detail}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
  // Tout est vert : les contrôles restent consultables d'un clic, sans allonger la page.
  if (checks.length > 1 && checks.every((c) => c.status === "ok"))
    return (
      <details className="mt-1 text-xs">
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-success lg:min-h-0">
          {STATUS_ICON.ok} {checks.length} contrôles réussis
        </summary>
        {list}
      </details>
    );
  return list;
}

/** L'archive qui contient tous les fichiers est proposée en premier : elle était tout en bas d'une longue liste. */
const archiveFirst = <T extends { mime: string }>(files: T[]) => {
  const zip = (f: T) => f.mime === "application/zip";
  return [...files.filter(zip), ...files.filter((f) => !zip(f))];
};

export function ResultView({
  result,
  canSave,
  establishments,
  defaultEstablishment,
  kinds,
}: {
  result: PdfToolResult;
  canSave: boolean;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
}) {
  const v = VERDICT[result.verdict];
  const hasFiles = result.files.length > 0 || result.rejected.length > 0;
  return (
    <div className="space-y-3" data-pdf-result={result.verdict}>
      {hasFiles && <Alert tone={v.tone} title={v.label} />}
      {result.notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted">
          {result.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
      {archiveFirst(result.files).map((f) => (
        <Card key={f.index} className="p-3" data-pdf-file>
          <div className="flex flex-wrap items-center gap-2">
            {/* Téléphone : le nom a sa ligne ; à côté des boutons, il n'en restait que deux lettres. */}
            <span className="min-w-0 break-words text-sm font-semibold max-sm:basis-full sm:flex-1">{f.name}</span>
            <span className="num text-xs text-muted max-sm:flex-1">{frBytes(f.size)}</span>
            <a
              href={`/altair-pdf/resultat?t=${result.token}&i=${f.index}`}
              className={buttonClass("primary", "sm")}
              data-pdf-download
            >
              <Download className="h-4 w-4" aria-hidden /> Télécharger
            </a>
            {/^(application\/pdf|image\/)/.test(f.mime) && (
              <a
                href={`/altair-pdf/resultat?t=${result.token}&i=${f.index}&voir=1`}
                target="_blank"
                rel="noopener"
                className={buttonClass("secondary", "sm")}
              >
                <ExternalLink className="h-4 w-4" aria-hidden /> Ouvrir
              </a>
            )}
            {canSave && result.token && /^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.mime) && (
              <SaveToFiles
                token={result.token}
                index={f.index}
                establishments={establishments}
                defaultEstablishment={defaultEstablishment}
                kinds={kinds}
              />
            )}
          </div>
          <Checks checks={f.checks} />
        </Card>
      ))}
      {result.rejected.map((r, i) => (
        <Card key={`r${i}`} className="border-danger/40 p-3" data-pdf-rejected>
          <p className="text-sm font-semibold text-danger">{r.name} : non proposé</p>
          <Checks checks={r.checks} />
        </Card>
      ))}
      <DataView data={result.data} />
      <p className="text-xs text-muted">
        {result.engines.join(" · ")} ·{" "}
        {Math.max(1, Math.round(result.durationMs / 100) / 10)
          .toString()
          .replace(".", ",")}{" "}
        s
      </p>
    </div>
  );
}

function SaveToFiles({
  token,
  index,
  establishments,
  defaultEstablishment,
  kinds,
}: {
  token: string;
  index: number;
  establishments: { id: string; name: string }[];
  defaultEstablishment: string | null;
  kinds: { code: string; label: string }[];
}) {
  const [openForm, setOpenForm] = useState(false);
  const page = defaultEstablishment ?? establishments[0]?.id ?? "";
  const [est, setEst] = useState(page);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(page)) setEst(page);
  const [kind, setKind] = useState(kinds[0]?.code ?? "autre");
  const [state, setState] = useState<string | null>(null);
  if (!establishments.length) return null;
  if (!openForm)
    return (
      <button type="button" onClick={() => setOpenForm(true)} className={buttonClass("secondary", "sm")} data-pdf-save>
        <FolderInput className="h-4 w-4" aria-hidden /> Mes fichiers
      </button>
    );
  return (
    <div className="flex w-full flex-wrap items-center gap-2 pt-2">
      {establishments.length > 1 && (
        <Select aria-label="Établissement" value={est} onChange={(e) => setEst(e.target.value)} className="w-auto">
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      )}
      <Select aria-label="Rangement" value={kind} onChange={(e) => setKind(e.target.value)} className="w-auto">
        {kinds.map((k) => (
          <option key={k.code} value={k.code}>
            {k.label}
          </option>
        ))}
      </Select>
      <Button
        type="button"
        size="sm"
        disabled={state === "…" || state === "Rangé"}
        onClick={async () => {
          setState("…");
          const r = await sansBlocage(saveToFilesAction({ token, index, establishmentId: est, kind }));
          setState(r.ok ? "Rangé" : r.message);
        }}
      >
        Ranger
      </Button>
      {state && state !== "…" && (
        <span className={`text-xs ${state === "Rangé" ? "text-success" : "text-danger"}`}>{state}</span>
      )}
    </div>
  );
}

const yes = (b: boolean) => (b ? "Oui" : "Non");

function DataView({ data }: { data: unknown }) {
  const d = data as { kind?: string } | null;
  if (!d?.kind) return null;
  if (d.kind === "analyse")
    return (
      <AnalyseView
        data={d as unknown as { info: PdfInspection; signatures: { signatures: SignatureCheck[] } | null }}
      />
    );
  if (d.kind === "signatures")
    return <SignaturesView sigs={(d as unknown as { report: { signatures: SignatureCheck[] } }).report.signatures} />;
  if (d.kind === "facture") return <FactureView report={(d as unknown as { report: FinanceReport }).report} />;
  if (d.kind === "ocr")
    return <OcrView data={d as unknown as { text: string; doubtful: { text: string; conf: number }[] }} />;
  if (d.kind === "comparaison")
    return (
      <CompareView
        data={
          d as unknown as {
            diff: { op: string; page: number; text: string }[];
            money: { op: string; page: number; text: string }[];
            moved: number;
            visual: { page: number; changed: boolean; where: string }[];
          }
        }
      />
    );
  return null;
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0">
      <span className="text-muted">{k}</span>
      <span className="text-right font-medium">{v}</span>
    </div>
  );
}

function AnalyseView({ data }: { data: { info: PdfInspection; signatures: { signatures: SignatureCheck[] } | null } }) {
  const i = data.info;
  if (i.locked) return <Alert tone="warning" title="Mot de passe d'ouverture : indiquez-le pour analyser le reste." />;
  const a = i.active;
  const active = [
    a.javascript && "scripts",
    a.openAction && "action à l'ouverture",
    a.launch && "lancement de programme",
    a.embeddedFiles && "pièces jointes",
    a.xfa && "formulaire XFA",
    a.richMedia && "multimédia",
    a.submitForm && "envoi de formulaire",
  ].filter(Boolean);
  const notEmbedded = i.fonts.filter((f) => !f.embedded);
  return (
    <Card className="p-3" data-pdf-analyse>
      <Row k="Pages" v={i.pages} />
      <Row k="Version PDF" v={i.pdfVersion ?? "Donnée manquante"} />
      <Row
        k="Protection"
        v={
          i.passwordKind === "ouverture"
            ? "Mot de passe d'ouverture"
            : i.passwordKind === "restrictions"
              ? "Restrictions (mot de passe propriétaire)"
              : "Aucune"
        }
      />
      {i.encryption && (
        <Row k="Chiffrement" v={`${i.encryption.method} ${i.encryption.bits} bits (R${i.encryption.revision})`} />
      )}
      {i.encryption && (
        <Row
          k="Droits"
          v={`Impression ${yes(i.permissions.print)} · Copie ${yes(i.permissions.copy)} · Modification ${yes(i.permissions.modify)} · Annotations ${yes(i.permissions.annotate)} · Formulaires ${yes(i.permissions.forms)} · Assemblage ${yes(i.permissions.assemble)}`}
        />
      )}
      <Row
        k="Pages avec texte"
        v={`${i.textPages.length} sur ${i.pages}${i.textPages.length < i.pages ? " (les autres sont scannées ou vides : OCR utile)" : ""}`}
      />
      <Row k="Images" v={i.imagesCount} />
      <Row
        k="Polices"
        v={`${i.fonts.length}${
          notEmbedded.length
            ? ` · non incorporées : ${notEmbedded
                .map((f) => f.name)
                .slice(0, 5)
                .join(", ")}`
            : " · toutes incorporées"
        }`}
      />
      <Row k="Champs de formulaire" v={i.formFields} />
      <Row k="Signets" v={i.outlines} />
      <Row
        k="Pièces jointes"
        v={
          i.attachments.length
            ? i.attachments.slice(0, 5).join(", ") +
              (i.attachments.length > 5 ? ` et ${pluriel(i.attachments.length - 5, "autre")}` : "")
            : "Aucune"
        }
      />
      <Row k="Contenu actif" v={active.length ? <Badge tone="warning">{active.join(", ")}</Badge> : "Aucun"} />
      <Row
        k="Structure"
        v={
          i.structure === "saine" ? (
            "Saine"
          ) : i.structure === "avertissements" ? (
            "Avertissements (réparable)"
          ) : (
            <Badge tone="danger">Abîmée : utilisez Réparer</Badge>
          )
        }
      />
      <Row k="Signatures numériques" v={a.signatures || "Aucune"} />
      {data.signatures && <SignaturesView sigs={data.signatures.signatures} />}
    </Card>
  );
}

/** « 2026-12-25T10:30 » → « 25/12/2026 à 10:30 ». */
const signedOn = (at: string) => {
  const [day, time] = at.split("T") as [string, string?];
  return `${day.split("-").reverse().join("/")}${time ? ` à ${time}` : ""}`;
};

function SignaturesView({ sigs }: { sigs: SignatureCheck[] }) {
  if (!sigs.length) return null;
  return (
    <div className="space-y-2" data-pdf-signatures>
      {sigs.map((s) => {
        const v = signatureVerdict(s);
        return (
          <Card key={s.index} className="p-3">
            <Badge
              className="whitespace-normal! rounded-lg"
              tone={
                v.status === "valide"
                  ? "success"
                  : v.status === "complete"
                    ? "warning"
                    : v.status === "inconnu"
                      ? "neutral"
                      : "danger"
              }
            >
              {v.label}
            </Badge>
            <Row k={s.kind === "horodatage" ? "Horodaté par" : "Signataire"} v={s.signer ?? "Donnée manquante"} />
            <Row
              k="Émetteur du certificat"
              v={`${s.issuer ?? "Donnée manquante"}${s.certificate?.selfSigned ? " (auto-signé)" : ""}`}
            />
            <Row
              k={s.kind === "horodatage" ? "Horodaté le" : "Signé le"}
              v={
                s.signedAt
                  ? `${signedOn(s.signedAt)}${s.timestamped ? "" : " (heure du signataire)"}`
                  : "Donnée manquante"
              }
            />
            {s.certificate && (
              <Row
                k="Certificat valable"
                v={`du ${s.certificate.validFrom.split("-").reverse().join("/")} au ${s.certificate.validTo.split("-").reverse().join("/")}${outOfDate(s) ? " : pas valable le jour de la signature" : ""}`}
              />
            )}
            <Row k="Confiance (liste européenne)" v="Non vérifiée" />
          </Card>
        );
      })}
    </div>
  );
}

function FactureView({ report }: { report: FinanceReport }) {
  const tone = report.verdict === "ok" ? "success" : report.verdict === "incoherent" ? "danger" : "warning";
  return (
    <Card className="p-3" data-pdf-facture={report.verdict}>
      <div className="mb-2 flex flex-wrap gap-3 text-sm">
        <span>
          HT <b className="num">{fr(report.totals.ht)}</b>
        </span>
        <span>
          TVA <b className="num">{fr(report.totals.tva)}</b>
        </span>
        <span>
          TTC <b className="num">{fr(report.totals.ttc)}</b>
        </span>
        <Badge tone={tone}>
          {report.verdict === "ok" ? "Cohérente" : report.verdict === "incoherent" ? "Incohérente" : "À vérifier"}
        </Badge>
      </div>
      <ul className="space-y-1 text-xs">
        {report.findings
          .filter((f) => f.status !== "ok" || f.kind !== "ligne")
          .map((f, i) => (
            <li key={i} className="flex items-start gap-1.5">
              {STATUS_ICON[f.status === "ok" ? "ok" : f.status === "incoherent" ? "echec" : "attention"]}
              <span>
                <span className="font-medium">{f.message}</span>
                {f.line ? (
                  <span className="text-muted">
                    {" "}
                    · ligne {f.line} : « {f.source} »
                  </span>
                ) : null}
                {f.suggestion ? <span className="text-muted"> · lecture possible : {f.suggestion}</span> : null}
              </span>
            </li>
          ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        {report.lines.length >= 2
          ? `${report.lines.length} lignes d'article vérifiées`
          : `${report.lines.length} ligne d'article vérifiée`}{" "}
        par le calcul.
      </p>
    </Card>
  );
}

function OcrView({ data }: { data: { text: string; doubtful: { text: string; conf: number }[] } }) {
  const doubt = useMemo(() => new Set(data.doubtful.map((w) => w.text)), [data.doubtful]);
  const parts = data.text.replace(/\f/g, "\n").split(/(\s+)/);
  return (
    <Card className="p-3" data-pdf-ocr>
      <p className="mb-2 text-xs text-muted">Mots surlignés : lecture incertaine, à relire ({data.doubtful.length}).</p>
      <pre
        tabIndex={0}
        role="group"
        aria-label="Texte lu"
        className="max-h-96 overflow-auto whitespace-pre-wrap text-sm"
      >
        {parts.slice(0, 20000).map((p, i) =>
          doubt.has(p) ? (
            <mark key={i} className="rounded bg-warning/20 px-0.5">
              {p}
            </mark>
          ) : (
            p
          ),
        )}
      </pre>
    </Card>
  );
}

function CompareView({
  data,
}: {
  data: {
    diff: { op: string; page: number; text: string }[];
    money: { op: string; page: number; text: string }[];
    moved: number;
    visual: { page: number; changed: boolean; where: string }[];
  };
}) {
  const [i, setI] = useState(0);
  const changed = data.visual.filter((v) => v.changed);
  return (
    <Card className="space-y-3 p-3" data-pdf-compare>
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone="success">+{data.diff.filter((d) => d.op === "add").length}</Badge>
        <Badge tone="danger">−{data.diff.filter((d) => d.op === "del").length}</Badge>
        <Badge tone={data.money.length ? "warning" : "neutral"}>
          {pluriel(data.money.length, "ligne")} avec montant changé
        </Badge>
        <span className="text-muted">
          Pages qui changent à l&apos;œil :{" "}
          {changed.length ? changed.map((v) => (v.where ? `${v.page} (${v.where})` : v.page)).join(", ") : "aucune"}
          {data.moved > 0 && `. ${pluriel(data.moved, "ligne déplacée", "lignes déplacées")}, texte inchangé`}
        </span>
      </div>
      {data.diff.length > 0 && (
        <>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              className={buttonClass("secondary", "sm")}
              onClick={() => setI(Math.max(0, i - 1))}
              disabled={i === 0}
            >
              Précédente
            </button>
            <span className="num">
              {i + 1} / {data.diff.length}
            </span>
            <button
              type="button"
              className={buttonClass("secondary", "sm")}
              onClick={() => setI(Math.min(data.diff.length - 1, i + 1))}
              disabled={i >= data.diff.length - 1}
            >
              Suivante
            </button>
          </div>
          <ul
            tabIndex={0}
            aria-label="Lignes changées"
            className="max-h-96 space-y-0.5 overflow-auto font-mono text-xs"
          >
            {data.diff.map((d, k) => (
              <li
                key={k}
                ref={(el) => {
                  if (k === i && el) el.scrollIntoView({ block: "nearest" });
                }}
                className={`rounded px-1 ${d.op === "add" ? "bg-success/10 text-success" : "bg-danger/10 text-danger"} ${k === i ? "ring-2 ring-accent" : ""}`}
              >
                {d.op === "add" ? "+" : "−"} p.{d.page} {d.text}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

/** « Effacer maintenant » : supprime tout de suite du serveur les fichiers déposés et produits de l'utilisateur. */
export function EraseNow({ onErased }: { onErased?: () => void }) {
  const [state, setState] = useState("idle");
  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={state === "busy"}
        data-pdf-erase
        onClick={async () => {
          setState("busy");
          const r = await sansBlocage(eraseMyPdfFilesAction());
          setState(r.ok ? "done" : r.message);
          if (r.ok) onErased?.();
        }}
      >
        <Trash2 className="h-4 w-4" aria-hidden /> Effacer maintenant
      </Button>
      <span className="text-xs text-muted" role="status">
        {state === "done" ? "Vos fichiers sont effacés." : state === "idle" || state === "busy" ? "" : state}
      </span>
    </div>
  );
}
