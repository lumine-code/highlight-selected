const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { CompositeDisposable } = require("lumine");

describe("Highlight editor layer lifetime", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, main, manager, service, disposables;

  beforeEach(async () => {
    disposables = new CompositeDisposable();
    editor = await lumine.workspace.open();
    editor.setText("word word word");
    editor.setSelectedBufferRange([
      [0, 0],
      [0, 4],
    ]);
    globalThis.attachToDOM(lumine.workspace.getElement());
    main = (await lumine.packages.activatePackage("highlight-selected")).mainModule;
    manager = main.selectionManager;
    service = main.provideHighlightSelected();
    await manager.searchModel.handleSelection();
    assert.equal(service.getMarkersForEditor(editor).length, 2);
  });

  afterEach(async () => {
    disposables.dispose();
    await lumine.packages.deactivatePackage("highlight-selected");
    editor.destroy();
  });

  function preventClose() {
    disposables.add(lumine.workspace.onWillDestroyPaneItem((event) => event.prevent()));
  }

  it("keeps highlights after a real Core listener prevents closing the editor", async () => {
    preventClose();
    const pane = lumine.workspace.paneForItem(editor);
    const closed = await pane.destroyItem(editor, true);
    assert.equal(closed, false);
    assert.equal(editor.isDestroyed(), false);
    assert.ok(pane.getItems().includes(editor));
    assert.equal(service.getMarkersForEditor(editor).length, 2);
    editor.setSelectedBufferRange([
      [0, 5],
      [0, 9],
    ]);
    await manager.searchModel.handleSelection();
    assert.equal(service.getMarkersForEditor(editor).length, 2);
  });

  it("keeps the current markers while an actual close listener is pending", async () => {
    let entered, release;
    const started = new Promise((resolve) => {
      entered = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    disposables.add(
      lumine.workspace.onWillDestroyPaneItem(async (event) => {
        entered();
        await gate;
        event.prevent();
      }),
    );
    const pane = lumine.workspace.paneForItem(editor);
    const closing = pane.destroyItem(editor, true);
    await started;
    assert.equal(editor.isDestroyed(), false);
    assert.equal(service.getMarkersForEditor(editor).length, 2);
    release();
    assert.equal(await closing, false);
    assert.equal(service.getMarkersForEditor(editor).length, 2);
  });

  it("forgets and destroys the owned layers after an actual pane close succeeds", async () => {
    const layers = manager.editorToMarkerLayerMap[editor.id];
    const pane = lumine.workspace.paneForItem(editor);
    assert.equal(await pane.destroyItem(editor, true), true);
    assert.equal(editor.isDestroyed(), true);
    assert.equal(layers.markerLayer.isDestroyed(), true);
    assert.equal(layers.decoration.isDestroyed(), true);
    assert.equal(manager.editorToMarkerLayerMap[editor.id], undefined);
    assert.deepEqual(service.getMarkersForEditor(editor), []);
  });

  it("forgets the record when a live editor is destroyed directly", () => {
    const layers = manager.editorToMarkerLayerMap[editor.id];
    editor.destroy();
    assert.equal(layers.markerLayer.isDestroyed(), true);
    assert.equal(layers.decoration.isDestroyed(), true);
    assert.equal(manager.editorToMarkerLayerMap[editor.id], undefined);
    assert.deepEqual(service.getMarkersForEditor(editor), []);
  });

  it("creates fresh layers for the current package generation after deactivation", async () => {
    const previousService = service;
    const previousLayers = manager.editorToMarkerLayerMap[editor.id];
    await lumine.packages.deactivatePackage("highlight-selected");
    assert.equal(previousLayers.markerLayer.isDestroyed(), true);
    assert.deepEqual(previousService.getMarkersForEditor(editor), []);
    main = (await lumine.packages.activatePackage("highlight-selected")).mainModule;
    manager = main.selectionManager;
    service = main.provideHighlightSelected();
    await manager.searchModel.handleSelection();
    assert.notEqual(
      manager.editorToMarkerLayerMap[editor.id].markerLayer,
      previousLayers.markerLayer,
    );
    assert.equal(service.getMarkersForEditor(editor).length, 2);
    editor.destroy();
    assert.deepEqual(service.getMarkersForEditor(editor), []);
    assert.equal(manager.editorToMarkerLayerMap[editor.id], undefined);
  });

  it("preserves the marker provider's live rows across a refused close and host reattachment", async (t) => {
    const provider = main.provideMarkerLayer();
    const makeLayer = () => {
      const layer = {
        editor,
        cache: new Map(),
        disposables: new CompositeDisposable(),
        update: t.mock.fn(),
      };
      disposables.add(layer.disposables);
      provider.initialize(layer);
      return layer;
    };
    const first = makeLayer();
    assert.equal(provider.getItems(first).length, 2);
    preventClose();
    assert.equal(await lumine.workspace.paneForItem(editor).destroyItem(editor, true), false);
    first.disposables.dispose();
    const second = makeLayer();
    assert.equal(provider.getItems(second).length, 2);
    editor.setSelectedBufferRange([
      [0, 5],
      [0, 9],
    ]);
    await manager.searchModel.handleSelection();
    assert.ok(second.update.mock.callCount() > 0);
    assert.equal(provider.getItems(second).length, 2);
  });
});
