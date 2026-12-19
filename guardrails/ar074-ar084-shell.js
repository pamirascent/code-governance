import { isPair, isScalar, LineCounter, parseDocument, visit } from "yaml";

const durationUnitSeconds = /** @type {Record<string, number>} */ ({
  "": 1,
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
});

/** @param {string} raw @param {Map<string, number>} vars */
function parseSleepSeconds(raw, vars) {
  const varMatch =
    /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec(raw);
  if (varMatch) return vars.get(varMatch[1] ?? varMatch[2] ?? "");
  const m = /^(\d+(?:\.\d+)?)(s|m|h|d)?$/i.exec(raw);
  if (!m) return undefined;
  const num = Number(m[1]);
  const unit = (m[2] ?? "").toLowerCase();
  const scale = durationUnitSeconds[unit];
  return Number.isFinite(num) && scale ? num * scale : undefined;
}

/**
 * Tokenize shell script preserving line numbers and splitting commands cleanly.
 *
 * @param {string} script
 * @returns {{ type: "word" | "sep"; value: string; line: number }[]}
 */
function tokenizeShell(script) {
  const text = script.replace(/\r\n|\r/g, "\n");
  /** @type {{ type: "word" | "sep"; value: string; line: number }[]} */
  const tokens = [];
  let line = 1;
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (ch === "\\" && next === "\n") {
      line += 1;
      i += 2;
      continue;
    }
    if (ch === "\n") {
      tokens.push({ type: "sep", value: "\n", line });
      line += 1;
      i += 1;
      continue;
    }
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }
    if (ch === "#") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (
      (ch === "&" && next === "&") ||
      (ch === "|" && next === "|") ||
      (ch === ";" && next === ";")
    ) {
      tokens.push({ type: "sep", value: ch + next, line });
      i += 2;
      continue;
    }
    if (";|&(){}".includes(ch)) {
      tokens.push({ type: "sep", value: ch, line });
      i += 1;
      continue;
    }
    const startLine = line;
    let word = "";
    while (i < text.length) {
      const c = text[i] ?? "";
      const n = text[i + 1] ?? "";
      if (c === "\\" && n === "\n") {
        line += 1;
        i += 2;
        continue;
      }
      if (c === "$" && n === "{") {
        word += "${";
        i += 2;
        while (i < text.length && text[i] !== "}") {
          if (text[i] === "\n") line += 1;
          word += text[i] ?? "";
          i += 1;
        }
        if (text[i] === "}") {
          word += "}";
          i += 1;
        }
        continue;
      }
      if (" \t\n;|&(){}".includes(c)) break;
      if (c === "'") {
        i += 1;
        while (i < text.length && text[i] !== "'") {
          if (text[i] === "\n") line += 1;
          word += text[i] ?? "";
          i += 1;
        }
        i += 1;
      } else if (c === '"') {
        i += 1;
        while (i < text.length && text[i] !== '"') {
          if (text[i] === "\\" && i + 1 < text.length) {
            const esc = text[i + 1] ?? "";
            if (esc === "\n") line += 1;
            else word += esc;
            i += 2;
          } else {
            if (text[i] === "\n") line += 1;
            word += text[i] ?? "";
            i += 1;
          }
        }
        i += 1;
      } else if (c === "\\" && i + 1 < text.length) {
        word += n;
        i += 2;
      } else {
        word += c;
        i += 1;
      }
    }
    tokens.push({ type: "word", value: word, line: startLine });
  }
  return tokens;
}

/**
 * Find 1-based local lines where `sleep <N >= 60>` executes inside a shell polling loop.
 *
 * @param {string} script
 * @returns {number[]}
 */
