/** What the whole interface shares: the project, the editor, playback and the robot. */
import { getContext, setContext } from "svelte";
import { DEFAULT_SETTINGS } from "../core/config/defaults";
import { createDefaultProject, parseProject, robotConfigOf, serializeProject } from "../core/io";
import { buildExportModel, emitSource, javaSpec, kotlinSpec, type ExportMode } from "../core/lib/codegen";
import { withExtension } from "../core/lib/files/fileNames";
import { EditorState } from "../core/state/editor.svelte";
import { Playback } from "../core/state/playback.svelte";
import { ProjectStore } from "../core/state/project.svelte";
import type { Settings } from "../core/types";
import { stripProjectExtension } from "../core/utils/filename";
import { loadSettings, saveSettings } from "../core/utils/settingsPersistence";
import { defaultAddress, socketUrl } from "../live/address";
import { RobotConnection } from "../live/connection.svelte";

const ADDRESS_KEY = "kodi_address";
const robotDefaults = () => robotConfigOf(DEFAULT_SETTINGS);

export class AppState {
  project = new ProjectStore(createDefaultProject(robotDefaults(), DEFAULT_SETTINGS.fieldMap));
  editor = new EditorState(this.project);
  link = new RobotConnection();
  settings = $state.raw<Settings>({ ...DEFAULT_SETTINGS });
  /** App settings, with the open project's own robot figures on top. */
  robotSettings: Settings = $derived({ ...this.settings, ...this.project.doc.robot });
  // Reads robotSettings as it is built, so it has to come after it.
  playback = new Playback(this.project, () => this.robotSettings);

  fileName = $state("auto");
  address = $state("");
  snap = $state(false);
  /** A short message about the last file action. */
  notice = $state<string | null>(null);

  async start(): Promise<void> {
    this.settings = await loadSettings();
    this.address =
      localStorage.getItem(ADDRESS_KEY) ?? defaultAddress(window.location);
    this.connect();
  }

  connect(): void {
    const url = socketUrl(this.address);
    if (!url) {
      this.link.disconnect();
      this.link.problem = "Type the robot's address, such as 192.168.43.1.";
      return;
    }
    if (this.address === defaultAddress(window.location)) {
      localStorage.removeItem(ADDRESS_KEY);
    } else {
      localStorage.setItem(ADDRESS_KEY, this.address);
    }
    this.link.connect(url);
  }

  setField(fieldMap: string): void {
    this.settings = { ...this.settings, fieldMap };
    void saveSettings(this.settings);
  }

  async open(file: File): Promise<void> {
    const result = parseProject(await file.text(), robotDefaults());
    if (!result.ok) {
      this.notice = `Could not open ${file.name}. ${result.error}`;
      return;
    }
    this.playback.reset();
    this.project.load(result.doc);
    const first = result.doc.lines[0];
    this.editor.select(first ? [first.id] : []);
    this.fileName = stripProjectExtension(file.name);
    this.notice = result.warnings.join(" ") || `Opened ${file.name}.`;
  }

  save(): void {
    const name = withExtension(this.fileName.trim() || "auto");
    download(name, serializeProject(this.project.doc, { pretty: true }), "application/json");
    this.project.markSaved();
    this.notice = `Saved ${name} to your downloads.`;
  }

  /** Source code for the open paths. */
  code(language: "java" | "kotlin", mode: ExportMode, mirror: boolean): string {
    const { startPoint, lines } = this.project.doc;
    const model = buildExportModel({
      startPoint,
      lines,
      mirrorHorizontally: mirror,
      className: this.fileName,
    });
    return emitSource(model, language === "java" ? javaSpec : kotlinSpec, mode);
  }
}

export function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const KEY = Symbol("app");

export function provideApp(app: AppState): void {
  setContext(KEY, app);
}

export function useApp(): AppState {
  return getContext<AppState>(KEY);
}
