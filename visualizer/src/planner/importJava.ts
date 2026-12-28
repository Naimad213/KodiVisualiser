/** Reads a path back out of Java for the KodiPursuit follower. */
import { MAX_FILE_BYTES, MAX_WAYPOINTS, type StartPose, type Waypoint } from "./model";

export interface ImportedPath {
  ok: true;
  /** Missing when the code has no start pose; the plan keeps its own. */
  start?: StartPose;
  waypoints: Waypoint[];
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
    if (source[i] === "\\") i++;
    else if (source.startsWith(quote, i)) return i;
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

const CALLS = /(?<![\p{L}\p{N}_$])(?:goTo|startAt|startPose)(?=\s*\()/gu;

function read(source: string): ImportedPath {
  if (source.length > MAX_FILE_BYTES) {
    throw new Refused("This code is too long to import. The limit is 512 KB.");
  }
  const code = codeOnly(source);
  const waypoints: Waypoint[] = [];
  let start: StartPose | undefined;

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

    const [x, y] = values;
    if (name !== "goTo") {
      start = { x, y, heading: values[2] };
      continue;
    }
    if (waypoints.length === MAX_WAYPOINTS) {
      throw new Refused(`This code has more than ${MAX_WAYPOINTS} waypoints.`);
    }
    waypoints.push({ x, y, heading: values.length === 3 ? values[2] : null });
  }

  if (waypoints.length === 0) throw new Refused("There is no goTo call in this code.");
  return start ? { ok: true, start, waypoints } : { ok: true, waypoints };
}

/**
 * The `goTo` waypoints and the last start pose in a piece of Java. Anything
 * that is not a plain number is an error: leaving a waypoint out would
 * silently give a different path.
 */
export function importJava(source: string): ImportResult {
  try {
    return read(source);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, error: error.message };
    throw error;
  }
}
