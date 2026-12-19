import { useEffect, useState } from "react";
import { call } from "./Computers.js";
import { Icon } from "./icons.js";

/**
 * Linking a computer in two clicks (local/nearby.ts; Arun, 2026-11-21: "make it way easier to link up machines too"): Add a
 * computer › Nearby lists the Fridays on this network, Link offers one this computer's pairing, and that one asks its person
 * (LinkOffers, below) for the code this one shows: typed there, it is what tells that computer the offer is this one's and
 * not somebody else's on the network under the same name (security audit 2026-11-27).
 */

// Its own file, loaded with Settings: LinkOffers (NearbyLink.tsx) is on every screen, this panel only in Add a computer.

interface Found {
  id: string;
  name: string;
  platform: string;
  version: string;
  address: string;
  linked: boolean;
  usedFromAnother: boolean;
}
const OS: Record<string, string> = { darwin: "Mac", linux: "Linux", win32: "Windows" };

/** Add a computer › Nearby. */
export function NearbyLink() {
  const [discoveryError, setDiscoveryError] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [asked, setAsked] = useState<{ id: string; name: string; code: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    const look = () => void call<{ found: Found[] }>("/api/computers/nearby").then((r) => {
      if (!gone) { setFound(r.found); setDiscoveryError(""); }
    }, (e: Error) => {
      if (!gone) setDiscoveryError(e.message);
    });
    look();
    // Looks while the window is shown; coming back looks at once (it used to ask every 4 s even hidden).
    const t = setInterval(() => document.visibilityState === "visible" && look(), 4000);
    const onShow = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", onShow);
    return () => ((gone = true), clearInterval(t), document.removeEventListener("visibilitychange", onShow));
  }, []);
  const link = async (f: Found) => {
    setBusy(f.id);
    setError("");
    try {
      const r = await call<{ name: string; code: string; error?: string }>("/api/computers/nearby/link", { method: "POST", body: JSON.stringify({ id: f.id }) });
      setAsked({ id: f.id, name: r.name, code: r.code });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    if (!asked) return;
    const timer = setTimeout(() => {
      setAsked(null);
      setError("The code expired. Select Link to request another.");
    }, 600_000);
    return () => clearTimeout(timer);
  }, [asked]);
  const done = found?.find((f) => f.id === asked?.id)?.linked;
  return (
    <div className="computers-add-body nearby">
      {asked && !done ? (
        <div className="nearby-asked">
          <p className="small">
            On <b>{asked.name}</b>, type this code and press <b>Allow</b>:
          </p>
          <div className="nearby-check" aria-label={`Code ${asked.code.split("").join(" ")}`}>
            {asked.code.slice(0, 4)} {asked.code.slice(4)}
          </div>
          <p className="muted small">Waiting for {asked.name}… The offer lasts ten minutes.</p>
        </div>
      ) : (
        <>
          <ol className="add-steps">
            <li><span className="add-step-n" aria-hidden="true">1</span><span>Open Friday on the other computer, on this Wi-Fi.</span></li>
            <li><span className="add-step-n" aria-hidden="true">2</span><span>Select Link beside it below, then enter the code it shows there.</span></li>
          </ol>
          <ul className="nearby-list">
            {discoveryError && <li className="small computers-said bad" role="alert">{discoveryError} Retrying…</li>}
            {!discoveryError && found === null && <li className="muted small nearby-empty"><span className="nearby-pulse" aria-hidden />Looking…</li>}
            {!discoveryError && found?.length === 0 && (
              <li className="muted small nearby-empty" role="status">
                <span className="nearby-pulse" aria-hidden />
                Looking for Friday on this Wi-Fi…
              </li>
            )}
            {found?.map((f) => (
              <li key={f.id}>
                <Icon name="server" size={14} />
                <span className="nearby-name">{f.name}</span>
                <span className="muted small">{[OS[f.platform] ?? f.platform, f.version && `Friday ${f.version}`].filter(Boolean).join(" · ")}</span>
                {f.linked ? (
                  <span className="nearby-done small">Linked</span>
                ) : (
                  <button type="button" className="btn small primary" disabled={!!busy} onClick={() => void link(f)} title={f.usedFromAnother ? "It's linked to another computer now: linking it here moves it" : undefined}>
                    {busy === f.id ? "Asking…" : "Link"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {done && <p className="small computers-said ok">{asked?.name} is linked.</p>}
      {error && <p className="small computers-said bad">{error}</p>}
    </div>
  );
}
