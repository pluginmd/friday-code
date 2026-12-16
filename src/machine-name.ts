/**
 * Whether two names a computer went by are the same computer (Arun, 2026-12-16: "make sure i dont have to click on a thread for it to
 * continue its work"). A Mac renames its host when another device on the network claims the name ("ArunsMacStudio" became
 * "Aruns-Mac-Studio-5" between two restarts), and a lane kept the name it was started under: the restart took it for another
 * computer's and left its cut-off turn until the thread was opened. Case, dashes, spaces, ".local" and the "-5" or " (2)" a
 * clash adds are not part of who it is.
 */
export function machineKey(name: string): string {
  return name
    .trim()
    .replace(/\.local$/i, "")
    .replace(/(?:-\d+| \(\d+\))$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export function sameMachine(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return a === b;
  return a === b || machineKey(a) === machineKey(b);
}
