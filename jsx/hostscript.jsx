/*
 * CyberSuit hostscript.jsx
 * After Effects 2020+ / ExtendScript ES3. No native JSON, Node, or ES6 syntax.
 * Every public operation enters through CyberSuit.invoke and an undo group.
 */

var CSJSON = (function () {
  function isArray(value) {
    return Object.prototype.toString.call(value) === "[object Array]" || value instanceof Array;
  }
  function quote(value) {
    var text = String(value);
    var out = "\"";
    var i;
    var code;
    var hex;
    for (i = 0; i < text.length; i += 1) {
      code = text.charCodeAt(i);
      switch (code) {
        case 34: out += "\\\""; break;
        case 92: out += "\\\\"; break;
        case 8: out += "\\b"; break;
        case 12: out += "\\f"; break;
        case 10: out += "\\n"; break;
        case 13: out += "\\r"; break;
        case 9: out += "\\t"; break;
        default:
          if (code < 32 || code > 65535) {
            hex = "0000" + code.toString(16);
            out += "\\u" + hex.substring(hex.length - 4);
          } else {
            out += text.charAt(i);
          }
      }
    }
    return out + "\"";
  }
  function stringify(value) {
    var type = typeof value;
    var parts;
    var i;
    var key;
    var encoded;
    if (value === null) { return "null"; }
    if (type === "string") { return quote(value); }
    if (type === "number") { return isFinite(value) ? String(value) : "null"; }
    if (type === "boolean") { return value ? "true" : "false"; }
    if (type === "undefined" || type === "function") { return undefined; }
    if (isArray(value)) {
      parts = [];
      for (i = 0; i < value.length; i += 1) {
        encoded = stringify(value[i]);
        parts.push(encoded === undefined ? "null" : encoded);
      }
      return "[" + parts.join(",") + "]";
    }
    if (type === "object") {
      parts = [];
      for (key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
          encoded = stringify(value[key]);
          if (encoded !== undefined) {
            parts.push(quote(key) + ":" + encoded);
          }
        }
      }
      return "{" + parts.join(",") + "}";
    }
    return undefined;
  }

  function Parser(text) {
    this.text = String(text);
    this.index = 0;
  }
  Parser.prototype.fail = function (message) {
    throw new Error(message + " at character " + this.index);
  };
  Parser.prototype.ws = function () {
    while (this.index < this.text.length) {
      var c = this.text.charAt(this.index);
      if (c === " " || c === "\n" || c === "\r" || c === "\t") {
        this.index += 1;
      } else {
        break;
      }
    }
  };
  Parser.prototype.string = function () {
    var out = "";
    var c;
    var hex;
    this.index += 1;
    while (this.index < this.text.length) {
      c = this.text.charAt(this.index);
      this.index += 1;
      if (c === "\"") { return out; }
      if (c === "\\") {
        c = this.text.charAt(this.index);
        this.index += 1;
        if (c === "\"" || c === "\\" || c === "/") { out += c; }
        else if (c === "b") { out += "\b"; }
        else if (c === "f") { out += "\f"; }
        else if (c === "n") { out += "\n"; }
        else if (c === "r") { out += "\r"; }
        else if (c === "t") { out += "\t"; }
        else if (c === "u") {
          hex = this.text.substr(this.index, 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) { this.fail("Invalid unicode escape"); }
          out += String.fromCharCode(parseInt(hex, 16));
          this.index += 4;
        } else { this.fail("Invalid string escape"); }
      } else {
        if (c.charCodeAt(0) < 32) { this.fail("Control character in string"); }
        out += c;
      }
    }
    this.fail("Unterminated string");
  };
  Parser.prototype.number = function () {
    var rest = this.text.substring(this.index);
    var match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(rest);
    if (!match) { this.fail("Invalid number"); }
    this.index += match[0].length;
    return Number(match[0]);
  };
  Parser.prototype.array = function () {
    var result = [];
    this.index += 1;
    this.ws();
    if (this.text.charAt(this.index) === "]") { this.index += 1; return result; }
    while (this.index < this.text.length) {
      result.push(this.value());
      this.ws();
      var c = this.text.charAt(this.index);
      this.index += 1;
      if (c === "]") { return result; }
      if (c !== ",") { this.fail("Expected comma in array"); }
      this.ws();
    }
    this.fail("Unterminated array");
  };
  Parser.prototype.object = function () {
    var result = {};
    this.index += 1;
    this.ws();
    if (this.text.charAt(this.index) === "}") { this.index += 1; return result; }
    while (this.index < this.text.length) {
      if (this.text.charAt(this.index) !== "\"") { this.fail("Expected object key"); }
      var key = this.string();
      this.ws();
      if (this.text.charAt(this.index) !== ":") { this.fail("Expected colon"); }
      this.index += 1;
      this.ws();
      result[key] = this.value();
      this.ws();
      var c = this.text.charAt(this.index);
      this.index += 1;
      if (c === "}") { return result; }
      if (c !== ",") { this.fail("Expected comma in object"); }
      this.ws();
    }
    this.fail("Unterminated object");
  };
  Parser.prototype.value = function () {
    this.ws();
    var c = this.text.charAt(this.index);
    if (c === "\"") { return this.string(); }
    if (c === "{") { return this.object(); }
    if (c === "[") { return this.array(); }
    if (c === "-" || (c >= "0" && c <= "9")) { return this.number(); }
    if (this.text.substr(this.index, 4) === "true") { this.index += 4; return true; }
    if (this.text.substr(this.index, 5) === "false") { this.index += 5; return false; }
    if (this.text.substr(this.index, 4) === "null") { this.index += 4; return null; }
    this.fail("Unexpected token");
  };
  function parse(text) {
    var parser = new Parser(text);
    var result = parser.value();
    parser.ws();
    if (parser.index !== parser.text.length) { parser.fail("Trailing JSON data"); }
    return result;
  }
  return { stringify: stringify, parse: parse, isArray: isArray };
}());

function csIsArray(value) {
  return CSJSON.isArray(value);
}
function csString(value) {
  return value === undefined || value === null ? "" : String(value);
}
function csTrim(value) {
  return csString(value).replace(/^\s+|\s+$/g, "");
}
function csNumber(value, fallback) {
  var number = Number(value);
  return isFinite(number) ? number : fallback;
}
function csBool(value) {
  return value === true || value === 1 || value === "true";
}
function csClamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function csFail(message) {
  throw new Error(message);
}
function csError(error) {
  if (!error) { return "Unknown After Effects error"; }
  return csTrim(error.message || error.toString());
}
function csIsComp(item) {
  if (!item) { return false; }
  try { return item instanceof CompItem; } catch (error) { return false; }
}
function csIsFootage(item) {
  if (!item) { return false; }
  try { return item instanceof FootageItem; } catch (error) { return false; }
}
function csIsFolder(item) {
  if (!item) { return false; }
  try { return item instanceof FolderItem; } catch (error) { return false; }
}
function csComp() {
  if (!app.project || !csIsComp(app.project.activeItem)) {
    csFail("Open an active composition in After Effects first.");
  }
  return app.project.activeItem;
}
function csLayers(comp, required) {
  var result = [];
  var selected = comp.selectedLayers || [];
  var i;
  for (i = 0; i < selected.length; i += 1) {
    if (selected[i]) { result.push(selected[i]); }
  }
  if (required && !result.length) { csFail("Select at least one layer in the active composition."); }
  return result;
}
function csDeselect(comp) {
  var i;
  for (i = 1; i <= comp.numLayers; i += 1) {
    try { comp.layer(i).selected = false; } catch (error) {}
  }
}
function csScanTiming(owner, depth, info) {
  var i;
  var child;
  var count;
  if (depth > 24) { info.unknown = true; return; }
  try {
    /* Layers/groups may not expose numKeys; a present but unreadable value is risk. */
    if (typeof owner.numKeys !== "undefined") {
      count = csNumber(owner.numKeys, NaN);
      if (!isFinite(count) || count < 0 || Math.floor(count) !== count) { info.unknown = true; }
      else if (count > 0) { info.keys += count; }
    }
  } catch (error) { info.unknown = true; }
  try {
    if (typeof owner.expression !== "undefined" && csTrim(owner.expression)) { info.expressions += 1; }
  } catch (error2) { info.unknown = true; }
  try {
    if (typeof owner.numProperties !== "undefined") {
      count = csNumber(owner.numProperties, NaN);
      if (!isFinite(count) || count < 0 || Math.floor(count) !== count) {
        info.unknown = true;
      } else {
        for (i = 1; i <= count; i += 1) {
          try { child = owner.property(i); } catch (error3) { child = null; info.unknown = true; }
          if (child) { csScanTiming(child, depth + 1, info); }
        }
      }
    }
  } catch (error4) {
    info.unknown = true;
  }
}
function csLayerTimingInfo(layer) {
  var info = { keys: 0, expressions: 0, unknown: false };
  var marker;
  csScanTiming(layer, 0, info);
  marker = csMarkerProperty(layer);
  /* Some AE versions do not include Marker in the layer's property enumeration. */
  if (marker) {
    try { info.keys += csNumber(marker.numKeys, 0); } catch (error) { info.unknown = true; }
    try { if (csTrim(marker.expression)) { info.expressions += 1; } } catch (error2) {}
  }
  return info;
}
function csHasTimingRisk(info) {
  return !!(info && (info.keys > 0 || info.expressions > 0 || info.unknown));
}
function csNormalizeName(value) {
  return csTrim(value).toLowerCase();
}
function csNameMatches(property, names) {
  var i;
  var name;
  var match;
  try { name = csNormalizeName(property.name); } catch (error) { name = ""; }
  try { match = csNormalizeName(property.matchName); } catch (error2) { match = ""; }
  for (i = 0; i < names.length; i += 1) {
    if (name === csNormalizeName(names[i]) || match === csNormalizeName(names[i])) { return true; }
  }
  return false;
}
function csFindProperty(parent, names, depth) {
  var i;
  var child;
  var found;
  if (!parent) { return null; }
  for (i = 0; i < names.length; i += 1) {
    try {
      child = parent.property(names[i]);
      if (child) { return child; }
    } catch (error) {}
  }
  if (depth > 0 && typeof parent.numProperties === "number") {
    for (i = 1; i <= parent.numProperties; i += 1) {
      try { child = parent.property(i); } catch (error2) { child = null; }
      if (!child) { continue; }
      if (csNameMatches(child, names)) { return child; }
      if (typeof child.numProperties === "number" && child.numProperties > 0) {
        found = csFindProperty(child, names, depth - 1);
        if (found) { return found; }
      }
    }
  }
  return null;
}
function csTransform(layer) {
  return csFindProperty(layer, ["ADBE Transform Group", "Transform"], 0);
}
function csTransformProp(layer, names) {
  var group = csTransform(layer);
  return csFindProperty(group, names, 1) || csFindProperty(layer, names, 2);
}
function csPosition(layer) {
  return csTransformProp(layer, ["ADBE Position", "Position"]);
}
function csScale(layer) {
  return csTransformProp(layer, ["ADBE Scale", "Scale"]);
}
function csOpacity(layer) {
  return csTransformProp(layer, ["ADBE Opacity", "Opacity"]);
}
function csAnchor(layer) {
  return csTransformProp(layer, ["ADBE Anchor Point", "Anchor Point"]);
}
function csRotation(layer) {
  return csTransformProp(layer, ["ADBE Rotate Z", "ADBE Rotation", "Rotation"]);
}
function csTextProperty(layer) {
  return csFindProperty(layer, ["ADBE Text Properties", "Text"], 1) ?
    csFindProperty(csFindProperty(layer, ["ADBE Text Properties", "Text"], 1), ["ADBE Text Document", "Source Text"], 1) :
    csFindProperty(layer, ["ADBE Text Document", "Source Text"], 3);
}
function csIsTextLayer(layer) {
  return !!csTextProperty(layer);
}
function csEffectParade(layer) {
  return csFindProperty(layer, ["ADBE Effect Parade", "Effects"], 0);
}
function csEffectByName(layer, name) {
  var parade = csEffectParade(layer);
  var i;
  var effect;
  if (!parade) { return null; }
  for (i = 1; i <= parade.numProperties; i += 1) {
    try { effect = parade.property(i); } catch (error) { effect = null; }
    if (effect && (effect.name === name || effect.matchName === name)) { return effect; }
  }
  return null;
}
function csAddEffect(layer, matchNames, name) {
  var parade = csEffectParade(layer);
  var i;
  var effect = null;
  if (!parade) { csFail("The Effects property group is unavailable on this layer."); }
  for (i = 0; i < matchNames.length; i += 1) {
    try {
      effect = parade.addProperty(matchNames[i]);
      if (effect) {
        try { effect.name = name; } catch (error) {}
        return csEffectByName(layer, name) || effect;
      }
    } catch (error2) { effect = null; }
  }
  return null;
}
function csRequireEffect(layer, matchNames, name) {
  var effect = csAddEffect(layer, matchNames, name);
  if (!effect) { csFail("After Effects could not add the native effect " + name + "."); }
  return csEffectByName(layer, name) || effect;
}
function csEffectDirectParam(group, nativeNames) {
  var i;
  var child;
  /* Ask AE's own resolver before comparing enumerated display strings. This is
     the localization-safe path; an unsupported nested name simply falls through. */
  for (i = 0; i < nativeNames.length; i += 1) {
    try {
      child = group.property(nativeNames[i]);
      if (child) { return child; }
    } catch (error) {}
  }
  return null;
}
function csEffectDisplayParam(effect, nativeNames, displayNames, depth) {
  var count;
  var i;
  var child;
  var childCount;
  var rawCount;
  var found;
  var direct;
  if (!effect) { return null; }
  if (depth < 0) { csFail("After Effects effect parameters are nested too deeply to verify. No value was written."); }
  direct = csEffectDirectParam(effect, nativeNames);
  if (direct) { return direct; }
  try { count = csNumber(effect.numProperties, NaN); } catch (error) { csFail("After Effects could not enumerate effect parameters. No value was written."); }
  if (!isFinite(count) || count < 0 || Math.floor(count) !== count) { csFail("After Effects returned an invalid effect parameter count. No value was written."); }
  for (i = 1; i <= count; i += 1) {
    try { child = effect.property(i); } catch (error2) { csFail("After Effects could not read an effect parameter. No value was written."); }
    if (!child) { csFail("After Effects returned an empty effect parameter. No value was written."); }
    /* Enumeration is only a fallback. Display aliases permit version/localization
       differences; numeric indices and matchName-only lookalikes never authorize
       a write when a semantic display alias was supplied. */
    if (displayNames.length ? csNameMatches(child, displayNames) : csNameMatches(child, nativeNames)) { return child; }
    try {
      rawCount = child.numProperties;
      childCount = typeof rawCount === "undefined" ? 0 : csNumber(rawCount, NaN);
    } catch (error3) { csFail("After Effects could not read an effect parameter subtree. No value was written."); }
    if (!isFinite(childCount) || childCount < 0 || Math.floor(childCount) !== childCount) {
      csFail("After Effects returned an invalid child parameter count. No value was written.");
    }
    if (childCount > 0) {
      found = csEffectDisplayParam(child, nativeNames, displayNames, depth - 1);
      if (found) { return found; }
    }
  }
  return null;
}
function csEffectParam(layer, effectName, names, fallbackIndex) {
  var effect = csEffectByName(layer, effectName);
  var nativeNames = [];
  var displayNames = [];
  var i;
  if (!effect) { return null; }
  names = names || [];
  for (i = 0; i < names.length; i += 1) {
    if (/^ADBE\s/i.test(names[i])) { nativeNames.push(names[i]); }
    else { displayNames.push(names[i]); }
  }
  /* fallbackIndex is retained only for call-signature compatibility. Exact AE
     matchName resolution comes first; recursive display identity is the fallback. */
  return csEffectDisplayParam(effect, nativeNames, displayNames, 4);
}
function csSetKey(property, time, value) {
  var index;
  if (!property) { return -1; }
  index = property.addKey(time);
  property.setValueAtKey(index, value);
  return index;
}
function csSetValue(property, value, time) {
  if (!property) { return false; }
  if (time === undefined || time === null) {
    property.setValue(value);
  } else {
    property.setValueAtTime(time, value);
  }
  return true;
}
function csEffectReadbackMatches(actual, expected) {
  var i;
  var actualNumber;
  var tolerance;
  if (csIsArray(expected)) {
    if (!csIsArray(actual) || actual.length !== expected.length) { return false; }
    for (i = 0; i < expected.length; i += 1) {
      if (!csEffectReadbackMatches(actual[i], expected[i])) { return false; }
    }
    return true;
  }
  if (typeof expected === "boolean") {
    return actual !== undefined && actual !== null && csBool(actual) === expected;
  }
  if (typeof expected === "number") {
    actualNumber = csNumber(actual, NaN);
    tolerance = Math.max(0.0001, Math.abs(expected) * 0.000001);
    return isFinite(actualNumber) && Math.abs(actualNumber - expected) <= tolerance;
  }
  return actual === expected;
}
function csEffectValue(layer, effectName, names, value, time, fallbackIndex) {
  var property = csEffectParam(layer, effectName, names, fallbackIndex);
  var actual;
  var index;
  if (!property) {
    csFail("After Effects could not find the required parameter on effect " + effectName + ". The installed effect version may use different property names.");
  }
  if (time === undefined || time === null) {
    property.setValue(value);
    actual = property.value;
  } else {
    index = csSetKey(property, time, value);
    actual = property.keyValue(index);
    if (Math.abs(csNumber(property.keyTime(index), NaN) - time) > 0.0001) {
      csFail("After Effects did not retain the keyframe time on effect " + effectName + ". Undo the CyberSuit step.");
    }
  }
  if (!csEffectReadbackMatches(actual, value)) {
    csFail("After Effects did not retain " + names.join("/") + " on effect " + effectName + ". The value may be clamped or have a different type in this AE version. Undo the CyberSuit step.");
  }
  return true;
}
function csEffectKey(layer, effectName, names, time, value, fallbackIndex) {
  return csEffectValue(layer, effectName, names, value, time, fallbackIndex);
}
function csArray(value, fallback) {
  var result;
  var i;
  if (csIsArray(value)) {
    result = [];
    for (i = 0; i < value.length; i += 1) { result.push(csNumber(value[i], 0)); }
    return result;
  }
  return fallback ? fallback.slice(0) : [];
}
function csColor(value, fallback) {
  var result = csArray(value, fallback || [1, 1, 1, 1]);
  while (result.length < 4) { result.push(result.length === 3 ? 1 : 0); }
  return result.slice(0, 4);
}
function csVec(x, y, original) {
  var result = [x, y];
  if (csIsArray(original) && original.length > 2) { result.push(csNumber(original[2], 0)); }
  return result;
}
function csScaleVec(factor, original) {
  var result = [factor, factor];
  if (csIsArray(original) && original.length > 2) { result.push(csNumber(original[2], 100)); }
  return result;
}
function csUniqueLayerName(comp, base) {
  var name = base;
  var i;
  var exists;
  var suffix = 2;
  while (true) {
    exists = false;
    for (i = 1; i <= comp.numLayers; i += 1) {
      if (comp.layer(i).name === name) { exists = true; break; }
    }
    if (!exists) { return name; }
    name = base + " " + suffix;
    suffix += 1;
  }
}
function csSetSpan(layer, start, end, moveStart) {
  var safeStart = csNumber(start, 0);
  var safeEnd = Math.max(safeStart + 0.001, csNumber(end, safeStart + 0.001));
  var oldStart = csNumber(layer.startTime, safeStart);
  var tolerance = 0.0001;
  if (moveStart) {
    layer.startTime = safeStart;
  }
  layer.inPoint = safeStart;
  layer.outPoint = safeEnd;
  /* AE can couple trim assignments by version; never report an unverified span. */
  if (Math.abs(layer.inPoint - safeStart) > tolerance || Math.abs(layer.outPoint - safeEnd) > tolerance ||
      Math.abs(layer.startTime - (moveStart ? safeStart : oldStart)) > tolerance) {
    csFail("AE did not retain the requested span for " + layer.name + ". Undo and adjust the layer's Start/trim values manually.");
  }
}
function csAdjustment(comp, name, start, end) {
  var layer = comp.layers.addSolid([0, 0, 0], csUniqueLayerName(comp, name), comp.width, comp.height, 1);
  layer.adjustmentLayer = true;
  csSetSpan(layer, start, end, true);
  return layer;
}
function csRemoveLayer(layer) {
  try { if (layer) { layer.remove(); } } catch (error) {}
}
function csSafeFilePath(file) {
  return file && file.fsName ? file.fsName : "";
}
function csTempFolder() {
  var base;
  var folder;
  try { base = Folder.temp; } catch (error) { base = null; }
  if (!base) { base = Folder.myDocuments; }
  folder = new Folder(base.fsName + "/CyberSuit");
  if (!folder.exists) { folder.create(); }
  if (!folder.exists) { csFail("After Effects could not create a temporary folder. Enable Allow Scripts to Write Files and Access Network."); }
  return folder;
}
function csSafeFilename(value) {
  var result = csTrim(value).replace(/[^a-zA-Z0-9._-]+/g, "_");
  return result.substring(0, 70) || "comp";
}
function csNow() {
  return new Date().getTime();
}
function csValueForJSON(value) {
  var result;
  var i;
  if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean") { return value; }
  if (csIsArray(value)) {
    result = [];
    for (i = 0; i < value.length; i += 1) { result.push(csValueForJSON(value[i])); }
    return result;
  }
  return csString(value);
}
function csPropertyDescription(property) {
  var name = "Property";
  var match = "";
  try { name = property.name || name; } catch (error) {}
  try { match = property.matchName || ""; } catch (error2) {}
  return { name: csString(name), matchName: csString(match) };
}
function csMarkerProperty(owner) {
  var property = null;
  try { property = owner.markerProperty; } catch (error) {}
  if (!property) { try { property = owner.marker; } catch (error2) {} }
  if (!property) { property = csFindProperty(owner, ["ADBE Markers", "Markers", "Marker"], 1); }
  return property;
}
function csCommand(candidates) {
  var i;
  var id;
  for (i = 0; i < candidates.length; i += 1) {
    try {
      id = app.findMenuCommandId(candidates[i]);
      if (id) { return id; }
    } catch (error) {}
  }
  return 0;
}
function csFindTextDocument(property, time) {
  var documentValue;
  try { documentValue = property.valueAtTime(time, true); } catch (error) {
    try { documentValue = property.value; } catch (error2) { documentValue = null; }
  }
  return documentValue;
}
function csSetTextDocument(property, documentValue, time) {
  if (time === undefined || time === null) {
    property.setValue(documentValue);
  } else {
    property.setValueAtTime(time, documentValue);
  }
}
function csApplyDocumentStyle(documentValue, style, builtIn, comp, highlight) {
  var fontSize = csNumber(style && style.fontSize, Math.max(16, comp.height * 0.042));
  var fill = csColor(style && style.fillColor, [0.96, 0.95, 1, 1]);
  var stroke = csColor(style && style.strokeColor, [0.04, 0.02, 0.08, 1]);
  var strokeWidth = csNumber(style && style.strokeWidth, Math.max(0, fontSize * 0.055));
  if (style && style.font) {
    try { documentValue.font = style.font; } catch (error) {}
  } else {
    try { documentValue.font = "Arial"; } catch (error2) {}
  }
  if (style && style.fontStyle) {
    try { documentValue.fontStyle = style.fontStyle; } catch (error3) {}
  } else if (builtIn === "pop") {
    try { documentValue.fontStyle = "Bold"; } catch (error4) {}
  }
  documentValue.fontSize = fontSize;
  if (builtIn === "karaoke" && !style) {
    fill = highlight ? [0.13, 0.83, 0.93, 1] : [0.65, 0.55, 0.8, 1];
    stroke = [0.04, 0.02, 0.08, 1];
  }
  if (builtIn === "minimal" && !style) {
    fill = [0.96, 0.95, 1, 1];
    strokeWidth = 0;
  }
  documentValue.fillColor = fill;
  documentValue.strokeColor = stroke;
  documentValue.strokeWidth = strokeWidth;
  try { documentValue.applyFill = true; } catch (error5) {}
  try { documentValue.applyStroke = strokeWidth > 0; } catch (error6) {}
  if (style && typeof style.tracking === "number") {
    try { documentValue.tracking = style.tracking; } catch (error7) {}
  }
  if (style && typeof style.leading === "number") {
    try { documentValue.leading = style.leading; } catch (error8) {}
  }
  if (style && typeof style.justification === "number") {
    try { documentValue.justification = style.justification; } catch (error9) {}
  } else {
    try {
      if (typeof ParagraphJustification !== "undefined") {
        documentValue.justification = ParagraphJustification.LEFT_JUSTIFY;
      }
    } catch (error10) {}
  }
  return documentValue;
}