export function shellLoopSleepLines(script) {
  const tokens = tokenizeShell(script);
  /** @type {{ words: string[]; lines: number[]; followedByParen: boolean }[]} */
  const commands = [];
  let curWords = /** @type {string[]} */ ([]);
  let curLines = /** @type {number[]} */ ([]);
  for (const tok of tokens) {
    if (tok.type === "sep") {
      if (curWords.length > 0) {
        commands.push({
          words: curWords,
          lines: curLines,
          followedByParen: tok.value === ")",
        });
        curWords = [];
        curLines = [];
      }
    } else {
      curWords.push(tok.value);
      curLines.push(tok.line);
    }
  }
  if (curWords.length > 0)
    commands.push({ words: curWords, lines: curLines, followedByParen: false });

  /** @type {Map<string, number>} */
  const vars = new Map();
  /** @type {number[]} */
  const hits = [];
  let pendingLoops = 0;
  let loopDepth = 0;
  let inCaseDepth = 0;

  for (const cmd of commands) {
    const words = [...cmd.words];
    const lines = [...cmd.lines];
    while (words.length > 0) {
      const head = words[0] ?? "";
      if (head === "case") {
        inCaseDepth += 1;
        break;
      }
      if (head === "esac") {
        inCaseDepth = Math.max(0, inCaseDepth - 1);
        words.shift();
        lines.shift();
        continue;
      }
      if (head === "while" || head === "until" || head === "for") {
        pendingLoops += 1;
        words.shift();
        lines.shift();
        continue;
      }
      if (head === "do") {
        if (pendingLoops > 0) {
          pendingLoops -= 1;
          loopDepth += 1;
        }
        words.shift();
        lines.shift();
        continue;
      }
      if (head === "done" && !(inCaseDepth > 0 && cmd.followedByParen)) {
        loopDepth = Math.max(0, loopDepth - 1);
        words.shift();
        lines.shift();
        continue;
      }
      if (
        head === "then" ||
        head === "else" ||
        head === "elif" ||
        head === "!"
      ) {
        words.shift();
        lines.shift();
        continue;
      }
      break;
    }
    if (words.length === 0) continue;
    const first = words[0] ?? "";
    const assign =
      /^(?:export|local|readonly)?$/.test(first) && words[1]
        ? /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(words[1])
        : /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(first);
    if (assign) {
      const sec = parseSleepSeconds(assign[2] ?? "", vars);
      if (sec !== undefined && assign[1]) vars.set(assign[1], sec);
      continue;
    }
    let idx = 0;
    if (words[idx] === "command") idx += 1;
    else if (words[idx] === "env") {
      idx += 1;
      while (idx < words.length && (words[idx] ?? "").includes("=")) idx += 1;
    }
    const bin = words[idx] ?? "";
    if (loopDepth <= 0 || !/^(?:\/(?:usr\/)?bin\/)?sleep$/.test(bin)) continue;
    let total = 0;
    let parsedAny = false;
    for (const arg of words.slice(idx + 1)) {
      const sec = parseSleepSeconds(arg, vars);
      if (sec !== undefined) {
        total += sec;
        parsedAny = true;
      }
    }
    if (parsedAny && total >= 60) {
      hits.push(lines[idx] ?? 1);
    }
  }
  return hits;
}

/**
 * Extract `run:` scripts and base 1-based line offsets from a GitHub Actions workflow/action YAML.
 *
 * @param {string} source
 * @returns {{ script: string; baseLine: number }[]}
 */
export function workflowRunScripts(source) {
  const lc = new LineCounter();
  const doc = parseDocument(source, { lineCounter: lc });
  /** @type {{ script: string; baseLine: number }[]} */
  const scripts = [];
  visit(doc, {
    Pair(_key, node) {
      if (
        isPair(node) &&
        isScalar(node.key) &&
        node.key.value === "run" &&
        isScalar(node.value) &&
        typeof node.value.value === "string" &&
        node.value.range
      ) {
        const pos = lc.linePos(node.value.range[0]);
        const isBlock =
          node.value.type === "BLOCK_LITERAL" ||
          node.value.type === "BLOCK_FOLDED";
        scripts.push({
          script: node.value.value,
          baseLine: isBlock ? pos.line : pos.line - 1,
        });
      }
    },
  });
  return scripts;
}
