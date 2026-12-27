import { isDeepStrictEqual } from "node:util";

type Preview = { confirmation_id: string; cart: { total: number } };

// Record only the separately observed prompt for this exact quote.
export function extraEvent(
  first: string,
  preview: Preview,
  reply: { prompt?: { kind: string; id: string }; preview?: Preview },
) {
  const { prompt } = reply;
  if (
    !first ||
    !preview.confirmation_id ||
    !(preview.cart.total > 2000) ||
    prompt?.kind !== "extra" ||
    !prompt.id ||
    prompt.id === first ||
    !isDeepStrictEqual(reply.preview, preview)
  )
    return;
  return {
    kind: "extra" as const,
    prompt: prompt.id,
    confirmation: preview.confirmation_id,
  };
}