/* Context and selection readbacks. */
function csGetContext(args) {
  var comp = csComp();
  var layers = csLayers(comp, false);
  var properties = comp.selectedProperties || [];
  var layerNames = [];
  var propertyInfo = [];
  var i;
  var p;
  var info;
  for (i = 0; i < layers.length; i += 1) { layerNames.push(layers[i].name); }
  for (i = 0; i < properties.length; i += 1) {
    p = properties[i];
    info = csPropertyDescription(p);
    try { info.numKeys = p.numKeys; } catch (error) { info.numKeys = 0; }
    try { info.value = csValueForJSON(p.value); } catch (error2) { info.value = ""; }
    propertyInfo.push(info);
  }
  return {
    compName: comp.name,
    time: comp.time,
    duration: comp.duration,
    width: comp.width,
    height: comp.height,
    frameRate: comp.frameRate,
    pixelAspect: comp.pixelAspect,
    selectedLayers: layerNames,
    selectedProperties: propertyInfo,
    workAreaStart: comp.workAreaStart,
    workAreaDuration: comp.workAreaDuration
  };
}
function csGetSelectionContext(args) {
  var context = csGetContext(args);
  var comp = csComp();
  var properties = comp.selectedProperties || [];
  var i;
  var j;
  var p;
  var keys;
  context.properties = [];
  for (i = 0; i < properties.length; i += 1) {
    p = properties[i];
    var description = csPropertyDescription(p);
    try { description.numKeys = p.numKeys; } catch (error) { description.numKeys = 0; }
    try { description.value = csValueForJSON(p.value); } catch (error2) { description.value = ""; }
    description.keyTimes = [];
    try {
      for (j = 1; j <= p.numKeys; j += 1) {
        keys = p.keyTime(j);
        description.keyTimes.push(keys);
      }
    } catch (error3) {}
    context.properties.push(description);
  }
  return context;
}

/* Audio extraction specifications and comp audio rendering. */
function csWorkArea(comp) {
  var start = csNumber(comp.workAreaStart, 0);
  var duration = csNumber(comp.workAreaDuration, comp.duration);
  if (duration <= 0) { duration = comp.duration; }
  start = csClamp(start, 0, Math.max(0, comp.duration - 0.001));
  duration = csClamp(duration, 0.001, comp.duration - start);
  return { start: start, end: start + duration, duration: duration };
}
function csGetAudioExportSpec(args) {
  var comp = csComp();
  var area = csWorkArea(comp);
  var mode = args.mode === "comp" ? "comp" : "layer";
  var layers = csLayers(comp, false);
  var layer = layers.length ? layers[0] : null;
  var source;
  var file;
  var seek = 0;
  var stretch;
  var sourceLength;
  if (mode === "layer") {
    if (!layer) { csFail("Select a footage layer with audio, or choose Comp work area as the source."); }
    source = layer.source;
    if (!csIsFootage(source)) { csFail("The selected layer is not file-based footage. Choose Comp work area to render the comp mix."); }
    try { file = source.file; } catch (error) { file = null; }
    if (!file || !file.exists) { csFail("The selected footage has no accessible source file. Choose Comp work area instead."); }
    if (layer.hasAudio === false || source.hasAudio === false) { csFail("The selected footage layer has no audio stream."); }
    /* Clip the work area to the selected layer before calculating source time. */
    area.start = Math.max(area.start, csNumber(layer.inPoint, area.start));
    area.end = Math.min(area.end, csNumber(layer.outPoint, area.end));
    if (area.end <= area.start) { csFail("The selected layer does not overlap the comp work area."); }
    area.duration = area.end - area.start;
    stretch = csNumber(layer.stretch, 100);
    if (stretch <= 0) { csFail("Reverse-time layers are not supported by the WAV extractor. Pre-render the comp work area instead."); }
    if (layer.timeRemapEnabled) { csFail("Time Remapping changes source-audio timing. Choose Comp work area to render the actual mix instead."); }
    /* startTime is the comp-time origin of the source; inPoint is its trim. */
    seek = (area.start - csNumber(layer.startTime, area.start)) * 100 / stretch;
    if (seek < -0.0001) { csFail("The selected trim starts before the source file. Choose Comp work area instead."); }
    seek = Math.max(0, seek);
    if (csNumber(source.duration, 0) > 0 && seek >= source.duration) {
      csFail("The selected trim starts beyond the source file's audio duration. Choose Comp work area instead.");
    }
    sourceLength = area.duration * 100 / stretch;
    if (csNumber(source.duration, 0) > 0) {
      sourceLength = Math.min(sourceLength, source.duration - seek);
    }
    if (sourceLength <= 0) { csFail("The selected overlap has no source audio duration. Choose Comp work area instead."); }
    return {
      mode: "layer",
      filePath: csSafeFilePath(file),
      compName: comp.name,
      start: area.start,
      duration: area.duration,
      seek: Math.max(0, seek),
      sourceDuration: sourceLength,
      frameRate: comp.frameRate
    };
  }
  return { mode: "comp", compName: comp.name, start: area.start, duration: area.duration, seek: 0, frameRate: comp.frameRate };
}
function csOutputSettings(module) {
  var settings = null;
  var format = "";
  try {
    if (module && typeof module.getSettings === "function") {
      settings = typeof GetSettingsFormat !== "undefined" ? module.getSettings(GetSettingsFormat.STRING) : module.getSettings("STRING");
    }
    if ((!settings || !csString(settings.Format)) && module && typeof module.getSetting === "function") {
      format = csString(module.getSetting("Format"));
      settings = settings || {};
      settings.Format = format;
    }
  } catch (error) {
    settings = settings || null;
  }
  return settings;
}
function csOutputFormat(module) {
  var settings = csOutputSettings(module);
  return settings ? csString(settings.Format) : "";
}
function csRequireOutputFormat(module, pattern, label) {
  var format = csOutputFormat(module);
  if (!format) {
    csFail("After Effects did not expose the output format, so CyberSuit cannot verify " + label + ". Reload AE or choose a valid output template.");
  }
  if (!pattern.test(format)) {
    csFail("AE's actual output format is " + format + ", not " + label + ". CyberSuit will not queue a mislabeled file.");
  }
  return format;
}
function csRequireAudioOnlyOutput(module) {
  var settings = csOutputSettings(module);
  var audio = settings ? settings["Output Audio"] : "";
  var video = settings ? settings["Video Output"] : "";
  var audioOn;
  var videoOff;
  if ((audio === undefined || audio === null || audio === "") && module && typeof module.getSetting === "function") {
    try { audio = module.getSetting("Output Audio"); } catch (error) { audio = ""; }
  }
  if ((video === undefined || video === null || video === "") && module && typeof module.getSetting === "function") {
    try { video = module.getSetting("Video Output"); } catch (error2) { video = ""; }
  }
  audioOn = csNormalizeName(audio) === "on" || csNormalizeName(audio) === "2";
  videoOff = csNormalizeName(video) === "false" || csNormalizeName(video) === "0";
  if (!audioOn || !videoOff) {
    csFail("CyberSuit could not verify Audio Output On and Video Output Off (read: Audio=" + csString(audio) + ", Video=" + csString(video) + "). Choose an audio-only WAV/AIFF template with Audio Output On and Video Output Off; Auto is not accepted because it can produce silence.");
  }
  return { audio: csString(audio), video: csString(video) };
}
function csRequireRenderStatusEnum() {
  if (typeof RQItemStatus === "undefined" || !RQItemStatus) {
    csFail("After Effects did not expose RQItemStatus. CyberSuit cannot verify queued/completed state, so it will not start or hand off this render. Queue and monitor it manually in AE.");
  }
  return RQItemStatus;
}
function csEnsureSoloQueuedItem(queue, targetIndex) {
  var i;
  var other;
  for (i = 1; i <= queue.numItems; i += 1) {
    if (i === targetIndex) { continue; }
    other = queue.item(i);
    if (other && other.render === true) {
      csFail("Other render-queue items are armed. CyberSuit will not render or hand off your unrelated jobs. Uncheck Render on those items and retry.");
    }
  }
}
function csRenderCompAudio(args) {
  var comp = csComp();
  var start = csClamp(csNumber(args.start, 0), 0, Math.max(0, comp.duration - 0.001));
  var duration = csClamp(csNumber(args.duration, comp.duration - start), 0.001, comp.duration - start);
  var folder = csTempFolder();
  var output = null;
  var queue = app.project.renderQueue;
  var item;
  var targetIndex;
  var module;
  var templates;
  var selectedTemplate = "";
  var format = "";
  var candidateFormat = "";
  var succeeded = false;
  var audioReadback;
  var i;
  csRequireRenderStatusEnum();
  if (queue.rendering) { csFail("AE's render queue is busy. Finish or stop the current render before extracting comp audio."); }
  item = queue.items.add(comp);
  targetIndex = queue.numItems;
  try {
    item.timeSpanStart = start;
    item.timeSpanDuration = duration;
    module = item.outputModule(1);
    templates = module.templates || [];
    /* Read the actual format after each private-item template application. */
    for (i = 0; i < templates.length; i += 1) {
      try {
        module.applyTemplate(templates[i]);
        module = item.outputModule(1);
        candidateFormat = csOutputFormat(module);
      } catch (errorTemplate) {
        candidateFormat = "";
      }
      if (/wav|aiff/i.test(candidateFormat)) {
        selectedTemplate = templates[i];
        format = candidateFormat;
        break;
      }
    }
    if (!selectedTemplate) {
      csFail("No output template reads back as WAV/AIFF audio. Create an audio-only WAV or AIFF template in AE, then retry.");
    }
    module = item.outputModule(1);
    format = csRequireOutputFormat(module, /wav|aiff/i, "WAV or AIFF audio");
    output = new File(folder.fsName + "/cs-comp-" + csNow() + "-" + Math.floor(Math.random() * 100000) + (/aiff/i.test(format) ? ".aiff" : ".wav"));
    if (output.exists) { csFail("A temporary audio filename collided. Please try again."); }
    module.file = output;
    module = item.outputModule(1);
    csRequireOutputFormat(module, /wav|aiff/i, "WAV or AIFF audio");
    audioReadback = csRequireAudioOnlyOutput(module);
    try { module.postRenderAction = PostRenderAction.NONE; } catch (error) {}
    item.render = true;
    if (item.status !== RQItemStatus.QUEUED) {
      csFail("AE did not mark the temporary audio render as queued (status " + item.status + "). Check the output path and comp work area.");
    }
    csEnsureSoloQueuedItem(queue, targetIndex);
    queue.render();
    if (item.status !== RQItemStatus.DONE) {
      csFail("AE did not complete the temporary audio render (status " + item.status + ").");
    }
    if (!output.exists || output.length === 0) {
      csFail("AE finished without an audio file. Check the comp's audio switches and available disk space.");
    }
    succeeded = true;
    return { filePath: output.fsName, start: start, duration: duration, template: selectedTemplate, format: format, audioOutput: audioReadback.audio, videoOutput: audioReadback.video };
  } catch (errorRender) {
    if (queue.rendering) {
      throw new Error(csError(errorRender) + " AE's render queue is still busy; stop it and remove the temporary CyberSuit render item/file manually.");
    }
    throw errorRender;
  } finally {
    if (!queue.rendering) {
      /* This is a private temporary item; successful and failed setups both remove it. */
      try { item.remove(); } catch (error2) {}
      if (!succeeded && output && output.exists) {
        try { output.remove(); } catch (error3) {}
      }
    }
  }
}

