import { RULE_HELP, type RuleCode } from "@/lib/help/rules";
import { Bulle } from "./bulle";

/**
 * Bulle « ? » (AUTONOMIE-005, v0.412) : une phrase et sa source officielle, à côté de la règle. Remplace les longs
 * paragraphes d'explication.
 */
export function Hint({
  rule,
  text,
  className,
}: ({ rule: RuleCode; text?: never } | { text: string; rule?: never }) & { className?: string }) {
  if (!rule) return <Bulle className={className}>{text}</Bulle>;
  const { text: phrase, source } = RULE_HELP[rule];
  return (
    <Bulle name="Comprendre la règle" repere={rule} className={className}>
      {phrase}
      {source && (
        <a href={source.url} target="_blank" rel="noopener noreferrer" className="mt-1 block text-accent underline">
          {source.label}
        </a>
      )}
    </Bulle>
  );
}
