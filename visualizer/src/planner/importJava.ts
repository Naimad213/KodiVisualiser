/*
 * MOD LOG
 * - 2026-12-28 | 95848eb | pre-release | importJava: parse startAt, startPose, and goTo calls from Java into waypoints.
 * - 2026-12-28 | 6caa45f | pre-release | structureOf, warningsFor: flag loops, if/else branches, multi-method paths, multiple starts, and unpaired brackets.
 * - 2026-12-28 | uncommitted (verify-fix) | pre-release | closingQuote: stop single-line string escape before newline so unclosed quote errors on that line.
 */
/** Reads a path back out of Java for the KodiPursuit follower. */
import { MAX_FILE_BYTES, MAX_WAYPOINTS, type StartPose, type Waypoint } from "./model";

export interface ImportedPath {
  ok: true;
  /** Missing when the code has no start pose; the plan keeps its own. */
  start?: StartPose;
  waypoints: Waypoint[];
  /** Why the waypoints may not be the path the robot drives, worded for the user. Empty for plain code. */
  warnings: string[];
}

export type ImportResult = ImportedPath | { ok: false; error: string };

/** A reason not to import, worded for the user. */
class Refused extends Error {}

const lineAt = (source: string, index: number) => source.slice(0, index).split("\n").length;

const blank = (text: string) => text.replace(/[^\r\n]/g, " ");

/**
 * The code with comments and the insides of literals blanked out. Every
 * character keeps its place, so positions still match the original.
 */
