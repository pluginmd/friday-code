// The `when` expression language: names joined by && and ||, with ! and parentheses, as in VS Code's keybindings.json.
// The tokenizer and the parser are lifted from T3 Code (packages/shared/src/keybindings.ts), MIT License, Copyright (c) 2025 T3 Tools Inc.

export type WhenNode =
  | { type: "identifier"; name: string }
  | { type: "not"; node: WhenNode }
  | { type: "and"; left: WhenNode; right: WhenNode }
  | { type: "or"; left: WhenNode; right: WhenNode };

export const MAX_WHEN_DEPTH = 64;

/** What a `when` can ask about: the small context an event is judged in. */
export const CONTEXT_KEYS = [
  "isMac",
  "isLocal",
  "isDesktop",
  "inSession",
  "inCode",
  "composerFocus",
  "terminalFocus",
  "editorFocus",
  "editableFocus",
  "sidePanelOpen",
  "sessionRunning",
  "modalOpen",
] as const;
export type ContextKey = (typeof CONTEXT_KEYS)[number];
export type KeyContext = Readonly<Record<ContextKey, boolean>>;

type Token = { type: "identifier"; value: string } | { type: "not" | "and" | "or" | "lparen" | "rparen" };

function tokenize(expression: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const current = expression[index];
    if (!current) break;
    if (/\s/.test(current)) {
      index += 1;
      continue;
    }
    if (expression.startsWith("&&", index)) (tokens.push({ type: "and" }), (index += 2));
    else if (expression.startsWith("||", index)) (tokens.push({ type: "or" }), (index += 2));
    else if (current === "!") (tokens.push({ type: "not" }), (index += 1));
    else if (current === "(") (tokens.push({ type: "lparen" }), (index += 1));
    else if (current === ")") (tokens.push({ type: "rparen" }), (index += 1));
    else {
      const identifier = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(expression.slice(index));
      if (!identifier) return null;
      tokens.push({ type: "identifier", value: identifier[0] });
      index += identifier[0].length;
    }
  }
  return tokens;
}

/** The expression as a tree, or null when it isn't one (an empty string, a stray operator, an unclosed bracket). */
export function parseWhen(expression: string): WhenNode | null {
  const tokens = tokenize(expression);
  if (!tokens || tokens.length === 0) return null;
  let index = 0;
  const primary = (depth: number): WhenNode | null => {
    if (depth > MAX_WHEN_DEPTH) return null;
    const token = tokens[index];
    if (!token) return null;
    if (token.type === "identifier") {
      index += 1;
      return { type: "identifier", name: token.value };
    }
    if (token.type === "lparen") {
      index += 1;
      const inner = or(depth + 1);
      const close = tokens[index];
      if (!inner || !close || close.type !== "rparen") return null;
      index += 1;
      return inner;
    }
    return null;
  };
  const unary = (depth: number): WhenNode | null => {
    let nots = 0;
    while (tokens[index]?.type === "not") {
      index += 1;
      if (++nots > MAX_WHEN_DEPTH) return null;
    }
    let node = primary(depth);
    if (!node) return null;
    while (nots-- > 0) node = { type: "not", node };
    return node;
  };
  const and = (depth: number): WhenNode | null => {
    let left = unary(depth);
    if (!left) return null;
    while (tokens[index]?.type === "and") {
      index += 1;
      const right = unary(depth);
      if (!right) return null;
      left = { type: "and", left, right };
    }
    return left;
  };
  const or = (depth: number): WhenNode | null => {
    let left = and(depth);
    if (!left) return null;
    while (tokens[index]?.type === "or") {
      index += 1;
      const right = and(depth);
      if (!right) return null;
      left = { type: "or", left, right };
    }
    return left;
  };
  const ast = or(0);
  return !ast || index !== tokens.length ? null : ast;
}

/** A name the context doesn't know is false, as in VS Code. */
export function evalWhen(node: WhenNode | undefined, ctx: Readonly<Record<string, boolean>>): boolean {
  if (!node) return true;
  switch (node.type) {
    case "identifier":
      return ctx[node.name] === true;
    case "not":
      return !evalWhen(node.node, ctx);
    case "and":
      return evalWhen(node.left, ctx) && evalWhen(node.right, ctx);
    case "or":
      return evalWhen(node.left, ctx) || evalWhen(node.right, ctx);
  }
}
