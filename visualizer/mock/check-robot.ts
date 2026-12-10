/**
 * Talk to a running robot (or the harness) the way the app does, and check every
 * frame it sends with the app's own parser:
 *
 *   npm run check:robot -- ws://192.168.43.1:8030
 *
 * It edits one boolean value and puts it back.
 */
import { WebSocket } from "ws";
import { PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from "../src/protocol/messages";
import { parseServerMessage } from "../src/protocol/validate";

const url = process.argv[2] ?? "ws://localhost:8030";
const socket = new WebSocket(url);
const received: ServerMessage[] = [];
const invalid: string[] = [];

socket.on("message", (data) => {
  const text = data.toString();
  const parsed = parseServerMessage(text);
  if (parsed.ok) received.push(parsed.message);
  else invalid.push(`${parsed.error}: ${text.slice(0, 200)}`);
});

function fail(reason: string): never {
  console.error(`FAILED: ${reason}`);
  for (const line of invalid) console.error(`  invalid frame: ${line}`);
  process.exit(1);
}

const send = (message: ClientMessage) => socket.send(JSON.stringify(message));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function next<T extends ServerMessage["type"]>(type: T) {
  for (let waited = 0; waited < 5000; waited += 20) {
    const index = received.findIndex((message) => message.type === type);
    if (index >= 0) {
      return received.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
    }
    await sleep(20);
  }
  return fail(`no ${type} within 5 s`);
}

socket.on("error", (error) => fail(error.message));
await new Promise((resolve) => socket.once("open", resolve));

send({ type: "hello", protocol: PROTOCOL_VERSION });
const hello = await next("hello");
console.log(`hello from ${hello.server} ${hello.version}, protocol ${hello.protocol}`);

const schema = await next("configSchema");
const fields = schema.groups.flatMap((group) => group.fields);
const types = [...new Set(fields.map((field) => field.type))].sort();
console.log(
  `config revision ${schema.revision}: ${schema.groups.map((g) => g.name).join(", ")}; ` +
    `${fields.length} fields of type ${types.join(", ")}`,
);

const paths = await next("path");
console.log(`paths: ${paths.paths.map((p) => `${p.id} (${p.points.length} points)`).join(", ") || "none"}`);

send({ type: "ping", t: 1 });
await next("pong");

const telemetry = await next("telemetry");
await sleep(300);
const later = received.filter((message) => message.type === "telemetry").at(-1);
console.log(`telemetry seq ${telemetry.seq}, pose ${JSON.stringify(telemetry.pose)}`);
if (!later) fail("telemetry did not keep arriving");
console.log(`later pose ${JSON.stringify(later.pose)}`);

let requestId = 0;
async function patch(id: string, value: boolean | number | string, revision: number) {
  send({ type: "patchConfig", requestId: ++requestId, revision, id, value });
  return next("patchResult");
}

const flag = fields.find((field) => field.type === "boolean");
if (flag) {
  const off = await patch(flag.id, !flag.value, schema.revision);
  if (!off.ok || off.value !== !flag.value) fail(`could not set ${flag.id}`);
  const back = await patch(flag.id, flag.value as boolean, schema.revision);
  if (!back.ok) fail(`could not restore ${flag.id}`);
  console.log(`patched ${flag.path.join(".")} and put it back`);

  const stale = await patch(flag.id, flag.value as boolean, schema.revision - 1);
  if (stale.ok || stale.error.code !== "stale_schema") fail("an old revision was accepted");
  const wrong = await patch(flag.id, "yes", schema.revision);
  if (wrong.ok || wrong.error.code !== "bad_type") fail("text was accepted as a boolean");
  console.log("refused an old revision and a wrong type");
}

if (invalid.length > 0) fail(`${invalid.length} frames did not match the protocol`);
console.log("every frame matched the protocol");
socket.close();