/* Text style readback and word-timed caption construction. */
function csGetTextLayerStyle(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var i;
  var layer = null;
  var property;
  var documentValue;
  var position;
  var anchor;
  for (i = 0; i < layers.length; i += 1) {
    if (csIsTextLayer(layers[i])) { layer = layers[i]; break; }
  }
  if (!layer) { csFail("Select a text layer to save its style."); }
  property = csTextProperty(layer);
  documentValue = csFindTextDocument(property, comp.time);
  position = csPosition(layer);
  anchor = csAnchor(layer);
  var style = {
    font: csString(documentValue.font),
    fontStyle: csString(documentValue.fontStyle),
    fontSize: csNumber(documentValue.fontSize, 48),
    fillColor: csColor(documentValue.fillColor, [1, 1, 1, 1]),
    strokeColor: csColor(documentValue.strokeColor, [0, 0, 0, 1]),
    strokeWidth: csNumber(documentValue.strokeWidth, 0),
    tracking: csNumber(documentValue.tracking, 0),
    leading: csNumber(documentValue.leading, 0),
    position: csArray(position ? position.valueAtTime(comp.time, true) : [comp.width / 2, comp.height / 2], [comp.width / 2, comp.height / 2]),
    anchorPoint: csArray(anchor ? anchor.valueAtTime(comp.time, true) : [0, 0], [0, 0]),
    compWidth: comp.width,
    compHeight: comp.height,
    layerName: layer.name
  };
  try { style.justification = documentValue.justification; } catch (error) { style.justification = null; }
  if (typeof style.justification !== "number") { style.justification = null; }
  return style;
}
function csCaptionWords(rawWords, comp) {
  var words = [];
  var i;
  var word;
  var start;
  var end;
  if (!csIsArray(rawWords)) { csFail("Caption data must be an array of word timestamps."); }
  for (i = 0; i < rawWords.length; i += 1) {
    word = rawWords[i] || {};
    start = csClamp(csNumber(word.start, 0), 0, Math.max(0, comp.duration - 0.001));
    end = csClamp(csNumber(word.end, start + 0.2), start + 0.001, comp.duration);
    words.push({
      word: csTrim(word.word || word.text || "…") || "…",
      start: start,
      end: end,
      highlight: csBool(word.highlight),
      confidence: csNumber(word.confidence, 1)
    });
  }
  if (!words.length) { csFail("There are no words to turn into captions."); }
  words.sort(function (a, b) { return a.start - b.start; });
  return words;
}
function csCaptionCues(words) {
  var cues = [];
  var current = [];
  var i;
  var word;
  var start;
  for (i = 0; i < words.length; i += 1) {
    word = words[i];
    start = current.length ? current[0].start : word.start;
    if (current.length && (current.length >= 5 || word.start - start > 3.2 || word.start - current[current.length - 1].end > 0.85)) {
      cues.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length) { cues.push(current); }
  return cues;
}
function csCaptionRect(layer, word, fontSize, time) {
  var rect;
  try { rect = layer.sourceRectAtTime(csNumber(time, 0), true); } catch (error) { rect = null; }
  if (!rect || !rect.width) {
    rect = { left: 0, top: -fontSize, width: Math.max(8, word.word.length * fontSize * 0.54), height: fontSize * 1.2 };
  }
  return rect;
}
function csCreateCaptions(args) {
  var comp = csComp();
  var words = csCaptionWords(args.words, comp);
  var cues = csCaptionCues(words);
  var builtIn = args.style || "pop";
  var custom = args.customStyle || null;
  var animation = custom && custom.animation ? custom.animation : builtIn;
  var fps = csNumber(comp.frameRate, 30);
  var frame = 1 / fps;
  var created = [];
  var i;
  var j;
  var cue;
  var cueStart;
  var cueEnd;
  var entries;
  var layer;
  var textProperty;
  var documentValue;
  var fontSize;
  var rect;
  var totalWidth;
  var cursor;
  var baseX;
  var baseY;
  var position;
  var anchor;
  var opacity;
  var scale;
  var originalPosition;
  var originalScale;
  var word;
  var entry;
  var baseDocument;
  var highlightDocument;
  var baseFill;
  var spacing;
  var x;
  var y;
  var startKey;
  var endKey;
  if (builtIn !== "pop" && builtIn !== "karaoke" && builtIn !== "minimal" && !custom) {
    builtIn = "pop";
    animation = "pop";
  }
  baseX = comp.width / 2;
  baseY = comp.height * 0.82;
  if (custom && csIsArray(custom.position) && custom.position.length >= 2) {
    baseX = custom.position[0] * comp.width / csNumber(custom.compWidth, comp.width);
    baseY = custom.position[1] * comp.height / csNumber(custom.compHeight, comp.height);
  }
  for (i = 0; i < cues.length; i += 1) {
    cue = cues[i];
    cueStart = Math.max(0, cue[0].start - (animation === "pop" ? frame * 2 : 0));
    cueEnd = Math.min(comp.duration, cue[cue.length - 1].end + (animation === "minimal" ? frame * 5 : frame * 8));
    if (cueEnd <= cueStart) { cueEnd = Math.min(comp.duration, cueStart + frame * 2); }
    entries = [];
    totalWidth = 0;
    spacing = Math.max(3, comp.height * 0.008);
    for (j = 0; j < cue.length; j += 1) {
      word = cue[j];
      layer = comp.layers.addText();
      layer.name = csUniqueLayerName(comp, "CS Caption " + (created.length + 1));
      textProperty = csTextProperty(layer);
      if (!textProperty) { csRemoveLayer(layer); csFail("AE could not create a text layer for captions."); }
      documentValue = csFindTextDocument(textProperty, 0);
      fontSize = csNumber(custom && custom.fontSize, Math.max(16, comp.height * (animation === "minimal" ? 0.034 : 0.042)));
      documentValue.text = word.word;
      csApplyDocumentStyle(documentValue, custom, animation, comp, word.highlight);
      csSetTextDocument(textProperty, documentValue, null);
      rect = csCaptionRect(layer, word, fontSize, comp.time);
      entry = { layer: layer, word: word, rect: rect, textProperty: textProperty, fontSize: fontSize };
      entries.push(entry);
      totalWidth += rect.width;
      created.push(layer);
    }
    totalWidth += spacing * Math.max(0, entries.length - 1);
    cursor = baseX - totalWidth / 2;
    for (j = 0; j < entries.length; j += 1) {
      entry = entries[j];
      layer = entry.layer;
      word = entry.word;
      rect = entry.rect;
      textProperty = entry.textProperty;
      position = csPosition(layer);
      anchor = csAnchor(layer);
      opacity = csOpacity(layer);
      scale = csScale(layer);
      originalPosition = position ? position.value : [0, 0];
      originalScale = scale ? scale.value : [100, 100];
      x = cursor - rect.left;
      y = baseY - rect.top;
      if (anchor) { anchor.setValue(csVec(0, 0, anchor.value)); }
      if (position) { position.setValue(csVec(x, y, originalPosition)); }
      csSetSpan(layer, cueStart, cueEnd, true);
      cursor += rect.width + spacing;
      if (animation === "pop") {
        startKey = Math.max(cueStart, word.start - frame * 2);
        csSetKey(opacity, cueStart, 0);
        csSetKey(opacity, startKey, 0);
        csSetKey(opacity, word.start, 100);
        csSetKey(opacity, Math.max(word.start, cueEnd - frame), 100);
        csSetKey(opacity, cueEnd, 0);
        csSetKey(scale, startKey, csScaleVec(55, originalScale));
        csSetKey(scale, word.start, csScaleVec(118, originalScale));
        csSetKey(scale, Math.min(cueEnd, word.start + frame * 3), csScaleVec(100, originalScale));
      } else if (animation === "karaoke") {
        csSetKey(opacity, cueStart, 100);
        csSetKey(opacity, cueEnd, 100);
        baseDocument = csFindTextDocument(textProperty, cueStart);
        baseFill = custom ? csColor(custom.fillColor, [0.65, 0.55, 0.8, 1]) : [0.65, 0.55, 0.8, 1];
        baseDocument.fillColor = baseFill;
        csSetTextDocument(textProperty, baseDocument, cueStart);
        highlightDocument = csFindTextDocument(textProperty, cueStart);
        highlightDocument.fillColor = word.highlight ?
          (custom ? csColor(custom.highlightColor, [0.75, 0.52, 0.99, 1]) : [0.75, 0.52, 0.99, 1]) :
          [0.13, 0.83, 0.93, 1];
        csSetTextDocument(textProperty, highlightDocument, Math.max(cueStart, word.start));
        /* Karaoke highlights only the active word, then restores the cue color. */
        baseDocument = csFindTextDocument(textProperty, cueStart);
        baseDocument.fillColor = baseFill;
        csSetTextDocument(textProperty, baseDocument, Math.min(cueEnd, Math.max(word.start + frame, word.end)));
      } else {
        csSetKey(opacity, cueStart, 0);
        csSetKey(opacity, Math.min(cueEnd, cueStart + frame * 2), 100);
        csSetKey(opacity, Math.max(cueStart, cueEnd - frame * 2), 100);
        csSetKey(opacity, cueEnd, 0);
      }
      layer.selected = false;
    }
  }
  for (i = 0; i < created.length; i += 1) { created[i].selected = true; }
  return { layers: created.length, cues: cues.length, words: words.length, style: custom ? "saved" : builtIn };
}

/* Native adjustment-layer transitions. */
function csTransitionSpan(comp, args) {
  var duration = csClamp(csNumber(args.duration, 0.6), 0.1, 5);
  var center = csClamp(csNumber(args.time, comp.time), 0, comp.duration);
  var start = Math.max(0, center - duration / 2);
  var end = Math.min(comp.duration, center + duration / 2);
  if (end - start < 0.1) {
    if (start <= 0) { end = Math.min(comp.duration, start + duration); }
    else { start = Math.max(0, end - duration); }
  }
  return { start: start, center: center, end: end, duration: end - start };
}
function csTransitionTransform(layer) {
  var effect = csRequireEffect(layer, ["ADBE Geometry2"], "CS Transform");
  /* Fail before animation if this version lacks independently writable dimensions. */
  if (!csEffectParam(layer, "CS Transform", ["ADBE Geometry2-0002", "Position"], 2) ||
      !csEffectParam(layer, "CS Transform", ["ADBE Geometry2-0003", "Scale Height"], 3) ||
      !csEffectParam(layer, "CS Transform", ["ADBE Geometry2-0004", "Scale Width"], 4) ||
      !csEffectParam(layer, "CS Transform", ["ADBE Geometry2-0007", "Rotation"], 7)) {
    csFail("The installed Transform effect does not expose the required Position, Scale Width/Height, and Rotation controls with verified names. No transition animation was written.");
  }
  return effect;
}
function csTransitionBlur(layer) {
  return csRequireEffect(layer, ["ADBE Gaussian Blur 2"], "CS Blur");
}
function csTransitionExposure(layer) {
  return csRequireEffect(layer, ["ADBE Exposure2"], "CS Exposure");
}
function csTransitionTurbulence(layer) {
  return csRequireEffect(layer, ["ADBE Turbulent Displace"], "CS Turbulence");
}
function csTransitionOptics(layer) {
  return csRequireEffect(layer, ["ADBE Optics Compensation"], "CS Optics");
}
function csTransitionTile(layer, comp) {
  csRequireEffect(layer, ["ADBE Tile"], "CS Motion Tile");
  /* Output dimensions are percentages of the input, not pixel dimensions. */
  csEffectValue(layer, "CS Motion Tile", ["ADBE Tile-0004", "Output Width"], 100, null, 4);
  csEffectValue(layer, "CS Motion Tile", ["ADBE Tile-0005", "Output Height"], 100, null, 5);
  csEffectValue(layer, "CS Motion Tile", ["ADBE Tile-0006", "Mirror Edges"], true, null, 6);
}
function csFlash(layer, span, strength) {
  csTransitionExposure(layer);
  csEffectKey(layer, "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure", "Exposure"], span.start, 0, 3);
  csEffectKey(layer, "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure", "Exposure"], span.center, strength, 3);
  csEffectKey(layer, "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure", "Exposure"], span.end, 0, 3);
}
function csBlurPulse(layer, span, amount) {
  csTransitionBlur(layer);
  csEffectKey(layer, "CS Blur", ["ADBE Gaussian Blur 2-0001", "Blurriness"], span.start, [0, 0], 1);
  csEffectKey(layer, "CS Blur", ["ADBE Gaussian Blur 2-0001", "Blurriness"], span.center, [amount, amount], 1);
  csEffectKey(layer, "CS Blur", ["ADBE Gaussian Blur 2-0001", "Blurriness"], span.end, [0, 0], 1);
}
function csTransformKey(layer, names, time, value, fallback) {
  var widthNames = ["ADBE Geometry2-0004", "Scale Width"];
  var heightNames = ["ADBE Geometry2-0003", "Scale Height"];
  /* Scale Height and Scale Width are separate scalar Transform effect controls. */
  if (fallback === 3 || fallback === 103) {
    csEffectKey(layer, "CS Transform", heightNames, time, csNumber(csIsArray(value) ? value[1] : value, 100), 3);
    csEffectKey(layer, "CS Transform", widthNames, time, csNumber(csIsArray(value) ? value[0] : value, 100), 4);
    return true;
  }
  return csEffectKey(layer, "CS Transform", names, time, value, fallback);
}
function csPremiumGlow(layer, enabled) {
  var candidates;
  var i;
  var effect;
  if (!enabled) { return ""; }
  candidates = [
    ["S_Glow", "CS Sapphire Glow"],
    ["S_SapphireGlow", "CS Sapphire Glow"],
    ["BCC Glow", "CS BCC Glow"],
    ["BCC+Glow", "CS BCC Glow"],
    ["PEDG2", "CS Deep Glow 2"],
    ["ADBE Glo2", "CS Native Glow"]
  ];
  for (i = 0; i < candidates.length; i += 1) {
    effect = csAddEffect(layer, [candidates[i][0]], candidates[i][1]);
    if (effect) { return candidates[i][1]; }
  }
  return "";
}
function csCreateTransition(args) {
  var comp = csComp();
  var span = csTransitionSpan(comp, args);
  var recipe = args.recipe || "shake";
  var layer = null;
  var extra = null;
  var premium = "";
  var i;
  var p;
  var time;
  var amplitude;
  var x;
  var y;
  var textProperty;
  var documentValue;
  var rect;
  var position;
  var anchor;
  var opacity;
  var scale;
  var originalScale;
  try {
    layer = csAdjustment(comp, "CS " + recipe + " Transition", span.start, span.end);
    if (recipe === "shake") {
      csTransitionTransform(layer);
      csBlurPulse(layer, span, Math.max(12, comp.width * 0.018));
      csFlash(layer, span, 2.8);
      for (i = 0; i <= 8; i += 1) {
        p = i / 8;
        time = span.start + (span.end - span.start) * p;
        amplitude = Math.sin(p * Math.PI) * comp.width * 0.025;
        x = (i % 2 ? 1 : -1) * amplitude;
        y = (i % 3 ? -0.45 : 0.65) * amplitude;
        csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], time, [x, y], 2);
        csTransformKey(layer, ["ADBE Geometry2-0007", "Rotation"], time, (i % 2 ? 1 : -1) * amplitude * 0.08, 7);
      }
    } else if (recipe === "zoom") {
      csTransitionTransform(layer);
      csFlash(layer, span, 1.8);
      csTransformKey(layer, null, span.start, [100, 100], 3);
      csTransformKey(layer, null, Math.max(span.start, span.center - span.duration * 0.18), [100, 100], 3);
      csTransformKey(layer, null, span.center, [235, 235], 3);
      csTransformKey(layer, null, span.end, [100, 100], 3);
      csBlurPulse(layer, span, Math.max(5, comp.width * 0.006));
    } else if (recipe === "parallel") {
      csTransitionTile(layer, comp);
      csTransitionTransform(layer);
      csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], span.start, [-comp.width * 0.65, 0], 2);
      csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], span.center, [0, 0], 2);
      csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], span.end, [comp.width * 0.65, 0], 2);
      csBlurPulse(layer, span, Math.max(2, comp.width * 0.002));
    } else if (recipe === "warp") {
      csTransitionOptics(layer);
      csTransitionTurbulence(layer);
      csFlash(layer, span, 2.2);
      csEffectKey(layer, "CS Optics", ["Field Of View (FOV)", "Field of View", "ADBE Optics Compensation-0001"], span.start, 0, 1);
      csEffectKey(layer, "CS Optics", ["Field Of View (FOV)", "Field of View", "ADBE Optics Compensation-0001"], span.center, 85, 1);
      csEffectKey(layer, "CS Optics", ["Field Of View (FOV)", "Field of View", "ADBE Optics Compensation-0001"], span.end, 0, 1);
      csEffectKey(layer, "CS Turbulence", ["Amount", "ADBE Turbulent Displace-0002"], span.start, 0, 2);
      csEffectKey(layer, "CS Turbulence", ["Amount", "ADBE Turbulent Displace-0002"], span.center, Math.max(80, comp.width * 0.12), 2);
      csEffectKey(layer, "CS Turbulence", ["Amount", "ADBE Turbulent Displace-0002"], span.end, 0, 2);
      csEffectKey(layer, "CS Turbulence", ["Evolution", "ADBE Turbulent Displace-0006"], span.start, 0, 6);
      csEffectKey(layer, "CS Turbulence", ["Evolution", "ADBE Turbulent Displace-0006"], span.end, 2, 6);
      csBlurPulse(layer, span, Math.max(4, comp.width * 0.004));
    } else if (recipe === "hyperlapse") {
      csTransitionTile(layer, comp);
      csTransitionTransform(layer);
      csTransitionExposure(layer);
      for (i = 0; i <= 12; i += 1) {
        p = i / 12;
        time = span.start + span.duration * p;
        amplitude = Math.sin(p * Math.PI);
        x = Math.sin(i * 12.9898) * comp.width * 0.018 * amplitude;
        y = Math.cos(i * 7.233) * comp.height * 0.018 * amplitude;
        csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], time, [x, y], 2);
        csTransformKey(layer, null, time, [100 + amplitude * 32, 100 + amplitude * 32], 3);
        csEffectKey(layer, "CS Exposure", ["ADBE Exposure2-0003", "Master Exposure", "Exposure"], time, i % 2 ? 0.7 * amplitude : -0.25 * amplitude, 3);
      }
      csBlurPulse(layer, span, Math.max(3, comp.width * 0.003));
    } else if (recipe === "glitch") {
      csTransitionTransform(layer);
      csTransitionTurbulence(layer);
      csFlash(layer, span, 3.5);
      for (i = 0; i <= 10; i += 1) {
        p = i / 10;
        time = span.start + span.duration * p;
        amplitude = Math.sin(p * Math.PI);
        x = Math.sin(i * 91.17) * comp.width * 0.07 * amplitude;
        y = Math.cos(i * 47.77) * comp.height * 0.025 * amplitude;
        csTransformKey(layer, ["ADBE Geometry2-0002", "Position"], time, [x, y], 2);
        csTransformKey(layer, ["ADBE Geometry2-0007", "Rotation"], time, Math.sin(i * 4.3) * 4 * amplitude, 7);
        csTransformKey(layer, null, time, [100 + (i % 2 ? 9 : -5) * amplitude, 100 + (i % 3 ? -3 : 7) * amplitude], 3);
        csEffectKey(layer, "CS Turbulence", ["Amount", "ADBE Turbulent Displace-0002"], time, (i % 2 ? 1 : 0.2) * 160 * amplitude, 2);
      }
      csBlurPulse(layer, span, Math.max(3, comp.width * 0.004));
    } else if (recipe === "watermark") {
      csFlash(layer, span, 3.2);
      csBlurPulse(layer, span, Math.max(8, comp.width * 0.008));
      extra = comp.layers.addText();
      extra.name = csUniqueLayerName(comp, "CS Watermark");
      textProperty = csTextProperty(extra);
      documentValue = csFindTextDocument(textProperty, 0);
      documentValue.text = "CYBER";
      csApplyDocumentStyle(documentValue, null, "minimal", comp, false);
      documentValue.fontSize = Math.max(28, comp.height * 0.12);
      documentValue.fillColor = [0.96, 0.95, 1, 1];
      documentValue.strokeColor = [0.55, 0.36, 0.96, 1];
      documentValue.strokeWidth = Math.max(1, comp.height * 0.002);
      csSetTextDocument(textProperty, documentValue, null);
      rect = csCaptionRect(extra, { word: "CYBER" }, documentValue.fontSize, comp.time);
      position = csPosition(extra);
      anchor = csAnchor(extra);
      opacity = csOpacity(extra);
      scale = csScale(extra);
      originalScale = scale ? scale.value : [100, 100];
      if (anchor) { anchor.setValue(csVec(0, 0, anchor.value)); }
      if (position) { position.setValue(csVec(comp.width / 2 - rect.left - rect.width / 2, comp.height / 2 - rect.top - rect.height / 2, position.value)); }
      csSetSpan(extra, span.start, span.end, true);
      csSetKey(opacity, span.start, 0);
      csSetKey(opacity, span.center, 100);
      csSetKey(opacity, span.end, 0);
      csSetKey(scale, span.start, csScaleVec(72, originalScale));
      csSetKey(scale, span.center, csScaleVec(112, originalScale));
      csSetKey(scale, span.end, csScaleVec(100, originalScale));
    } else {
      csFail("Unknown transition recipe: " + recipe);
    }
    premium = csPremiumGlow(layer, csBool(args.premium));
    if (extra && premium) { csPremiumGlow(extra, true); }
    layer.selected = true;
    if (extra) { extra.selected = true; }
    return { transition: recipe, layer: layer.name, extraLayer: extra ? extra.name : "", start: span.start, end: span.end, premium: premium };
  } catch (error) {
    csRemoveLayer(extra);
    csRemoveLayer(layer);
    throw error;
  }
}

