/**
 * Words put in a session's message box from elsewhere on the page: a quote, a cite, a side chat's note (cite-layer.tsx). Added after
 * what is already typed, never over it, with a blank line (a quote) or a space (a cite) between. The box's own field takes them as
 * if typed (the value set the way the platform does, then an `input` event), so its draft, its height and its menus all follow, and
 * nothing is sent: the person reads it, adds their own words and sends.
 */
export function putInBox(root: Element | null, text: string, how: "block" | "inline" = "block"): boolean {
  const box = root?.querySelector<HTMLTextAreaElement>("#composer-input");
  if (!box || !text) return false;
  const was = box.value;
  const gap = !was || /\s$/.test(was) ? "" : how === "block" ? "\n\n" : " ";
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, was + gap + text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  return true;
}