function codeOnly(source: string): string {
  let out = "";
  let from = 0;
  const literals = /\/\/|\/\*|"""|"|'/g;
  for (let match = literals.exec(source); match; match = literals.exec(source)) {
    const open = match[0];
    const at = match.index;
    const inside = at + open.length;
    let end: number;
    if (open === "//") {
      const newline = source.indexOf("\n", inside);
      end = newline < 0 ? source.length : newline;
    } else {
      const close = open === "/*" ? source.indexOf("*/", inside) : closingQuote(source, open, inside);
      if (close < 0) {
        const what = open === "/*" ? "comment" : "text in quotes";
        throw new Refused(`The ${what} that starts on line ${lineAt(source, at)} is never closed.`);
      }
      end = close + (open === "/*" ? 2 : open.length);
    }
    const quoted = open !== "//" && open !== "/*";
    out += source.slice(from, at);
    // The quotes stay, so a literal never looks like an empty argument.
    out += quoted
      ? open + blank(source.slice(inside, end - open.length)) + open
      : blank(source.slice(at, end));
    from = end;
    literals.lastIndex = end;
  }
  return out + source.slice(from);
}

/** Where a quote closes, or -1. Only a text block may run over several lines. */
function closingQuote(source: string, quote: string, from: number): number {
  for (let i = from; i < source.length; i++) {
    if (source[i] === "\\") {
      if (quote.length === 1 && (source[i + 1] === "\n" || source[i + 1] === "\r")) return -1;
      i++;
    } else if (source.startsWith(quote, i)) return i;
    else if (source[i] === "\n" && quote.length === 1) return -1;
  }
  return -1;
}

interface Argument {
  /** Where the text starts, after any space. */
  at: number;
  /** The code without comments, for reading. */
  code: string;
}

/** The arguments of a call whose bracket opens just before `from`, or null when it never closes. */
function argumentsFrom(code: string, from: number): { args: Argument[]; end: number } | null {
  const args: Argument[] = [];
  let depth = 0;
  let begin = from;
  const take = (end: number) => {
    const text = code.slice(begin, end);
    args.push({ at: begin + text.length - text.trimStart().length, code: text.trim() });
  };
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (depth > 0) {
      if (c === ")" || c === "]" || c === "}") depth--;
    } else if (c === ")") {
      take(i);
      const empty = args.length === 1 && args[0].code === "";
      return { args: empty ? [] : args, end: i + 1 };
    } else if (c === ",") {
      take(i);
      begin = i + 1;
    } else if (c === ";") return null;
  }
  return null;
}

const DIGITS = String.raw`\d(?:[\d_]*\d)?`;
const NUMBER = new RegExp(
  String.raw`^([+-]?)\s*((?:${DIGITS}\.?(?:${DIGITS})?|\.${DIGITS})(?:[eE][+-]?${DIGITS})?)([fFdD]?)$`,
);
/** Java reads a whole number with a leading zero as octal. */
const OCTAL = /^0[\d_]+$/;
/** Longer than any number someone would type. */
const MAX_ARGUMENT = 200;

/** The value of a plain Java number, or null for anything else. */
function plainNumber(text: string): number | null {
  const match = text.length <= MAX_ARGUMENT ? NUMBER.exec(text) : null;
  if (!match) return null;
  const [, sign, digits, suffix] = match;
  if (!suffix && OCTAL.test(digits)) return null;
  const value = Number(digits.replaceAll("_", ""));
  if (!Number.isFinite(value)) return null;
  // Zero has no sign here.
  return sign === "-" && value !== 0 ? -value : value;
}

/** `double x`, with any annotations and `final` in front. No Java expression looks like this. */
const PARAMETER = /^(?:@[\w.]+\s+|final\s+)*[\p{L}_$][\p{L}\p{N}_$.]*\s+[\p{L}_$][\p{L}\p{N}_$]*$/u;

/** Whether this is a method being declared, not called. */
function isDeclaration(args: Argument[], code: string, end: number): boolean {
  if (args.length === 0) return /^\s*(?:\{|throws\b)/.test(code.slice(end, end + MAX_ARGUMENT));
  return args.every((arg) => arg.code.length <= MAX_ARGUMENT && PARAMETER.test(arg.code));
}

/** The user's own text on one line, cut short if it is long. */
function quote(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 57)}...` : line;
}

/** A stretch of the code: from its first character up to, not including, `to`. */
interface Range {
  from: number;
  to: number;
}

/** How the code around the calls is built, as far as brackets and keywords show it. */
interface Structure {
  /** The bodies of loops, apart from the usual OpMode loop. */
  loops: Range[];
  /** For each `if` with an `else`: the `if` body and every `else` body after it. */
  choices: Range[][];
  methods: (Range & { name: string })[];
  /** The first bracket without a partner, or null. */
  unpaired: number | null;
}

const KEYWORDS = /(?<![\p{L}\p{N}_$])(?:if|else|for|while|do)(?![\p{L}\p{N}_$])/gu;
/** One part of a condition that keeps a loop going only while the OpMode does. */
const OPMODE_GUARD =
  /^\s*(?:(?:[\w$]+\s*\.\s*)*(?:opModeIsActive|opModeInInit)|!\s*(?:[\w$]+\s*\.\s*)*(?:isStopRequested|isStarted))\s*\(\s*\)\s*$/;
/** A block that ends here, unless one of these goes on with the statement. */
const GOES_ON = /[;.,)]|(?:catch|finally)(?![\p{L}\p{N}_$])/uy;
const BEFORE_BODY = /\)\s*(?:throws\s[\p{L}\p{N}_$.,\s]+)?$/u;
const NAME = /[\p{L}_$][\p{L}\p{N}_$]*\s*$/u;
const NOT_A_METHOD = ["if", "for", "while", "switch", "catch", "synchronized", "try"];
/** More than any method name or `throws` list needs. */
const LOOK_BACK = 300;

/** Pairs up `{}` and `()`. An opening bracket that is never closed runs to the end of the code. */
function pairBrackets(code: string) {
  const closing = new Map<number, number>();
  const opening = new Map<number, number>();
  const open: number[] = [];
  const count = { "(": 0, "{": 0 };
  let unpaired = Infinity;
  for (const { 0: bracket, index } of code.matchAll(/[(){}]/g)) {
    if (bracket === "(" || bracket === "{") {
      open.push(index);
      count[bracket]++;
      continue;
    }
    const wanted = bracket === ")" ? "(" : "{";
    if (count[wanted] === 0) {
      unpaired = Math.min(unpaired, index);
      continue;
    }
    for (;;) {
      const at = open.pop()!;
      const kind = code[at] as "(" | "{";
      count[kind]--;
      closing.set(at, index);
      if (kind === wanted) {
        opening.set(index, at);
        break;
      }
      unpaired = Math.min(unpaired, at);
    }
  }
  for (const at of open) closing.set(at, code.length);
  return { closing, opening, unpaired: Math.min(unpaired, open[0] ?? Infinity) };
}

/** The name of the method whose body opens at `brace`, or null for any other block. */
function methodName(code: string, brace: number, opening: ReadonlyMap<number, number>): string | null {
  const before = code.slice(Math.max(0, brace - LOOK_BACK), brace);
  const header = BEFORE_BODY.exec(before);
  const open = header && opening.get(brace - before.length + header.index);
  if (!open) return null;
  const text = code.slice(Math.max(0, open - LOOK_BACK), open);
  const found = NAME.exec(text);
  const name = found?.[0].trim();
  // `new Name(...) {` is an anonymous class.
  if (!found || !name || NOT_A_METHOD.includes(name)) return null;
  return /\bnew\s+(?:[\w$]+\s*\.\s*)*$/.test(text.slice(0, found.index)) ? null : name;
}

/** A scan for brackets and keywords, not a Java parser: enough to tell when the calls are not one plain path. */
function structureOf(code: string): Structure {
  const { closing, opening, unpaired } = pairBrackets(code);
  const words = new Map([...code.matchAll(KEYWORDS)].map((match) => [match.index, match[0]]));
  const skipSpace = (at: number) => {
    while (at < code.length && /\s/.test(code[at])) at++;
    return at;
  };

  /** Where the statement of each keyword ends. Filled from the last one back, so inner ones are known. */
  const ends = new Map<number, number>();
  const endOf = (from: number): number => {
    for (let i = skipSpace(from); i < code.length; i++) {
      const end = ends.get(i);
      if (end !== undefined) return end;
      const c = code[i];
      if (c === ";") return i + 1;
      if (c === ")" || c === "}") return i;
      if (c !== "(" && c !== "{") continue;
      i = closing.get(i)!;
      if (c === "(") continue;
      GOES_ON.lastIndex = skipSpace(i + 1);
      if (!GOES_ON.test(code)) return Math.min(i + 1, code.length);
    }
    return code.length;
  };

  const loops: Range[] = [];
  /** The bodies from each `if` or `else` on, last one first, by where the keyword is. */
  const chains = new Map<number, Range[]>();
  for (const [at, word] of [...words].reverse()) {
    let from = at + word.length;
    let condition = "";
    if (word !== "else" && word !== "do") {
      const open = skipSpace(from);
      if (code[open] === "(") {
        from = closing.get(open)! + 1;
        condition = code.slice(open + 1, from - 1);
      }
    }
    let end = endOf(from);
    const body = { from, to: end };
    const next = skipSpace(end);
    if (word === "if") {
      const bodies = words.get(next) === "else" ? chains.get(next)! : [];
      if (bodies.length > 0) end = ends.get(next)!;
      // One shared list: copying it at each step is far too slow for a long chain.
      bodies.push(body);
      chains.set(at, bodies);
    } else if (word === "else") {
      const inner = skipSpace(from);
      chains.set(at, chains.get(inner) ?? [body]);
      // An `else if` is part of the chain above it.
      chains.delete(inner);
    } else {
      if (word === "do" && words.get(next) === "while") end = ends.get(next)!;
      if (word !== "while" || !condition.split("&&").some((part) => OPMODE_GUARD.test(part))) {
        loops.push(body);
      }
    }
    ends.set(at, end);
  }

  const methods = [...closing].flatMap(([from, to]) => {
    const name = code[from] === "{" ? methodName(code, from, opening) : null;
    return name ? [{ name, from, to }] : [];
  });
  return {
    loops,
    choices: [...chains]
      .filter(([at, bodies]) => words.get(at) === "if" && bodies.length > 1)
      .map(([, bodies]) => bodies.reverse())
      .reverse(),
    methods,
    unpaired: unpaired === Infinity ? null : unpaired,
  };
}

const LISTED = 5;

/** "a, b and c", or the first few and how many more. */
function listed(items: (string | number)[]): string {
  const extra = items.length - LISTED;
  const shown = extra > 1 ? [...items.slice(0, LISTED), `${extra} more`] : items;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

interface Call {
  at: number;
  line: number;
}

/** What to check, because the code may not drive the imported points one after another. */
function warningsFor(code: string, calls: Call[], starts: (Call & { pose: StartPose })[]): string[] {
  const { loops, choices, methods, unpaired } = structureOf(code);
  const inside = (call: Call, { from, to }: Range) => call.at >= from && call.at < to;
  const linesOf = (some: Call[]) => [...new Set(some.map((call) => call.line))];
  const named = (lines: number[]) => `${lines.length === 1 ? "line" : "lines"} ${listed(lines)}`;
  const warnings: string[] = [];

  const looped = linesOf(calls.filter((call) => loops.some((loop) => inside(call, loop))));
  if (looped.length === 1) {
    warnings.push(
      `Line ${looped[0]} is in a loop: it runs more than once in the robot code, but was imported once.`,
    );
  } else if (looped.length > 1) {
    warnings.push(
      `Lines ${listed(looped)} are in a loop: they run more than once in the robot code, but were imported once.`,
    );
  }

  for (const bodies of choices) {
    const sides = bodies.map((body) => calls.filter((call) => inside(call, body))).filter((side) => side.length > 0);
    if (sides.length < 2) continue;
    const lines = linesOf(sides.flat());
    const where = lines.length === 1 ? `Line ${lines[0]} has goTo calls` : `Lines ${listed(lines)} are`;
    const both = sides.length === 2 ? "both" : "all";
    warnings.push(`${where} in an if and its else: only one side runs each time, but ${both} were imported.`);
  }

  const byMethod = new Map<Structure["methods"][number] | null, Call[]>();
  for (const call of calls) {
    let method: Structure["methods"][number] | null = null;
    for (const m of methods) if (inside(call, m) && (!method || m.from > method.from)) method = m;
    byMethod.set(method, [...(byMethod.get(method) ?? []), call]);
  }
  if (byMethod.size > 1) {
    const places = [...byMethod].map(([method, some]) => `${method?.name ?? "outside a method"} (${named(linesOf(some))})`);
    const extra = places.length - LISTED;
    const shown = extra > 0 ? `${places.slice(0, LISTED).join(", ")} and ${extra} more` : places.join(", ");
    warnings.push(`There are goTo calls in more than one method: ${shown}. They were joined into one path.`);
  }

  if (new Set(starts.map(({ pose }) => `${pose.x} ${pose.y} ${pose.heading}`)).size > 1) {
    const { pose, line } = starts.at(-1)!;
    warnings.push(
      `There are different start poses on ${named(linesOf(starts))}. The last one was used: ${pose.x}, ${pose.y}, ${pose.heading}° on line ${line}.`,
    );
  }

  if (unpaired !== null) {
    warnings.push(
      `The brackets on line ${lineAt(code, unpaired)} do not pair up, so a loop or an else may have been missed. Check the list.`,
    );
  }
  return warnings;
}

const CALLS = /(?<![\p{L}\p{N}_$])(?:goTo|startAt|startPose)(?=\s*\()/gu;

function read(source: string): ImportedPath {
  if (source.length > MAX_FILE_BYTES) {
    throw new Refused("This code is too long to import. The limit is 512 KB.");
  }
  const code = codeOnly(source);
  const waypoints: Waypoint[] = [];
  let start: StartPose | undefined;
  const calls: Call[] = [];
  const starts: (Call & { pose: StartPose })[] = [];
  // Counted on from the call before, so many calls in a long file stay quick.
  let counted: Call = { at: 0, line: 1 };

  for (const match of code.matchAll(CALLS)) {
    const name = match[0];
    // `startPose` counts only as a builder call, `.startPose(...)`.
    if (name === "startPose" && !code.slice(0, match.index).trimEnd().endsWith(".")) continue;
    const line = lineAt.bind(null, source);
    const call = argumentsFrom(code, code.indexOf("(", match.index) + 1);
    if (!call) {
      throw new Refused(`${name} on line ${line(match.index)} has no closing bracket.`);
    }
    const { args, end } = call;
    if (isDeclaration(args, code, end)) continue;

    const counts = name === "goTo" ? [2, 3] : [3];
    if (!counts.includes(args.length)) {
      throw new Refused(
        `${name} on line ${line(match.index)} has ${args.length} ${args.length === 1 ? "argument" : "arguments"}, but needs ${counts.join(" or ")}.`,
      );
    }
    const values = args.map((arg, i) => {
      if (arg.code === "") {
        throw new Refused(`${name} on line ${line(match.index)} has an empty argument.`);
      }
      const value = plainNumber(arg.code);
      if (value !== null) return value;
      const text = quote(source.slice(arg.at, i + 1 < args.length ? arg.at + arg.code.length : end - 1));
      throw new Refused(
        `${name} on line ${line(arg.at)} uses "${text}", which is not a plain number. Type the number there to import it.`,
      );
    });

    counted = {
      at: match.index,
      line: counted.line + lineAt(code.slice(counted.at, match.index), match.index) - 1,
    };
    const [x, y] = values;
    if (name !== "goTo") {
      start = { x, y, heading: values[2] };
      starts.push({ ...counted, pose: start });
      continue;
    }
    if (waypoints.length === MAX_WAYPOINTS) {
      throw new Refused(`This code has more than ${MAX_WAYPOINTS} waypoints.`);
    }
    waypoints.push({ x, y, heading: values.length === 3 ? values[2] : null });
    calls.push(counted);
  }

  if (waypoints.length === 0) throw new Refused("There is no goTo call in this code.");
  const warnings = warningsFor(code, calls, starts);
  return start ? { ok: true, start, waypoints, warnings } : { ok: true, waypoints, warnings };
}

/**
 * The `goTo` waypoints and the last start pose in a piece of Java. Anything
 * that is not a plain number is an error: leaving a waypoint out would
 * silently give a different path. Code that is not one plain path is still
 * read, with a warning for each reason found.
 */
export function importJava(source: string): ImportResult {
  try {
    return read(source);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.message };
    throw error;
  }
}
