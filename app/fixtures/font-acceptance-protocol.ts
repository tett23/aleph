import { ktavCompositionRoles, type ComposeOutcome, type CompositeKind, type KtavFont, type Recipe } from "../library-ktav-compose.ts";
import type { FontBatchView } from "../font-batch-inspect.ts";

type CatalogSource = "catalog" | "import" | "system";

export type FontAcceptanceOperations = {
  search: {args: {query: string; source: CatalogSource}; value: {fonts: KtavFont[]}};
  searchEmoji: {args: {query: string; source: CatalogSource | "local-preview"}; value: KtavFont[]};
  render: {args: {id: string; text: string}; value: ArrayBuffer};
  inspect: {args: {id: string}; value: FontBatchView};
  compose: {args: {recipe: Recipe; kind?: CompositeKind}; value: ComposeOutcome};
};
type Operation = keyof FontAcceptanceOperations;
type Command = "library_ktav_search" | "library_ktav_emoji_search" | "library_ktav_emoji_render"
  | "library_ktav_batch_inspect" | "library_ktav_compose";

export type InvokeFontAcceptance = (command: Command, args: Record<string, unknown>) => Promise<unknown>;
type Reply = {id: number; ok: true; value: unknown} | {id: number; ok: false; error: string};
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const source = (value: unknown): value is CatalogSource =>
  value === "catalog" || value === "import" || value === "system";
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim();

function isAdjustment(value: unknown) {
  return record(value) && text(value.font) && typeof value["scale-from-center"] === "boolean"
    && ["size", "baseline", "vertical-scale", "horizontal-scale"].every(key => Number.isFinite(value[key]));
}

function isRecipe(value: unknown) {
  return record(value) && text(value.family)
    && ktavCompositionRoles.every(([role]) => isAdjustment(value[role]))
    && (value.emoji === undefined || isAdjustment(value.emoji))
    && Array.isArray(value.special)
    && value.special.every(entry => isAdjustment(entry) && text(entry.characters));
}

function dispatch(operation: unknown, args: unknown, invoke: InvokeFontAcceptance): Promise<unknown> {
  if (record(args)) {
    switch (operation) {
      case "search":
        if (typeof args.query === "string" && source(args.source)) {
          return invoke("library_ktav_search", {query: args.query, source: args.source});
        }
        break;
      case "searchEmoji":
        if (typeof args.query === "string" && (source(args.source) || args.source === "local-preview")) {
          return invoke("library_ktav_emoji_search", {query: args.query, source: args.source});
        }
        break;
      case "render":
        if (text(args.id) && text(args.text)) {
          return invoke("library_ktav_emoji_render", {id: args.id, text: args.text});
        }
        break;
      case "inspect":
        if (text(args.id)) return invoke("library_ktav_batch_inspect", {id: args.id});
        break;
      case "compose":
        if (isRecipe(args.recipe)) {
          return invoke("library_ktav_compose", {
            recipe: args.recipe,
            ...(args.kind === "materialized" || args.kind === "virtual" ? {kind: args.kind} : {}),
          });
        }
        break;
    }
  }
  throw new Error("フォント検証の操作または引数が不正です。");
}

export async function forwardFontAcceptance(request: unknown, invoke: InvokeFontAcceptance): Promise<Reply | null> {
  if (!record(request) || typeof request.id !== "number" || !Number.isSafeInteger(request.id) || request.id < 1) {
    return null;
  }
  const {id, operation, args} = request;
  try {
    return {id, ok: true, value: await dispatch(operation, args, invoke)};
  } catch (error) {
    return {id, ok: false, error: error instanceof Error ? error.message : String(error)};
  }
}

export function fontAcceptanceClient(port: MessagePort) {
  let serial = 0;
  const pending = new Map<number, {resolve: (value: unknown) => void; reject: (error: Error) => void}>();
  port.onmessage = ({data}: MessageEvent<Reply>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.ok) request.resolve(data.value);
    else request.reject(new Error(data.error));
  };
  return function call<K extends Operation>(
    operation: K, args: FontAcceptanceOperations[K]["args"],
  ): Promise<FontAcceptanceOperations[K]["value"]> {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      pending.set(id, {
        resolve: value => resolve(value as FontAcceptanceOperations[K]["value"]),
        reject,
      });
      port.postMessage({id, operation, args});
    });
  };
}
