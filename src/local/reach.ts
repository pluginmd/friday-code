import { randomBytes } from "node:crypto";
import net from "node:net";
import { WebSocket, type RawData } from "ws";
import { ownSecret } from "../secrets.js";
import { hasVault, isSealed, seal, unseal } from "./vault.js";

/**
 * This computer, reachable from anywhere through Friday's relay (reach-relay.ts; Arun, 2026-11-12, phase 2): on whenever phone access
 * is, with no switch of its own (Arun, 2026-11-24: "get rid of anything saying reach from anywhere ... by default it can be access
 * anywhere and over wifi too"). Only FRIDAY_RELAY=off (test servers, or someone who wants none) keeps it closed.
 *
 * On, it keeps one outbound connection to the relay, with an id and a secret made here once (no account), and for each phone that
 * reaches it opens a fresh stream back and pipes it into this computer's own phone listener (phone.ts) on 127.0.0.1. The phone runs
 * the same pinned TLS through it as over Wi-Fi, so the relay only ever passes ciphertext. Off, the connection closes at once and
 * nothing listens outside this network.
 */

export interface ReachKV {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
  del?(key: string): Promise<unknown>;
}

export interface ReachState {
  on: boolean;
  /** Linked to the relay now. */
  connected: boolean;
  /** What a pairing link carries so the phone can find this computer through the relay. */
  id?: string;
  relay?: string;
  error?: string;
}


/** The local ports of the connections relay streams made to the phone listener here, so it can tell them from this computer's own (phone.ts). */
export const relayedPorts = new Set<number>();

/** Streams from the relay open at once, at most. */
const MAX_STREAMS = 32;

/** Friday's relay, unless FRIDAY_RELAY names another (wss://…/api/relay) or says "off". */
export const DEFAULT_RELAY = "wss://www.app.tryfridaywork.com/api/relay";
export const relayBase = (env: NodeJS.ProcessEnv): string | null => {
  const v = env.FRIDAY_RELAY?.trim();
  if (v === "off" || v === "0") return null;
  return (v || DEFAULT_RELAY).replace(/\/+$/, "");
};

export class ReachHome {
  private ws: WebSocket | null = null;
  private connected = false;
  private error = "";
  private retry: ReturnType<typeof setTimeout> | undefined;
  private wait = 2_000;
  private streams = new Set<{ ws: WebSocket; sock: net.Socket }>();
  private stopped = true;
  /** A plain secret being replaced (renew), while it is: two looks at once make one new pair, not two. */
  private renewing: Promise<{ id: string; secret: string } | null> | null = null;

  constructor(
    private o: {
      kv: ReachKV;
      /** Where the phone listener is, on this computer: null while it isn't open. */
      port: () => number | null;
      relay: string | null;
      log?: (line: string) => void;
      /**
       * Which of this computer's relay identities: the phones' (none), or "computers", your other computers' own, so removing a
       * phone (which makes the phones' id again) never strands a computer linked through the relay (relayRoute).
       */
      name?: string;
    },
  ) {}

  private key(p: string): string {
    return `friday:reach:${this.o.name ? `${this.o.name}:` : ""}${p}`;
  }

  /** Always, where there is a relay: a switch set off before 2026-11-24 no longer keeps it closed. */
  async on(): Promise<boolean> {
    return true;
  }

  /** The id and secret kept here, if any were made. The secret shield is told the secret, so a tool that prints it is not kept or shown with it. */
  private async kept(): Promise<{ id: string; secret: string } | null> {
    const id = await this.o.kv.get(this.key("id"));
    const raw = await this.o.kv.get(this.key("secret"));
    // Sealed where the app has a vault (vault.ts): data.json then holds nothing a reader of it can use. One that can't be
    // opened is as if there were none.
    const secret = raw ? unseal(raw) : null;
    if (secret) ownSecret(secret);
    // One kept plain by an earlier version may already have been read out of data.json: sealing it would keep a secret that got
    // out, so it is replaced (renew). With no vault it stays as it is, since a new one would be kept plain too.
    if (raw && secret && !isSealed(raw) && hasVault()) {
      this.renewing ??= this.renew().finally(() => (this.renewing = null));
      const made = await this.renewing;
      if (made) return made;
    }
    return id && /^[0-9a-f]{32}$/.test(id) && secret ? { id, secret } : null;
  }

