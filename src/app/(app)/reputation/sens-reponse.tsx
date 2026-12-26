import { replyInFrench } from "@/lib/reputation/replies-foreign";

/** Sous une réponse en langue étrangère : sa langue et ce qu'elle dit en français. Rien sous une réponse en français. */
export function SensReponse({ text, prepared = false }: { text: string | null; prepared?: boolean }) {
  const r = replyInFrench(text);
  if (!r) return null;
  return (
    <div className="mt-3 border-l-2 border-border pl-3 text-sm text-muted" data-reply-meaning>
      <span className="block text-xs font-semibold">
        {prepared ? "Réponse préparée" : "Réponse"} en {r.language}
        {r.meaning ? ", ce qu'elle dit :" : ""}
      </span>
      {r.meaning}
    </div>
  );
}
