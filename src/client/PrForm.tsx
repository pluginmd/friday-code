import { useEffect, useState } from "react";
import { ChevronDownIcon, PlayIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button as UiButton, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/affect/select";
import { Switch } from "@/components/affect/switch";
import { TextArea } from "@/components/affect/text-area";
import { TextField } from "@/components/affect/text-field";
import { cn } from "@/lib/utils";
import { act } from "./git-flow.js";
import { useFlow, type FlowProps } from "./GitFlow.js";
import { Icon } from "./icons.js";
import { MenuButton, Skeleton } from "./ui.js";
import { PrRows, usePrCraft } from "./eng/PrRows.js";
import { STACK_ASK } from "../stack-plan.js";
import { wordsOf } from "../forge/detect.js";

/**
 * A short PR form before it goes up (Arun, 2026-12-05, item 4: "a PR form: title, a folding description filled from the session
 * with proof GIFs, Into (base), Stack on, and a Draft switch"; mock git-c4). Filled from the session (core.ts prDraft): the title
 * from the newest commit, the description a commit's pull request carries, the proof clip's GIFs as they go in. Its own chunk:
 * only a pull request asks for it.
 */

interface Draft {
  title: string;
  body: string;
  proof: { before: boolean; page: string } | null;
  base: string;
  branch: string;
  branches: string[];
  commits: number;
  error?: string;
}

const NOTHING = "__nothing";
const slug = (page: string) => (page.replace(/^https?:\/\/[^/]+/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "page").slice(0, 24);

export function PrForm(p: FlowProps & { onClose: () => void }) {
  const f = useFlow(p);
  const W = wordsOf(f.s?.forge?.kind);
  const [d, setD] = useState<Draft | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [open, setOpen] = useState(true);
  const [into, setInto] = useState("");
  const [stack, setStack] = useState(NOTHING);
  const [draft, setDraft] = useState(false);
  const [error, setError] = useState("");
  const dirQ = f.dir ? `&dir=${encodeURIComponent(f.dir)}` : "";
  useEffect(() => {
    let live = true;
    void fetch(`/api/sessions/${encodeURIComponent(p.sid)}/pr-draft?invite=${encodeURIComponent(p.invite)}&lane=${encodeURIComponent(f.laneId)}${dirQ}`)
      .then((r) => r.json() as Promise<Draft>)
      .then((j) => {
        if (!live) return;
        if (j.error) return setError(j.error);
        setD(j);
        setTitle((t) => t || j.title);
        setBody((b) => b || j.body);
        setInto((v) => v || j.base);
      })
      .catch(() => live && setError("Couldn't fill the form from the session."));
    return () => {
      live = false;
    };
  }, [p.sid, p.invite, f.laneId, dirQ]);
  // Write it for me: the title and the description again from the session, as the form opened with them.
  const retitle = () => {
    if (!d) return;
    setTitle(d.title);
    if (d.body) setBody(d.body);
  };
  const s = f.s;
  const pushed = !!s?.upstream && !s.ahead;
  const others = (d?.branches ?? []).filter((b) => b !== d?.branch);
  const intoOptions = [...new Set([d?.base ?? "main", ...others])];
  const busy = f.snap.busy === "pr";
  // What a reviewer looks for, in a few quiet rows (spec 26, item 4): the repo's own checks run as the form opens, and until they
  // pass it goes up as a draft.
  const files = p.state.diffs[f.laneId]?.files ?? [];
  const craft = usePrCraft(f.dir || f.engine?.cwd, { files, title, body, pictures: !!d?.proof || /!\[[^\]]*\]\(|<img\b|\.(png|gif|jpe?g|webp|mp4)\b/i.test(body) });
  const asDraft = draft || (!!craft.ways && !craft.ready);
  const create = async (as: boolean = asDraft) => {
    if (!f.a || !title.trim()) return;
    setError("");
    // Never an empty description: the session's own, else a line saying where it came from.
    const text = body.trim() || d?.body?.trim() || `Changes from ${d?.branch || s?.branch || "this branch"}.`;
    const ok = await act(f.a, "pr", { type: "folder.pr", title: title.trim(), body: text, base: stack !== NOTHING ? stack : into, ...(as ? { draft: true } : {}) }, { title: "Pull request stopped", stage: "push" });
    if (ok) {
      dispatchEvent(new CustomEvent("friday:notice", { detail: "Pull request opened." }));
      p.onClose();
    }
  };
  const clips = d?.proof ? [...(d.proof.before ? [`${slug(d.proof.page)}-before.gif`] : []), `${slug(d.proof.page)}-after.gif`] : [];
  const lines = p.state.diffs[f.laneId]?.files ?? [];
  const adds = lines.reduce((n, x) => n + (x.additions ?? 0), 0);
  const dels = lines.reduce((n, x) => n + (x.deletions ?? 0), 0);
  return (
    <section className="gf-pr" aria-label="Create pull request">
      <header className="gf-pr-head">
        <span className="gf-chip">
          <Icon name="gitBranch" size={12} />
          {d?.branch || s?.branch || ""}
        </span>
        <span className="gf-into">→ {into || d?.base || "main"}</span>
        <span className="gf-grow" />
        {(adds > 0 || dels > 0) && (
          <span className="gx-nums">
            <span className="diff-add">+{adds}</span>
            <span className="diff-del">−{dels}</span>
          </span>
        )}
      </header>
      <div className="gf-pr-title">
        <h3>
          <Icon name="gitPullRequest" size={14} /> New PR
        </h3>
        <span className="gf-pr-acts">
          <UiButton type="button" variant="ghost" size="sm" className="gf-spark" disabled={!d} onClick={retitle} aria-label="Write it for me">
            <Icon name="agent" size={14} />
            Write it for me
          </UiButton>
          <UiButton type="button" variant="ghost" size="icon-xs" className="gf-spark" onClick={p.onClose} aria-label="Close" title="Close">
            <Icon name="x" size={14} />
          </UiButton>
        </span>
      </div>
      <div className="gf-pr-body">
        {!d && !error ? (
          <div className="gf-pr-wait" role="status" aria-label="Filling the form from the session">
            <Skeleton w="30%" h={11} />
            <Skeleton h={32} r={8} />
            <Skeleton h={120} r={8} />
          </div>
        ) : (
          <>
            <TextField value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" placeholder="Title" />
            <TextArea value={body} onChange={(e) => setBody(e.target.value)} aria-label="Description" placeholder="Description" minRows={6} maxRows={14} />
            {clips.length > 0 && (
              <div className="gf-clips" aria-label="Proof clips">
                {clips.map((c) => (
                  <Badge key={c} variant="secondary" className="gf-clip">
                    <PlayIcon size={10} />
                    {c}
                  </Badge>
                ))}
              </div>
            )}
            <div className="gf-base">
              <span id="gf-base-l">Base branch</span>
              <Select size="sm" className="gf-select" aria-label="Base branch" value={into} disabled={stack !== NOTHING} onChange={setInto} options={intoOptions.map((b) => ({ value: b, label: b }))} />
              <span className="gf-grow" />
              <Switch size="sm" placement="end" label="Draft" checked={asDraft} disabled={asDraft && !draft} onChange={(e) => setDraft(e.target.checked)} />
            </div>
            {others.filter((b) => b !== into).length > 0 && (
              <div className="gf-base">
                <span>Stack on</span>
                <Select size="sm" className="gf-select" aria-label="Stack on" value={stack} onChange={setStack} options={[{ value: NOTHING, label: "Nothing" }, ...others.filter((b) => b !== into).map((b) => ({ value: b, label: b }))]} />
              </div>
            )}
            <PrRows craft={craft} title={title} body={body} files={files.map((x) => x.path)} onTitle={setTitle} onBody={setBody} onStack={() => void f.tell(STACK_ASK).then((ok) => ok && p.onClose())} />
          </>
        )}
        {(error || f.snap.failure) && (
          <p className="gf-why" role="alert">
            {error || f.snap.failure?.error}
          </p>
        )}
      </div>
      <footer className="gf-pr-foot">
        <div className="gf-actions">
          <UiButton type="button" className="gf-go" disabled={!d || !title.trim() || busy || !f.may} onClick={() => void create()}>
            {busy ? <span className="spinner tiny" /> : <Icon name="gitPullRequest" size={14} />}
            {busy ? "Opening…" : asDraft ? `Create draft ${W.short}` : `Create ${W.short}`}
          </UiButton>
          <MenuButton
            label={`More ways to create the ${W.short}`}
            className={cn(buttonVariants({ variant: "default", size: "icon" }), "gf-caret")}
            end
            above
            items={() => [
              { label: "Create as draft", icon: "gitPullRequest", disabled: !d || !title.trim() || busy || !f.may, onSelect: () => void create(true) },
              ...(asDraft ? [] : [{ label: `Create ${W.short}`, icon: "gitPullRequest" as const, disabled: !d || !title.trim() || busy || !f.may, onSelect: () => void create(false) }]),
              { label: "Cancel", icon: "x", onSelect: p.onClose },
            ]}
          >
            <ChevronDownIcon size={14} />
          </MenuButton>
        </div>
      </footer>
    </section>
  );
}
