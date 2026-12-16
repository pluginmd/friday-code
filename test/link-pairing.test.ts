// Linking the editor extension in one step: its command line found where each editor installs, and its install
// surviving spaces in Windows paths (local/editor-extension.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { editorClis, installCommand } from "../src/local/editor-extension.js";

test("the editor's command line is found on Windows where it installs, and its install survives spaces in paths", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\Ada Lovelace\\AppData\\Local", ProgramFiles: "C:\\Program Files", PATH: "C:\\Tools\\bin;C:\\Windows" };
  const code = editorClis("VS Code", "win32", env, "C:\\Users\\Ada Lovelace");
  assert.deepEqual(code.slice(0, 2), ["C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd", "C:\\Program Files\\Microsoft VS Code\\bin\\code.cmd"]);
  assert.ok(code.includes("C:\\Tools\\bin\\code.cmd"), "and on PATH");
  assert.equal(editorClis("Cursor", "win32", env)[0], "C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\cursor\\resources\\app\\bin\\cursor.cmd");
  // No LOCALAPPDATA: no relative path looked for in whatever folder Friday runs from.
  assert.ok(editorClis("Windsurf", "win32", { ProgramFiles: "C:\\Program Files" }).every((p) => /^[A-Z]:\\/.test(p)));
  // macOS and Linux keep their places.
  assert.equal(editorClis("VS Code", "darwin", { PATH: "" }, "/Users/ada")[0], "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code");
  assert.ok(editorClis("Cursor", "linux", { PATH: "/home/ada/.local/bin:/usr/bin" }, "/home/ada").includes("/home/ada/.local/bin/cursor"));

  // The .cmd runs through the shell, quoted whole; elsewhere straight, no shell.
  const win = installCommand(code[0]!, "C:\\Users\\Ada Lovelace\\.friday\\beside\\friday-beside-0.1.0.vsix", "win32");
  assert.deepEqual(win, { file: '"C:\\Users\\Ada Lovelace\\AppData\\Local\\Programs\\Microsoft VS Code\\bin\\code.cmd" --install-extension "C:\\Users\\Ada Lovelace\\.friday\\beside\\friday-beside-0.1.0.vsix" --force', args: [], shell: true });
  assert.deepEqual(installCommand("/usr/bin/code", "/home/ada/x.vsix", "linux"), { file: "/usr/bin/code", args: ["--install-extension", "/home/ada/x.vsix", "--force"], shell: false });
});
