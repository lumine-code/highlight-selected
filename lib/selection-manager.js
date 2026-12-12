const { CompositeDisposable, Disposable, Emitter } = require("lumine");
const SearchModel = require("./search-model");

module.exports = class SelectionManager {
  constructor() {
    this.scheduleSelection = this.scheduleSelection.bind(this);
    this.searchModel = new SearchModel(this);
    this.emitter = new Emitter();
    this.editorToMarkerLayerMap = {};
    this.bufferSubscriptions = new Map();
    this.resultCount = 0;
    this.selectionTimeout = null;
    this.selectionDelay = lumine.config.get("highlight-selected.timeout");
    this.disabled = false;

    this.editorSubscriptions = new CompositeDisposable();
    this.editorSubscriptions.add(
      lumine.workspace.observeTextEditors((editor) => {
        this.setupMarkerLayers(editor);
        const subscriptions = new CompositeDisposable(
          this.observeBuffer(editor.getBuffer()),
          editor.onDidChangeGrammar(() => {
            if (
              !this.disabled &&
              (editor === this.activeEditor || this.getSearchEditors().includes(editor))
            )
              this.searchModel.handleSelection();
          }),
          editor.onDidDestroy(() => {
            subscriptions.dispose();
            this.editorSubscriptions.remove(subscriptions);
          }),
        );
        this.editorSubscriptions.add(subscriptions);
      }),
    );

    this.editorSubscriptions.add(
      lumine.config.onDidChange("highlight-selected.timeout", ({ newValue }) => {
        this.selectionDelay = newValue;
        this.scheduleSelection();
      }),
      lumine.workspace.onDidChangeActivePaneItem(() => this.updateActiveEditor()),
      lumine.workspace.onDidChangeActiveTextEditor((editor) => {
        // The center can change while focus stays in a dock.
        if (editor !== this.activeEditor) this.updateActiveEditor();
      }),
    );
    this.updateActiveEditor();
  }

  destroy() {
    this.cancelSelection();
    this.selectionSubscription?.dispose();
    this.selectionSubscription = null;
    this.activeEditor = undefined;
    this.editorSubscriptions.dispose();
    this.emitter.dispose();
    Object.keys(this.editorToMarkerLayerMap).forEach((editorId) => {
      this.destroyMarkerLayers(editorId);
    });
    this.editorToMarkerLayerMap = {};
  }

  destroyMarkerLayers(editorId) {
    const layers = this.editorToMarkerLayerMap[editorId];
    if (!layers) return;
    delete this.editorToMarkerLayerMap[editorId];
    lumine.commands.invalidateAvailability();
    layers.editorSubscription?.dispose();
    if (layers.decoration) layers.decoration.destroy();
    if (layers.markerLayer) layers.markerLayer.destroy();
  }

  onDidFinishAddingMarkers(callback) {
    return this.emitter.on("did-finish-adding-markers", callback);
  }

  // Public: the highlight markers currently placed in the given editor.
  getMarkersForEditor(editor) {
    const layers = this.editorToMarkerLayerMap[editor.id];
    return layers?.markerLayer?.getMarkers() || [];
  }

  onDidRemoveAllMarkers(callback) {
    return this.emitter.on("did-remove-all-markers", callback);
  }

  disable() {
    this.disabled = true;
    this.cancelSelection();
    this.removeAllMarkers();
  }

  enable() {
    this.disabled = false;
    this.scheduleSelection();
  }

  cancelSelection() {
    if (this.selectionTimeout != null) clearTimeout(this.selectionTimeout);
    this.selectionTimeout = null;
    this.searchModel.cancel();
  }

  scheduleSelection() {
    this.cancelSelection();
    if (this.disabled || !this.activeEditor) return;
    const timeout = setTimeout(() => {
      if (this.selectionTimeout !== timeout) return;
      this.selectionTimeout = null;
      this.searchModel.handleSelection();
    }, this.selectionDelay);
    this.selectionTimeout = timeout;
  }

  updateActiveEditor() {
    const editor = lumine.workspace.getActiveTextEditor();
    const changed = editor !== this.activeEditor;
    if (changed) {
      this.activeEditor = editor;
      this.selectionSubscription?.dispose();
      this.selectionSubscription = editor
        ? new CompositeDisposable(
            editor.onDidAddSelection(this.scheduleSelection),
            editor.onDidChangeSelectionBufferRange(this.scheduleSelection),
          )
        : null;
    }
    this.scheduleSelection();
    if (changed) this.removeAllMarkers();
  }

  getSearchEditors() {
    return lumine.workspace
      .getVisiblePanes()
      .map((pane) => pane.getActiveItem())
      .filter((editor) => lumine.workspace.isTextEditor(editor) && !editor.isDestroyed());
  }

  observeBuffer(buffer) {
    let entry = this.bufferSubscriptions.get(buffer);
    if (!entry) {
      const subscription = buffer.onDidApplyChanges(() => {
        if (this.disabled) return;
        if (
          this.activeEditor?.getBuffer() !== buffer &&
          !this.getSearchEditors().some((editor) => editor.getBuffer() === buffer)
        )
          return;
        this.scheduleSelection();
        this.removeAllMarkers();
      });
      entry = { subscription, editors: 0 };
      this.bufferSubscriptions.set(buffer, entry);
    }
    entry.editors++;
    return new Disposable(() => {
      if (--entry.editors > 0) return;
      this.bufferSubscriptions.delete(buffer);
      entry.subscription.dispose();
    });
  }

  removeAllMarkers() {
    if (this.resultCount === 0) return;
    this.resultCount = 0;
    let cleared = false;
    for (const { markerLayer } of Object.values(this.editorToMarkerLayerMap)) {
      if (!markerLayer.getMarkerCount()) continue;
      markerLayer.clear();
      cleared = true;
    }
    if (cleared) this.emitter.emit("did-remove-all-markers");
  }

  goToNext(editor = lumine.workspace.getActiveTextEditor()) {
    if (!editor) return;

    const layers = this.editorToMarkerLayerMap[editor.id];
    if (!layers || !layers.markerLayer) return;

    const markers = layers.markerLayer.getMarkers();
    if (markers.length === 0) return;

    markers.sort((a, b) => {
      const ar = a.getBufferRange();
      const br = b.getBufferRange();
      return ar.start.row - br.start.row || ar.start.column - br.start.column;
    });

    const selRange = editor.getSelectedBufferRange();
    let next = markers.find((m) => {
      const r = m.getBufferRange();
      return (
        r.start.row > selRange.end.row ||
        (r.start.row === selRange.end.row && r.start.column >= selRange.end.column)
      );
    });

    if (!next) next = markers[0];

    const range = next.getBufferRange();
    editor.setSelectedBufferRange(range, { autoscroll: false });
    editor.scrollToBufferPosition(range.start, { mode: "zone" });
  }

  goToPrevious(editor = lumine.workspace.getActiveTextEditor()) {
    if (!editor) return;

    const layers = this.editorToMarkerLayerMap[editor.id];
    if (!layers || !layers.markerLayer) return;

    const markers = layers.markerLayer.getMarkers();
    if (markers.length === 0) return;

    markers.sort((a, b) => {
      const ar = a.getBufferRange();
      const br = b.getBufferRange();
      return ar.start.row - br.start.row || ar.start.column - br.start.column;
    });

    const selRange = editor.getSelectedBufferRange();
    let prev = null;
    for (let i = markers.length - 1; i >= 0; i--) {
      const r = markers[i].getBufferRange();
      if (
        r.end.row < selRange.start.row ||
        (r.end.row === selRange.start.row && r.end.column <= selRange.start.column)
      ) {
        prev = markers[i];
        break;
      }
    }

    if (!prev) prev = markers[markers.length - 1];

    const range = prev.getBufferRange();
    editor.setSelectedBufferRange(range, { autoscroll: false });
    editor.scrollToBufferPosition(range.start, { mode: "zone" });
  }

  setupMarkerLayers(editor) {
    this.destroyMarkerLayers(editor.id);

    const markerLayer = editor.addMarkerLayer();
    const decoration = editor.decorateMarkerLayer(markerLayer, {
      type: "highlight",
      class: "highlight-selected",
    });

    const layers = { markerLayer, decoration };
    this.editorToMarkerLayerMap[editor.id] = layers;
    lumine.commands.invalidateAvailability();
    // A pane close can be refused or remain pending. The editor itself owns
    // the lifetime of its highlights, including when destroyed outside a pane.
    layers.editorSubscription = editor.onDidDestroy(() => {
      if (this.editorToMarkerLayerMap[editor.id] === layers) {
        this.destroyMarkerLayers(editor.id);
      }
    });
  }
};
