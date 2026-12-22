"use client";
import { useState } from "react";
import { Alert, Button, Label } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { answerComment, type XhsFacts } from "@/lib/xiaohongshu/rules";

const SAMPLES = [
  { fr: "Carte en chinois ?", zh: "请问有中文菜单吗？" },
  { fr: "Horaires ?", zh: "你们几点营业？" },
  { fr: "Prix ?", zh: "人均多少钱？" },
  { fr: "Alipay ?", zh: "可以用支付宝吗？" },
];

/** Réponse proposée à un commentaire collé (v0.791) : rien n'est lu ni envoyé chez Xiaohongshu, rien n'est enregistré. */
export function XhsCommentHelper({ facts, today }: { facts: XhsFacts; today: string }) {
  const [text, setText] = useState("");
  const [copied, setCopied] = useState<"oui" | "non" | null>(null);
  const a = answerComment(text, facts, today);
  const change = (v: string) => {
    setText(v);
    setCopied(null);
  };
  return (
    <div className="space-y-3" data-xhs-comment>
      <div>
        <Label htmlFor="xhs-comment">Collez le commentaire reçu</Label>
        <textarea
          id="xhs-comment"
          rows={3}
          value={text}
          onChange={(e) => change(e.target.value)}
          className="w-full rounded-btn border border-border bg-surface px-3 py-2 text-base text-fg shadow-xs lg:text-sm"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">Essayer :</span>
        {SAMPLES.map((x) => (
          <Button key={x.fr} type="button" variant="secondary" size="sm" onClick={() => change(x.zh)}>
            {x.fr}
          </Button>
        ))}
      </div>
      {a && (
        <div className={cn("space-y-2 rounded-lg p-4", a.careful ? "bg-warning/10" : "bg-accent-soft")} data-xhs-answer>
          <p className="text-sm font-bold">{a.head}</p>
          <p className="text-body leading-relaxed wrap-anywhere" lang={a.french ? "zh" : "fr"}>
            {a.text}
          </p>
          <p className="text-sm">{a.french ? `En français : ${a.french}` : "Réponse en français."}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() =>
                void navigator.clipboard?.writeText(a.text).then(
                  () => setCopied("oui"),
                  () => setCopied("non"),
                )
              }
            >
              {copied === "oui" ? "Copiée" : "Copier la réponse"}
            </Button>
            <p className="flex-1 basis-48 text-sm">Collez-la ensuite sous le commentaire, dans Xiaohongshu.</p>
          </div>
          <div aria-live="polite">
            {copied === "non" && (
              <Alert tone="warning" title="Copie bloquée par le navigateur : sélectionnez le texte à la main." />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
