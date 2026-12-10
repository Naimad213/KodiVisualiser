// Fails if a file written for this project holds an invisible or look-alike
// character: zero-width and bidirectional controls, tag characters, variation
// selectors, soft hyphens and unusual spaces.
//
//   node scripts/check-prose.mjs          report
//   node scripts/check-prose.mjs --list   also print the files that were read
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Code points as numbers, so that this file holds none of the characters.
const RANGES = [
  [0xa0], [0xad], [0x34f], [0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e],
  [0x2000, 0x200f], [0x2028, 0x202f], [0x205f, 0x2064], [0x2066, 0x206f], [0x3000],
  [0x3164], [0xfe00, 0xfe0f], [0xfeff], [0xffa0], [0xe0000, 0xe007f], [0xe0100, 0xe01ef],
];
const suspect = (code) => RANGES.some(([from, to = from]) => code >= from && code <= to);

/** Borrowed or generated files, which are not ours to rewrite. */
const SKIP = [
  /^visualizer\/src\/core\/(?!lib\/files\/)/,
  /^visualizer\/test\/(golden|fixtures)\//,
  /^visualizer\/test\/(codegen|curve|filename|io|load|mirror|motion|path-tree|project-store|settings-migration|sim-follows-render)\.test\.ts$/,
  /^visualizer\/public\/(fields|licenses)\//,
  /(^|\/)(LICENSE|package-lock\.json|gradlew(\.bat)?)$/,
  /\.(jar|webp|jpg|png|ttf)$/,
];

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\0")
  .filter((file) => file && !SKIP.some((pattern) => pattern.test(file)));

let found = 0;
for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, index) => {
    [...line].forEach((character, column) => {
      const code = character.codePointAt(0);
      if (!suspect(code)) return;
      const name = code.toString(16).toUpperCase().padStart(4, "0");
      console.log(`${file}:${index + 1}:${column + 1} U+${name}`);
      found++;
    });
  });
}

if (process.argv.includes("--list")) console.log(files.join("\n"));
console.log(`${files.length} files read, ${found} invisible or look-alike characters`);
process.exit(found ? 1 : 0);