/* Native Tracker preparation with an additive, animation-preserving Null link. */
function csTrackExpression(nullName, base, mode) {
  var reference = "thisComp.layer(" + CSJSON.stringify(nullName) + ").transform.position";
  var terms = [];
  var i;
  var useNull;
  for (i = 0; i < base.length; i += 1) {
    useNull = mode === "both" || (mode === "x" && i === 0) || (mode === "y" && i === 1);
    if (useNull) {
      terms.push("csV[" + i + "]+csP[" + i + "]-csB[" + i + "]");
    } else {
      terms.push("csV[" + i + "]");
    }
  }
  return "var csV=value; var csP=" + reference + "; var csB=" + CSJSON.stringify(base) + "; [" + terms.join(",") + "];\n// CyberSuit track";
}
function csPrepareAutoTrack(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var source = layers[0];
  var mode = args.mode === "x" || args.mode === "y" ? args.mode : "both";
  var position = csPosition(source);
  var nullLayer;
  var nullPosition;
  var base;
  var expression;
  var command;
  var oldExpression;
  var oldEnabled;
  if (!position) { csFail("The selected layer has no Position property."); }
  if (position.dimensionsSeparated) { csFail("Combine the separated Position dimensions before using Auto Track, then try again."); }
  try {
    if (csTrim(position.expression) && position.expression.indexOf("CyberSuit track") < 0) {
      csFail("The selected Position already has a custom expression. CyberSuit will not overwrite it.");
    }
  } catch (error) {
    if (csError(error).indexOf("custom expression") >= 0) { throw error; }
  }
  base = csArray(position.valueAtTime(comp.time, true), [comp.width / 2, comp.height / 2]);
  if (base.length < 2) { csFail("Auto Track needs a two- or three-dimensional Position property."); }
  oldExpression = position.expression;
  oldEnabled = position.expressionEnabled;
  try { nullLayer = comp.layers.addNull(); } catch (error) {
    csFail("After Effects could not create the Tracker Null: " + csError(error));
  }
  try {
  nullLayer.name = csUniqueLayerName(comp, "CS Track " + source.name + " " + mode.toUpperCase());
  nullPosition = csPosition(nullLayer);
  if (nullPosition) { nullPosition.setValue(base); }
  csSetSpan(nullLayer, source.inPoint, source.outPoint, true);
  expression = csTrackExpression(nullLayer.name, base, mode);
  position.expression = expression;
  position.expressionEnabled = true;
  try {
    if (position.expressionError) { csFail("AE rejected the tracking expression: " + position.expressionError); }
  } catch (error2) {
    if (csError(error2).indexOf("rejected") >= 0) { throw error2; }
  }
  csDeselect(comp);
  source.selected = true;
  command = csCommand(["Track Motion", "Track Motion...", "Tracker"]);
  if (command) {
    try { app.executeCommand(command); } catch (error3) { command = 0; }
  }
  return {
    nullName: nullLayer.name,
    mode: mode,
    trackerLaunched: !!command,
    message: command ? "Tracker opened. Track the source, set Edit Target to " + nullLayer.name + ", then Apply." : "Null and link created. Open Window > Tracker manually, then set Edit Target to " + nullLayer.name + " and Apply."
  };
  } catch (error4) {
    try {
      position.expression = oldExpression;
      position.expressionEnabled = oldEnabled;
    } catch (restoreError) {}
    csRemoveLayer(nullLayer);
    throw error4;
  }
}

/* Local audio import and FFX application. */
function csImportAudioAtPlayhead(args) {
  /* SFX and generated/local audio share the same validation, readback and rollback. */
  return csImportMediaAtPlayhead(args);
}
function csImportMediaAtPlayhead(args) {
  var comp = csComp();
  var file = new File(csString(args.filePath));
  var extension = /\.([a-z0-9]+)$/i.exec(file.name);
  var allowed = /^(?:wav|mp3|m4a|aac|aiff?|png|jpe?g|webp|gif|mp4|mov|webm)$/i;
  var options;
  var item = null;
  var layer = null;
  var at = comp.time;
  var duration;
  var expectedName;
  var itemsBefore = csNumber(app.project.numItems, 0);
  var itemIsNew = false;
  var cleanupMessage = "";
  var wrapped;
  if (!file.exists || file.length === 0) { csFail("The generated media file is missing or empty. Generate it again."); }
  if (!extension || !allowed.test(extension[1])) { csFail("Choose a supported WAV, MP3, M4A, AAC, AIFF, PNG, JPEG, WEBP, GIF, MP4, MOV, or WEBM file."); }
  try {
    options = new ImportOptions(file);
    item = app.project.importFile(options);
    if (!item) { csFail("After Effects could not import this media file."); }
    /* Import can reuse an existing footage item. Only remove an item AE added. */
    itemIsNew = csNumber(app.project.numItems, itemsBefore) > itemsBefore;
    expectedName = csUniqueLayerName(comp, args.name || item.name || file.name);
    layer = comp.layers.add(item);
    layer.name = expectedName;
    duration = csNumber(item.duration, 0);
    if (duration <= 0) { duration = Math.min(5, Math.max(1 / csNumber(comp.frameRate, 30), comp.duration - at)); }
    csSetSpan(layer, at, at + duration, true);
    layer.selected = true;
    if (layer.name !== expectedName || Math.abs(layer.inPoint - at) > 0.0001 || Math.abs(layer.outPoint - (at + duration)) > 0.0001) {
      csFail("AE did not retain the imported layer's name or playhead span. Undo and inspect the partial import before retrying.");
    }
    return { layer: layer.name, item: item.name, filePath: file.fsName, time: at, duration: duration, keepTempFile: true, newProjectItem: itemIsNew };
  } catch (error) {
    if (layer) {
      try { layer.remove(); } catch (layerCleanupError) { cleanupMessage += " layer"; }
    }
    if (item && itemIsNew) {
      try { item.remove(); } catch (itemCleanupError) { cleanupMessage += " project item"; }
    }
    if (cleanupMessage) {
      wrapped = new Error(csError(error) + " Automatic rollback also failed for the" + cleanupMessage + ". Undo and inspect AE manually; keep the source file until it is confirmed unused.");
      throw wrapped;
    }
    throw error;
  }
}
function csApplyPreset(args) {
  var comp = csComp();
  var file = new File(csString(args.filePath));
  var target = args.target === "adjustment" ? "adjustment" : "selected";
  var layers = csLayers(comp, target === "selected");
  var created = null;
  var count = 0;
  var i;
  if (!file.exists) { csFail("The preset file no longer exists: " + file.fsName); }
  if (!/\.ffx$/i.test(file.name)) { csFail("Choose a valid After Effects .ffx preset."); }
  if (target === "adjustment") {
    created = csAdjustment(comp, "CS Preset Adjustment", 0, comp.duration);
    layers = [created];
  }
  try {
    /* Layer.applyPreset acts on the comp selection, not just the receiver. */
    csDeselect(comp);
    for (i = 0; i < layers.length; i += 1) {
      layers[i].selected = true;
      count += 1;
    }
    if (count) { layers[0].applyPreset(file); }
  } catch (error) {
    if (created) { csRemoveLayer(created); }
    throw error;
  }
  return { applied: count, target: target, preset: file.name, layer: created ? created.name : "" };
}

