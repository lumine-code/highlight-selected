const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
describe("highlight-selected initialization cleanup", () => {
  let pack;

  beforeEach(async () => {
    if (lumine.packages.isPackageLoaded("highlight-selected"))
      await lumine.packages.unloadPackage("highlight-selected", { serialize: false });
    pack = lumine.packages.loadPackage("highlight-selected");
    pack.initializeForExternalUse("workspace restoration");
  });

  afterEach(async () => {
    if (lumine.packages.isPackageLoaded("highlight-selected"))
      await lumine.packages.unloadPackage("highlight-selected", { serialize: false });
  });

  it("deactivates before activation and can activate again", async () => {
    const scope = pack.lifecycleContext.subscriptions;
    assert.equal(pack.mainActivationStarted, false);
    await assert.doesNotReject(pack.deactivate());
    assert.equal(scope.disposed, true);
    pack = await lumine.packages.activatePackage("highlight-selected");
    assert.equal(pack.mainActivated, true);
    assert.notEqual(pack.lifecycleContext.subscriptions, scope);
  });

  it("unloads before activation starts", async () => {
    assert.equal(pack.mainInitialized, true);
    assert.equal(pack.mainActivationStarted, false);
    await assert.doesNotReject(
      lumine.packages.unloadPackage("highlight-selected", { serialize: false }),
    );
    assert.equal(lumine.packages.isPackageLoaded("highlight-selected"), false);
  });
});
