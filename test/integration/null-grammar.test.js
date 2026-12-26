const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

describe("highlight-selected with no grammar", () => {
  let editor, manager;
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
    globalThis.attachToDOM(lumine.workspace.getElement());
    const main = (await lumine.packages.activatePackage(path.join(__dirname, "../.."))).mainModule;
    manager = main.selectionManager;
    editor = await lumine.workspace.open();
    editor.setText("word word word");
  });
  afterEach(() => editor?.destroy());

  it("clears highlights synchronously and skips scans until a grammar is selected", async (t) => {
    const grammar = lumine.grammars.grammarForScopeName("text.plain");
    editor.setGrammar(grammar);
    editor.setSelectedBufferRange([
      [0, 0],
      [0, 4],
    ]);
    await manager.searchModel.handleSelection();
    assert.equal(manager.getMarkersForEditor(editor).length, 2);
    editor.setGrammar(lumine.grammars.nullGrammar);
    assert.deepEqual(manager.getMarkersForEditor(editor), []);
    const search = t.mock.method(editor.getBuffer(), "createSearch");
    await manager.searchModel.handleSelection();
    assert.equal(search.mock.callCount(), 0);
    editor.setGrammar(grammar);
    await manager.searchModel.pending;
    assert.equal(manager.getMarkersForEditor(editor).length, 2);
    assert.ok(search.mock.callCount() > 0);
  });
});