  /**
   * A new id and a new secret in place of a secret that was kept plain (security audit 2026-12-11). The id too: the relay holds
   * the old id for the old secret and would turn a new one away. The link, if it is up, is closed and opened again with the new
   * pair; paired phones hear the new id from /phone/hello on Wi-Fi (phone.ts). Null when the vault can't seal just now (a
   * keyring that stopped answering): the old pair stays, rather than a new one made on every look.
   */
  private async renew(): Promise<{ id: string; secret: string } | null> {
    const id = randomBytes(16).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    const sealed = seal(secret);
    if (!isSealed(sealed)) return null;
    ownSecret(secret);
    const up = !!this.ws && !this.stopped;
    await this.o.kv.set(this.key("id"), id);
    await this.o.kv.set(this.key("secret"), sealed);
    this.o.log?.("the relay secret was kept unsealed by an earlier version: a new one made, and a new route for your phone");
    if (up) {
      this.stop();
      void this.start().catch(() => {});
    }
    return { id, secret };
  }

  /** The id and secret, made once. The id is what a phone reaches; the secret is what claims it at the relay. */
  private async identity(): Promise<{ id: string; secret: string }> {
    const have = await this.kept();
    if (have) return have;
    const id = randomBytes(16).toString("hex");
    const secret = randomBytes(32).toString("base64url");
    ownSecret(secret);
    await this.o.kv.set(this.key("id"), id);
    await this.o.kv.set(this.key("secret"), seal(secret));
    return { id, secret };
  }

  /**
   * How it stands. Looking never makes the id and secret: they were made the first time anything asked, so every install held a
   * relay secret whether or not phone access was ever turned on (reported 2026-12-11). `make` is for a pairing link, which needs
   * the id and is only asked for with phone access on.
   */
  async state(make = false): Promise<ReachState> {
    const on = await this.on();
    if (!on || !this.o.relay) return { on: on && !!this.o.relay, connected: false, ...(!this.o.relay && on ? { error: "The relay is turned off here (FRIDAY_RELAY=off)." } : {}) };
    const id = (make ? await this.identity() : await this.kept())?.id;
    return { on, connected: this.connected, ...(id ? { id } : {}), relay: this.o.relay, ...(this.error && !this.connected ? { error: this.error } : {}) };
  }

  /**
   * The id and secret, gone: the link closed and both removed, so the next time phone access is turned on new ones are made.
   * Called while phone access is off and no phone is paired, which is also how a secret that got out is replaced.
   */
  async forget(): Promise<void> {
    this.stop();
    await this.kept();
    await this.o.kv.del?.(this.key("id"));
    await this.o.kv.del?.(this.key("secret"));
  }

  async setOn(on: boolean): Promise<ReachState> {
    await this.o.kv.set(this.key("on"), on ? "1" : "0");
    if (on) await this.start();
    else this.stop();
    return this.state();
  }

  /** Back on as Friday starts, if it was on. */
  async resume(): Promise<void> {
    if (await this.on()) await this.start();
  }

  private async start(): Promise<void> {
    if (!this.o.relay) return;
    this.stopped = false;
    if (this.ws) return;
    const { id, secret } = await this.identity();
    const ws = new WebSocket(`${this.o.relay}/home?id=${id}`, { headers: { "x-friday-secret": secret }, handshakeTimeout: 15_000 });
    this.ws = ws;
    ws.on("open", () => {
      this.connected = true;
      this.error = "";
      this.wait = 2_000;
      this.o.log?.("reachable from anywhere through the relay");
    });
    ws.on("message", (data: RawData) => {
      try {
        const m = JSON.parse(String(data)) as { open?: unknown };
        if (typeof m.open === "string" && /^[0-9a-f]{24}$/.test(m.open)) this.open(id, secret, m.open);
      } catch {
        // Not something the relay says.
      }
    });
    ws.on("unexpected-response", (_req, res) => {
      this.error = res.statusCode === 401 ? "The relay turned this computer away." : `The relay answered ${res.statusCode}.`;
    });
    ws.on("error", (e) => (this.error ||= e.message));
    ws.on("close", () => {
      // An older link's close, heard after a new one was opened (stopped and started at once, as when the id is made again):
      // not this one's, which it used to take for closed and open a second beside (security audit 2026-12-11).
      if (this.ws !== ws) return;
      this.ws = null;
      this.connected = false;
      if (this.stopped) return;
      // Back off, with some jitter so many computers don't all come back at once after the relay restarts.
      const wait = this.wait + Math.floor(Math.random() * 1_000);
      this.wait = Math.min(this.wait * 2, 60_000);
      clearTimeout(this.retry);
      this.retry = setTimeout(() => void this.start().catch(() => {}), wait);
      this.retry.unref?.();
    });
  }