/* Arrange tools. */
function csMoveLayer(layer, newIn) {
  var oldIn = csNumber(layer.inPoint, 0);
  var oldOut = csNumber(layer.outPoint, oldIn + 1);
  var oldStart = csNumber(layer.startTime, oldIn);
  var oldSourceOffset = oldIn - oldStart;
  var delta = newIn - oldIn;
  var duration = oldOut - oldIn;
  var expectedStart = oldStart + delta;
  var tolerance = 0.0001;
  layer.startTime = expectedStart;
  /* Absolute trim values make this work whether AE shifts trims with startTime. */
  layer.inPoint = newIn;
  layer.outPoint = newIn + duration;
  if (Math.abs(layer.inPoint - newIn) > tolerance ||
      Math.abs(layer.outPoint - (newIn + duration)) > tolerance ||
      Math.abs(layer.startTime - expectedStart) > tolerance ||
      Math.abs((layer.inPoint - layer.startTime) - oldSourceOffset) > tolerance) {
    csFail("AE did not preserve the source offset while moving " + layer.name + ". Undo and adjust Start/trim manually.");
  }
}
function csMoveToPlayhead(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var moved = 0;
  var skipped = 0;
  var i;
  for (i = 0; i < layers.length; i += 1) {
    if (csHasTimingRisk(csLayerTimingInfo(layers[i]))) { skipped += 1; continue; }
    csMoveLayer(layers[i], comp.time);
    moved += 1;
  }
  if (!moved) { csFail("Move currently protects every layer with keyframes, markers, expressions, or unreadable timing. No static layers were available to move."); }
  return { moved: moved, skipped: skipped, time: comp.time, staticOnly: true };
}
function csStaircaseLayers(args) {
  var comp = csComp();
  var selected = csLayers(comp, true);
  var layers = [];
  var skipped = 0;
  var offset = csNumber(args.frameOffset, 1) / csNumber(comp.frameRate, 30);
  var startAtPlayhead = args.startAtPlayhead !== false;
  var i;
  var cursor;
  var start;
  if (offset <= 0) { csFail("Staircase frame offset must be greater than zero."); }
  for (i = 0; i < selected.length; i += 1) {
    if (csHasTimingRisk(csLayerTimingInfo(selected[i]))) { skipped += 1; continue; }
    layers.push(selected[i]);
  }
  if (!layers.length) { csFail("Staircase currently protects animated/expression-driven layers. Select at least one static layer."); }
  layers.sort(function (a, b) { return a.inPoint - b.inPoint; });
  cursor = startAtPlayhead ? comp.time : layers[0].inPoint;
  start = cursor;
  for (i = 0; i < layers.length; i += 1) {
    csMoveLayer(layers[i], cursor);
    cursor += offset;
  }
  return { stacked: layers.length, skipped: skipped, frameOffset: csNumber(args.frameOffset, 1), start: start, staticOnly: true };
}
function csPrecomposeEach(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var records = [];
  var names = [];
  var i;
  var precomp;
  var current;
  var record;
  for (i = 0; i < layers.length; i += 1) {
    records.push({ index: layers[i].index, name: layers[i].name });
  }
  /* Reacquire every target; never retain layer references across precompose calls. */
  records.sort(function (a, b) { return b.index - a.index; });
  for (i = 0; i < records.length; i += 1) {
    record = records[i];
    current = comp.layer(record.index);
    if (!current || current.name !== record.name) {
      csFail("Layer order changed before Pre-compose could verify " + record.name + ". Undo the CyberSuit step and retry.");
    }
    precomp = comp.layers.precompose([record.index], record.name, true);
    if (!csIsComp(precomp)) { csFail("AE did not return a CompItem for " + record.name + "."); }
    current = comp.layer(record.index);
    if (!current || current.source !== precomp) {
      csFail("AE did not place the verified pre-comp at the expected layer index for " + record.name + ". Undo and retry.");
    }
    names.push(precomp.name);
  }
  return { precomposed: names.length, comps: names, verified: true };
}
function csGroupPropertyCount(layer, names) {
  var group = null;
  var candidate;
  var child;
  var count;
  var i;
  var j;
  var matched;
  /* Safety preflights must not confuse an unreadable/missing group with empty. */
  for (i = 0; i < names.length && !group; i += 1) {
    try { candidate = layer.property(names[i]); } catch (error) { candidate = null; }
    if (candidate) { group = candidate; }
  }
  if (!group) {
    try { count = csNumber(layer.numProperties, NaN); } catch (error2) { csFail("After Effects could not enumerate layer properties for Simple Un-precompose. No changes were made."); }
    if (!isFinite(count) || count < 0 || Math.floor(count) !== count) { csFail("After Effects returned an invalid layer property count. No changes were made."); }
    for (i = 1; i <= count && !group; i += 1) {
      try { child = layer.property(i); } catch (error3) { csFail("After Effects could not read a layer property group. No changes were made."); }
      matched = false;
      try {
        for (j = 0; j < names.length; j += 1) {
          if (csNormalizeName(child.name) === csNormalizeName(names[j]) || csNormalizeName(child.matchName) === csNormalizeName(names[j])) {
            matched = true;
            break;
          }
        }
      } catch (error4) { csFail("After Effects could not identify a layer property group. No changes were made."); }
      if (matched) { group = child; }
    }
  }
  if (!group) { csFail("After Effects could not verify required property group " + names.join("/") + ". Simple Un-precompose stopped before changes."); }
  try { count = csNumber(group.numProperties, NaN); } catch (error5) { csFail("After Effects could not read property group " + names.join("/") + ". No changes were made."); }
  if (!isFinite(count) || count < 0 || Math.floor(count) !== count) { csFail("After Effects returned an invalid count for property group " + names.join("/") + ". No changes were made."); }
  return count;
}
function csTrackMatteProblem(layer) {
  try {
    if (layer.isTrackMatte) { return "is used as a track matte"; }
    if (typeof TrackMatteType !== "undefined" && typeof layer.trackMatteType !== "undefined" &&
        layer.trackMatteType !== TrackMatteType.NO_TRACK_MATTE) {
      return "has a track matte";
    }
    if (layer.trackMatteLayer) { return "has a track-matte layer"; }
  } catch (error) {
    return "has unreadable track-matte state";
  }
  return "";
}
function csSimpleOuterPrecompProblem(layer) {
  var position;
  var anchor;
  var scale;
  var rotation;
  var opacity;
  var p;
  var a;
  var s;
  var matteProblem;
  if (!csIsComp(layer.source)) { return "source is not a composition"; }
  if (layer.locked) { return "is locked"; }
  if (layer.parent) { return "has a parent"; }
  if (layer.threeDLayer || layer.collapseTransformation) { return "uses 3D or collapsed transformations"; }
  if (layer.adjustmentLayer || layer.nullLayer) { return "is an adjustment or null layer"; }
  if (layer.enabled === false || layer.audioEnabled === false) { return "has a disabled video/audio switch"; }
  if (layer.solo || layer.shy || layer.guideLayer) { return "is soloed, shy, or a guide"; }
  if (layer.motionBlur || layer.preserveTransparency || layer.frameBlending) { return "uses motion blur, preserve-transparency, or frame blending"; }
  if (layer.timeRemapEnabled || Math.abs(csNumber(layer.stretch, 100) - 100) > 0.0001) { return "uses Time Remapping or Time Stretch"; }
  matteProblem = csTrackMatteProblem(layer);
  if (matteProblem) { return matteProblem; }
  if (typeof BlendingMode !== "undefined" && layer.blendingMode !== BlendingMode.NORMAL) { return "uses a non-normal blending mode"; }
  if (csGroupPropertyCount(layer, ["ADBE Effect Parade", "Effects"]) > 0) { return "has effects on the pre-comp container"; }
  if (csGroupPropertyCount(layer, ["ADBE Mask Parade", "ADBE Masks", "Masks"]) > 0) { return "has masks on the pre-comp container"; }
  if (csGroupPropertyCount(layer, ["ADBE Layer Styles Parade", "ADBE Layer Styles", "Layer Styles"]) > 0) { return "has layer styles on the pre-comp container"; }
  if (csHasTimingRisk(csLayerTimingInfo(layer))) { return "has keyframes, markers, expressions, or unreadable timing"; }
  position = csPosition(layer); anchor = csAnchor(layer); scale = csScale(layer);
  rotation = csRotation(layer); opacity = csOpacity(layer);
  if (!position || !anchor || !scale || !rotation || !opacity || position.dimensionsSeparated) { return "has unsupported or separated transforms"; }
  p = csArray(position.value, []); a = csArray(anchor.value, []); s = csArray(scale.value, []);
  if (p.length < 2 || a.length < 2 || s.length < 2) { return "has unreadable transform values"; }
  if (Math.abs(s[0] - 100) > 0.0001 || Math.abs(s[1] - 100) > 0.0001 ||
      Math.abs(csNumber(rotation.value, 0)) > 0.0001 || Math.abs(csNumber(opacity.value, 100) - 100) > 0.0001) {
    return "needs non-neutral Scale, Rotation, or Opacity compositing";
  }
  if (!isFinite(layer.startTime) || !isFinite(layer.inPoint) || !isFinite(layer.outPoint) || layer.outPoint <= layer.inPoint) {
    return "has invalid layer timing";
  }
  return "";
}
function csSimpleNestedLayerProblem(layer) {
  var matteProblem;
  if (layer.locked) { return "is locked"; }
  if (layer.parent) { return "has a parent"; }
  if (layer.threeDLayer || layer.collapseTransformation) { return "uses 3D or collapsed transformations"; }
  if (typeof CameraLayer !== "undefined" && layer instanceof CameraLayer) { return "is a camera"; }
  if (typeof LightLayer !== "undefined" && layer instanceof LightLayer) { return "is a light"; }
  if (layer.solo || layer.guideLayer) { return "is soloed or a guide"; }
  if (layer.timeRemapEnabled || Math.abs(csNumber(layer.stretch, 100) - 100) > 0.0001) { return "uses Time Remapping or Time Stretch"; }
  matteProblem = csTrackMatteProblem(layer);
  if (matteProblem) { return matteProblem; }
  if (csGroupPropertyCount(layer, ["ADBE Effect Parade", "Effects"]) > 0) { return "has effects that might reference nested layers"; }
  if (!csPosition(layer)) { return "has no editable Position"; }
  if (csHasTimingRisk(csLayerTimingInfo(layer))) { return "has keyframes, markers, expressions, or unreadable timing"; }
  return "";
}
function csReadStaticPositionXY(layer) {
  var position = csPosition(layer);
  var xProperty;
  var yProperty;
  var value;
  var result;
  if (!position) { return null; }
  if (position.dimensionsSeparated) {
    xProperty = csTransformProp(layer, ["ADBE Position_0", "X Position"]);
    yProperty = csTransformProp(layer, ["ADBE Position_1", "Y Position"]);
    if (!xProperty || !yProperty) { return null; }
    result = { x: csNumber(xProperty.value, NaN), y: csNumber(yProperty.value, NaN), separated: true };
  } else {
    value = csArray(position.value, []);
    if (value.length < 2) { return null; }
    result = { x: value[0], y: value[1], separated: false };
  }
  if (!isFinite(result.x) || !isFinite(result.y)) { return null; }
  return result;
}
function csWriteStaticPositionXY(layer, x, y) {
  var position = csPosition(layer);
  var xProperty;
  var yProperty;
  var value;
  if (!position) { csFail("A copied layer has no Position property."); }
  if (position.dimensionsSeparated) {
    xProperty = csTransformProp(layer, ["ADBE Position_0", "X Position"]);
    yProperty = csTransformProp(layer, ["ADBE Position_1", "Y Position"]);
    if (!xProperty || !yProperty) { csFail("A copied layer has separated Position but no editable axes."); }
    xProperty.setValue(x); yProperty.setValue(y);
  } else {
    value = csArray(position.value, [x, y]);
    value[0] = x; value[1] = y;
    position.setValue(value);
  }
}
function csUnprecomposeSelected(args) {
  var comp = csComp();
  var selected = csLayers(comp, true);
  var layer;
  var source;
  var problem;
  var records = [];
  var record;
  var nested;
  var nestedProblem;
  var position;
  var p;
  var a;
  var dx;
  var dy;
  var outerStart;
  var outerIn;
  var outerOut;
  var originalIndex;
  var originalName;
  var beforeCount;
  var info;
  var other;
  var copied;
  var anchor;
  var created = 0;
  var i;
  var j;
  var tolerance = 0.0001;
  var verifiedPosition;
  if (selected.length !== 1) { csFail("Simple Un-precompose accepts exactly one selected pre-comp layer per run."); }
  layer = selected[0];
  problem = csSimpleOuterPrecompProblem(layer);
  if (problem) {
    csFail("This pre-comp is outside the non-destructive simple unpacker because it " + problem + ". No changes were made. Use AE/third-party Un-precompose manually for complex containers.");
  }
  source = layer.source;
  originalIndex = layer.index;
  originalName = layer.name;
  outerStart = layer.startTime; outerIn = layer.inPoint; outerOut = layer.outPoint;
  p = csArray(csPosition(layer).value, []); a = csArray(csAnchor(layer).value, []);
  dx = p[0] - a[0]; dy = p[1] - a[1];
  /* Removing a container can break references from every other parent layer. */
  for (i = 1; i <= comp.numLayers; i += 1) {
    other = comp.layer(i);
    if (other.index === originalIndex) { continue; }
    if (other.parent && other.parent.index === originalIndex) { csFail("Another layer is parented to this pre-comp. No changes were made."); }
    if (csTrackMatteProblem(other)) { csFail("The parent comp contains track mattes; simple Un-precompose refuses to rewire them. No changes were made."); }
    if (csGroupPropertyCount(other, ["ADBE Effect Parade", "Effects"]) > 0) { csFail("The parent comp contains effects that might reference the container or its nested layers. No changes were made."); }
    info = { keys: 0, expressions: 0, unknown: false };
    csScanTiming(other, 0, info);
    if (info.expressions > 0 || info.unknown) { csFail("The parent comp contains expressions or unreadable properties that might reference this pre-comp. No changes were made."); }
  }
  /* Snapshot and preflight everything before the first copy. */
  for (i = 1; i <= source.numLayers; i += 1) {
    nested = source.layer(i);
    nestedProblem = csSimpleNestedLayerProblem(nested);
    if (nestedProblem) { csFail("Nested layer " + nested.name + " " + nestedProblem + ". No changes were made; complex pre-comps require manual Un-precompose."); }
    position = csReadStaticPositionXY(nested);
    if (!position) { csFail("Nested layer " + nested.name + " has unreadable Position. No changes were made."); }
    record = {
      sourceLayer: nested,
      name: nested.name,
      start: nested.startTime + outerStart,
      inPoint: Math.max(outerIn, nested.inPoint + outerStart),
      outPoint: Math.min(outerOut, nested.outPoint + outerStart),
      x: position.x + dx,
      y: position.y + dy,
      separated: position.separated
    };
    if (record.outPoint - record.inPoint > tolerance) { records.push(record); }
  }
  if (!records.length) { csFail("No nested layers overlap the pre-comp's visible span. No changes were made."); }
  beforeCount = comp.numLayers;
  try {
    /* copyToComp prepends and returns nothing; reacquire layer(1) every time. */
    for (i = records.length - 1; i >= 0; i -= 1) {
      record = records[i];
      record.sourceLayer.copyToComp(comp);
      copied = comp.layer(1);
      copied.startTime = record.start;
      copied.inPoint = record.inPoint;
      copied.outPoint = record.outPoint;
      csWriteStaticPositionXY(copied, record.x, record.y);
      if (Math.abs(copied.startTime - record.start) > tolerance || Math.abs(copied.inPoint - record.inPoint) > tolerance ||
          Math.abs(copied.outPoint - record.outPoint) > tolerance) {
        csFail("AE did not retain copied timing for " + record.name + ".");
      }
      created += 1;
    }
    /* Move the copied block from the top to the container's original position. */
    if (originalIndex > 1) {
      anchor = comp.layer(originalIndex - 1 + created);
      for (j = 0; j < created; j += 1) {
        copied = comp.layer(1);
        copied.moveAfter(anchor);
        anchor = comp.layer(copied.index);
      }
    }
    copied = comp.layer(originalIndex + created);
    if (copied.name !== originalName || copied.source !== source ||
        Math.abs(copied.startTime - outerStart) > tolerance || Math.abs(copied.inPoint - outerIn) > tolerance ||
        Math.abs(copied.outPoint - outerOut) > tolerance) {
      csFail("Could not reacquire the original pre-comp container safely.");
    }
    copied.remove();
    if (comp.numLayers !== beforeCount + created - 1) { csFail("The resulting layer count is unexpected."); }
    csDeselect(comp);
    for (j = 0; j < records.length; j += 1) {
      record = records[j];
      copied = comp.layer(originalIndex + j);
      verifiedPosition = csReadStaticPositionXY(copied);
      if (copied.name !== record.name || Math.abs(copied.startTime - record.start) > tolerance ||
          Math.abs(copied.inPoint - record.inPoint) > tolerance || Math.abs(copied.outPoint - record.outPoint) > tolerance ||
          !verifiedPosition || Math.abs(verifiedPosition.x - record.x) > 0.001 || Math.abs(verifiedPosition.y - record.y) > 0.001) {
        csFail("Readback failed for copied layer " + record.name + ".");
      }
      copied.selected = true;
    }
  } catch (error) {
    csFail("Simple Un-precompose could not complete/verify: " + csError(error) + " Undo the CyberSuit step before retrying; complex pre-comps require manual Un-precompose.");
  }
  return { unprecomposed: 1, layers: created, source: source.name, mode: "simple-static", verified: true };
}
function csUniqueProjectName(base) {
  var name = base;
  var suffix = 2;
  var i;
  var exists;
  while (true) {
    exists = false;
    for (i = 1; i <= app.project.numItems; i += 1) {
      if (app.project.item(i).name === name) { exists = true; break; }
    }
    if (!exists) { return name; }
    name = base + " " + suffix;
    suffix += 1;
  }
}
function csDuplicateComp(args) {
  var comp = csComp();
  var duplicate;
  if (typeof comp.duplicate !== "function") { csFail("This AE version cannot duplicate the active comp through scripting."); }
  duplicate = comp.duplicate();
  duplicate.name = csUniqueProjectName(comp.name + " copy");
  app.project.activeItem = duplicate;
  try { duplicate.openInViewer(); } catch (error) {}
  return { comp: duplicate.name, independent: true };
}
function csSplitTextByWords(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var created = 0;
  var skipped = 0;
  var i;
  var j;
  var layer;
  var property;
  var documentValue;
  var text;
  var words;
  var fullRect;
  var targets;
  var target;
  var targetProperty;
  var targetDocument;
  var rect;
  var position;
  var positionValue;
  var cursor;
  var offsetX;
  var offsetY;
  var expression;
  var originalName;
  var spaceWidth;
  var scale;
  var rotation;
  var anchor;
  var scaleValue;
  var rotationValue;
  for (i = 0; i < layers.length; i += 1) {
    layer = layers[i];
    property = csTextProperty(layer);
    position = csPosition(layer);
    scale = csScale(layer);
    rotation = csRotation(layer);
    anchor = csAnchor(layer);
    if (!property || !position || !scale || !rotation || !anchor || property.numKeys > 0 ||
        position.numKeys > 0 || position.dimensionsSeparated || layer.parent || layer.threeDLayer ||
        scale.numKeys > 0 || rotation.numKeys > 0 || anchor.numKeys > 0) {
      skipped += 1;
      continue;
    }
    try {
      if (csTrim(position.expression) || csTrim(property.expression) || csTrim(scale.expression) ||
          csTrim(rotation.expression) || csTrim(anchor.expression)) { skipped += 1; continue; }
    } catch (error) { skipped += 1; continue; }
    scaleValue = csArray(scale.valueAtTime(comp.time, true), [100, 100]);
    rotationValue = csNumber(rotation.valueAtTime(comp.time, true), 0);
    /* Additive Position offsets are comp-space only for this neutral 2D layout. */
    if (Math.abs(scaleValue[0] - 100) > 0.0001 || Math.abs(scaleValue[1] - 100) > 0.0001 || Math.abs(rotationValue) > 0.0001) {
      skipped += 1;
      continue;
    }
    documentValue = csFindTextDocument(property, comp.time);
    text = csString(documentValue.text);
    words = text.match(/\S+/g) || [];
    if (words.length < 2) { skipped += 1; continue; }
    fullRect = csCaptionRect(layer, { word: text }, csNumber(documentValue.fontSize, 48), comp.time);
    originalName = layer.name;
    spaceWidth = Math.max(0, csNumber(documentValue.fontSize, 48) * 0.25);
    targets = [layer];
    for (j = 1; j < words.length; j += 1) { targets.push(layer.duplicate()); }
    cursor = fullRect.left;
    for (j = 0; j < targets.length; j += 1) {
      target = targets[j];
      targetProperty = csTextProperty(target);
      targetDocument = csFindTextDocument(targetProperty, comp.time);
      targetDocument.text = words[j];
      /* Animated or expression-driven Source Text was skipped above, never flattened. */
      csSetTextDocument(targetProperty, targetDocument, null);
      rect = csCaptionRect(target, { word: words[j] }, csNumber(targetDocument.fontSize, 48), comp.time);
      offsetX = cursor - rect.left;
      offsetY = fullRect.top - rect.top;
      position = csPosition(target);
      positionValue = csArray(position.value, [0, 0]);
      expression = "value + [" + offsetX + "," + offsetY + (positionValue.length > 2 ? ",0" : "") + "];\n// CyberSuit word split";
      position.expression = expression;
      position.expressionEnabled = true;
      target.name = csUniqueLayerName(comp, originalName + " / " + words[j]);
      cursor += rect.width + spaceWidth;
      created += 1;
    }
  }
  if (!created) { csFail("No splittable text layers were selected. Animated Source Text or Position, custom expressions, parenting, 3D, separated Position, and non-neutral Scale/Rotation are protected."); }
  return { layers: created, skipped: skipped, approximateSpacing: true, layoutTime: comp.time };
}
function csBulkRename(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var pattern = csString(args.pattern || "CS_{n}");
  var start = Math.floor(csNumber(args.start, 1));
  var i;
  var name;
  if (!csTrim(pattern)) { csFail("Enter a rename pattern such as CS_{n}."); }
  for (i = 0; i < layers.length; i += 1) {
    name = pattern.replace(/\{n\}/g, String(start + i)).replace(/\{original\}/g, layers[i].name);
    layers[i].name = name;
  }
  return { renamed: layers.length, start: start };
}
function csFixFrameBlendEdges(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var padding = csClamp(csNumber(args.padding, 32), 1, 500);
  var count = 0;
  var i;
  var effect;
  for (i = 0; i < layers.length; i += 1) {
    effect = csEffectByName(layers[i], "CS Grow Bounds");
    if (!effect) { effect = csAddEffect(layers[i], ["ADBE GROW BOUNDS"], "CS Grow Bounds"); }
    if (effect) {
      csEffectValue(layers[i], "CS Grow Bounds", ["ADBE GROW BOUNDS-0001", "Pixels"], padding, null, 1);
      count += 1;
    }
  }
  if (!count) { csFail("Grow Bounds is unavailable on the selected layer types."); }
  return { fixed: count, padding: padding };
}

