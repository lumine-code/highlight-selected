const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const packageRoot = path.join(__dirname, "../..");

describe("highlight-selected menu commands in captured presentation contexts", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let main, first, second, firstPane, notebook, captured;

  beforeEach(async (t) => {
    for (const method of ["openExternal", "openPath", "showItemInFolder", "openApplication"])
      if (!(typeof lumine.shell[method]?.mock?.callCount === "function"))
        t.mock.method(lumine.shell, method, async () => {});
    if (!(typeof lumine.application.openWindow?.mock?.callCount === "function"))
      t.mock.method(lumine.application, "openWindow", async () => {});
    globalThis.attachToDOM(lumine.workspace.getElement());
    first = await lumine.workspace.open();
    firstPane = lumine.workspace.paneForItem(first);
    second = lumine.workspace.buildTextEditor();
    main = (await lumine.packages.activatePackage(packageRoot)).mainModule;
    captured = t.mock.method(main.selectionManager, "goToNext", () => {});
  });

  afterEach(async () => {
    await lumine.packages.deactivatePackage("highlight-selected");
    await lumine.workspace.discardEditorWindows();
    if (notebook) await lumine.workspace.paneForItem(notebook)?.destroyItem(notebook);
    first?.destroy();
    second?.destroy();
    main = first = second = firstPane = notebook = captured = null;
  });

  it("does not redirect a window control to the document in that window", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    extra.getEditorContainer().getActivePane().activateItem(second, { activatePane: true });
    firstPane.activate();
    firstPane.activateItem(first);
    const button = extra.getDocument().createElement("button");
    extra.getElement().appendChild(button);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "highlight-selected:go-to-next");

    assert.equal(lumine.commands.canDispatch(button, "highlight-selected:go-to-next"), false);
    assert.equal(captured.mock.callCount(), 0);
  });

  it("does not redirect a notebook control to its active cell editor", async () => {
    const element = document.createElement("div");
    const button = document.createElement("button");
    element.appendChild(button);
    notebook = {
      element,
      getTitle: () => "Command Context Notebook",
      getActiveEmbeddedTextEditor: () => second,
    };
    const pane = firstPane.splitRight();
    pane.activateItem(notebook, { activatePane: true });
    firstPane.activate();
    firstPane.activateItem(first);
    const context = lumine.workspace.resolveCommandContext(button);
    assert.equal(context.editor, undefined);
    assert.equal(context.embeddedEditor, second);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "highlight-selected:go-to-next");

    assert.equal(lumine.commands.canDispatch(button, "highlight-selected:go-to-next"), false);
    assert.equal(captured.mock.callCount(), 0);
  });

  it("does not select a shared main editor when the invoking presentation has no document", async () => {
    const extra = await lumine.workspace.openEditorWindow({ show: false });
    firstPane.activate();
    firstPane.activateItem(first);
    const button = extra.getDocument().createElement("button");
    extra.getElement().appendChild(button);
    assert.equal(lumine.workspace.getActiveTextEditor(), first);

    await lumine.commands.dispatch(button, "highlight-selected:go-to-next");

    assert.equal(captured.mock.callCount(), 0);
  });
});
