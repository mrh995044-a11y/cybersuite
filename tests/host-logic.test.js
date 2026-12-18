/* Dependency-free logic tests. These mocks do not replace testing inside AE. */
"use strict";
const fs = require("fs");
const vm = require("vm");
const assert = require("assert");
const path = require("path");

function CompItem() {
  this.selectedProperties = [];
  this.selectedLayers = [];
  this.duration = 10;
  this.time = 0;
  this.width = 1920;
  this.height = 1080;
  this.frameRate = 30;
  this.workAreaStart = 0;
  this.workAreaDuration = 10;
}
CompItem.prototype.openInViewer = function () {};
function FootageItem() {}
function FolderItem() {}
const KIT = { LINEAR: 1, BEZIER: 2, HOLD: 3 };
const PVT = {
  OneD: "OneD", TwoD: "TwoD", ThreeD: "ThreeD",
  TwoD_SPATIAL: "TwoD_SPATIAL", ThreeD_SPATIAL: "ThreeD_SPATIAL",
  COLOR: "COLOR", TEXT_DOCUMENT: "TEXT_DOCUMENT"
};
function KeyframeEase(speed, influence) {
  this.speed = speed;
  this.influence = influence;
}
function cloneEase(ease) {
  return ease.map(function (item) { return new KeyframeEase(item.speed, item.influence); });
}
function Property(type, times, values) {
  this.propertyValueType = type;
  this.propertyType = "PROPERTY";
  this.canVaryOverTime = true;
  this.times = times;
  this.values = values;
  this.numKeys = times.length;
  this.hasMin = true;
  this.hasMax = true;
  this.minValue = 0;
  this.maxValue = 100;
  this.state = times.map(function () {
    return {
      inType: KIT.LINEAR, outType: KIT.LINEAR,
      inEase: [new KeyframeEase(0, 0.1)], outEase: [new KeyframeEase(0, 0.1)],
      continuous: false, auto: false
    };
  });
}
Property.prototype.keyTime = function (index) { return this.times[index - 1]; };
Property.prototype.keyValue = function (index) { return this.values[index - 1]; };
Property.prototype.keyInInterpolationType = function (index) { return this.state[index - 1].inType; };
Property.prototype.keyOutInterpolationType = function (index) { return this.state[index - 1].outType; };
Property.prototype.setInterpolationTypeAtKey = function (index, incoming, outgoing) {
  this.state[index - 1].inType = incoming;
  this.state[index - 1].outType = outgoing === undefined ? incoming : outgoing;
};
Property.prototype.average = function (index) {
  const dt = this.times[index] - this.times[index - 1];
  const a = this.values[index - 1];
  const b = this.values[index];
  const type = this.propertyValueType;
  if (type === PVT.OneD) { return [(b - a) / dt]; }
  if (type === PVT.TwoD || type === PVT.ThreeD) {
    return a.map(function (value, dimension) { return (b[dimension] - value) / dt; });
  }
  if (type === PVT.COLOR) {
    return [Math.sqrt(a.reduce(function (sum, value, dimension) {
      return sum + Math.pow((b[dimension] - value) * 255, 2);
    }, 0)) / dt];
  }
  if (type === PVT.TwoD_SPATIAL || type === PVT.ThreeD_SPATIAL) {
    return [Math.sqrt(a.reduce(function (sum, value, dimension) {
      return sum + Math.pow(b[dimension] - value, 2);
    }, 0)) / dt];
  }
  return [];
};
Property.prototype.keyOutTemporalEase = function (index) {
  if (this.state[index - 1].outType === KIT.LINEAR && index < this.numKeys) {
    return this.average(index).map(function (speed) { return new KeyframeEase(speed, 0.1); });
  }
  return cloneEase(this.state[index - 1].outEase);
};
Property.prototype.keyInTemporalEase = function (index) {
  if (this.state[index - 1].inType === KIT.LINEAR && index > 1) {
    return this.average(index - 1).map(function (speed) { return new KeyframeEase(speed, 0.1); });
  }
  return cloneEase(this.state[index - 1].inEase);
};
Property.prototype.setTemporalEaseAtKey = function (index, incoming, outgoing) {
  this.state[index - 1].inEase = cloneEase(incoming);
  this.state[index - 1].outEase = cloneEase(outgoing === undefined ? incoming : outgoing);
};
Property.prototype.keyTemporalContinuous = function (index) { return this.state[index - 1].continuous; };
Property.prototype.keyTemporalAutoBezier = function (index) { return this.state[index - 1].auto; };
Property.prototype.setTemporalContinuousAtKey = function (index, value) { this.state[index - 1].continuous = value; };
Property.prototype.setTemporalAutoBezierAtKey = function (index, value) { this.state[index - 1].auto = value; };
Property.prototype.keyOutSpatialTangent = function (index) { return this.values[index - 1].map(function () { return 0; }); };
Property.prototype.keyInSpatialTangent = function (index) { return this.values[index - 1].map(function () { return 0; }); };