/* Audio finishing. */
function csAudioGainProperty(layer) {
  var group = csFindProperty(layer, ["ADBE Audio Group", "Audio"], 0);
  var property = csFindProperty(group, ["ADBE Audio Gain", "Audio Gain", "Gain"], 1);
  return property || csFindProperty(layer, ["ADBE Audio Gain", "Audio Levels"], 2);
}
function csAddReverb(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var wet = csClamp(csNumber(args.wet, 35), 0, 100);
  var count = 0;
  var i;
  var effect;
  for (i = 0; i < layers.length; i += 1) {
    if (layers[i].hasAudio === false) { continue; }
    effect = csEffectByName(layers[i], "CS Reverb") || csEffectByName(layers[i], "ADBE Aud Reverb");
    if (!effect) { effect = csAddEffect(layers[i], ["ADBE Aud Reverb"], "CS Reverb"); }
    if (effect) {
      try { effect.name = "CS Reverb"; } catch (error) {}
      csEffectValue(layers[i], "CS Reverb", ["Dry Out", "ADBE Aud Reverb-0005"], 100 - wet, null, 5);
      csEffectValue(layers[i], "CS Reverb", ["Wet Out", "ADBE Aud Reverb-0006"], wet, null, 6);
      csEffectValue(layers[i], "CS Reverb", ["Reverb Time (ms)", "Reverb Time", "ADBE Aud Reverb-0001"], 1400, null, 1);
      count += 1;
    }
  }
  if (!count) { csFail("Select an audio or audiovisual layer first."); }
  return { reverbed: count, wet: wet, dry: 100 - wet };
}
function csAdjustGain(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var db = csNumber(args.db, 0);
  var count = 0;
  var skipped = 0;
  var i;
  var j;
  var property;
  if (!db) { csFail("Enter a non-zero gain change in dB."); }
  for (i = 0; i < layers.length; i += 1) {
    property = csAudioGainProperty(layers[i]);
    if (!property) { skipped += 1; continue; }
    try {
      if (csTrim(property.expression)) { skipped += 1; continue; }
    } catch (error) {}
    if (property.numKeys > 0) {
      for (j = 1; j <= property.numKeys; j += 1) {
        property.setValueAtKey(j, csNumber(property.keyValue(j), 0) + db);
      }
    } else {
      property.setValue(csNumber(property.value, 0) + db);
    }
    count += 1;
  }
  if (!count) { csFail("No editable Audio Gain properties were found on the selected layers."); }
  return { adjusted: count, skipped: skipped, db: db };
}

/* Color and marker-based cuts. */
function csBalanceBrightness(args) {
  var comp = csComp();
  var area = csWorkArea(comp);
  var layer = csAdjustment(comp, "CS Auto Levels", area.start, area.end);
  try {
    /* Native Auto Levels analyzes each frame; it is not a fixed exposure offset. */
    csRequireEffect(layer, ["ADBE AutoLevels", "ADBE Auto Levels"], "CS Auto Levels");
    layer.selected = true;
    return { layer: layer.name, start: area.start, end: area.end, effect: "Auto Levels", analysis: "per-frame" };
  } catch (error) {
    csRemoveLayer(layer);
    throw error;
  }
}
function csCutTimes(comp, layers) {
  var marker = csMarkerProperty(comp);
  var times = [0, comp.duration];
  var i;
  var time;
  if ((!marker || marker.numKeys === 0) && layers.length === 1) { marker = csMarkerProperty(layers[0]); }
  if (marker) {
    for (i = 1; i <= marker.numKeys; i += 1) {
      time = csNumber(marker.keyTime(i), -1);
      if (time > 0 && time < comp.duration) { times.push(time); }
    }
  }
  times.sort(function (a, b) { return a - b; });
  var unique = [];
  for (i = 0; i < times.length; i += 1) {
    if (!unique.length || Math.abs(times[i] - unique[unique.length - 1]) > 0.0001) { unique.push(times[i]); }
  }
  return unique;
}
function csSplitAtCuts(args) {
  var comp = csComp();
  var layers = csLayers(comp, args.mode === "split");
  var times = csCutTimes(comp, layers);
  var mode = args.mode === "split" ? "split" : "adjustment";
  var created = [];
  var records = [];
  var updated = 0;
  var i;
  var j;
  var layer;
  var duplicate;
  var current;
  var record;
  var cuts;
  var segments;
  var originalIndex;
  if (times.length < 3) { csFail("Add at least one comp marker at a cut point, then try again."); }
  if (mode === "adjustment") {
    for (i = 0; i < times.length - 1; i += 1) {
      layer = csAdjustment(comp, "CS Cut Segment " + (i + 1), times[i], times[i + 1]);
      layer.selected = true;
      created.push(layer.name);
    }
    return { mode: mode, cuts: times.length - 2, layers: created.length, names: created, kind: "empty-adjustment-segments" };
  }
  for (i = 0; i < layers.length; i += 1) {
    records.push({ index: layers[i].index, name: layers[i].name, source: layers[i].source, start: layers[i].inPoint, end: layers[i].outPoint });
  }
  /* Bottom-up edits leave the indices of not-yet-processed upper layers stable. */
  records.sort(function (a, b) { return b.index - a.index; });
  for (i = 0; i < records.length; i += 1) {
    record = records[i];
    current = comp.layer(record.index);
    if (!current || current.name !== record.name || current.source !== record.source ||
        Math.abs(current.inPoint - record.start) > 0.0001 || Math.abs(current.outPoint - record.end) > 0.0001) {
      csFail("Layer order changed before Split at Cuts could verify " + record.name + ". Undo and retry.");
    }
    cuts = [];
    for (j = 1; j < times.length - 1; j += 1) {
      if (times[j] > record.start && times[j] < record.end) { cuts.push(times[j]); }
    }
    if (!cuts.length) { continue; }
    segments = [record.start].concat(cuts).concat([record.end]);
    originalIndex = record.index;
    /* Duplicate the untouched source before trimming the original. */
    for (j = 1; j < segments.length - 1; j += 1) {
      current = comp.layer(originalIndex + j - 1);
      if (!current || current.name !== record.name || current.source !== record.source) {
        csFail("Could not reacquire " + record.name + " before duplication. Undo and retry.");
      }
      duplicate = current.duplicate();
      csSetSpan(duplicate, segments[j], segments[j + 1], false);
      duplicate.selected = true;
      created.push(duplicate.name);
    }
    current = comp.layer(originalIndex + segments.length - 2);
    csSetSpan(current, segments[0], segments[1], false);
    current.selected = true;
    updated += 1;
  }
  if (!created.length) { csFail("No selected layer spans contain a cut marker."); }
  return { mode: mode, cuts: times.length - 2, layers: created.length + updated, created: created.length, updated: updated, verified: true };
}

