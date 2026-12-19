import { useContext, useEffect, useState } from "react";
import { ThreadsCtx } from "./threads-data.js";
import { Button, Dialog, SegmentedControl, Select, type SelectOption } from "@/components/affect";
import { ENGINE_NAMES, type EngineModelInfo, type EngineTool } from "../types.js";
import { EngineMark } from "./BrandMarks.js";
import { useEngineModelInfo } from "./EngineModelPill.js";
import { modelOptions } from "./linked-models.js";
import { useAccountChoice } from "./Accounts.js";
import { Icon } from "./icons.js";
import { splitTools } from "./engines.js";
import { installedOn, useMachine } from "./local.js";
import "./linked-thread.css";
import { openSession } from "./projects-api.js";
import type { Identity } from "./storage.js";
import { SECOND_WRITER_EVENT as EVENT, type Offer } from "./second-writer.js";
import type { Send } from "./useSession.js";

/**
 * One agent per thread (Arun, 2026-12-14: "keep it one agent per thread"; spec 31 F3): every way of bringing another agent into a
 * Code thread that has its agent (Add agent, the message box's agent menu, the tab row's +, a refusal from the server) opens this
 * instead: the other agent in a linked thread, filed under this one, in its own copy of the code. Its look is the calm one (the
 * cobalt rules: amber only for what waits on the person), a choice of tool when none was picked, and one action.
 */