const comp = new CompItem();
let undoBegins = 0;
let undoEnds = 0;
const context = {
  console: console,
  CompItem: CompItem,
  FootageItem: FootageItem,
  FolderItem: FolderItem,
  KeyframeInterpolationType: KIT,
  PropertyValueType: PVT,
  PropertyType: { PROPERTY: "PROPERTY" },
  KeyframeEase: KeyframeEase,
  app: {
    project: { activeItem: comp, renderQueue: {} },
    beginUndoGroup: function () { undoBegins += 1; },
    endUndoGroup: function () { undoEnds += 1; }
  },
  $: { sleep: function () {} }
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../jsx/hostscript.jsx"), "utf8"), context, { filename: "hostscript.jsx" });

function closeTo(actual, expected, tolerance) {
  assert(Math.abs(actual - expected) <= (tolerance || 0.000001), actual + " != " + expected);
}
function applyEase(property, curve) {
  comp.selectedProperties = [property];
  return context.csApplyBezierEase(Object.assign({ target: "properties" }, curve));
}
const easy = { x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
const punch = { x1: 0.7, y1: -0.35, x2: 0.3, y2: 1.35 };

let property = new Property(PVT.OneD, [0, 1], [0, 100]);
let result = applyEase(property, easy);
assert.strictEqual(result.verified, 1);
assert.strictEqual(result.adjusted, 0);
closeTo(property.state[0].outEase[0].influence, 42);
closeTo(property.state[1].inEase[0].influence, 42);
assert.strictEqual(property.state[0].outEase[0].speed, 0);

property = new Property(PVT.TwoD, [0, 2], [[100, 100], [200, 50]]);
result = applyEase(property, easy);
assert.strictEqual(result.verified, 1);
assert.strictEqual(property.state[0].outEase.length, 2);
assert.strictEqual(property.state[1].inEase.length, 2);

property = new Property(PVT.TwoD_SPATIAL, [0, 2], [[0, 0], [30, 40]]);
result = applyEase(property, easy);
assert.strictEqual(result.verified, 1);
assert.strictEqual(property.state[0].outEase.length, 1);
assert.strictEqual(property.state[1].inEase.length, 1);

property = new Property(PVT.OneD, [0, 1], [50, 50]);
result = applyEase(property, easy);
assert.strictEqual(result.verified, 1);
assert.strictEqual(result.flatSegments, 0);
assert.strictEqual(property.state[0].outEase[0].speed, 0);
result = applyEase(property, punch);
assert.strictEqual(result.verified, 1);
assert.strictEqual(result.flatSegments, 1);
assert.notStrictEqual(property.state[0].outEase[0].speed, 0);

property = new Property(PVT.OneD, [0, 1], [100, 0]);
result = applyEase(property, punch);
assert.strictEqual(result.verified, 1);
assert.strictEqual(result.adjusted, 0);

property = new Property(PVT.OneD, [0, 1, 2], [0, 100, 0]);
property.state[0] = {
  inType: KIT.BEZIER, outType: KIT.BEZIER,
  inEase: [new KeyframeEase(3, 21)], outEase: [new KeyframeEase(4, 22)],
  continuous: true, auto: true
};
property.state[1] = {
  inType: KIT.BEZIER, outType: KIT.BEZIER,
  inEase: [new KeyframeEase(5, 23)], outEase: [new KeyframeEase(6, 24)],
  continuous: true, auto: true
};
const beforeMeasure = JSON.stringify(property.state);
const measured = context.csMeasureSegmentSpeeds(property, 1, {});
assert.strictEqual(JSON.stringify(measured), JSON.stringify([100]));
assert.strictEqual(JSON.stringify(property.state), beforeMeasure);

const samples = [null, true, false, 0, -12.5, "quote \" slash \\ newline\n", [1, "two", null], { a: 1, b: [2, 3] }];
samples.forEach(function (sample) {
  const encoded = context.CSJSON.stringify(sample);
  assert.strictEqual(JSON.stringify(context.CSJSON.parse(encoded)), JSON.stringify(sample));
});
["[1,]", "{\"a\":}", "01", "\"unterminated"].forEach(function (sample) {
  assert.throws(function () { context.CSJSON.parse(sample); });
});

comp.time = 0;
result = context.csRunUserScript({ script: "app.project.activeItem.time = 3;" });
assert.strictEqual(result.ran, true);
assert.strictEqual(comp.time, 3);
assert.throws(function () { context.csRunUserScript({ script: "app.project.save();" }); });
const dispatchResult = JSON.parse(context.CyberSuit.invoke("runUserScript", JSON.stringify({ script: "app.project.activeItem.time = 4;" })));
assert.strictEqual(dispatchResult.ok, true);
assert.strictEqual(comp.time, 4);
assert.strictEqual(undoBegins, 1);
assert.strictEqual(undoEnds, 1);
const unknown = JSON.parse(context.CyberSuit.invoke("doesNotExist", "{}"));
assert.strictEqual(unknown.ok, false);

assert.strictEqual(context.csRequireOutputFormat({ getSettings: function () { return { Format: "H.264" }; } }, /h\.?264/i, "H.264"), "H.264");
assert.throws(function () {
  context.csRequireOutputFormat({ getSettings: function () { return { Format: "QuickTime" }; } }, /h\.?264/i, "H.264");
});
const queue = {
  numItems: 2,
  item: function (index) { return { render: index === 2 }; }
};
assert.throws(function () { context.csEnsureSoloQueuedItem(queue, 1); });
queue.item = function () { return { render: false }; };
context.csEnsureSoloQueuedItem(queue, 1);

function mockProperty(name, value) {
  return {
    name: name,
    matchName: name,
    value: value,
    numKeys: 0,
    expression: "",
    dimensionsSeparated: false,
    setValue: function (next) { this.value = next; },
    valueAtTime: function () { return this.value; },
    setValueAtTime: function (time, next) { this.value = next; }
  };
}
function MockLayer(comp, name, options) {
  const data = options || {};
  this.containingComp = comp;
  this.name = name;
  this.index = 0;
  this.selected = false;
  this.source = data.source || null;
  this.startTime = data.startTime || 0;
  this.inPoint = data.inPoint || 0;
  this.outPoint = data.outPoint === undefined ? 10 : data.outPoint;
  this.stretch = 100;
  this.locked = false;
  this.parent = null;
  this.threeDLayer = false;
  this.collapseTransformation = false;
  this.adjustmentLayer = false;
  this.nullLayer = false;
  this.enabled = true;
  this.audioEnabled = true;
  this.solo = false;
  this.shy = false;
  this.guideLayer = false;
  this.motionBlur = false;
  this.preserveTransparency = false;
  this.frameBlending = false;
  this.timeRemapEnabled = false;
  this.isTrackMatte = false;
  this.trackMatteType = 0;
  this.trackMatteLayer = null;
  this.blendingMode = 1;
  this.marker = null;
  this.markerProperty = null;
  this.position = mockProperty("ADBE Position", (data.position || [0, 0]).slice());
  this.anchor = mockProperty("ADBE Anchor Point", (data.anchor || [0, 0]).slice());
  this.scale = mockProperty("ADBE Scale", (data.scale || [100, 100]).slice());
  this.rotation = mockProperty("ADBE Rotate Z", data.rotation || 0);
  this.opacity = mockProperty("ADBE Opacity", data.opacity === undefined ? 100 : data.opacity);
  const properties = [this.position, this.anchor, this.scale, this.rotation, this.opacity];
  const self = this;
  this.transformGroup = {
    numProperties: properties.length,
    property: function (key) {
      if (typeof key === "number") {
        if (!properties[key - 1]) { throw new Error("Bad property index"); }
        return properties[key - 1];
      }
      const names = {
        "ADBE Position": self.position, Position: self.position,
        "ADBE Anchor Point": self.anchor, "Anchor Point": self.anchor,
        "ADBE Scale": self.scale, Scale: self.scale,
        "ADBE Rotate Z": self.rotation, "ADBE Rotation": self.rotation, Rotation: self.rotation,
        "ADBE Opacity": self.opacity, Opacity: self.opacity
      };
      if (!names[key]) { throw new Error("Unknown property " + key); }
      return names[key];
    }
  };
  this.effectParade = { name: "ADBE Effect Parade", matchName: "ADBE Effect Parade", numProperties: 0, property: function () { throw new Error("Empty effects"); } };
  this.maskParade = { name: "ADBE Mask Parade", matchName: "ADBE Mask Parade", numProperties: 0, property: function () { throw new Error("Empty masks"); } };
  this.styleParade = { name: "ADBE Layer Styles Parade", matchName: "ADBE Layer Styles Parade", numProperties: 0, property: function () { throw new Error("Empty styles"); } };
  this.layerProperties = [this.transformGroup, this.effectParade, this.maskParade, this.styleParade];
  this.numProperties = this.layerProperties.length;
}
MockLayer.prototype.property = function (key) {
  if (typeof key === "number") {
    if (!this.layerProperties[key - 1]) { throw new Error("Bad layer property index"); }
    return this.layerProperties[key - 1];
  }
  if (key === "ADBE Transform Group" || key === "Transform") { return this.transformGroup; }
  if (key === "ADBE Effect Parade" || key === "Effects") { return this.effectParade; }
  if (key === "ADBE Mask Parade" || key === "ADBE Masks" || key === "Masks") { return this.maskParade; }
  if (key === "ADBE Layer Styles Parade" || key === "ADBE Layer Styles" || key === "Layer Styles") { return this.styleParade; }
  throw new Error("Unknown layer property " + key);
};
MockLayer.prototype.reindex = function () { this.index = this.containingComp.layers.indexOf(this) + 1; };
MockLayer.prototype.copyToComp = function (target) {
  const copy = new MockLayer(target, this.name, {
    source: this.source,
    startTime: this.startTime,
    inPoint: this.inPoint,
    outPoint: this.outPoint,
    position: this.position.value,
    anchor: this.anchor.value,
    scale: this.scale.value,
    rotation: this.rotation.value,
    opacity: this.opacity.value
  });
  target.layers.unshift(copy);
  target.reindex();
};
MockLayer.prototype.moveAfter = function (anchor) {
  const layers = this.containingComp.layers;
  layers.splice(layers.indexOf(this), 1);
  layers.splice(layers.indexOf(anchor) + 1, 0, this);
  this.containingComp.reindex();
};
MockLayer.prototype.remove = function () {
  const layers = this.containingComp.layers;
  layers.splice(layers.indexOf(this), 1);
  this.containingComp.reindex();
};
function mockComp() {
  const comp = new CompItem();
  comp.layers = [];
  comp.reindex = function () { this.layers.forEach(function (layer) { layer.reindex(); }); };
  comp.layer = function (index) { return this.layers[index - 1]; };
  Object.defineProperty(comp, "numLayers", { get: function () { return this.layers.length; } });
  return comp;
}
context.TrackMatteType = { NO_TRACK_MATTE: 0 };
context.BlendingMode = { NORMAL: 1 };

// Source-bounds resize: rect center starts at (360,245), then must read back at (960,540).
const resizeComp = mockComp();
const resizeLayer = new MockLayer(resizeComp, "Resize", { position: [300, 200] });
resizeLayer.sourceRectAtTime = function () { return { left: 10, top: 20, width: 100, height: 50 }; };
resizeLayer.sourcePointToComp = function (point) {
  return [
    this.position.value[0] + point[0] * this.scale.value[0] / 100,
    this.position.value[1] + point[1] * this.scale.value[1] / 100
  ];
};
resizeComp.layers.push(resizeLayer);
resizeComp.reindex();
resizeComp.selectedLayers = [resizeLayer];
context.app.project.activeItem = resizeComp;
result = context.csResizeCenterSelected({ percent: 150 });
assert.strictEqual(result.resized, 1);
assert.strictEqual(result.readback, true);
closeTo(resizeLayer.scale.value[0], 150);
closeTo(resizeLayer.scale.value[1], 150);
const resizedBounds = context.csSourceBoundsInComp(resizeLayer, 0);
closeTo(resizedBounds.centerX, 960, 0.001);
closeTo(resizedBounds.centerY, 540, 0.001);

// Simple static Un-precompose: two nested layers, original container at index 2.
const parentComp = mockComp();
const nestedComp = mockComp();
const above = new MockLayer(parentComp, "Above");
const outer = new MockLayer(parentComp, "Outer", {
  source: nestedComp, startTime: 2, inPoint: 3, outPoint: 8,
  position: [500, 400], anchor: [100, 100]
});
const below = new MockLayer(parentComp, "Below");
parentComp.layers.push(above, outer, below);
parentComp.reindex();
parentComp.selectedLayers = [outer];
const nestedA = new MockLayer(nestedComp, "A", { startTime: 0, inPoint: 0, outPoint: 10, position: [10, 20] });
const nestedB = new MockLayer(nestedComp, "B", { startTime: 1, inPoint: 1, outPoint: 4, position: [30, 40] });
nestedComp.layers.push(nestedA, nestedB);
nestedComp.reindex();
context.app.project.activeItem = parentComp;
result = context.csUnprecomposeSelected({});
assert.strictEqual(result.verified, true);
assert.strictEqual(result.layers, 2);
assert.deepStrictEqual(parentComp.layers.map(function (layer) { return layer.name; }), ["Above", "A", "B", "Below"]);
closeTo(parentComp.layers[1].startTime, 2);
closeTo(parentComp.layers[1].inPoint, 3);
closeTo(parentComp.layers[1].outPoint, 8);
closeTo(parentComp.layers[1].position.value[0], 410);
closeTo(parentComp.layers[1].position.value[1], 320);
closeTo(parentComp.layers[2].startTime, 3);
closeTo(parentComp.layers[2].inPoint, 3);
closeTo(parentComp.layers[2].outPoint, 6);
closeTo(parentComp.layers[2].position.value[0], 430);
closeTo(parentComp.layers[2].position.value[1], 340);
assert.strictEqual(nestedComp.layers.length, 2, "source pre-comp must remain intact");

// Animated nested content is refused before any copy.
const protectedComp = mockComp();
const protectedNested = mockComp();
const protectedOuter = new MockLayer(protectedComp, "Protected", { source: protectedNested });
const protectedNestedLayer = new MockLayer(protectedNested, "Animated");
protectedNestedLayer.position.numKeys = 2;
protectedComp.layers.push(protectedOuter);
protectedComp.reindex();
protectedComp.selectedLayers = [protectedOuter];
protectedNested.layers.push(protectedNestedLayer);
protectedNested.reindex();
context.app.project.activeItem = protectedComp;
assert.throws(function () { context.csUnprecomposeSelected({}); });
assert.strictEqual(protectedComp.layers.length, 1);
assert.strictEqual(protectedNested.layers.length, 1);

// Static move preserves duration and source offset; animated layers are flagged as risk.
const moving = new MockLayer(mockComp(), "Moving", { startTime: 4, inPoint: 6, outPoint: 9 });
context.csMoveLayer(moving, 10);
closeTo(moving.startTime, 8);
closeTo(moving.inPoint, 10);
closeTo(moving.outPoint, 13);
closeTo(moving.inPoint - moving.startTime, 2);
assert.strictEqual(context.csHasTimingRisk(context.csLayerTimingInfo(protectedNestedLayer)), true);
assert.strictEqual(context.csHasTimingRisk(context.csLayerTimingInfo(moving)), false);

// Safety-critical property reads fail closed instead of treating errors as zero.
Object.defineProperty(protectedOuter.effectParade, "numProperties", { get: function () { throw new Error("unreadable effects"); } });
context.app.project.activeItem = protectedComp;
assert.throws(function () { context.csUnprecomposeSelected({}); }, /could not read property group/);
assert.strictEqual(protectedComp.layers.length, 1);
const unreadableTiming = mockProperty("Unreadable", 0);
Object.defineProperty(unreadableTiming, "numKeys", { get: function () { throw new Error("unreadable keys"); } });
const unreadableInfo = { keys: 0, expressions: 0, unknown: false };
context.csScanTiming(unreadableTiming, 0, unreadableInfo);
assert.strictEqual(unreadableInfo.unknown, true);

// Named-only effect lookup must never write a same-index but differently named parameter.
let numericWrites = 0;
const wrongParameter = mockProperty("Wrong Parameter", 7);
wrongParameter.setValue = function () { numericWrites += 1; };
const mismatchEffect = {
  name: "CS Test", matchName: "ADBE Test", numProperties: 1,
  property: function (key) {
    if (key === 1) { return wrongParameter; }
    throw new Error("Unknown effect parameter " + key);
  }
};
const mismatchParade = { numProperties: 1, property: function (key) { if (key === 1) { return mismatchEffect; } throw new Error("Bad effect index"); } };
const mismatchLayer = {
  numProperties: 1,
  property: function (key) {
    if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") { return mismatchParade; }
    throw new Error("Unknown layer property " + key);
  }
};
assert.strictEqual(context.csEffectParam(mismatchLayer, "CS Test", ["Expected Parameter"], 1), null);
assert.throws(function () { context.csEffectValue(mismatchLayer, "CS Test", ["Expected Parameter"], 99, null, 1); }, /could not find the required parameter/);
assert.strictEqual(numericWrites, 0);
assert.strictEqual(wrongParameter.value, 7);

// Word splitting refuses animated Position before duplicating or editing the layer.
const textComp = mockComp();
const textLayer = new MockLayer(textComp, "Animated Position");
const textProperty = mockProperty("ADBE Text Document", { text: "two words" });
const textGroup = {
  name: "ADBE Text Properties", matchName: "ADBE Text Properties", numProperties: 1,
  property: function (key) {
    if (key === 1 || key === "ADBE Text Document" || key === "Source Text") { return textProperty; }
    throw new Error("Unknown text property " + key);
  }
};
textLayer.layerProperties.push(textGroup);
textLayer.numProperties = textLayer.layerProperties.length;
textLayer.position.numKeys = 1;
textLayer.duplicate = function () { throw new Error("Animated Position must not be duplicated"); };
textComp.layers.push(textLayer);
textComp.reindex();
textComp.selectedLayers = [textLayer];
context.app.project.activeItem = textComp;
assert.throws(function () { context.csSplitTextByWords({}); }, /Animated Source Text or Position/);
assert.strictEqual(textComp.layers.length, 1);

// Generated/local media import: playhead readback, validation, and partial-import rollback.
function MockFile(filePath) {
  const record = MockFile.files[filePath] || { exists: !/cs-(?:frame|comp)-/.test(filePath), length: 128 };
  this.fsName = filePath;
  this.name = filePath.split(/[\\/]/).pop();
  this.exists = record.exists;
  this.length = record.length;
  this.removed = false;
}
MockFile.files = {};
MockFile.prototype.remove = function () { this.exists = false; this.length = 0; this.removed = true; };
function MockFolder(folderPath) {
  this.fsName = folderPath;
  this.exists = true;
  this.create = function () { this.exists = true; return true; };
}
MockFolder.temp = new MockFolder("/tmp");
MockFolder.myDocuments = new MockFolder("/tmp");
context.File = MockFile;
context.Folder = MockFolder;
context.ImportOptions = function (file) { this.file = file; };
const mediaComp = mockComp();
mediaComp.time = 3;
mediaComp.layers.add = function (item) {
  const layer = new MockLayer(mediaComp, item.name, { source: item });
  this.unshift(layer);
  mediaComp.reindex();
  return layer;
};
context.app.project.activeItem = mediaComp;
context.app.project.numItems = 0;
let importCalls = 0;
let nextImportItem = null;
let reuseNextImport = false;
context.app.project.importFile = function () {
  importCalls += 1;
  if (!reuseNextImport) { context.app.project.numItems += 1; }
  return nextImportItem;
};
function importItem(name, duration) {
  return { name: name, duration: duration, removed: false, remove: function () {
    this.removed = true;
    context.app.project.numItems -= 1;
  } };
}
nextImportItem = importItem("generated.png", 2.5);
result = context.csImportMediaAtPlayhead({ filePath: "/tmp/cs-image-1-2.png", name: "CS Generated" });
assert.strictEqual(result.layer, "CS Generated");
assert.strictEqual(result.time, 3);
assert.strictEqual(result.duration, 2.5);
assert.strictEqual(result.keepTempFile, true);
assert.strictEqual(result.newProjectItem, true);
assert.strictEqual(mediaComp.layers.length, 1);
closeTo(mediaComp.layers[0].inPoint, 3);
closeTo(mediaComp.layers[0].outPoint, 5.5);
closeTo(mediaComp.layers[0].startTime, 3);
const callsBeforeRefusal = importCalls;
assert.throws(function () { context.csImportMediaAtPlayhead({ filePath: "/tmp/payload.exe" }); }, /supported/);
MockFile.files["/tmp/missing.png"] = { exists: false, length: 0 };
assert.throws(function () { context.csImportMediaAtPlayhead({ filePath: "/tmp/missing.png" }); }, /missing or empty/);
assert.strictEqual(importCalls, callsBeforeRefusal, "invalid files must not reach AE importFile");
const normalAdd = mediaComp.layers.add;
mediaComp.layers.add = function (item) {
  const layer = normalAdd.call(this, item);
  Object.defineProperty(layer, "inPoint", { get: function () { return 99; }, set: function () {} });
  return layer;
};
nextImportItem = importItem("rollback.png", 2);
assert.throws(function () { context.csImportMediaAtPlayhead({ filePath: "/tmp/cs-image-3-4.png", name: "Rollback" }); }, /span|retain/);
assert.strictEqual(mediaComp.layers.length, 1, "failed import must remove its partial layer");
assert.strictEqual(nextImportItem.removed, true, "failed import must remove its unused project item");
mediaComp.layers.add = normalAdd;

// A reused footage item must survive rollback; only the newly added layer is removed.
reuseNextImport = true;
mediaComp.layers.add = function (item) {
  const layer = normalAdd.call(this, item);
  Object.defineProperty(layer, "inPoint", { get: function () { return 99; }, set: function () {} });
  return layer;
};
nextImportItem = importItem("reused.png", 2);
const itemsBeforeReusedImport = context.app.project.numItems;
assert.throws(function () { context.csImportMediaAtPlayhead({ filePath: "/tmp/cs-image-5-6.png", name: "Reused" }); }, /span|retain/);
assert.strictEqual(nextImportItem.removed, false, "rollback must not delete reused footage");
assert.strictEqual(context.app.project.numItems, itemsBeforeReusedImport);
assert.strictEqual(mediaComp.layers.length, 1);
mediaComp.layers.add = normalAdd;
reuseNextImport = false;

// Cleanup errors must be disclosed rather than claiming the partial import was removed.
let failedLayer = null;
mediaComp.layers.add = function (item) {
  const layer = normalAdd.call(this, item);
  failedLayer = layer;
  Object.defineProperty(layer, "inPoint", { get: function () { return 99; }, set: function () {} });
  layer.remove = function () { throw new Error("mock layer cleanup failure"); };
  return layer;
};
nextImportItem = importItem("cleanup-failure.png", 2);
assert.throws(function () { context.csImportMediaAtPlayhead({ filePath: "/tmp/cs-image-7-8.png", name: "Cleanup" }); }, /rollback also failed[\s\S]*layer[\s\S]*manually/);
assert.strictEqual(mediaComp.layers.indexOf(failedLayer) >= 0, true, "the mock layer removal failed");
assert.strictEqual(nextImportItem.removed, true);
mediaComp.layers.splice(mediaComp.layers.indexOf(failedLayer), 1);
mediaComp.reindex();
mediaComp.layers.add = normalAdd;

// SFX/audio uses the same verified import path and readback.
nextImportItem = importItem("voice.wav", 1.25);
result = context.csImportAudioAtPlayhead({ filePath: "/tmp/cs-tts-9-10.wav", name: "CS Voice" });
assert.strictEqual(result.newProjectItem, true);
assert.strictEqual(result.duration, 1.25);
closeTo(mediaComp.layers[0].inPoint, mediaComp.time);
closeTo(mediaComp.layers[0].outPoint, mediaComp.time + 1.25);

// Temporary frame export waits/readbacks and removes partial output on renderer failure.
let exportedFile = null;
let renderWaited = false;
mediaComp.time = 4;
mediaComp.saveFrameToPng = function (time, file) {
  assert.strictEqual(time, 4);
  exportedFile = file;
  file.exists = true;
  file.length = 256;
  return { wait: function () { renderWaited = true; } };
};
result = context.csExportFramePng({});
assert.strictEqual(renderWaited, true);
assert.strictEqual(result.time, 4);
assert(/cs-frame-\d+-\d+\.png$/.test(result.filePath));
assert.strictEqual(exportedFile.exists, true);
mediaComp.saveFrameToPng = function (time, file) {
  exportedFile = file;
  file.exists = true;
  file.length = 10;
  throw new Error("mock renderer failure");
};
assert.throws(function () { context.csExportFramePng({}); }, /could not export/);
assert.strictEqual(exportedFile.removed, true, "renderer failure must remove partial PNG output");

// Comp-audio rendering requires explicit output switches and render-status readback.
context.GetSettingsFormat = { STRING: "STRING" };
context.RQItemStatus = { UNQUEUED: 0, QUEUED: 1, DONE: 2, ERR_STOPPED: 3 };
context.PostRenderAction = { NONE: 0 };
assert.throws(function () {
  context.csRequireAudioOnlyOutput({ getSettings: function () { return { Format: "WAV", "Output Audio": "On", "Video Output": "true" }; } });
}, /Video Output Off/);
assert.throws(function () { context.csRequireAudioOnlyOutput({ getSettings: function () { return { Format: "WAV" }; } }); }, /could not verify/);
let audioMode = "On";
let videoMode = "false";
let audioSettings = { Format: "QuickTime", "Output Audio": "Off", "Video Output": "true" };
const audioModule = {
  templates: ["Audio Only WAV", "H.264"],
  file: null,
  postRenderAction: 0,
  getSettings: function () { return Object.assign({}, audioSettings); },
  getSetting: function (key) { return audioSettings[key]; },
  applyTemplate: function (name) {
    if (name === "Audio Only WAV") {
      audioSettings = { Format: "WAV", "Output Audio": audioMode, "Video Output": videoMode };
    } else {
      audioSettings = { Format: "H.264", "Output Audio": "Off", "Video Output": "true" };
    }
  }
};
let currentRenderItem = null;
let renderAddCalls = 0;
let renderCalls = 0;
function makeRenderItem() {
  const item = {
    status: context.RQItemStatus.UNQUEUED,
    removed: false,
    timeSpanStart: 0,
    timeSpanDuration: 0,
    outputModule: function () { return audioModule; },
    remove: function () { this.removed = true; renderQueue.numItems = 0; }
  };
  let armed = false;
  Object.defineProperty(item, "render", {
    get: function () { return armed; },
    set: function (next) {
      armed = !!next;
      this.status = armed ? context.RQItemStatus.QUEUED : context.RQItemStatus.UNQUEUED;
    }
  });
  return item;
}
const renderQueue = {
  rendering: false,
  numItems: 0,
  items: { add: function () {
    renderAddCalls += 1;
    currentRenderItem = makeRenderItem();
    audioModule.file = null;
    renderQueue.numItems = 1;
    return currentRenderItem;
  } },
  item: function () { return currentRenderItem; },
  render: function () {
    renderCalls += 1;
    currentRenderItem.status = context.RQItemStatus.DONE;
    audioModule.file.exists = true;
    audioModule.file.length = 512;
  },
  showWindow: function () {}
};
context.app.project.activeItem = mediaComp;
context.app.project.renderQueue = renderQueue;
result = context.csRenderCompAudio({ start: 1, duration: 2 });
const completedAudioItem = currentRenderItem;
assert.strictEqual(result.format, "WAV");
assert.strictEqual(result.audioOutput, "On");
assert.strictEqual(result.videoOutput, "false");
assert.strictEqual(result.start, 1);
assert.strictEqual(result.duration, 2);
assert.strictEqual(audioModule.file.exists, true);
assert.strictEqual(completedAudioItem.removed, true, "private audio render item must be removed after completion");
assert.strictEqual(renderCalls, 1);

audioMode = "Auto";
const addsBeforeAutoRefusal = renderAddCalls;
assert.throws(function () { context.csRenderCompAudio({ start: 0, duration: 1 }); }, /Audio Output On|Auto is not accepted/);
assert.strictEqual(renderAddCalls, addsBeforeAutoRefusal + 1);
assert.strictEqual(renderCalls, 1, "unverified audio switches must fail before queue.render");
assert.strictEqual(currentRenderItem.removed, true, "failed audio setup must remove its private item");
audioMode = "On";
const addsBeforeStatusRefusal = renderAddCalls;
const savedStatusEnum = context.RQItemStatus;
delete context.RQItemStatus;
assert.throws(function () { context.csRenderCompAudio({ start: 0, duration: 1 }); }, /RQItemStatus/);
assert.strictEqual(renderAddCalls, addsBeforeStatusRefusal, "missing status enums must fail before queue insertion");
context.RQItemStatus = savedStatusEnum;

renderQueue.render = function () {
  renderCalls += 1;
  renderQueue.rendering = true;
  currentRenderItem.status = context.RQItemStatus.ERR_STOPPED;
  audioModule.file.exists = true;
  audioModule.file.length = 10;
  throw new Error("mock render stopped");
};
assert.throws(function () { context.csRenderCompAudio({ start: 0, duration: 1 }); }, /still busy[\s\S]*manually/);
assert.strictEqual(currentRenderItem.removed, false, "AE forbids item cleanup while its queue is busy");
assert.strictEqual(audioModule.file.exists, true, "busy-queue partial output is left for explicit manual cleanup");
const busyOutput = audioModule.file;
renderQueue.rendering = false;
busyOutput.remove();
currentRenderItem.remove();

// Effect parameter identity: nested Master Exposure is valid; a wrong numeric control is not.
function keyProperty(name, value) {
  const prop = mockProperty(name, value);
  prop.keys = [];
  prop.addKey = function (time) { this.keys.push({ time: time, value: this.value }); return this.keys.length; };
  prop.setValueAtKey = function (index, next) { this.keys[index - 1].value = next; this.value = next; };
  prop.keyValue = function (index) { return this.keys[index - 1].value; };
  prop.keyTime = function (index) { return this.keys[index - 1].time; };
  return prop;
}
function layerWithEffect(effect) {
  const parade = { numProperties: 1, property: function (index) { if (index === 1) { return effect; } throw new Error("Bad effect index"); } };
  return { property: function (key) {
    if (key === 1 || key === "ADBE Effect Parade" || key === "Effects") { return parade; }
    throw new Error("Unknown layer property " + key);
  } };
}
const masterExposure = mockProperty("Master Exposure", 0);
masterExposure.matchName = "ADBE Exposure2-0003";
const masterGroup = { name: "Master", matchName: "ADBE Exposure2-0002", numProperties: 1, property: function (index) { if (index === 1) { return masterExposure; } throw new Error("Bad Master index"); } };
const exposureEffect = { name: "CS Exposure", matchName: "ADBE Exposure2", numProperties: 1, property: function (index) { if (index === 1) { return masterGroup; } throw new Error("Bad Exposure index"); } };
const exposureLayer = layerWithEffect(exposureEffect);
context.csEffectValue(exposureLayer, "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure"], 1.25, null, 3);
assert.strictEqual(masterExposure.value, 1.25);
const wrongExposure = mockProperty("Red", 7);
wrongExposure.matchName = "ADBE Exposure2-0003";
let wrongExposureWrites = 0;
wrongExposure.setValue = function () { wrongExposureWrites += 1; };
const wrongExposureEffect = { name: "CS Exposure", matchName: "ADBE Exposure2", numProperties: 1, property: function (index) { if (index === 1) { return wrongExposure; } throw new Error("Bad Exposure index"); } };
assert.throws(function () { context.csEffectValue(layerWithEffect(wrongExposureEffect), "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure"], 99, null, 3); }, /could not find the required parameter/);
assert.strictEqual(wrongExposureWrites, 0);
assert.strictEqual(wrongExposure.value, 7);
const localizedExposure = mockProperty("Exposition principale", 0);
localizedExposure.matchName = "ADBE Exposure2-0003";
const localizedEffect = { name: "CS Exposure", matchName: "ADBE Exposure2", numProperties: 0, property: function (key) {
  if (key === "ADBE Exposure2-0003") { return localizedExposure; }
  throw new Error("Unknown localized parameter " + key);
} };
assert.strictEqual(context.csEffectParam(layerWithEffect(localizedEffect), "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure"], 3), localizedExposure,
  "AE's exact matchName resolver must support localized display names");
