/**
 * Appel au modèle Claude (API Anthropic) derrière une petite couche ALTAIR : un seul point d'entrée, un transport simulé
 * pour les tests (ALTAIR_AI_TRANSPORT=mock), coût estimé au tarif public. Aucune donnée n'est envoyée sans clé configurée.
 */
import Anthropic from "@anthropic-ai/sdk";
import { toDecimal } from "@/lib/finance";

export const AI_MODEL = "claude-opus-5-5";
/** Tarif public lu le 28/11/2026 (dollars par million de jetons) : entrée, sortie, lecture et écriture du cache. */
export const AI_PRICE = { input: "4", output: "20", cacheRead: "0.2", cacheWrite: "5" } as const;

export type AiMessage = Anthropic.Beta.BetaMessage;
export type AiParam = Anthropic.Beta.BetaMessageParam;
export type AiTool = Anthropic.Beta.BetaTool;

export class AiProviderError extends Error {
  constructor(message: string, readonly code: "auth" | "rate" | "network" | "refusal" | "other") { super(message); }
}

const mock = () => process.env.ALTAIR_AI_TRANSPORT === "mock";

/** Coût estimé d'une réponse, en dollars (chaîne décimale). */
export function costUsd(u: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): string {
  const m = toDecimal("1000000");
  return toDecimal(u.input_tokens).mul(AI_PRICE.input)
    .add(toDecimal(u.output_tokens).mul(AI_PRICE.output))
    .add(toDecimal(u.cache_read_input_tokens ?? 0).mul(AI_PRICE.cacheRead))
    .add(toDecimal(u.cache_creation_input_tokens ?? 0).mul(AI_PRICE.cacheWrite))
    .div(m).toDecimalPlaces(6).toFixed(6);
}

function explain(e: unknown): AiProviderError {
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return new AiProviderError("Clé refusée par Anthropic : vérifiez-la ou créez-en une nouvelle.", "auth");
  if (e instanceof Anthropic.RateLimitError) return new AiProviderError("Trop de demandes en même temps : réessayez dans une minute.", "rate");
  if (e instanceof Anthropic.APIConnectionError) return new AiProviderError("Impossible de joindre le service d'IA depuis ALTAIR pour l'instant.", "network");
  if (e instanceof Anthropic.APIError) return new AiProviderError(`Le service d'IA a répondu par une erreur (${e.status ?? "?"}).`, "other");
  return new AiProviderError("Erreur inconnue du service d'IA.", "other");
}

/** Vérifie la clé sans rien facturer (lecture de la fiche du modèle). */
export async function checkKey(apiKey: string): Promise<void> {
  if (mock()) { if (apiKey.includes("refuse")) throw new AiProviderError("Clé refusée par Anthropic : vérifiez-la ou créez-en une nouvelle.", "auth"); return; }
  try { await new Anthropic({ apiKey, maxRetries: 1, timeout: 20_000 }).models.retrieve(AI_MODEL); } catch (e) { throw explain(e); }
}

/** Une étape de conversation (le modèle répond ou demande un outil). */
export async function complete(apiKey: string, req: { system: Anthropic.Beta.BetaTextBlockParam[]; tools: AiTool[]; messages: AiParam[] }): Promise<AiMessage> {
  if (mock()) return mockComplete(req.messages);
  try {
    return await new Anthropic({ apiKey, maxRetries: 2, timeout: 180_000 }).beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      system: req.system,
      tools: req.tools,
      messages: req.messages,
    });
  } catch (e) {
    throw explain(e);
  }
}

/** Transport simulé : demande l'outil « alertes », puis résume le résultat. */
function mockComplete(messages: AiParam[]): AiMessage {
  const last = messages[messages.length - 1]!;
  const blocks = Array.isArray(last.content) ? last.content : [];
  const result = blocks.find((b) => b.type === "tool_result") as Anthropic.Beta.BetaToolResultBlockParam | undefined;
  const usage = { input_tokens: 1200, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const base = { id: `msg_mock_${Date.now()}`, type: "message", role: "assistant", model: AI_MODEL, stop_sequence: null, stop_details: null, container: null, context_management: null, usage } as unknown as AiMessage;
  if (!result) return { ...base, stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_mock_1", name: "alertes", input: { etablissement: "tous" } }] } as unknown as AiMessage;
  const text = typeof result.content === "string" ? result.content : JSON.stringify(result.content);
  return { ...base, stop_reason: "end_turn", content: [{ type: "text", text: `Réponse simulée d'après l'outil alertes : ${text.slice(0, 160)}`, citations: null }] } as unknown as AiMessage;
}
