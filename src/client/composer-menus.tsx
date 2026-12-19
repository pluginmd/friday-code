import { useState, type ReactNode } from "react";
import { Badge } from "@/components/affect/badge";
import { Button } from "@/components/affect/button";
import { DropdownMenu, type DropdownMenuItem } from "@/components/affect/dropdown-menu";
import { IconButton } from "@/components/affect/icon-button";
import { Icon } from "./icons.js";
import { MODE_ICON } from "./StartControls.js";
import type { MenuReach } from "./AgentChip.js";
import type { EngineMode } from "../types.js";

/**
 * The slim box's two menus on affectUI (Arun, 2026-12-14: affectUI components throughout): the + menu, with the dot that says drafts
 * are set aside, and the mode picker. The kit's Dropdown Menu, Icon Button, Button and Badge (components/affect). Loaded beside the
 * session screen rather than in it (composer.tsx starts fetching this as it loads): the kit's menu is a large file, and the session
 * screen's first download has a budget (test/client-bundle.test.ts).
 */

export type { DropdownMenuItem };

/**
 * The + at the start of the box's row. `items` is asked for when the menu opens, so it lists the stash as it is then. A small dot (the
 * kit's Badge) says drafts are set aside; the button's name says how many.
 */
export function PlusMenu({ items, stashed }: { items: () => DropdownMenuItem[]; stashed: number }) {
  const [open, setOpen] = useState(false);
  const label = stashed ? `Add files and more. ${stashed} draft${stashed === 1 ? "" : "s"} set aside` : "Add files and more";
  return (
    <DropdownMenu
      side="top"
      align="start"
      width={264}
      open={open}
      onOpenChange={setOpen}
      aria-label="Add files and more"
      className="cp-plus-wrap"
      items={open ? items() : []}
      trigger={({ triggerProps, toggle }) => (
        <span className="cp-plus-anchor">
          <IconButton {...triggerProps} onClick={(e) => toggle(e)} className="cp-plus" label={label} title="" icon={<Icon name="plus" size={16} />} />
          {stashed > 0 && <Badge tone="info" dot className="cp-plus-dot" data-testid="stash-count" data-n={stashed} aria-hidden="true" />}
        </span>
      )}
    />
  );
}

/** A kit menu item's 16px glyph from the app's own icon set. */
export const glyph = (name: Parameters<typeof Icon>[0]["name"]): ReactNode => <Icon name={name} size={16} />;

const modeName = (r?: { id: string; label: string }) => (r ? (r.id === "full" ? "Full access" : r.label) : "");

/**
 * What the agent may do, beside the model: Plan, Manual, Full access, and Freehand under them, said once as its second line
 * (the old menu said "Experimental" twice, a heading and a tag). A pick mid-run waits for the run to end ("after this run").
 */
export function ModeMenu({ reach }: { reach: MenuReach }) {
  const [open, setOpen] = useState(false);
  const now = reach.rows.find((r) => r.id === reach.now);
  const queued = reach.queued !== undefined ? reach.rows.find((r) => r.id === reach.queued) : undefined;
  const shown = queued ?? now;
  const free = !!reach.freehand?.on;
  // Why it can't change now, said in the menu (Arun, 2026-12-17, the Mode menu "flickering open and close": it was its native
  // tooltip, said over the open menu and shown again each time the button redrew; no native tooltips on menu buttons).
  const note = reach.locked ? { label: "Can't change it here", description: reach.locked } : reach.running ? { label: "Waits for this run", description: "Changing it restarts the agent, so it waits for this run to end." } : null;
  const items: DropdownMenuItem[] = [
    ...(note ? [{ ...note, disabled: true }] : []),
    ...reach.rows.map(
      (r, i): DropdownMenuItem => ({
        label: modeName(r),
        ...(note && i === 0 ? { divider: true } : {}),
        icon: glyph(MODE_ICON[r.id as EngineMode] ?? "shield"),
        checked: (reach.queued ?? reach.now) === r.id,
        ...(reach.queued === r.id ? { description: "After this run" } : r.disabled ? { description: r.disabled } : {}),
        ...(r.disabled || reach.locked ? { disabled: true } : {}),
        onSelect: () => reach.set(r.id),
      }),
    ),
    ...(reach.freehand
      ? [
          {
            label: "Freehand",
            description: "Experimental",
            icon: glyph("flask"),
            type: "checkbox" as const,
            checked: free,
            divider: true,
            keepOpen: true,
            ...(reach.freehand.locked ? { disabled: true } : {}),
            onSelect: () => reach.freehand!.set(!free),
          },
        ]
      : []),
  ];
  return (
    <DropdownMenu
      side="top"
      align="start"
      width={220}
      open={open}
      onOpenChange={setOpen}
      aria-label="Mode"
      className="kit-mode-wrap"
      items={items}
      trigger={({ triggerProps, toggle }) => (
        <Button
          {...triggerProps}
          onClick={(e) => toggle(e)}
          variant="ghost"
          size="md"
          className="kit-mode"
          aria-label={`Mode: ${modeName(shown)}${queued ? ", after this run" : ""}${free ? ", Freehand" : ""}`}
          icon={<Icon name={free ? "flask" : (MODE_ICON[(shown?.id ?? "full") as EngineMode] ?? "shield")} size={13} />}
          iconRight={<Icon name="chevronDown" size={12} />}
        >
          {free ? "Freehand" : modeName(shown)}
        </Button>
      )}
    />
  );
}