const unreadableChild = { name: "Other group", matchName: "Other Group" };
Object.defineProperty(unreadableChild, "numProperties", { get: function () { throw new Error("unreadable subtree"); } });
const unreadableEffect = { name: "CS Exposure", matchName: "ADBE Exposure2", numProperties: 1, property: function (key) {
  if (key === 1) { return unreadableChild; }
  throw new Error("Unknown unreadable parameter " + key);
} };
assert.throws(function () { context.csEffectParam(layerWithEffect(unreadableEffect), "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure"], 3); }, /subtree|No value was written/);

// Transform effect uses Position, separate scalar Scale Height/Width, and Rotation -0007.
const transformPosition = keyProperty("Position", [0, 0]);
const transformHeight = keyProperty("Scale Height", 100);
const transformWidth = keyProperty("Scale Width", 100);
const transformRotation = keyProperty("Rotation", 0);
[transformPosition, transformHeight, transformWidth, transformRotation].forEach(function (prop, index) {
  prop.matchName = ["ADBE Geometry2-0002", "ADBE Geometry2-0003", "ADBE Geometry2-0004", "ADBE Geometry2-0007"][index];
});
const transformParameters = [transformPosition, transformHeight, transformWidth, transformRotation];
const transformEffect = { name: "CS Transform", matchName: "ADBE Geometry2", numProperties: 4, property: function (index) {
  if (transformParameters[index - 1]) { return transformParameters[index - 1]; }
  throw new Error("Bad Transform index");
} };
const transformLayer = layerWithEffect(transformEffect);
context.csTransformKey(transformLayer, ["ADBE Geometry2-0002", "Position"], 1, [10, 20], 2);
context.csTransformKey(transformLayer, null, 1, [130, 140], 3);
context.csTransformKey(transformLayer, ["ADBE Geometry2-0007", "Rotation"], 1, 5, 7);
assert.deepStrictEqual(Array.from(transformPosition.value), [10, 20]);
assert.strictEqual(transformHeight.value, 140);
assert.strictEqual(transformWidth.value, 130);
assert.strictEqual(transformRotation.value, 5);
assert.strictEqual(typeof transformHeight.value, "number");
assert.strictEqual(typeof transformWidth.value, "number");

console.log("PASS scalar, multidimensional, spatial, decreasing and flat easing");
console.log("PASS temporal-measurement snapshot restoration");
console.log("PASS safe JSON, user-script invocation and undo dispatcher");
console.log("PASS output-format and unrelated-render-queue guards");
console.log("PASS measured source-bounds resize and readback");
console.log("PASS simple Un-precompose order, timing, translation and source preservation");
console.log("PASS animated-content refusal and static-move source-offset readback");
console.log("PASS fail-closed group/timing reads and named-only effect parameters");
console.log("PASS animated-Position word-split refusal without duplication");
console.log("PASS media import/readback, reused-item/rollback safety, temporary PNG cleanup, and effect identities");
console.log("PASS comp-audio output-switch/status readback and busy-queue failure disclosure");
console.log("Mock logic tests only; run the extension inside AE for host certification.");
