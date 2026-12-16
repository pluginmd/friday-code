import { useMemo, useState } from "react";
import { ENGINE_NAMES, type EngineTool, type SessionEvent } from "../types.js";
import { api } from "./api.js";
import { EngineMark } from "./BrandMarks.js";
import { MessageResponse } from "@/components/ai-elements/message";
import type { Ctx, Ev } from "./activity/fold.js";
import "./work-embeds.css";
import "./helper-card.css";

/**
 * A helper's card (spec 31 section 3): one block, quiet. Its first line says who, what kind, the verdict in a few words and how
 * long; its second, the outcome in a sentence. Open shows the whole answer; "Ask a follow-up" starts a new helper with this one's
 * answer in its brief (rule 2: a helper is never messaged). Running, it has a small live ring; cut short, it says so.
 */

const KIND: Record<string, string> = { ask: "Second opinion", review: "Review", research: "Research" };
const secs = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** The outcome in a sentence, for the card's second line: the answer's first line past any "No issues" / "2 issues" opener. */
function outcomeOf(answer: string): string {
  const lines = answer.split("\n").map((l) => l.replace(/^[\s>*#-]+|[*_`]+/g, "").trim()).filter(Boolean);
  const rest = /^(no issues?|\d+ issues?)\.?$/i.test(lines[0] ?? "") ? lines.slice(1) : lines;
  return rest.slice(0, 2).join(" ").slice(0, 220);
}

export function HelperCard({ ev, ctx }: { ev: Ev<"helper.started">; ctx: Ctx }) {
  const b = ev.body;
  const done = useMemo(() => ctx.events.find((e): e is SessionEvent & { body: { type: "helper.done" } } => e.body.type === "helper.done" && e.body.id === b.id), [ctx.events, b.id]);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const tool = ENGINE_NAMES[b.tool as EngineTool] ?? b.tool;
  const d = done?.body;
  const state = !d ? "running" : d.ok ? "done" : "cut";
  // Running, its badge says so; done, the verdict and how long.
  const facts = d ? [d.ok ? d.verdict : "Stopped short", secs(d.ms)].join(" · ") : "";
  const line = !d ? (b.question || "Reading the change").replace(/\s+/g, " ").slice(0, 200) : d.ok ? outcomeOf(d.answer) : (d.error ?? "It stopped before it answered.");
  const follow = async () => {
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setErr("");
    try {
      await api(ctx.identity, `/api/sessions/${encodeURIComponent(ctx.sid)}/helpers?invite=${encodeURIComponent(ctx.invite)}`, {
        method: "POST",
        body: JSON.stringify({ kind: b.kind === "review" ? "ask" : b.kind, question, followOf: b.id, ...(ev.lane ? { lane: ev.lane } : {}) }),
        timeout: 20_000,
      });
      setQ("");
      setAsking(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start the follow-up.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="art-embeds helper-card" role="list" aria-label="Helper">
      <div className={`art-embed${state === "running" ? " is-live" : ""}`} role="listitem" data-state={state} style={{ ["--who" as string]: "var(--t-blue)" }}>
        <div className="emb-head">
          <span className="emb-ic" aria-hidden>
            <EngineMark tool={b.tool as EngineTool} size={16} />
          </span>
          <span className="emb-tt">
            <span className="hc-top">
              <b>
                {KIND[b.kind] ?? "Helper"} by {tool}
              </b>
              <span className="hc-facts">{facts}</span>
            </span>
            <span className="emb-line">{line}</span>
          </span>
          {state === "running" ? (
            <span className="art-badge blue live">Working</span>
          ) : state === "cut" ? (
            <span className="art-badge amber">Cut</span>
          ) : (
            <button type="button" className="btn ghost small hc-open" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? "Close" : "Open"}
            </button>
          )}
        </div>
        {open && d?.ok && (
          <div className="hc-body">
            {b.question && <p className="hc-asked">{b.question}</p>}
            <div className="hc-answer">
              <MessageResponse>{d.answer}</MessageResponse>
            </div>
            <div className="hc-foot">
              {asking ? (
                <form
                  className="hc-ask"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void follow();
                  }}
                >
                  <input autoFocus className="hc-input" value={q} placeholder="Ask a follow-up" aria-label="Your follow-up question" onChange={(e) => setQ(e.target.value)} disabled={busy} />
                  <button type="submit" className="btn primary small" disabled={busy || !q.trim()}>
                    Ask
                  </button>
                  <button type="button" className="btn ghost small" onClick={() => setAsking(false)} disabled={busy}>
                    Cancel
                  </button>
                </form>
              ) : (
                <button type="button" className="btn small" onClick={() => setAsking(true)}>
                  Ask a follow-up
                </button>
              )}
              {err && <span className="hc-err">{err}</span>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

