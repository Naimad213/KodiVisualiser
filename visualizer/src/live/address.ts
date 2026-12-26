/** Where the robot is: the default, and what the user may type instead. */
import { DEFAULT_PORT } from "../protocol/messages";

/** The robot controller's own web server, which serves the app under /kodi/. */
const ROBOT_WEB_PORT = "8080";

interface Page {
  hostname: string;
  port: string;
  pathname: string;
}

/** True when the page was served by the robot controller's own /kodi/ endpoint. */
export function isServedFromRobot(page: Page): boolean {
  return page.port === ROBOT_WEB_PORT && page.pathname.startsWith("/kodi");
}

/** The robot's address when it serves the page, otherwise this computer. */
export function defaultAddress(page: Page): string {
  return `${isServedFromRobot(page) ? page.hostname : "localhost"}:${DEFAULT_PORT}`;
}

/** True when the robot serves the page, or the user saved an address earlier. */
export function connectsOnLoad(page: Page, saved: string | null): boolean {
  return isServedFromRobot(page) || !!saved?.trim();
}

/** A WebSocket address from "192.168.43.1", "host:port" or "ws://…", or null. */
export function socketUrl(address: string): string | null {
  const text = address.trim().replace(/\/+$/, "");
  if (!text) return null;
  const withScheme = /^wss?:\/\//i.test(text) ? text : `ws://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (!url.hostname || url.username || url.pathname !== "/") return null;
  const hasPort = /:\d+$/.test(withScheme);
  // URL drops a port that is the scheme's own default.
  const implied = url.protocol === "wss:" ? "443" : "80";
  return `${url.protocol}//${url.hostname}:${hasPort ? url.port || implied : DEFAULT_PORT}`;
}