export function LinkedThreadDialog({ title, parent, identity, send, tool: picked, onClose }: { title: string; /** The thread it links to: the new one is filed under it in the sidebar before it opens. */ parent?: string | undefined; identity: Identity; send: Send; tool?: EngineTool | undefined; onClose: () => void }) {
  const threads = useContext(ThreadsCtx);
  const here = splitTools(installedOn(identity)).here;
  const { state: machine } = useMachine(identity);
  const [tool, setTool] = useState<EngineTool | undefined>(picked ?? here[0]);
  // Picked from what this computer said last, which on a first open is a guess (the first tools): once it answers, a tool it doesn't
  // have gives way to one it does, rather than a start that falls back to this thread's own tool.
  const hereKey = here.join(",");
  useEffect(() => {
    if (!picked && tool && !here.includes(tool)) (setTool(here[0]), setRun(""));
  }, [hereKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Its model and its account, picked apart (Arun, 2026-12-17: "design this better for multiple account support"): every model on
  // every account in one list was twelve near-identical rows with three accounts. "" is the usual: this thread's own model when the
  // tool is the same, else the tool's default; the account new sessions use.
  const [model, setModel] = useState("");
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // In this thread's own worktree rather than a copy (Arun's go, 2026-12-14): Friday keeps them apart file by file.
  const [shared, setShared] = useState(false);
  // The tool's models as the message box's picker has them (Arun, 2026-12-16: "not loading up the models"): Antigravity, Cursor and
  // the ACP tools have no built-in list, so this computer's own answer is asked for, as the picker does.
  const models = useEngineModelInfo(tool ?? "claude", identity);
  const modelList = tool ? modelOptions(models) : [];
  // Each account with what is left of it, the default marked, as the message box's agent menu lists them (Accounts.tsx).
  const accounts = useAccountChoice(identity, machine.tools.find((x) => x.tool === tool), account, setAccount);
  const setRun = (v: string) => (setModel(v), setAccount(""));
  const go = async () => {
    if (!tool) return;
    setBusy(true);
    setErr("");
    const r = await send({ type: "group.act", action: "link", tool, ...(model ? { model } : {}), ...(account ? { account } : {}), ...(shared ? { shared: true } : {}) });
    if (!r.ok) return void (setErr(r.error ?? "It didn't open."), setBusy(false));
    onClose();
    if (r.sid) {
      // Filed under its parent before it opens, with the parent's project and folder, so the sidebar nests it at once.
      const here = parent ? threads?.recents.find((x) => x.sid === parent) : undefined;
      if (threads && here) threads.remember({ sid: r.sid, title: `${ENGINE_NAMES[tool]} beside ${here.alias || here.title}`, invite: r.invite ?? "", role: "owner", openedAt: Date.now(), openedFrom: here.sid, parent: here.sid, ...(shared ? { shared: true } : {}), ...(here.projectId ? { projectId: here.projectId } : {}), ...(here.repos ? { repos: here.repos } : {}) });
      openSession(r.sid, r.invite ?? "");
    }
  };
  // affectUI's Dialog, in Friday's colours (design B, compact pickers; Arun 2026-12-14): two Selects side by side, tool then model
  // and account, which fit any number of tools; where it works as a two-part segment whose line below says what that means. Calm
  // (no amber; amber is only "needs you"), one primary action.
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title="Open a linked thread"
      description={`Filed under “${title || "this thread"}”.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void go()} disabled={!tool} loading={busy}>
            Open linked thread
          </Button>
        </>
      }
    >
      <div className="lt-body">
        <div className="lt-two">
          <Select
            label="Tool"
            size="sm"
            value={tool ?? null}
            onChange={(v) => (setTool(v as EngineTool), setRun(""))}
            options={here.map((t) => ({ value: t, label: ENGINE_NAMES[t], icon: <EngineMark tool={t} size={14} /> }))}
          />
          <Select label="Model" size="sm" value={model} onChange={setModel} options={modelList} disabled={!tool || modelList.length < 2} />
        </div>
        {accounts && (
          <div className="lt-where">
            <span className="lt-label" id="lt-acct">
              Account
            </span>
            <div className="lt-accts" role="radiogroup" aria-labelledby="lt-acct">
              {accounts.rows.map((a) => {
                const on = a.id === accounts.now;
                const left = a.used === undefined ? null : Math.max(0, Math.round((1 - a.used) * 100));
                return (
                  <button key={a.id} type="button" role="radio" aria-checked={on} className="lt-acct" data-on={on || undefined} data-off={a.out || a.off || undefined} disabled={a.off} title={a.email} onClick={() => accounts.set(a.id)}>
                    <span className="lt-acct-dot" aria-hidden="true">
                      {on && <Icon name="check" size={12} />}
                    </span>
                    <span className="lt-acct-name">{a.label}</span>
                    {a.plan && <span className="lt-acct-plan">{a.plan}</span>}
                    {a.main && <span className="lt-acct-tag">Default</span>}
                    <span className="lt-acct-end">
                      {a.out || a.off ? (
                        <span className="lt-acct-why">{a.note}</span>
                      ) : left !== null ? (
                        <>
                          <span className="lt-acct-bar" aria-hidden="true">
                            <i style={{ width: `${left}%` }} />
                          </span>
                          <span className="lt-acct-pct">{left}% left</span>
                        </>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="lt-where">
          <span className="lt-label" id="lt-where">
            Works in
          </span>
          <SegmentedControl<"copy" | "shared">
            aria-labelledby="lt-where"
            size="sm"
            fullWidth
            value={shared ? "shared" : "copy"}
            onChange={(v) => setShared(v === "shared")}
            options={[
              { value: "copy", label: "Its own copy" },
              { value: "shared", label: "This thread's worktree" },
            ]}
          />
          <p className="lt-hint">{shared ? "Friday keeps the two apart file by file, and each commits only its own files." : "You bring the work together when both are done."}</p>
        </div>
        {err && (
          <p className="error" role="alert" style={{ margin: 0 }}>
            {err}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** A second agent refused somewhere without the dialog to hand (the server's own refusal): the same offer, once per session screen. */
export default function SecondWriterOffer({ identity, sid, send, title }: { identity: Identity; sid: string; send: Send; title: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const o = (e as CustomEvent<Offer>).detail;
      if (o?.sid === sid) setOffer(o);
    };
    addEventListener(EVENT, on);
    return () => removeEventListener(EVENT, on);
  }, [sid]);
  return offer ? <LinkedThreadDialog title={title} parent={sid} identity={identity} send={send} tool={offer.tool} onClose={() => setOffer(null)} /> : null;
}
