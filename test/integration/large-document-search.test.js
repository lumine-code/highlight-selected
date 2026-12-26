const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("bounded snapshot occurrence highlighting", () => {
  let editor, otherEditor, manager;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
    lumine.config.set("highlight-selected.timeout", 60000);
    editor = await lumine.workspace.open();
    manager = (await lumine.packages.activatePackage("highlight-selected")).mainModule
      .selectionManager;
  });
  afterEach(async () => {
    await lumine.packages.deactivatePackage("highlight-selected");
    otherEditor?.destroy();
    otherEditor = null;
    editor?.destroy();
  });
  const select = () =>
    editor.setSelectedBufferRange([
      [0, 0],
      [0, 4],
    ]);

  it("retires a queued debounce before an explicitly awaited search starts", async (t) => {
    lumine.config.set("highlight-selected.timeout", 0);
    editor.setText("word word");
    select();
    const buffer = editor.getBuffer();
    const createSearch = buffer.createSearch.bind(buffer);
    const searched = t.mock.method(buffer, "createSearch", (...args) => {
      const search = createSearch(...args);
      const matches = search.matches.bind(search);
      search.matches = async function* () {
        await new Promise((resolve) => setTimeout(resolve, 10));
        yield* matches();
      };
      return search;
    });
    await manager.searchModel.handleSelection();
    assert.equal(searched.mock.callCount(), 1);
    assert.equal(manager.getMarkersForEditor(editor).length, 1);
  });

  it("finds a far occurrence in a giant row without legacy scan or whole-text access", async (t) => {
    editor.setText("word " + "x".repeat(1024 * 1024) + " word");
    select();
    const scan = t.mock.method(editor, "scan", () => {
      throw new Error("legacy scan");
    });
    const read = t.mock.method(editor.getBuffer(), "getText", () => {
      throw new Error("whole string");
    });
    await manager.searchModel.handleSelection();
    assert.deepEqual(
      manager.getMarkersForEditor(editor).map((marker) => marker.getBufferRange().start.column),
      [1024 * 1024 + 6],
    );
    assert.equal(scan.mock.callCount(), 0);
    assert.equal(read.mock.callCount(), 0);
  });

  it("stops dense searches at a finite marker budget even for the legacy zero setting", async () => {
    lumine.config.set("highlight-selected.maximumHighlights", 0);
    editor.setText("word ".repeat(15000));
    select();
    await manager.searchModel.handleSelection();
    assert.equal(manager.getMarkersForEditor(editor).length, 10000);
    assert.equal(manager.resultCount, 10000);
  });

  it("aborts no-match work immediately when selection changes before debounce", async (t) => {
    editor.setText("word " + "x".repeat(8 * 1024 * 1024));
    select();
    const added = t.mock.fn();
    manager.onDidFinishAddingMarkers(added);
    const pending = manager.searchModel.handleSelection();
    const signal = manager.searchModel.request.controller.signal;
    editor.setCursorBufferPosition([0, 0]);
    assert.equal(signal.aborted, true);
    await pending;
    assert.equal(added.mock.callCount(), 0);
    assert.deepEqual(manager.getMarkersForEditor(editor), []);
  });

  it("keeps a visible search pending through an edit in a hidden tab", async (t) => {
    otherEditor = await lumine.workspace.open(undefined, {
      activateItem: false,
      activatePane: false,
    });
    assert.equal(lumine.workspace.getActiveTextEditor(), editor);
    editor.setText("word word");
    select();
    const buffer = editor.getBuffer();
    const createSearch = buffer.createSearch.bind(buffer);
    const { promise, resolve } = Promise.withResolvers();
    t.mock.method(buffer, "createSearch", (...args) => {
      const search = createSearch(...args);
      const matches = search.matches.bind(search);
      search.matches = async function* () {
        await promise;
        yield* matches();
      };
      return search;
    });
    const pending = manager.searchModel.handleSelection();
    const signal = manager.searchModel.request.controller.signal;
    try {
      otherEditor.setText("unrelated text");
      assert.equal(signal.aborted, false);
    } finally {
      resolve();
      await pending;
    }
    assert.equal(manager.getMarkersForEditor(editor).length, 1);
    assert.deepEqual(manager.getMarkersForEditor(otherEditor), []);
  });

  it("retires old highlights immediately when the active editor changes", async (t) => {
    otherEditor = await lumine.workspace.open(undefined, {
      activateItem: false,
      activatePane: false,
    });
    editor.setText("word word");
    select();
    await manager.searchModel.handleSelection();
    assert.equal(manager.getMarkersForEditor(editor).length, 1);
    const cleared = t.mock.fn();
    manager.onDidRemoveAllMarkers(cleared);

    lumine.workspace.paneForItem(otherEditor).activateItem(otherEditor);

    assert.deepEqual(manager.getMarkersForEditor(editor), []);
    assert.equal(cleared.mock.callCount(), 1);
  });

  it("invalidates a shared buffer once while keeping markers in both visible views", async (t) => {
    editor.setText("word word");
    select();
    otherEditor = editor.copy();
    const pane = lumine.workspace.paneForItem(editor);
    pane.splitRight({ items: [otherEditor], activate: false });
    assert.equal(otherEditor.getBuffer(), editor.getBuffer());
    assert.equal(lumine.workspace.getActiveTextEditor(), editor);
    await manager.searchModel.handleSelection();
    assert.equal(manager.getMarkersForEditor(editor).length, 1);
    assert.equal(manager.getMarkersForEditor(otherEditor).length, 2);
    const clear = t.mock.method(manager, "removeAllMarkers");

    editor.getBuffer().insert([0, 9], " word");

    assert.equal(clear.mock.callCount(), 1);
    assert.deepEqual(manager.getMarkersForEditor(editor), []);
    assert.deepEqual(manager.getMarkersForEditor(otherEditor), []);
  });

  it("never restores markers from an obsolete revision or after disable", async () => {
    editor.setText("word ".repeat(20000));
    select();
    const pending = manager.searchModel.handleSelection();
    editor.getBuffer().setText("unrelated");
    manager.disable();
    await pending;
    assert.deepEqual(manager.getMarkersForEditor(editor), []);
    assert.ok(manager.resultCount === 0);
  });
});