/* Ease and expression tools. */
function csAddPropertyUnique(list, property) {
  var i;
  if (!property) { return; }
  for (i = 0; i < list.length; i += 1) {
    if (list[i] === property) { return; }
  }
  list.push(property);
}
function csTargetProperties(comp, target) {
  var result = [];
  var selected = comp.selectedProperties || [];
  var layers;
  var i;
  var p;
  if (target === "layers") {
    layers = csLayers(comp, true);
    for (i = 0; i < layers.length; i += 1) {
      csAddPropertyUnique(result, csPosition(layers[i]));
      csAddPropertyUnique(result, csScale(layers[i]));
      csAddPropertyUnique(result, csRotation(layers[i]));
      csAddPropertyUnique(result, csOpacity(layers[i]));
      if (csPosition(layers[i]) && csPosition(layers[i]).dimensionsSeparated) {
        csAddPropertyUnique(result, csTransformProp(layers[i], ["ADBE Position_0", "X Position"]));
        csAddPropertyUnique(result, csTransformProp(layers[i], ["ADBE Position_1", "Y Position"]));
      }
    }
  } else {
    for (i = 0; i < selected.length; i += 1) {
      p = selected[i];
      if (p && typeof p.numKeys === "number") { csAddPropertyUnique(result, p); }
    }
  }
  return result;
}
function csEaseType(property, name) {
  try {
    return typeof PropertyValueType !== "undefined" && property.propertyValueType === PropertyValueType[name];
  } catch (error) {
    return false;
  }
}
function csIsSpatialProperty(property) {
  return csEaseType(property, "TwoD_SPATIAL") || csEaseType(property, "ThreeD_SPATIAL");
}
function csIsEasableProperty(property) {
  if (!property || typeof property.numKeys !== "number" || property.numKeys < 2 || property.canVaryOverTime === false) { return false; }
  try {
    if (typeof PropertyType !== "undefined" && property.propertyType !== PropertyType.PROPERTY) { return false; }
  } catch (error) {}
  return csEaseType(property, "OneD") || csEaseType(property, "TwoD") || csEaseType(property, "ThreeD") ||
    csEaseType(property, "TwoD_SPATIAL") || csEaseType(property, "ThreeD_SPATIAL") || csEaseType(property, "COLOR");
}
function csCloneEase(ease) {
  var result = [];
  var i;
  if (!ease) { return result; }
  for (i = 0; i < ease.length; i += 1) {
    result.push(new KeyframeEase(csNumber(ease[i].speed, 0), csNumber(ease[i].influence, 0.1)));
  }
  return result;
}
function csSnapshotKey(property, index) {
  return {
    inType: property.keyInInterpolationType(index),
    outType: property.keyOutInterpolationType(index),
    inEase: csCloneEase(property.keyInTemporalEase(index)),
    outEase: csCloneEase(property.keyOutTemporalEase(index)),
    continuous: typeof property.keyTemporalContinuous === "function" ? property.keyTemporalContinuous(index) : false,
    auto: typeof property.keyTemporalAutoBezier === "function" ? property.keyTemporalAutoBezier(index) : false
  };
}
function csSetTemporalFlags(property, index, continuous, auto) {
  property.setTemporalContinuousAtKey(index, continuous);
  property.setTemporalAutoBezierAtKey(index, auto);
}
function csEaseArrayRestored(actual, expected) {
  var i;
  var speedTolerance;
  var influenceTolerance;
  if (!actual || !expected || actual.length !== expected.length) { return false; }
  for (i = 0; i < expected.length; i += 1) {
    speedTolerance = Math.max(0.0001, Math.abs(expected[i].speed) * 0.000001);
    influenceTolerance = Math.max(0.0001, Math.abs(expected[i].influence) * 0.000001);
    if (Math.abs(actual[i].speed - expected[i].speed) > speedTolerance ||
        Math.abs(actual[i].influence - expected[i].influence) > influenceTolerance) { return false; }
  }
  return true;
}
function csKeyRestored(property, index, snapshot) {
  if (property.keyInInterpolationType(index) !== snapshot.inType ||
      property.keyOutInterpolationType(index) !== snapshot.outType ||
      (typeof property.keyTemporalContinuous === "function" && property.keyTemporalContinuous(index) !== snapshot.continuous) ||
      (typeof property.keyTemporalAutoBezier === "function" && property.keyTemporalAutoBezier(index) !== snapshot.auto)) {
    return false;
  }
  if (snapshot.inType === KeyframeInterpolationType.BEZIER && !csEaseArrayRestored(property.keyInTemporalEase(index), snapshot.inEase)) { return false; }
  if (snapshot.outType === KeyframeInterpolationType.BEZIER && !csEaseArrayRestored(property.keyOutTemporalEase(index), snapshot.outEase)) { return false; }
  return true;
}
function csRestoreKey(property, index, snapshot) {
  var needsEase;
  if (!snapshot) { return; }
  needsEase = (snapshot.inType === KeyframeInterpolationType.BEZIER || snapshot.outType === KeyframeInterpolationType.BEZIER) && snapshot.inEase.length && snapshot.outEase.length;
  /* Disable automatic recalculation, restore flags, then restore types and ease last. */
  csSetTemporalFlags(property, index, false, false);
  property.setInterpolationTypeAtKey(index, snapshot.inType, snapshot.outType);
  if (needsEase) { property.setTemporalEaseAtKey(index, csCloneEase(snapshot.inEase), csCloneEase(snapshot.outEase)); }
  csSetTemporalFlags(property, index, snapshot.continuous, snapshot.auto);
  property.setInterpolationTypeAtKey(index, snapshot.inType, snapshot.outType);
  if (needsEase) { property.setTemporalEaseAtKey(index, csCloneEase(snapshot.inEase), csCloneEase(snapshot.outEase)); }
}
function csDirectSegmentSpeeds(property, index) {
  var dt = property.keyTime(index + 1) - property.keyTime(index);
  var v1 = property.keyValue(index);
  var v2 = property.keyValue(index + 1);
  var result = [];
  var i;
  var d;
  var distance;
  var outTangent;
  var inTangent;
  var previous;
  var point;
  var u;
  var w0;
  var w1;
  var w2;
  var w3;
  var step;
  if (!(dt > 0)) { return result; }
  if (csEaseType(property, "OneD")) { return [(csNumber(v2, 0) - csNumber(v1, 0)) / dt]; }
  if (csEaseType(property, "TwoD") || csEaseType(property, "ThreeD")) {
    for (i = 0; i < v1.length; i += 1) { result.push((csNumber(v2[i], 0) - csNumber(v1[i], 0)) / dt); }
    return result;
  }
  if (csEaseType(property, "COLOR")) {
    distance = 0;
    for (i = 0; i < v1.length; i += 1) {
      d = (csNumber(v2[i], 0) - csNumber(v1[i], 0)) * 255;
      distance += d * d;
    }
    return [Math.sqrt(distance) / dt];
  }
  if (csIsSpatialProperty(property)) {
    /* Sample the actual spatial Bezier path, including AE's spatial tangents. */
    try { outTangent = property.keyOutSpatialTangent(index); } catch (error) { outTangent = null; }
    try { inTangent = property.keyInSpatialTangent(index + 1); } catch (error2) { inTangent = null; }
    previous = v1;
    distance = 0;
    for (step = 1; step <= 64; step += 1) {
      u = step / 64;
      w0 = (1 - u) * (1 - u) * (1 - u);
      w1 = 3 * (1 - u) * (1 - u) * u;
      w2 = 3 * (1 - u) * u * u;
      w3 = u * u * u;
      point = [];
      for (i = 0; i < v1.length; i += 1) {
        point.push(
          w0 * csNumber(v1[i], 0) +
          w1 * (csNumber(v1[i], 0) + (outTangent ? csNumber(outTangent[i], 0) : 0)) +
          w2 * (csNumber(v2[i], 0) + (inTangent ? csNumber(inTangent[i], 0) : 0)) +
          w3 * csNumber(v2[i], 0)
        );
      }
      d = 0;
      for (i = 0; i < point.length; i += 1) {
        d += Math.pow(point[i] - csNumber(previous[i], 0), 2);
      }
      distance += Math.sqrt(d);
      previous = point;
    }
    return [distance / dt];
  }
  return result;
}
function csMeasureSegmentSpeeds(property, index, snapshots) {
  var a = snapshots[index] || (snapshots[index] = csSnapshotKey(property, index));
  var b = snapshots[index + 1] || (snapshots[index + 1] = csSnapshotKey(property, index + 1));
  var speeds = [];
  var ease;
  var i;
  if (typeof property.setTemporalContinuousAtKey !== "function" || typeof property.setTemporalAutoBezierAtKey !== "function") {
    if (csIsSpatialProperty(property)) { csFail("This AE version cannot measure spatial segment speed safely. Use After Effects 2020 or newer."); }
    return csDirectSegmentSpeeds(property, index);
  }
  try {
    /* AE reports the segment's average speed when its two sides are linear. */
    csSetTemporalFlags(property, index, false, false);
    csSetTemporalFlags(property, index + 1, false, false);
    property.setInterpolationTypeAtKey(index, a.inType, KeyframeInterpolationType.LINEAR);
    property.setInterpolationTypeAtKey(index + 1, KeyframeInterpolationType.LINEAR, b.outType);
    ease = property.keyOutTemporalEase(index);
    for (i = 0; i < ease.length; i += 1) { speeds.push(csNumber(ease[i].speed, 0)); }
  } finally {
    csRestoreKey(property, index, a);
    csRestoreKey(property, index + 1, b);
  }
  if (!csKeyRestored(property, index, a) || !csKeyRestored(property, index + 1, b)) {
    csFail("AE could not restore the original keyframes after speed measurement. Undo the CyberSuit step before retrying.");
  }
  return speeds.length ? speeds : csDirectSegmentSpeeds(property, index);
}
function csFlatReferenceSpeed(property, allSpeeds, dimension, dt) {
  var i;
  var candidate;
  for (i = 1; i < property.numKeys; i += 1) {
    candidate = allSpeeds[i];
    if (candidate && candidate.length > dimension && isFinite(candidate[dimension]) && Math.abs(candidate[dimension]) > 0.0000001) {
      return Math.abs(candidate[dimension]);
    }
  }
  try {
    if (property.hasMin && property.hasMax && property.maxValue > property.minValue) {
      return (property.maxValue - property.minValue) / dt;
    }
  } catch (error) {}
  /* Equal-valued keys have no intrinsic CSS delta; use a finite local scale. */
  return 1 / dt;
}
function csEaseSpeed(value) {
  if (!isFinite(value)) { csFail("The curve produced a non-finite keyframe speed. Use less extreme handles."); }
  return value;
}
function csEaseArrayMatches(actual, expected) {
  var i;
  var speedTolerance;
  var influenceTolerance;
  if (!actual || !expected || actual.length !== expected.length) { return false; }
  for (i = 0; i < expected.length; i += 1) {
    speedTolerance = Math.max(0.0001, Math.abs(expected[i].speed) * 0.0001);
    influenceTolerance = Math.max(0.001, Math.abs(expected[i].influence) * 0.0001);
    if (!isFinite(actual[i].speed) || !isFinite(actual[i].influence) ||
        Math.abs(actual[i].speed - expected[i].speed) > speedTolerance ||
        Math.abs(actual[i].influence - expected[i].influence) > influenceTolerance) {
      return false;
    }
  }
  return true;
}
function csApplyBezierEase(args) {
  var comp = csComp();
  var properties = csTargetProperties(comp, args.target === "layers" ? "layers" : "properties");
  var x1 = csClamp(csNumber(args.x1, 0.42), 0.001, 1);
  var y1 = csClamp(csNumber(args.y1, 0), -10, 10);
  var x2 = csClamp(csNumber(args.x2, 0.58), 0, 0.999);
  var y2 = csClamp(csNumber(args.y2, 1), -10, 10);
  var changed = 0;
  var verified = 0;
  var adjusted = 0;
  var clamped = 0;
  var flatSegments = 0;
  var skippedProperties = 0;
  var skippedSegments = 0;
  var i;
  var j;
  var k;
  var d;
  var property;
  var snapshots;
  var segmentSpeeds;
  var desired;
  var speeds;
  var outEase;
  var inEase;
  var outSpeed;
  var inSpeed;
  var baseSpeed;
  var reference;
  var outFactor = y1 / x1;
  var inFactor = (1 - y2) / (1 - x2);
  var outInfluence = csClamp(x1 * 100, 0.1, 100);
  var inInfluence = csClamp((1 - x2) * 100, 0.1, 100);
  var spatial;
  var flatHere;
  var propertySegments;
  var targetSegments;
  var dt;
  var matches;
  try { comp.openInViewer(); } catch (error) {}
  for (i = 0; i < properties.length; i += 1) {
    property = properties[i];
    if (!csIsEasableProperty(property)) { skippedProperties += 1; continue; }
    snapshots = {};
    segmentSpeeds = {};
    desired = {};
    propertySegments = 0;
    /* Phase 1: snapshot every key and measure every segment before changing ease. */
    for (k = 1; k <= property.numKeys; k += 1) {
      snapshots[k] = csSnapshotKey(property, k);
      desired[k] = {
        inType: snapshots[k].inType, outType: snapshots[k].outType,
        inEase: csCloneEase(snapshots[k].inEase), outEase: csCloneEase(snapshots[k].outEase),
        inTarget: false, outTarget: false, inExpected: null, outExpected: null
      };
    }
    for (j = 1; j < property.numKeys; j += 1) {
      if (property.keyTime(j + 1) <= property.keyTime(j)) { skippedSegments += 1; continue; }
      speeds = csMeasureSegmentSpeeds(property, j, snapshots);
      if (!speeds.length) { skippedSegments += 1; continue; }
      segmentSpeeds[j] = speeds;
    }
    /* Phase 2: build both sides of every shared key from the original snapshots. */
    spatial = csIsSpatialProperty(property);
    for (j = 1; j < property.numKeys; j += 1) {
      speeds = segmentSpeeds[j];
      if (!speeds) { continue; }
      dt = property.keyTime(j + 1) - property.keyTime(j);
      outEase = [];
      inEase = [];
      flatHere = false;
      for (d = 0; d < speeds.length; d += 1) {
        reference = 0;
        baseSpeed = csNumber(speeds[d], 0);
        if (Math.abs(baseSpeed) < 0.0000001 && Math.abs(outFactor) > 0.0000001) {
          reference = csFlatReferenceSpeed(property, segmentSpeeds, d, dt);
          baseSpeed = reference;
          flatHere = true;
        }
        outSpeed = csEaseSpeed(baseSpeed * outFactor);
        baseSpeed = csNumber(speeds[d], 0);
        if (Math.abs(baseSpeed) < 0.0000001 && Math.abs(inFactor) > 0.0000001) {
          if (!reference) { reference = csFlatReferenceSpeed(property, segmentSpeeds, d, dt); }
          baseSpeed = reference;
          flatHere = true;
        }
        inSpeed = csEaseSpeed(baseSpeed * inFactor);
        if (spatial && outSpeed < 0) { outSpeed = 0; clamped += 1; }
        if (spatial && inSpeed < 0) { inSpeed = 0; clamped += 1; }
        outEase.push(new KeyframeEase(outSpeed, outInfluence));
        inEase.push(new KeyframeEase(inSpeed, inInfluence));
      }
      desired[j].outEase = outEase;
      desired[j].outType = KeyframeInterpolationType.BEZIER;
      desired[j].outTarget = true;
      desired[j].outExpected = outEase;
      desired[j + 1].inEase = inEase;
      desired[j + 1].inType = KeyframeInterpolationType.BEZIER;
      desired[j + 1].inTarget = true;
      desired[j + 1].inExpected = inEase;
      propertySegments += 1;
      if (flatHere) { flatSegments += 1; }
    }
    if (!propertySegments) { skippedProperties += 1; continue; }
    /* Phase 3: write each shared key once, then read back both segment sides. */
    for (k = 1; k <= property.numKeys; k += 1) {
      if (!desired[k].inTarget && !desired[k].outTarget) { continue; }
      csSetTemporalFlags(property, k, false, false);
      property.setInterpolationTypeAtKey(k, desired[k].inType, desired[k].outType);
      property.setTemporalEaseAtKey(k, csCloneEase(desired[k].inEase), csCloneEase(desired[k].outEase));
      if (property.keyInInterpolationType(k) !== desired[k].inType || property.keyOutInterpolationType(k) !== desired[k].outType) {
        property.setInterpolationTypeAtKey(k, desired[k].inType, desired[k].outType);
      }
    }
    targetSegments = 0;
    for (j = 1; j < property.numKeys; j += 1) {
      if (!segmentSpeeds[j]) { continue; }
      targetSegments += 1;
      matches = property.keyOutInterpolationType(j) === KeyframeInterpolationType.BEZIER &&
        property.keyInInterpolationType(j + 1) === KeyframeInterpolationType.BEZIER &&
        csEaseArrayMatches(property.keyOutTemporalEase(j), desired[j].outExpected) &&
        csEaseArrayMatches(property.keyInTemporalEase(j + 1), desired[j + 1].inExpected);
      if (matches) { verified += 1; } else { adjusted += 1; }
    }
    if (targetSegments) { changed += 1; }
  }
  if (!changed) {
    csFail("Select numeric, color, or spatial properties with at least two keyframes. Text, markers, masks, and custom-value properties are not temporal-ease targets.");
  }
  return {
    properties: changed,
    segments: verified + adjusted,
    verified: verified,
    adjusted: adjusted,
    clamped: clamped,
    flatSegments: flatSegments,
    skippedProperties: skippedProperties,
    skippedSegments: skippedSegments,
    curve: [x1, y1, x2, y2]
  };
}
function csMotionExpression(mode) {
  var wave = mode === "bounce" ?
    "Math.sin(csP*Math.PI*4)*(1-csP)*0.28" :
    "Math.sin(csP*Math.PI)*Math.sin(csP*Math.PI*2)*0.22";
  return "var csV=value;\n" +
    "if (numKeys>1) {\n" +
    "  var csK=nearestKey(time).index;\n" +
    "  if (key(csK).time>time) { csK--; }\n" +
    "  if (csK>=1 && csK<numKeys) {\n" +
    "    var csT0=key(csK).time; var csT1=key(csK+1).time;\n" +
    "    var csP=Math.max(0,Math.min(1,(time-csT0)/(csT1-csT0)));\n" +
    "    var csWave=" + wave + ";\n" +
    "    var csA=key(csK).value; var csB=key(csK+1).value;\n" +
    "    if (csV instanceof Array) { for (var csI=0;csI<csV.length;csI++) { csV[csI]+=(csB[csI]-csA[csI])*csWave; } }\n" +
    "    else { csV+=(csB-csA)*csWave; }\n" +
    "  }\n" +
    "}\n" +
    "csV;\n// CyberSuit motion:" + mode;
}
function csToggleMotionExpression(args) {
  var comp = csComp();
  var properties = csTargetProperties(comp, args.target === "layers" ? "layers" : "properties");
  var mode = args.mode === "bounce" ? "bounce" : "overshoot";
  var enabled = 0;
  var disabled = 0;
  var skipped = 0;
  var i;
  var property;
  var expression;
  var marker;
  for (i = 0; i < properties.length; i += 1) {
    property = properties[i];
    if (!property || property.numKeys < 2 || property.canSetExpression === false) { continue; }
    expression = csTrim(property.expression);
    marker = expression.indexOf("CyberSuit motion:") >= 0;
    if (marker && expression.indexOf("CyberSuit motion:" + mode) >= 0) {
      property.expression = "";
      property.expressionEnabled = false;
      disabled += 1;
    } else if (expression && !marker) {
      skipped += 1;
    } else {
      property.expression = csMotionExpression(mode);
      property.expressionEnabled = true;
      try {
        if (property.expressionError) { csFail("AE rejected the generated expression: " + property.expressionError); }
      } catch (error) {
        if (csError(error).indexOf("rejected") >= 0) { throw error; }
      }
      enabled += 1;
    }
  }
  if (!enabled && !disabled && !skipped) { csFail("Select keyframed properties or layer transforms first."); }
  return { mode: mode, enabled: enabled, disabled: disabled, skipped: skipped };
}
function csApplyExpression(args) {
  var comp = csComp();
  var properties = csTargetProperties(comp, args.target === "layers" ? "layers" : "properties");
  var expression = csString(args.expression);
  var count = 0;
  var i;
  var property;
  if (!csTrim(expression)) { csFail("Generate or enter an expression before applying it."); }
  for (i = 0; i < properties.length; i += 1) {
    property = properties[i];
    if (!property || property.canSetExpression === false) { continue; }
    property.expression = expression;
    property.expressionEnabled = true;
    try {
      if (property.expressionError) { csFail("AE rejected the expression: " + property.expressionError); }
    } catch (error) {
      if (csError(error).indexOf("rejected") >= 0) { throw error; }
    }
    count += 1;
  }
  if (!count) { csFail("Select an expression-enabled property first."); }
  return { applied: count };
}
function csRunUserScript(args) {
  var script = csString(args.script);
  var blocked = [
    /File\s*\.\s*remove/i, /Folder\s*\.\s*remove/i, /\.execute\s*\(/i,
    /app\s*\.\s*quit/i, /app\s*\.\s*open/i, /app\s*\.\s*newProject/i,
    /app\s*\.\s*project\s*\.\s*close/i, /app\s*\.\s*project\s*\.\s*save/i,
    /renderQueue\s*\.\s*render/i, /saveDialog/i, /selectDialog/i,
    /Socket/i, /WebAccess/i, /https?:\/\//i, /\beval\s*\(/i,
    /while\s*\(\s*true\s*\)/i, /for\s*\(\s*;;/i, /app\s*\.\s*executeCommand/i,
    /beginUndoGroup/i, /endUndoGroup/i
  ];
  var i;
  if (!csTrim(script)) { csFail("Generate or enter an ExtendScript function body before running it."); }
  for (i = 0; i < blocked.length; i += 1) {
    if (blocked[i].test(script)) { csFail("Script preview blocked a file, network, process, render, or undo-group command. Edit the script and try again."); }
  }
  /* The preview is deliberately explicit: only this user-initiated Run evaluates it. */
  eval("(function(){\n" + script + "\n}());");
  return { ran: true };
}

/* Render, frame, resize, reframe, and project care. */
function csQueueH264(args) {
  var comp = csComp();
  var file = File.saveDialog("Save CyberSuit H.264 movie", "*.mp4");
  var queue;
  var item;
  var targetIndex;
  var module;
  var templates;
  var selected = "";
  var format = "";
  var lastFormat = "";
  var encoder = "AE";
  var keepItem = false;
  var completed = false;
  var i;
  if (!file) { return { cancelled: true }; }
  if (!/\.mp4$/i.test(file.name)) { file = new File(file.fsName + ".mp4"); }
  queue = app.project.renderQueue;
  csRequireRenderStatusEnum();
  if (queue.rendering) { csFail("AE's render queue is busy. Finish or stop the current render before queuing another job."); }
  item = queue.items.add(comp);
  targetIndex = queue.numItems;
  try {
    item.timeSpanStart = 0;
    item.timeSpanDuration = comp.duration;
    module = item.outputModule(1);
    templates = module.templates || [];
    /* Format is read-only to scripts; only a verified installed template is accepted. */
    for (i = 0; i < templates.length; i += 1) {
      if (!/h\.?264|mp4/i.test(templates[i])) { continue; }
      try {
        module.applyTemplate(templates[i]);
        module = item.outputModule(1);
        lastFormat = csOutputFormat(module);
      } catch (error) {
        lastFormat = "";
      }
      if (/h\.?264/i.test(lastFormat)) {
        selected = templates[i];
        format = lastFormat;
        break;
      }
    }
    if (!selected && !csBool(args.ameFallback)) {
      csFail("No verified H.264 output template is available" + (lastFormat ? " (last AE format: " + lastFormat + ")" : "") + ". On AE 2023+ create an H.264 template under Edit > Templates > Output Module. On AE 2020–2022, enable the Media Encoder fallback and choose H.264 in AME.");
    }
    module = item.outputModule(1);
    module.file = file;
    module = item.outputModule(1);
    if (selected) {
      format = csRequireOutputFormat(module, /h\.?264/i, "H.264 MP4");
    } else {
      encoder = "AME";
    }
    try { module.postRenderAction = PostRenderAction.NONE; } catch (error2) {}
    item.render = true;
    if (item.status !== RQItemStatus.QUEUED) {
      csFail("AE did not mark the movie as queued (status " + item.status + "). Check the destination and output settings.");
    }
    try { queue.showWindow(true); } catch (error3) {}
    if (encoder === "AME") {
      if (!queue.canQueueInAME || typeof queue.queueInAME !== "function") {
        csFail("Adobe Media Encoder is unavailable or the item is not queued. Install/open AME, or use a verified H.264 template in a newer AE version.");
      }
      csEnsureSoloQueuedItem(queue, targetIndex);
      /* AME presets cannot be set from AE. Never auto-start an unverified encoder. */
      queue.queueInAME(false);
      keepItem = true;
      return {
        cancelled: false, queued: true, started: false, completed: false,
        encoder: "AME", formatVerified: false, requiresPreset: true,
        filePath: file.fsName, template: "",
        warning: "Sent only this comp to Media Encoder. Choose an H.264 format/preset and verify the .mp4 destination there, then press Start in AME. AE cannot script or verify AME's preset."
      };
    }
    if (csBool(args.start)) {
      csEnsureSoloQueuedItem(queue, targetIndex);
      queue.render();
      if (item.status !== RQItemStatus.DONE) {
        csFail("AE did not complete the H.264 render (status " + item.status + ").");
      }
      if (!file.exists || file.length === 0) {
        csFail("AE finished without a usable MP4. Check the render log, destination disk, and H.264 settings.");
      }
      completed = true;
    }
    keepItem = true;
    return {
      cancelled: false, queued: true, started: csBool(args.start), completed: completed,
      encoder: "AE", formatVerified: true, requiresPreset: false,
      filePath: file.fsName, template: selected, format: format
    };
  } catch (errorRender) {
    if (queue.rendering) {
      throw new Error(csError(errorRender) + " AE's render queue is still busy; stop it and inspect/remove the CyberSuit render item and partial output manually.");
    }
    throw errorRender;
  } finally {
    if (!keepItem && !queue.rendering) {
      try { item.remove(); } catch (error4) {}
    }
  }
}
function csExportFramePng(args) {
  var comp = csComp();
  var folder = csTempFolder();
  var file = new File(folder.fsName + "/cs-frame-" + csNow() + "-" + Math.floor(Math.random() * 1000000) + ".png");
  var renderResult;
  var waited = 0;
  if (file.exists) { csFail("A temporary frame filename collided. Please try again."); }
  if (typeof comp.saveFrameToPng !== "function") { csFail("This AE version does not expose Save Frame As PNG through scripting. Use Comp > Save Frame As PNG and choose the file below."); }
  try {
    renderResult = comp.saveFrameToPng(comp.time, file);
    if (renderResult && typeof renderResult.wait === "function") { renderResult.wait(); }
  } catch (error) {
    try { if (file.exists) { file.remove(); } } catch (removeError) {}
    csFail("AE could not export the temporary PNG: " + csError(error));
  }
  while ((!file.exists || file.length === 0) && waited < 30000) {
    $.sleep(100);
    waited += 100;
  }
  if (!file.exists || file.length === 0) {
    try { if (file.exists) { file.remove(); } } catch (error) {}
    csFail("AE did not create the PNG. Check script file-write permission and try again.");
  }
  return { cancelled: false, filePath: file.fsName, time: comp.time, width: comp.width, height: comp.height, keepUntilUploaded: true };
}
function csSaveFramePng(args) {
  var comp = csComp();
  var file = File.saveDialog("Save CyberSuit frame as PNG", "*.png");
  if (!file) { return { cancelled: true }; }
  if (!/\.png$/i.test(file.name)) { file = new File(file.fsName + ".png"); }
  if (file.exists) { csFail("The PNG destination already exists. Choose a new filename so CyberSuit cannot mistake an older file for a new render."); }
  if (typeof comp.saveFrameToPng !== "function") { csFail("This AE version does not expose Save Frame As PNG through scripting."); }
  var renderResult = comp.saveFrameToPng(comp.time, file);
  /* Some AE releases return a render job; others finish after a short delay. */
  if (renderResult && typeof renderResult.wait === "function") {
    try { renderResult.wait(); } catch (error) {}
  }
  var waited = 0;
  while ((!file.exists || file.length === 0) && waited < 30000) {
    $.sleep(100);
    waited += 100;
  }
  if (!file.exists || file.length === 0) { csFail("AE did not create the PNG. Check script file-write permission and try again."); }
  return { cancelled: false, filePath: file.fsName, time: comp.time };
}
function csSetPropertyAtTime(property, value, time) {
  if (property.numKeys > 0) { property.setValueAtTime(time, value); }
  else { property.setValue(value); }
}
function csSourceBoundsInComp(layer, time) {
  var rect;
  var points;
  var mapped;
  var minX;
  var minY;
  var maxX;
  var maxY;
  var i;
  if (typeof layer.sourceRectAtTime !== "function" || typeof layer.sourcePointToComp !== "function") { return null; }
  try {
    rect = layer.sourceRectAtTime(time, true);
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) { return null; }
    points = [
      [rect.left, rect.top],
      [rect.left + rect.width, rect.top],
      [rect.left, rect.top + rect.height],
      [rect.left + rect.width, rect.top + rect.height]
    ];
    minX = Infinity; minY = Infinity; maxX = -Infinity; maxY = -Infinity;
    for (i = 0; i < points.length; i += 1) {
      mapped = layer.sourcePointToComp(points[i]);
      minX = Math.min(minX, mapped[0]); maxX = Math.max(maxX, mapped[0]);
      minY = Math.min(minY, mapped[1]); maxY = Math.max(maxY, mapped[1]);
    }
  } catch (error) {
    return null;
  }
  if (!isFinite(minX) || !isFinite(minY) || maxX - minX <= 0.0001 || maxY - minY <= 0.0001) { return null; }
  return { left: minX, top: minY, right: maxX, bottom: maxY, centerX: (minX + maxX) / 2, centerY: (minY + maxY) / 2 };
}
function csResizeCenterSelected(args) {
  var comp = csComp();
  var layers = csLayers(comp, true);
  var percent = csNumber(args.percent, 100);
  var factor = percent / 100;
  var count = 0;
  var skipped = 0;
  var i;
  var layer;
  var position;
  var scale;
  var positionValue;
  var scaleValue;
  var newPosition;
  var newScale;
  var before;
  var after;
  var tolerance = 0.05;
  if (!(percent > 0) || percent > 10000) { csFail("Scale percentage must be greater than zero and no more than 10000."); }
  for (i = 0; i < layers.length; i += 1) {
    layer = layers[i];
    position = csPosition(layer);
    scale = csScale(layer);
    if (!position || !scale || layer.parent || layer.threeDLayer || position.dimensionsSeparated) { skipped += 1; continue; }
    try {
      if (csTrim(position.expression) || csTrim(scale.expression)) { skipped += 1; continue; }
    } catch (error) {}
    positionValue = csArray(position.valueAtTime(comp.time, true), [0, 0]);
    scaleValue = csArray(scale.valueAtTime(comp.time, true), [100, 100]);
    before = csSourceBoundsInComp(layer, comp.time);
    if (!before || !scaleValue.length || Math.abs(scaleValue[0]) < 0.000001 || Math.abs(scaleValue[1]) < 0.000001) {
      skipped += 1;
      continue;
    }
    /* Position is the anchor's comp location. Scale about the measured center,
       then translate that center to the comp center; rotation needs no special case
       because the same uniform factor is applied to both scale dimensions. */
    newPosition = [
      comp.width / 2 + factor * (positionValue[0] - before.centerX),
      comp.height / 2 + factor * (positionValue[1] - before.centerY)
    ];
    newScale = [scaleValue[0] * factor, scaleValue[1] * factor];
    if (positionValue.length > 2) { newPosition.push(positionValue[2]); }
    if (scaleValue.length > 2) { newScale.push(scaleValue[2] * factor); }
    csSetPropertyAtTime(scale, newScale, comp.time);
    csSetPropertyAtTime(position, newPosition, comp.time);
    after = csSourceBoundsInComp(layer, comp.time);
    if (!after || Math.abs(after.centerX - comp.width / 2) > tolerance || Math.abs(after.centerY - comp.height / 2) > tolerance) {
      csFail("AE did not center the measured source bounds for " + layer.name + ". Undo this CyberSuit step; masks/effects may require manual alignment.");
    }
    count += 1;
  }
  if (!count) { csFail("No measurable, unparented 2D layers with unified transforms and editable Position/Scale were found."); }
  return { resized: count, skipped: skipped, percent: percent, bounds: "source", readback: true };
}
function csShiftPositionProperty(property, dx, dy, separatedAxis) {
  var i;
  var d;
  var value;
  var actual;
  var changed;
  var expected;
  var delta;
  var tolerance = 0.0001;
  if (separatedAxis) {
    delta = separatedAxis === "x" ? dx : dy;
    if (property.numKeys > 0) {
      for (i = 1; i <= property.numKeys; i += 1) {
        expected = csNumber(property.keyValue(i), 0) + delta;
        property.setValueAtKey(i, expected);
        if (Math.abs(csNumber(property.keyValue(i), NaN) - expected) > tolerance) { csFail("AE did not retain a separated Position keyframe offset. Undo the CyberSuit step."); }
      }
    } else {
      expected = csNumber(property.value, 0) + delta;
      property.setValue(expected);
      if (Math.abs(csNumber(property.value, NaN) - expected) > tolerance) { csFail("AE did not retain a separated Position offset. Undo the CyberSuit step."); }
    }
    return;
  }
  if (property.numKeys > 0) {
    for (i = 1; i <= property.numKeys; i += 1) {
      value = csArray(property.keyValue(i), [0, 0]);
      changed = [value[0] + dx, value[1] + dy];
      if (value.length > 2) { changed.push(value[2]); }
      property.setValueAtKey(i, changed);
      actual = csArray(property.keyValue(i), []);
      if (actual.length !== changed.length) { csFail("AE changed the Position dimension count. Undo the CyberSuit step."); }
      for (d = 0; d < changed.length; d += 1) {
        if (Math.abs(actual[d] - changed[d]) > tolerance) { csFail("AE did not retain a Position keyframe offset. Undo the CyberSuit step."); }
      }
    }
  } else {
    value = csArray(property.value, [0, 0]);
    changed = [value[0] + dx, value[1] + dy];
    if (value.length > 2) { changed.push(value[2]); }
    property.setValue(changed);
    actual = csArray(property.value, []);
    if (actual.length !== changed.length) { csFail("AE changed the Position dimension count. Undo the CyberSuit step."); }
    for (d = 0; d < changed.length; d += 1) {
      if (Math.abs(actual[d] - changed[d]) > tolerance) { csFail("AE did not retain a Position offset. Undo the CyberSuit step."); }
    }
  }
}
function csReframeComp(args) {
  var comp = csComp();
  var width = Math.round(csNumber(args.width, comp.width));
  var height = Math.round(csNumber(args.height, comp.height));
  var center = args.center !== false;
  var oldWidth = comp.width;
  var oldHeight = comp.height;
  var dx = (width - oldWidth) / 2;
  var dy = (height - oldHeight) / 2;
  var shifted = 0;
  var skipped = 0;
  var i;
  var layer;
  var position;
  var xProperty;
  var yProperty;
  if (width < 4 || width > 30000 || height < 4 || height > 30000) { csFail("Comp dimensions must be between 4 and 30000 pixels."); }
  comp.width = width;
  comp.height = height;
  if (comp.width !== width || comp.height !== height) { csFail("AE did not retain the requested comp dimensions. Undo the CyberSuit step."); }
  if (center) {
    for (i = 1; i <= comp.numLayers; i += 1) {
      layer = comp.layer(i);
      position = csPosition(layer);
      if (!position || layer.parent) { skipped += 1; continue; }
      try {
        if (csTrim(position.expression)) { skipped += 1; continue; }
      } catch (error) {}
      if (position.dimensionsSeparated) {
        xProperty = csTransformProp(layer, ["ADBE Position_0", "X Position"]);
        yProperty = csTransformProp(layer, ["ADBE Position_1", "Y Position"]);
        if (xProperty) { csShiftPositionProperty(xProperty, dx, dy, "x"); }
        if (yProperty) { csShiftPositionProperty(yProperty, dx, dy, "y"); }
      } else {
        csShiftPositionProperty(position, dx, dy, null);
      }
      shifted += 1;
    }
  }
  return { width: width, height: height, shifted: shifted, skipped: skipped, centered: center };
}
function csProjectFolder(name) {
  var i;
  var item;
  var folder;
  for (i = 1; i <= app.project.numItems; i += 1) {
    item = app.project.item(i);
    if (csIsFolder(item) && item.name === name && item.parentFolder === app.project.rootFolder) { return item; }
  }
  folder = app.project.items.addFolder(name);
  folder.parentFolder = app.project.rootFolder;
  return folder;
}
function csTidyProject(args) {
  var folders = {
    comps: csProjectFolder("Comps"),
    footage: csProjectFolder("Footage"),
    audio: csProjectFolder("Audio"),
    solids: csProjectFolder("Solids"),
    images: csProjectFolder("Images")
  };
  var counts = { comps: 0, footage: 0, audio: 0, solids: 0, images: 0 };
  var items = [];
  var moved = 0;
  var preservedNested = 0;
  var i;
  var item;
  var file;
  var extension;
  var target;
  var category;
  var mainSource;
  for (i = 1; i <= app.project.numItems; i += 1) { items.push(app.project.item(i)); }
  for (i = 0; i < items.length; i += 1) {
    item = items[i];
    if (csIsFolder(item)) { continue; }
    /* Only sort root-level items. Never flatten a user's existing subfolders. */
    if (item.parentFolder !== app.project.rootFolder) { preservedNested += 1; continue; }
    target = null;
    category = "";
    if (csIsComp(item)) {
      target = folders.comps; category = "comps";
    } else if (csIsFootage(item)) {
      mainSource = null;
      try { mainSource = item.mainSource; } catch (error) {}
      try {
        if (mainSource && mainSource instanceof SolidSource) { target = folders.solids; category = "solids"; }
      } catch (error2) {}
      if (!target) {
        file = null;
        try { file = item.file; } catch (error3) {}
        extension = file ? file.name.split(".").pop().toLowerCase() : "";
        if (item.hasAudio && !item.hasVideo) { target = folders.audio; category = "audio"; }
        else if (/^(png|jpe?g|psd|tiff?|bmp|gif|webp)$/.test(extension)) { target = folders.images; category = "images"; }
        else { target = folders.footage; category = "footage"; }
      }
    }
    if (target && category) {
      item.parentFolder = target;
      counts[category] += 1;
      moved += 1;
    }
  }
  return { counts: counts, moved: moved, preservedNested: preservedNested, folders: ["Comps", "Footage", "Audio", "Solids", "Images"] };
}
function csPurgeCaches(args) {
  if (typeof PurgeTarget === "undefined") { csFail("This AE version does not expose PurgeTarget.ALL_CACHES."); }
  app.purge(PurgeTarget.ALL_CACHES);
  return { purged: true };
}

/* Public dispatcher: all calls are ES3-safe and wrapped in one undo group. */
var CyberSuit = (function () {
  var api = {
    getContext: csGetContext,
    getSelectionContext: csGetSelectionContext,
    getAudioExportSpec: csGetAudioExportSpec,
    renderCompAudio: csRenderCompAudio,
    getTextLayerStyle: csGetTextLayerStyle,
    createCaptions: csCreateCaptions,
    prepareAutoTrack: csPrepareAutoTrack,
    importAudioAtPlayhead: csImportAudioAtPlayhead,
    importMediaAtPlayhead: csImportMediaAtPlayhead,
    exportFramePng: csExportFramePng,
    createTransition: csCreateTransition,
    applyPreset: csApplyPreset,
    moveToPlayhead: csMoveToPlayhead,
    staircaseLayers: csStaircaseLayers,
    precomposeEach: csPrecomposeEach,
    unprecomposeSelected: csUnprecomposeSelected,
    duplicateComp: csDuplicateComp,
    splitTextByWords: csSplitTextByWords,
    bulkRename: csBulkRename,
    fixFrameBlendEdges: csFixFrameBlendEdges,
    addReverb: csAddReverb,
    adjustGain: csAdjustGain,
    balanceBrightness: csBalanceBrightness,
    splitAtCuts: csSplitAtCuts,
    applyBezierEase: csApplyBezierEase,
    toggleMotionExpression: csToggleMotionExpression,
    applyExpression: csApplyExpression,
    runUserScript: csRunUserScript,
    queueH264: csQueueH264,
    saveFramePng: csSaveFramePng,
    resizeCenterSelected: csResizeCenterSelected,
    reframeComp: csReframeComp,
    tidyProject: csTidyProject,
    purgeCaches: csPurgeCaches
  };
  function invoke(name, argsJson) {
    var began = false;
    var result;
    var args;
    try {
      args = CSJSON.parse(argsJson || "{}");
      if (!api[name] || typeof api[name] !== "function") { csFail("Unknown CyberSuit host function: " + name); }
      app.beginUndoGroup("CyberSuit · " + name);
      began = true;
      result = api[name](args || {});
      app.endUndoGroup();
      began = false;
      return CSJSON.stringify({ ok: true, result: result === undefined ? null : result });
    } catch (error) {
      if (began) {
        try { app.endUndoGroup(); } catch (endError) {}
      }
      return CSJSON.stringify({ ok: false, error: csError(error) });
    }
  }
  return { invoke: invoke };
}());
