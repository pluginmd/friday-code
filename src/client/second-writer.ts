import type { EngineTool } from "../types.js";

/** A second writer refused (spec 31 F3): said from wherever it was refused, answered by second-writer-offer.tsx, loaded when needed. */
export const SECOND_WRITER_EVENT = "friday:second-writer";
export type Offer = { sid: string; tool: EngineTool; path?: string; title?: string };
export function offerLinked(o: Offer): void {
  dispatchEvent(new CustomEvent<Offer>(SECOND_WRITER_EVENT, { detail: o }));
}
