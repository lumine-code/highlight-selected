const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("Highlight Selected command availability", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let editor, fragment;
  beforeEach(async () => {
    globalThis.attachToDOM(lumine.workspace.getElement());
    await lumine.packages.activatePackage("highlight-selected");
    editor = await lumine.workspace.open();
  });
  afterEach(async () => {
    fragment?.destroy();
    editor.destroy();
    await lumine.packages.deactivatePackage("highlight-selected");
    fragment = null;
  });
  it("requires an existing controller without creating one for an arbitrary editor", () => {
    fragment = lumine.workspace.buildTextEditor();
    lumine.workspace.getElement().appendChild(fragment.element);
    assert.equal(
      lumine.commands.canDispatch(fragment.element, "highlight-selected:go-to-next"),
      false,
    );
    assert.equal(
      lumine.commands.canDispatch(editor.element, "highlight-selected:go-to-next"),
      true,
    );
  });
});
