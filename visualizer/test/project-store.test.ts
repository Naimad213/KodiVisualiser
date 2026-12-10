import { describe, expect, it } from "vitest";
import { ProjectStore } from "../src/core/state/project.svelte";

interface Doc {
  n: number;
}

const set = (n: number) => (doc: Doc) => (doc.n === n ? doc : { n });

describe("undo history", () => {
  it("undoes and redoes edits and knows when it is unsaved", () => {
    const store = new ProjectStore<Doc>({ n: 0 });
    store.apply(set(1));
    store.apply(set(2));
    expect(store.dirty).toBe(true);
    store.undo();
    expect(store.doc.n).toBe(1);
    store.redo();
    expect(store.doc.n).toBe(2);
    store.markSaved();
    expect(store.dirty).toBe(false);
  });

  it("records a drag as one step", () => {
    const store = new ProjectStore<Doc>({ n: 0 });
    store.preview(set(1));
    store.preview(set(2));
    store.commit();
    store.undo();
    expect(store.doc.n).toBe(0);
    expect(store.canUndo).toBe(false);
  });

  it("ignores an edit that changes nothing and forgets history on load", () => {
    const store = new ProjectStore<Doc>({ n: 0 });
    store.apply(set(0));
    expect(store.canUndo).toBe(false);
    store.apply(set(1));
    store.load({ n: 5 });
    expect(store.canUndo).toBe(false);
    expect(store.dirty).toBe(false);
  });
});
