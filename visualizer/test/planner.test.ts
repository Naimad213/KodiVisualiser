import { describe, expect, it } from "vitest";
import { serializeProject } from "../src/core/io";
import { addSegment, updatePoint } from "../src/core/model/commands";
import { EditorState } from "../src/core/state/editor.svelte";
import { ProjectStore } from "../src/core/state/project.svelte";
import type { Path } from "../src/core/types";
import { createSegment } from "../src/core/utils/normalize";
import { atomicSegments } from "../src/core/utils/pathTraversal";
import { fixtures, loadProject } from "./support/fixtures";

const features = fixtures.find((fixture) => fixture.name === "features-1.5")!;

const piecewise = (lines: Path[]) =>
  atomicSegments(lines).filter((line) => line.heading.type === "piecewise");

describe("a project that uses features this version does not edit", () => {
  const original = loadProject(features.text);

  it("has obstacles, a piecewise heading, a group and a wait", () => {
    expect(original.shapes.length).toBeGreaterThan(0);
    expect(piecewise(original.lines)).toHaveLength(1);
    expect(original.lines.some((line) => line.kind === "compound")).toBe(true);
    expect(original.sequence.some((item) => item.kind === "wait")).toBe(true);
  });

  it("keeps their data through an edit, a save and a reopen", () => {
    const project = new ProjectStore(original);
    const first = atomicSegments(original.lines)[0];
    project.apply(updatePoint({ kind: "path", lineId: first.id, index: 0 }, { x: 33 }));
    project.apply(addSegment(createSegment(10, 12)));

    const saved = loadProject(serializeProject(project.doc));

    expect(atomicSegments(saved.lines)[0].endPoint.x).toBe(33);
    expect(atomicSegments(saved.lines)).toHaveLength(atomicSegments(original.lines).length + 1);
    expect(saved.shapes).toEqual(original.shapes);
    expect(piecewise(saved.lines)[0].heading).toEqual(piecewise(original.lines)[0].heading);
    expect(saved.sequence.filter((item) => item.kind === "wait")).toEqual(
      original.sequence.filter((item) => item.kind === "wait"),
    );
    expect(saved.fieldPoints).toEqual(original.fieldPoints);
    expect(saved.activePaths).toEqual(original.activePaths);
  });
});

describe("a file from before format 2.0", () => {
  const old = fixtures.find((fixture) => fixture.name === "settings-1.5")!;
  const settings = JSON.parse(old.text).settings;

  it("keeps its old settings block through any number of saves", () => {
    const first = serializeProject(loadProject(old.text));
    const second = serializeProject(loadProject(first));
    expect(JSON.parse(first).legacySettings).toEqual(settings);
    expect(JSON.parse(second).legacySettings).toEqual(settings);
    // The robot figures still come from the robot block once there is one.
    expect(loadProject(second).robot).toEqual(loadProject(old.text).robot);
  });
});

describe("editing paths", () => {
  it("adds a path, adds and removes a control point, and undoes it all", () => {
    const start = loadProject(features.text);
    const project = new ProjectStore(start);
    const editor = new EditorState(project);

    editor.addPathAt({ x: 20, y: 30 });
    editor.addControlPoint({ x: 25, y: 35 });
    expect(editor.selectedLine?.controlPoints).toEqual([{ x: 25, y: 35 }]);
    editor.deleteSelectedPoint();
    expect(editor.selectedLine?.controlPoints).toEqual([]);

    while (project.canUndo) project.undo();
    expect(project.doc).toBe(start);
  });
});
