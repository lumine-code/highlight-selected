const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("highlight-selected", () => {
  let timers;
  beforeEach((t) => {
    timers = t.mock.timers;
    timers.enable({ apis: ["setTimeout"] });
  });

  afterEach(() => timers.reset());

  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let workspaceElement, editor, editorElement, mainModule, selectionManager;

  function getMarkers() {
    const layers = selectionManager.editorToMarkerLayerMap[editor.id];
    return layers.markerLayer.getMarkers();
  }

  async function flushDebounce() {
    timers.tick(lumine.config.get("highlight-selected.timeout") + 10);
    await selectionManager.searchModel.pending;
  }

  beforeEach(async () => {
    workspaceElement = lumine.views.getView(lumine.workspace);
    globalThis.attachToDOM(workspaceElement);

    const pack = await lumine.packages.activatePackage("highlight-selected");
    mainModule = pack.mainModule;
    selectionManager = mainModule.selectionManager;

    editor = await lumine.workspace.open();
    editorElement = lumine.views.getView(editor);
    editor.setText("hello world\nhello there\nhello again\nsomething else\n");
  });

  describe("activation", () => {
    it("activates and registers its commands", async () => {
      assert.equal(lumine.packages.isPackageActive("highlight-selected"), true);
      const commands = lumine.commands
        .findCommands({ target: editorElement })
        .map((command) => command.name);
      assert.ok(commands.includes("highlight-selected:toggle"));
      assert.ok(commands.includes("highlight-selected:go-to-next"));
      assert.ok(commands.includes("highlight-selected:go-to-previous"));
    });

    it("keeps occurrence navigation local while the highlighting switch remains global", async () => {
      assert.equal(
        lumine.commands.canDispatch(workspaceElement, "highlight-selected:toggle"),
        true,
      );
      assert.equal(
        lumine.commands.canDispatch(workspaceElement, "highlight-selected:go-to-next"),
        false,
      );
      const mini = lumine.workspace.buildTextEditor({ mini: true });
      workspaceElement.appendChild(mini.getElement());
      assert.equal(
        lumine.commands.canDispatch(mini.getElement(), "highlight-selected:go-to-next"),
        false,
      );
      mini.destroy();
    });

    it("creates a marker layer with a highlight-selected decoration per editor", async () => {
      const layers = selectionManager.editorToMarkerLayerMap[editor.id];
      assert.notEqual(layers, undefined);
      assert.notEqual(layers.markerLayer, undefined);
      assert.equal(layers.decoration.getProperties().type, "highlight");
      assert.equal(layers.decoration.getProperties().class, "highlight-selected");
    });
  });

  describe("highlighting", () => {
    it("highlights other occurrences of the selected word", async () => {
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();

      const markers = getMarkers();
      assert.equal(markers.length, 2);
      const ranges = markers.map((marker) => marker.getBufferRange());
      assert.equal(ranges[0].start.row, 1);
      assert.equal(ranges[1].start.row, 2);
    });

    it("removes highlights when the selection is cleared", async () => {
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      assert.equal(getMarkers().length, 2);

      editor.setCursorBufferPosition([0, 0]);
      await flushDebounce();
      assert.equal(getMarkers().length, 0);
    });

    it("ignores selections shorter than the minimum length", async () => {
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 1],
      ]);
      await flushDebounce();
      assert.equal(getMarkers().length, 0);
    });

    it("rejects multiline selections before reading their text", async (t) => {
      editor.setText("selected line\n".repeat(10000));
      editor.selectAll();
      const read = t.mock.method(editor.getLastSelection(), "getText", () => {
        throw new Error("unbounded selection read");
      });
      try {
        assert.doesNotThrow(() => selectionManager.searchModel.handleSelection());
        assert.equal(read.mock.callCount(), 0);
        assert.equal(getMarkers().length, 0);
      } finally {
        // Linux PRIMARY owns a separate, bounded selection read. Keep this
        // assertion scoped to the package's incidental highlighting path.
        read.mock.restore();
      }
    });

    it("bounds automatic single-line patterns before reading their text", async (t) => {
      editor.setText("x".repeat(5000));
      editor.selectAll();
      const read = t.mock.method(editor.getLastSelection(), "getText", () => {
        throw new Error("unbounded selection read");
      });
      try {
        assert.doesNotThrow(() => selectionManager.searchModel.handleSelection());
        assert.equal(read.mock.callCount(), 0);
        assert.equal(getMarkers().length, 0);
      } finally {
        read.mock.restore();
      }
    });

    it("retains UTF-16 minimum-length semantics for astral text", async (t) => {
      editor.setText("😀 😀");
      lumine.config.set("highlight-selected.minimumLength", 2);
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 2],
      ]);
      await flushDebounce();
      assert.deepEqual(
        getMarkers().map((marker) => marker.getBufferRange().serialize()),
        [
          [
            [0, 3],
            [0, 5],
          ],
        ],
      );
      lumine.config.set("highlight-selected.minimumLength", 3);
      const read = t.mock.method(editor.getLastSelection(), "getText", () => {
        throw new Error("short selection read");
      });
      try {
        selectionManager.searchModel.handleSelection();
        assert.equal(read.mock.callCount(), 0);
        assert.equal(getMarkers().length, 0);
      } finally {
        read.mock.restore();
      }
    });

    it("caps the number of highlights at the maximumHighlights setting", async () => {
      lumine.config.set("highlight-selected.maximumHighlights", 1);
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      assert.equal(getMarkers().length, 1);
    });

    it("emits events when markers are added and removed", async (t) => {
      const added = t.mock.fn();
      const removed = t.mock.fn();
      selectionManager.onDidFinishAddingMarkers(added);
      selectionManager.onDidRemoveAllMarkers(removed);

      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      assert.equal(added.mock.callCount(), 1);
      assert.equal(removed.mock.callCount(), 0);

      editor.setCursorBufferPosition([0, 0]);
      await flushDebounce();
      assert.equal(removed.mock.callCount(), 1);
      assert.deepEqual(getMarkers(), []);
    });
  });

  describe("highlight-selected:toggle", () => {
    it("disables and re-enables highlighting", async () => {
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      assert.equal(getMarkers().length, 2);

      lumine.commands.dispatch(editorElement, "highlight-selected:toggle");
      assert.equal(selectionManager.disabled, true);
      assert.equal(getMarkers().length, 0);

      lumine.commands.dispatch(editorElement, "highlight-selected:toggle");
      assert.equal(selectionManager.disabled, false);
      await flushDebounce();
      assert.equal(getMarkers().length, 2);
    });
  });

  describe("occurrence navigation", () => {
    beforeEach(async () => {
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      assert.equal(getMarkers().length, 2);
    });

    it("go-to-next selects the next occurrence", async () => {
      lumine.commands.dispatch(editorElement, "highlight-selected:go-to-next");
      assert.equal(editor.getSelectedBufferRange().start.row, 1);
      assert.equal(editor.getSelectedText(), "hello");
    });

    it("go-to-previous wraps around to the last occurrence", async () => {
      lumine.commands.dispatch(editorElement, "highlight-selected:go-to-previous");
      assert.equal(editor.getSelectedBufferRange().start.row, 2);
      assert.equal(editor.getSelectedText(), "hello");
    });
  });

  describe("highlight-selected service", () => {
    it("provides a facade with the event API and a marker accessor", async () => {
      const service = mainModule.provideHighlightSelected();
      assert.equal(typeof service.onDidFinishAddingMarkers, "function");
      assert.equal(typeof service.onDidRemoveAllMarkers, "function");
      assert.equal(typeof service.getMarkersForEditor, "function");
      // The internal selection manager stays private.
      assert.equal(service.editorToMarkerLayerMap, undefined);

      let finished = false;
      const sub = service.onDidFinishAddingMarkers(() => {
        finished = true;
      });
      editor.setSelectedBufferRange([
        [0, 0],
        [0, 5],
      ]);
      await flushDebounce();
      sub.dispose();

      assert.equal(finished, true);
      assert.equal(service.getMarkersForEditor(editor).length, 2);
    });
  });
});
