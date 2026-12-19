import type { SelectOption } from "@/components/affect";
import type { EngineModelInfo } from "../types.js";

/**
 * The model choices for a tool (its models as useEngineModelInfo has them): first its usual one (this thread's own when the tool is
 * the same, else the tool's default), then each of its latest models, once. Gated and older models stay off this short list; the
 * message box's own model picker still has them. The account is its own choice beside it. The server checks ids again (thread-run.ts).
 */
export function modelOptions(list: readonly EngineModelInfo[]): SelectOption[] {
  const models = list.filter((m) => !m.gate && m.group !== "More models" && m.id !== "auto");
  return [{ value: "", label: "Usual model", description: "This thread's own when it's the same tool" }, ...models.map((m) => ({ value: m.id, label: m.label, ...(m.blurb ? { description: m.blurb } : {}) }))];
}
