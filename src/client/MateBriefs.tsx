import { useState, type ReactNode } from "react";
import { CheckIcon, HandIcon, LightbulbIcon, MoonIcon, XIcon } from "lucide-react";
import { api } from "./api.js";
import type { Identity } from "./storage.js";
import type { Brief } from "./team-api.js";
import { plainLine } from "./team-room.js";
import { Face, mateOn, useTeamNow, type Team } from "./Teammates.js";
import { jump } from "./TeamBrief.js";
import type { MateBrief as MateBriefLines } from "../mate-brief.js";
import "./mate-brief.css";

/**
 * The morning brief, mate by mate (mock 12; mate-brief.ts): what it did, what it skipped and why, what waits on you, with Not now and
 * Review (or Go ahead on an offer it kept for you). A step it parked for you leads the list. A line is a press from where it was said.
 */
export function MateBriefs({ mates, brief, sid, identity }: { mates: MateBriefLines[]; brief: Brief; sid: string; identity?: Identity }) {
  const t = useTeamNow();
  const [gone, setGone] = useState<Record<string, "done" | "no">>({});
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const answer = async (w: MateBriefLines["waits"][number], act: "add" | "dismiss") => {
    if (!w.offer || !identity) return setGone((g) => ({ ...g, [`${w.seq}`]: "no" }));
    setBusy(`${w.seq}`);
    setErr("");
    try {
      await api(identity, `/api/teammates/${encodeURIComponent(w.offer.mate)}/suggestions/${encodeURIComponent(w.offer.id)}/${act}`, { method: "POST", body: JSON.stringify({ sid: sid, lane: mateOnId(t, w.offer.mate) }), headers: { "Content-Type": "application/json" } });
      setGone((g) => ({ ...g, [`${w.seq}`]: act === "add" ? "done" : "no" }));
    } catch (e) {
      setErr((e as Error).message || "That didn't work.");
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="art-embeds mbr-embeds">
      {mates.map((m) => {
        const waits = m.waits.filter((w) => !gone[`${w.seq}`]);
        const sec = (title: string, n: number, rows: ReactNode) => (n ? <div className="mbr-sec"><div className="mbr-sec-head"><span>{title}</span><span className="art-chip">{n}</span></div>{rows}</div> : null);
        const row = (key: string, icon: ReactNode, tone: string, text: string, press?: () => void, acts?: ReactNode) => (
          <div key={key} className="mbr-row">
            <span className="mbr-ic" data-tone={tone} aria-hidden="true">{icon}</span>
            {press ? <button type="button" className="mbr-text tm-brief-go" onClick={press}>{plainLine(text)}</button> : <span className="mbr-text">{plainLine(text)}</span>}
            {acts && <span className="mbr-acts">{acts}</span>}
          </div>
        );
        return (
          <div key={m.lane} className="art-embed mbr-card" role="group" aria-label={`${m.name}: what happened while you were away`}>
            <div className="emb-head">
              {/* In its own chat the card is the stretch ("Overnight, 11 PM to 7 AM"); beside others', whose it is. */}
              {mates.length === 1 ? (
                <>
                  <span className="mbr-tile" aria-hidden="true">
                    <MoonIcon className="size-3.5" />
                  </span>
                  <b>{stretchWords(brief.since, brief.until)}</b>
                </>
              ) : (
                <>
                  <Face seed={mateOn(m.lane)?.look ?? m.name} size={24} />
                  <b>{m.name}</b>
                </>
              )}
              <span className="art-sp" />
              {waits.length > 0 && <span className="art-badge amber">{waits.length} wait{waits.length === 1 ? "s" : ""} on you</span>}
            </div>
            {sec(`${m.name} did`, m.did.length, m.did.map((x, i) => row(`d${i}`, <CheckIcon className="size-3.5" />, "done", x.text, () => jump(t, x.sid ?? sid, x.seq, m.lane, sid))))}
            {sec(`${m.name} skipped`, m.skipped.length, m.skipped.map((x, i) => row(`s${i}`, <XIcon className="size-3.5" />, "skipped", x.text, x.seq !== undefined ? () => jump(t, x.sid ?? sid, x.seq, m.lane, sid) : undefined)))}
            {sec("Waits on you", waits.length, waits.map((w) =>
              row(`w${w.seq}`, <HandIcon className="size-3.5" />, "waits", w.text, undefined, (
                <>
                  <button type="button" className="btn small ghost" disabled={busy === `${w.seq}`} onClick={() => void answer(w, "dismiss")}>Not now</button>
                  {w.offer ? (
                    <button type="button" className="btn small primary" disabled={busy === `${w.seq}`} onClick={() => void answer(w, "add")}>Go ahead</button>
                  ) : (
                    <button type="button" className="btn small primary" onClick={() => jump(t, w.sid ?? sid, w.seq, m.lane, sid)}>Review</button>
                  )}
                </>
              )),
            ))}
            {sec(`${m.name} noticed`, m.noticed.length, m.noticed.map((x, i) => row(`n${i}`, <LightbulbIcon className="size-3.5" />, "noticed", x.text, x.seq !== undefined ? () => jump(t, x.sid ?? sid, x.seq, m.lane, sid) : undefined)))}
          </div>
        );
      })}
      {err && <p className="tm-err" role="alert">{err}</p>}
      {brief.usage.length > 0 && <p className="tm-brief-usage">{brief.usage.reduce((n, u) => n + u.turns, 0)} turns across the crew</p>}
    </div>
  );
}
/** "Overnight, 11 PM to 7 AM": the stretch the person was away, by the hour on the clock. */
const hourWords = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", ...(new Date(ts).getMinutes() ? { minute: "2-digit" as const } : {}) });
function stretchWords(since: number, until: number): string {
  const h = new Date(since).getHours();
  return `${until - since >= 5 * 3_600_000 && (h >= 18 || h <= 5) ? "Overnight" : "While you were away"}, ${hourWords(since)} to ${hourWords(until)}`;
}
const mateOnId = (t: Team | null, id: string): string => t?.teammates.find((x) => x.id === id)?.lane ?? "main";

