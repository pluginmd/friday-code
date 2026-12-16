/** What every route of the server answers and reads with: a JSON answer, packed when the client takes it; a request's JSON body. */
import type http from "node:http";
import { packJson, withVary } from "./fast-load.js";

export function json(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const { body: out, encoding, varies } = packJson(JSON.stringify(body), res.req?.headers["accept-encoding"]);
  res.writeHead(status, {
    ...headers,
    "Content-Type": "application/json",
    ...(encoding ? { "Content-Encoding": encoding } : {}),
    ...(varies ? { Vary: withVary(headers.Vary ?? res.getHeader("Vary"), "Accept-Encoding") } : {}),
  });
  res.end(out);
}

export async function readBody(req: http.IncomingMessage, max: number): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) {
      req.destroy();
      throw new Error("Body too large");
    }
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export const JSON_MAX = 256 * 1024;

/** A request's JSON body as an object: anything else (`null`, a number, a list, nonsense) is an empty one (Testing API-11). */
export async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  try {
    const v: unknown = JSON.parse((await readBody(req, JSON_MAX)).toString() || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** A request from another site: its own page can't be trusted to speak for this one. */
export function crossSite(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    return new URL(origin).host !== req.headers.host;
  } catch {
    return true;
  }
}
