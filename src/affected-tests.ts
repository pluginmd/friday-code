/**
 * The tests a change touches, as one command (the checks research, 2026-12-14, recommendation 1: "run only the affected tests per
 * thread; run the full suite once, at Bring together"; Paradev's workers run the affected tests, Factory QA by path). A linked thread's
 * turn is checked on the tests related to the files it changed; the whole suite runs once, where the threads come together. Null when
 * it can't be told: then the full suite runs, as before. Never narrower than it should be: a manifest or config changed, a file with no
 * test of its own, a runner Friday doesn't know, all fall back to the whole suite.
 */

/** Files whose change can move any test: the whole suite then. */
const WIDE = /(^|\/)(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig[^/]*\.json|vitest\.config\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|babel\.config\.[cm]?js|\.babelrc|go\.mod|go\.sum|Cargo\.toml|Cargo\.lock|pyproject\.toml|setup\.cfg|setup\.py|requirements[^/]*\.txt|conftest\.py|pytest\.ini|tox\.ini|Makefile)$/;

const quote = (f: string) => (/^[\w./@+-]+$/.test(f) ? f : `'${f.replace(/'/g, `'\\''`)}'`);
const stem = (f: string) => f.replace(/\\/g, "/").split("/").pop()!.replace(/\.(test|spec)\.[cm]?[jt]sx?$/, "").replace(/\.[cm]?[jt]sx?$/, "").replace(/^test_|_test$/g, "").replace(/\.py$|\.go$/, "");
const isTestFile = (f: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f) || /(^|\/)test_[^/]+\.py$|_test\.py$/.test(f) || /_test\.go$/.test(f);
const CODE = /\.([cm]?[jt]sx?|py|go|rs)$/;

export interface AffectedIn {
  /** The project's full test command (claims.ts commandFor, or .friday/checks.json "tests"). */
  command: string;
  /** The files the turn changed, from the repository's top. */
  files: readonly string[];
  /** Every file in the repository (the runner's tree listing), from its top. */
  tree: readonly string[];
  /** package.json's text, when there is one. */
  pkg?: string | null;
  /** .friday/checks.json's "testsAffected": the project's own command, "{files}" standing for the changed files. */
  own?: string;
}

/** The command for the tests `files` touch, or null for the whole suite. */
export function affectedTests(a: AffectedIn): string | null {
  const files = a.files.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (!files.length || files.some((f) => WIDE.test(f))) return null;
  if (a.own?.includes("{files}")) return a.own.replace("{files}", files.map(quote).join(" "));
  const code = files.filter((f) => CODE.test(f));
  // Nothing a test could cover (docs, styles, assets): the turn's check is not the tests' to make.
  if (!code.length) return null;
  const scripts = ((): Record<string, string> => {
    try {
      return (JSON.parse(a.pkg ?? "{}") as { scripts?: Record<string, string> }).scripts ?? {};
    } catch {
      return {};
    }
  })();
  const script = /^(npm|pnpm|yarn|bun)( run)? test\b/.test(a.command.trim()) ? (scripts.test ?? "") : a.command;
  const tests = a.tree.filter(isTestFile);
  /** The test files for these code files: a test file itself, or one named for it (cart.ts → cart.test.ts, test_cart.py, cart_test.go). */
  const related = () => {
    const want = new Set(code.filter((f) => !isTestFile(f)).map(stem));
    const own = code.filter(isTestFile);
    // A code file with no test of its own: Friday can't tell what covers it, so the whole suite.
    for (const w of want) if (!tests.some((t) => stem(t) === w)) return null;
    return [...new Set([...own, ...tests.filter((t) => want.has(stem(t)))])];
  };
  if (/\bvitest\b/.test(script)) return `npx vitest related --run ${code.map(quote).join(" ")}`;
  if (/\bjest\b/.test(script)) return `npx jest --findRelatedTests ${code.map(quote).join(" ")}`;
  // Plain, or through the project's manager (claims.ts: `uv run python -m pytest -q`), which the narrowed command keeps.
  const py = /^((?:uv|poetry) run )?(python3? -m pytest)\b/.exec(a.command);
  if (/\bpytest\b/.test(script) || py) {
    const t = related();
    return t?.length ? `${py ? `${py[1] ?? ""}${py[2]}` : "pytest"} ${t.map(quote).join(" ")}` : null;
  }
  if (/^go test\b/.test(a.command.trim())) {
    if (!code.every((f) => f.endsWith(".go"))) return null;
    const dirs = [...new Set(code.map((f) => (f.includes("/") ? `./${f.slice(0, f.lastIndexOf("/"))}` : ".")))];
    return `go test ${dirs.join(" ")}`;
  }
  // node's own runner, or a script that hands test files to it (node --test, node scripts/test.mjs <files>, tsx --test).
  if (/\bnode\b[^&|;]*--test\b|\btsx\b[^&|;]*--test\b/.test(script)) {
    const t = related();
    if (!t?.length) return null;
    const runner = script.match(/^\s*((?:npx\s+)?(?:node|tsx)\b[^&|;]*?--test)\b/)?.[1];
    return runner ? `${runner} ${t.map(quote).join(" ")}` : null;
  }
  if (/\bnode\s+scripts\/test\.mjs\b/.test(script)) {
    const t = related();
    return t?.length ? `node scripts/test.mjs ${t.map(quote).join(" ")}` : null;
  }
  return null;
}
