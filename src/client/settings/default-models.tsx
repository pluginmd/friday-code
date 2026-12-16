/** Settings › Coding tools › Default models: the model each tool starts on (../default-models.ts; the 2026-12-09 audit's fix 14). */
import { useState } from "react";
import { Select, type SelectOption } from "@/components/affect";
import { ENGINE_NAMES, ENGINE_TOOLS, type EngineModelInfo, type EngineTool } from "../../types.js";
import { useEngineModelInfo } from "../EngineModelPill.js";
import { EngineMark } from "../BrandMarks.js";
import { defaultModelOf, pickableTools, setDefaultModel } from "../default-models.js";
import { useMachine } from "../local.js";
import type { Identity } from "../storage.js";
import { SetRow, SetSection } from "./kit.js";

const OWN = "own";

export function DefaultModelsSection({ identity }: { identity: Identity }) {
  const { state: machine } = useMachine(identity);
  const have = (t: EngineTool) => machine.tools.some((x) => x.tool === t && !!x.path && !x.unavailable);
  // The tools with a list here first, then every other installed one, whose list this computer gives (EngineModelPill's
  // useEngineModelInfo, as the message box loads it): Cursor, Antigravity and the ACP tools had no row, so no default to set.
  const listed = pickableTools(have);
  const tools = [...listed, ...ENGINE_TOOLS.filter((t) => have(t) && !listed.includes(t))];
  if (!tools.length) return null;
  return (
    <SetSection id="default-models" title="Default models">
      {tools.map((t, i) => (
        <DefaultModelRow key={t} tool={t} identity={identity} first={i === 0} />
      ))}
    </SetSection>
  );
}

/**
 * One tool's row as it shows: what is set ("" set on purpose is its own default too: with ??, it matched no option and the box came
 * back blank after a reload), the choices (its models, and a default set before that its list doesn't have now, shown as set),
 * and whether there is a row at all (nothing to pick from and nothing set: none).
 */
export function defaultModelRow(models: readonly EngineModelInfo[], stored: string | null): { value: string; options: SelectOption[]; shown: boolean } {
  const value = stored || OWN;
  const options: SelectOption[] = [{ value: OWN, label: "Its own default" }, ...models.filter((m) => !m.gate).map((m) => ({ value: m.id, label: m.label, ...(m.id === "auto" ? { description: m.blurb } : {}) }))];
  if (!options.some((o) => o.value === value)) options.push({ value, label: value });
  return { value, options, shown: options.length > 1 && !(options.length === 2 && options[1]!.value === "auto") };
}

/** One tool's row: its models as the message box's picker has them; none for a tool with nothing to pick from. */
function DefaultModelRow({ tool: t, identity, first }: { tool: EngineTool; identity: Identity; first: boolean }) {
  const models = useEngineModelInfo(t, identity);
  // Read once and kept here as it changes: the store is this computer's, read again by each new session.
  const [stored, setStored] = useState(() => defaultModelOf(t));
  const row = defaultModelRow(models, stored);
  if (!row.shown) return null;
  return (
    <SetRow label={ENGINE_NAMES[t]} icon={<EngineMark tool={t} size={18} />} {...(first ? { setting: "default-model" } : {})}>
      <Select
        className="voice-select"
        size="sm"
        aria-label={`${ENGINE_NAMES[t]}'s default model`}
        value={row.value}
        options={row.options}
        onChange={(v) => {
          setDefaultModel(t, v === OWN ? "" : v);
          setStored(v === OWN ? "" : v);
        }}
      />
    </SetRow>
  );
}
