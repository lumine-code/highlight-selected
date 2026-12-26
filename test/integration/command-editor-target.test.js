const { beforeEach, describe, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
beforeEach((t) => {
  for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
    t.mock.method(lumine.shell, method, async () => {});
  t.mock.method(lumine.application, "openWindow", async () => {});
});

describe("Highlight occurrence command editor targets", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, background, main;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    if (lumine.packages.isPackageLoaded("highlight-selected"))
      await lumine.packages.unloadPackage("highlight-selected");
    lumine.config.set("highlight-selected.timeout", 0);
    editor = await lumine.workspace.open();
    const pane = lumine.workspace.paneForItem(editor);
    editor.setText("😀 foo foo");
    background = await lumine.workspace.open(undefined, { split: "right" });
    background.setText("foo\nfoo\nfoo");
    background.setSelectedBufferRange([
      [1, 0],
      [1, 3],
    ]);
    pane.activate();
    pane.activateItem(editor);
    editor.getElement().focus();
    main = (await lumine.packages.activatePackage("highlight-selected")).mainModule;
    editor.setSelectedBufferRange([
      [0, 3],
      [0, 6],
    ]);
    await conditionPromise(
      () => main.provideHighlightSelected().getMarkersForEditor(background).length === 3,
    );
    assert.equal(lumine.workspace.getActiveTextEditor(), editor);
  });

  afterEach(async () => {
    if (lumine.packages.isPackageLoaded("highlight-selected"))
      await lumine.packages.unloadPackage("highlight-selected");
    editor?.destroy();
    background?.destroy();
    await lumine.fileWatchClient.settlePendingTeardown();
    editor = background = main = null;
  });

  it("moves to the next occurrence in the editor that dispatched the command", async () => {
    await lumine.commands.dispatch(background.getElement(), "highlight-selected:go-to-next");
    assert.deepEqual(background.getSelectedBufferRange().serialize(), [
      [2, 0],
      [2, 3],
    ]);
    assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
      [0, 3],
      [0, 6],
    ]);
  });

  it("moves to the previous occurrence in the editor that dispatched the command", async () => {
    await lumine.commands.dispatch(background.getElement(), "highlight-selected:go-to-previous");
    assert.deepEqual(background.getSelectedBufferRange().serialize(), [
      [0, 0],
      [0, 3],
    ]);
    assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
      [0, 3],
      [0, 6],
    ]);
  });

  it("uses saved editor focus and its UTF-16 marker positions for menu dispatch", async () => {
    await lumine.commands.dispatch(editor.getElement(), "highlight-selected:go-to-next");
    assert.deepEqual(editor.getSelectedBufferRange().serialize(), [
      [0, 7],
      [0, 10],
    ]);
    assert.deepEqual(background.getSelectedBufferRange().serialize(), [
      [1, 0],
      [1, 3],
    ]);
  });
});