  /** A phone reaching this computer: a stream back to the relay, piped into the phone listener here. */
  private open(id: string, secret: string, n: string): void {
    const port = this.o.port();
    if (!port) return;
    // So many at once and no more (the relay's own limit is fewer, reach-relay.ts REACH_LIMITS): each is a socket to the relay
    // and one to the listener here, and nothing else stopped a relay asking for them without end (security audit 2026-12-11).
    if (this.streams.size >= MAX_STREAMS) return;
    const ws = new WebSocket(`${this.o.relay}/stream/${n}?id=${id}`, { headers: { "x-friday-secret": secret }, handshakeTimeout: 15_000 });
    const sock = net.connect(port, "127.0.0.1");
    const pair = { ws, sock };
    this.streams.add(pair);
    // So the listener can tell this connection from one made on this computer (phone.ts relayedPorts).
    let local = 0;
    sock.on("connect", () => relayedPorts.add((local = sock.localPort ?? 0)));
    const held: Buffer[] = [];
    let open = false;
    const end = () => {
      this.streams.delete(pair);
      relayedPorts.delete(local);
      sock.destroy();
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.terminate();
    };
    sock.on("data", (b: Buffer) => (open ? ws.send(b, { binary: true }) : held.push(b)));
    ws.on("open", () => {
      open = true;
      for (const b of held.splice(0)) ws.send(b, { binary: true });
    });
    ws.on("message", (data: RawData) => sock.write(Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)));
    ws.on("close", end);
    ws.on("error", end);
    sock.on("close", end);
    sock.on("error", end);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.ws?.terminate();
    this.ws = null;
    this.connected = false;
    for (const s of this.streams) (s.sock.destroy(), s.ws.terminate());
    this.streams.clear();
  }
}

/**
 * The other end, for one of your computers linking to this one from somewhere it can't be reached directly (another network, no
 * Tailscale): a port on 127.0.0.1 here, each connection to which is a fresh stream through the relay to that computer's listener
 * (`/reach/<id>`). What goes through it is the same pinned TLS as on the Wi-Fi (join.ts dials it as one more address), so the
 * relay sees ciphertext only. One per relay and id, kept while Friday runs.
 */
const routes = new Map<string, Promise<number>>();
export function relayRoute(base: string, id: string): Promise<{ host: string; port: number }> {
  if (!/^[0-9a-f]{32}$/.test(id) || !/^wss?:\/\/[\w.:[\]-]+(\/[\w./-]*)?$/.test(base)) return Promise.reject(new Error("Not a relay route."));
  const k = `${base}|${id}`;
  let made = routes.get(k);
  if (!made) {
    made = new Promise<number>((resolve, reject) => {
      const server = net.createServer((sock) => {
        const ws = new WebSocket(`${base.replace(/\/+$/, "")}/reach/${id}`, { handshakeTimeout: 15_000 });
        const held: Buffer[] = [];
        let open = false;
        const end = () => {
          sock.destroy();
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.terminate();
        };
        sock.on("data", (b: Buffer) => (open ? ws.send(b, { binary: true }) : held.push(b)));
        ws.on("open", () => {
          open = true;
          for (const b of held.splice(0)) ws.send(b, { binary: true });
        });
        ws.on("message", (data: RawData) => sock.write(Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)));
        ws.on("close", end);
        ws.on("error", end);
        sock.on("close", end);
        sock.on("error", end);
      });
      server.on("error", (e) => (routes.delete(k), reject(e)));
      server.listen(0, "127.0.0.1", () => resolve((server.address() as net.AddressInfo).port));
      server.unref();
    });
    routes.set(k, made);
  }
  return made.then((port) => ({ host: "127.0.0.1", port }));
}
