/* CyberSuit AI provider router, local media helpers, and transcript normalization.
 * No SDKs, credentials, CDNs, or build step. Public NexRay is the default for
 * code/chat/media; Groq and Deepgram remain optional bring-your-own-key services.
 */
(function (global) {
  "use strict";

  var STORE_PREFIX = "cybersuit.";
  var NEXRAY_ROOT = "https://api.nexray.eu.cc";
  var MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;
  var CODE_MODELS = ["qwen3-coder", "deepseek-v3.1", "kimi-k2.1", "glm-4.6"];
  var MEDIA_MIME_EXTENSIONS = {
    "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/wave": ".wav",
    "audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/mp4": ".m4a",
    "audio/aac": ".aac", "audio/aiff": ".aiff", "audio/x-aiff": ".aiff",
    "image/png": ".png", "image/jpeg": ".jpg", "image/pjpeg": ".jpg",
    "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4",
    "video/quicktime": ".mov", "video/webm": ".webm", "audio/webm": ".webm"
  };

  var CyberSuitStore = {
    get: function (key, fallback) {
      try {
        var raw = global.localStorage.getItem(STORE_PREFIX + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (error) {
        return fallback;
      }
    },
    set: function (key, value) {
      try {
        global.localStorage.setItem(STORE_PREFIX + key, JSON.stringify(value));
        return true;
      } catch (error) {
        return false;
      }
    },
    remove: function (key) {
      try {
        global.localStorage.removeItem(STORE_PREFIX + key);
        return true;
      } catch (error) {
        return false;
      }
    }
  };

  function asString(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function trim(value) {
    return asString(value).replace(/^\s+|\s+$/g, "");
  }

  function finiteNumber(value, fallback) {
    var number = Number(value);
    return isFinite(number) ? number : fallback;
  }

  function cleanWord(word) {
    word = word || {};
    var result = {
      word: asString(word.punctuated_word || word.word || word.text).replace(/^\s+|\s+$/g, ""),
      start: Math.max(0, finiteNumber(word.start, 0)),
      end: Math.max(0, finiteNumber(word.end, finiteNumber(word.start, 0))),
      confidence: finiteNumber(word.confidence, 1),
      highlight: !!word.highlight
    };
    if (!result.word) { result.word = "…"; }
    if (result.end < result.start) { result.end = result.start; }
    if (word.speaker !== undefined) { result.speaker = word.speaker; }
    return result;
  }

  function parseJSONText(text) {
    var value = trim(text);
    value = value.replace(/^```(?:json|javascript|js|jsx)?\s*/i, "").replace(/\s*```$/, "");
    try {
      return JSON.parse(value);
    } catch (firstError) {
      var open = value.indexOf("{");
      var close = value.lastIndexOf("}");
      if (open >= 0 && close > open) {
        return JSON.parse(value.substring(open, close + 1));
      }
      throw firstError;
    }
  }

  function isObject(value) {
    return value && typeof value === "object";
  }

  /* Extract text from the different envelopes used by public and BYOK APIs. */
  function textFromValue(value, depth) {
    var keys;
    var i;
    var result;
    depth = depth || 0;
    if (depth > 10 || value === undefined || value === null) { return ""; }
    if (typeof value === "string") { return value; }
    if (typeof value === "number" || typeof value === "boolean") { return String(value); }
    if (Object.prototype.toString.call(value) === "[object Array]") {
      for (i = 0; i < value.length; i += 1) {
        result = textFromValue(value[i], depth + 1);
        if (trim(result)) { return result; }
      }
      return "";
    }
    if (!isObject(value)) { return ""; }
    keys = ["result", "response", "text", "message", "content", "output", "data",
      "answer", "completion", "choices", "code", "expression", "script", "corrected",
      "translation", "summary", "prompt"];
    for (i = 0; i < keys.length; i += 1) {
      if (Object.prototype.hasOwnProperty.call(value, keys[i])) {
        result = textFromValue(value[keys[i]], depth + 1);
        if (trim(result)) { return result; }
      }
    }
    /* Some providers use an arbitrary single-value envelope. Do not mistake a
       media URL for generated text, but still support unfamiliar text fields. */
    for (var key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) { continue; }
      if (/^(?:url|audio|image|video|media|file|download|link|base64|bytes)$/i.test(key)) { continue; }
      result = textFromValue(value[key], depth + 1);
      if (trim(result)) { return result; }
    }
    return "";
  }

  function notesFromValue(value, depth) {
    var keys = ["notes", "note", "explanation", "description"];
    var i;
    var result;
    depth = depth || 0;
    if (depth > 6 || !isObject(value)) { return ""; }
    for (i = 0; i < keys.length; i += 1) {
      if (typeof value[keys[i]] === "string" && trim(value[keys[i]])) { return trim(value[keys[i]]); }
    }
    for (var key in value) {
      if (!Object.prototype.hasOwnProperty.call(value, key) || !isObject(value[key])) { continue; }
      result = notesFromValue(value[key], depth + 1);
      if (result) { return result; }
    }
    return "";
  }

  function codeFromValue(value, kind) {
    var text = textFromValue(value);
    var parsed = null;
    var direct = "";
    var match;
    var blocks;
    var i;
    if (isObject(value)) {
      direct = asString(value[kind] || value.code || "");
      if (!direct && isObject(value.result)) { direct = asString(value.result[kind] || value.result.code || ""); }
      if (!direct && isObject(value.data)) { direct = asString(value.data[kind] || value.data.code || ""); }
    }
    if (!direct) {
      try {
        parsed = parseJSONText(text);
        if (isObject(parsed)) {
          direct = asString(parsed[kind] || parsed.code || parsed.text || "");
          if (!direct && isObject(parsed.result)) { direct = asString(parsed.result[kind] || parsed.result.code || ""); }
        }
      } catch (error) { /* Plain code and prose are valid provider responses. */ }
    }
    if (!direct) {
      blocks = [];
      var fence = /```([^\n`]*)\n?([\s\S]*?)```/gi;
      while ((match = fence.exec(text))) { blocks.push({ language: match[1], code: match[2] }); }
      for (i = 0; i < blocks.length; i += 1) {
        if (/javascript|js|jsx|extendscript|expression/i.test(blocks[i].language)) {
          direct = blocks[i].code;
          break;
        }
      }
      if (!direct && blocks.length) { direct = blocks[0].code; }
    }
    if (!direct) { direct = text; }
    direct = trim(direct);
    if (!direct) { throw new Error("The provider returned no " + kind + ". Please rephrase the request."); }
    return { code: direct, notes: notesFromValue(value) || notesFromValue(parsed) };
  }

  function mediaAscii(bytes, start, length) {
    var result = "";
    var i;
    for (i = 0; i < length; i += 1) { result += String.fromCharCode(bytes[start + i]); }
    return result;
  }

  function matchesMediaSignature(bytes, extension) {
    var ext = asString(extension).toLowerCase();
    var length = bytes ? bytes.length : 0;
    if (ext === ".png") {
      return length >= 8 && bytes[0] === 137 && mediaAscii(bytes, 1, 3) === "PNG" &&
        bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10;
    }
    if (ext === ".jpg" || ext === ".jpeg") { return length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255; }
    if (ext === ".gif") { return length >= 6 && /^(?:GIF87a|GIF89a)$/.test(mediaAscii(bytes, 0, 6)); }
    if (ext === ".wav") { return length >= 12 && mediaAscii(bytes, 0, 4) === "RIFF" && mediaAscii(bytes, 8, 4) === "WAVE"; }
    if (ext === ".aif" || ext === ".aiff") {
      return length >= 12 && mediaAscii(bytes, 0, 4) === "FORM" && /^(?:AIFF|AIFC)$/.test(mediaAscii(bytes, 8, 4));
    }
    if (ext === ".webp") { return length >= 12 && mediaAscii(bytes, 0, 4) === "RIFF" && mediaAscii(bytes, 8, 4) === "WEBP"; }
    if (ext === ".mp4" || ext === ".mov" || ext === ".m4a") { return length >= 12 && mediaAscii(bytes, 4, 4) === "ftyp"; }
    if (ext === ".webm") { return length >= 4 && bytes[0] === 26 && bytes[1] === 69 && bytes[2] === 223 && bytes[3] === 163; }
    if (ext === ".mp3") {
      return length >= 3 && (mediaAscii(bytes, 0, 3) === "ID3" || (length >= 2 && bytes[0] === 255 && (bytes[1] & 224) === 224));
    }
    if (ext === ".aac") {
      return length >= 3 && (mediaAscii(bytes, 0, 3) === "ID3" || (length >= 2 && bytes[0] === 255 && (bytes[1] & 246) === 240));
    }
    return false;
  }

  function validateMediaBytes(bytes, contentType, extension) {
    var type = asString(contentType).toLowerCase().split(";")[0].replace(/^\s+|\s+$/g, "");
    var expectedExtension = asString(extension).toLowerCase() || MEDIA_MIME_EXTENSIONS[type] || "";
    var i = 0;
    var first = "";
    var printable = 0;
    var sample;
    var header = "";
    if (!bytes || !bytes.length) { throw new Error("The provider returned an empty media file."); }
    if (/^text\//.test(type) || /(?:json|xml)$/.test(type)) {
      throw new Error("The media URL returned " + (type || "text") + " instead of audio/image/video data.");
    }
    while (i < bytes.length && i < 128 && (bytes[i] === 32 || bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13)) { i += 1; }
    if (i < bytes.length) { first = String.fromCharCode(bytes[i]); }
    if (first === "<" || first === "{" || first === "[") {
      throw new Error("The provider returned an HTML/JSON error instead of media data.");
    }
    sample = Math.min(bytes.length, 4096);
    for (i = 0; i < sample; i += 1) {
      if (bytes[i] === 9 || bytes[i] === 10 || bytes[i] === 13 || (bytes[i] >= 32 && bytes[i] <= 126)) { printable += 1; }
      if (i < 12) { header += String.fromCharCode(bytes[i]); }
    }
    if (sample >= 16 && printable / sample > 0.98 && !/^(?:RIFF|FORM|OggS|ID3|GIF8)/.test(header)) {
      throw new Error("The provider returned text or base64 text instead of recognizable binary media.");
    }
    if (expectedExtension && !matchesMediaSignature(bytes, expectedExtension)) {
      throw new Error("The provider returned bytes that do not match the expected " + expectedExtension.substring(1).toUpperCase() + " media format.");
    }
    return true;
  }

  function normalizeMediaUrl(value) {
    var target = trim(value);
    var authority;
    var hostname;
    var port;
    var labels;
    var i;
    if (!/^https:\/\/[^\s\/?#]+(?:[/?#][^\s]*)?$/i.test(target)) {
      throw new Error("Media URLs must use a valid public HTTPS address.");
    }
    authority = target.replace(/^https:\/\//i, "").split(/[/?#]/)[0];
    if (!authority || authority.indexOf("@") >= 0) { throw new Error("Media URLs cannot contain credentials."); }
    /* Direct IP literals are deliberately excluded. Apart from avoiding local
       addresses, this prevents octal/hex/shorthand and IPv6 parser differentials. */
    if (authority.charAt(0) === "[" || authority.indexOf(":") !== authority.lastIndexOf(":")) {
      throw new Error("IP-literal media hosts are not allowed; use a public HTTPS DNS hostname.");
    }
    port = authority.indexOf(":") >= 0 ? authority.substring(authority.indexOf(":") + 1) : "";
    hostname = (authority.indexOf(":") >= 0 ? authority.substring(0, authority.indexOf(":")) : authority).toLowerCase().replace(/\.$/, "");
    if (authority.indexOf(":") >= 0 && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
      throw new Error("The media URL has an invalid port.");
    }
    labels = hostname.split(".");
    if (!hostname || hostname.length > 253 || labels.length < 2 || hostname === "localhost" ||
        /\.(?:localhost|local|internal|lan|home|corp|intranet)$/.test(hostname) ||
        /^\d+$/.test(labels[labels.length - 1]) || /^0x/i.test(hostname)) {
      throw new Error("Local, intranet, numeric, and IP-literal media hosts are not allowed.");
    }
    for (i = 0; i < labels.length; i += 1) {
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(labels[i])) {
        throw new Error("The media URL has an invalid DNS hostname.");
      }
    }
    return target;
  }

  function dataUri(value) {
    var match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/i.exec(trim(value));
    if (!match) { return null; }
    return { mimeType: match[1] || "application/octet-stream", base64: match[2] ? match[3] : "", text: match[2] ? "" : match[3] };
  }

  function mediaFromValue(value, depth, hint) {
    var keys;
    var i;
    var result;
    var parsed;
    var text;
    depth = depth || 0;
    hint = hint || "";
    if (depth > 10 || value === undefined || value === null) { return null; }
    if (typeof value === "string") {
      text = trim(value);
      if (/^https?:\/\/\S+$/i.test(text)) { return { url: text }; }
      parsed = dataUri(text);
      if (parsed) { return parsed; }
      var compact = text.replace(/[\r\n]/g, "");
      if (hint && /base64|audio|image|video|media|file|bytes|url|data|result|response|message|content|output/i.test(hint) &&
          compact.length > 16 && !/\s/.test(compact) && /^[a-z0-9+\/_-]+={0,2}$/i.test(compact) && compact.replace(/=+$/, "").length % 4 !== 1) {
        return { base64: compact };
      }
      return null;
    }
    if (Object.prototype.toString.call(value) === "[object Array]") {
      for (i = 0; i < value.length; i += 1) {
        result = mediaFromValue(value[i], depth + 1, hint);
        if (result) { return result; }
      }
      return null;
    }
    if (!isObject(value)) { return null; }
    if (typeof value.base64 === "string" && value.base64) {
      return { base64: value.base64, mimeType: value.mimeType || value.contentType || value.type || "" };
    }
    keys = ["url", "audio", "image", "video", "media", "file", "download", "link",
      "data", "result", "response", "output", "message", "content", "bytes"];
    for (i = 0; i < keys.length; i += 1) {
      if (!Object.prototype.hasOwnProperty.call(value, keys[i])) { continue; }
      result = mediaFromValue(value[keys[i]], depth + 1, keys[i]);
      if (result) {
        if (!result.mimeType && value.mimeType) { result.mimeType = value.mimeType; }
        return result;
      }
    }
    return null;
  }

  function timestampSeconds(value) {
    var parts = trim(value).replace(",", ".").split(":");
    var seconds;
    if (parts.length === 3) {
      seconds = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    } else if (parts.length === 2) {
      seconds = Number(parts[0]) * 60 + Number(parts[1]);
    } else {
      seconds = Number(parts[0]);
    }
    if (!isFinite(seconds)) { return NaN; }
    /* Number() includes a decimal fraction in the final component. */
    return Math.max(0, seconds);
  }

  function wordsInCue(text, start, end, frameRate) {
    var clean = asString(text).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/^\s+|\s+$/g, "");
    var tokens = clean ? clean.split(" ") : [];
    var weights = [];
    var total = 0;
    var duration = Math.max(0, end - start);
    var minimum = 1 / Math.max(1, finiteNumber(frameRate, 30));
    var words = [];
    var cursor = start;
    var i;
    var weight;
    var wordEnd;
    if (!tokens.length) { return words; }
    if (duration <= 0) { duration = tokens.length * minimum; end = start + duration; }
    for (i = 0; i < tokens.length; i += 1) {
      weight = Math.max(1, tokens[i].replace(/[^a-zA-Z0-9\u00c0-\uffff]/g, "").length);
      weights.push(weight);
      total += weight;
    }
    for (i = 0; i < tokens.length; i += 1) {
      wordEnd = i === tokens.length - 1 ? end : cursor + duration * weights[i] / total;
      if (wordEnd <= cursor) { wordEnd = Math.min(end, cursor + minimum); }
      words.push(cleanWord({ word: tokens[i], start: cursor, end: wordEnd, confidence: 1, highlight: false }));
      cursor = wordEnd;
    }
    return words;
  }

  function transcriptFromText(text, options) {
    var settings = options || {};
    var source = asString(text).replace(/\r\n?/g, "\n");
    var offset = Math.max(0, finiteNumber(settings.start, 0));
    var frameRate = finiteNumber(settings.frameRate, 30);
    var lines = source.split("\n");
    var cues = [];
    var words = [];
    var i;
    var j;
    var match;
    var start;
    var end;
    var cueText;
    var totalWeight;
    var duration;
    var cursor;
    var lineWords;
    var weight;
    var lineStart;
    var lineEnd;
    var timing = /^\s*(\d+:\d{2}:\d{2}(?:[.,]\d{1,3})?|\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*(\d+:\d{2}:\d{2}(?:[.,]\d{1,3})?|\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/;
    var invalidCues = 0;
    for (i = 0; i < lines.length; i += 1) {
      match = timing.exec(lines[i]);
      if (!match) {
        if (lines[i].indexOf("-->") >= 0) { invalidCues += 1; }
        continue;
      }
      start = timestampSeconds(match[1]);
      end = timestampSeconds(match[2]);
      cueText = [];
      for (j = i + 1; j < lines.length && lines[j].indexOf("-->") < 0; j += 1) {
        if (/^\s*\d+\s*$/.test(lines[j]) && j + 1 < lines.length && timing.test(lines[j + 1])) { break; }
        if (/^\s*\d+\s*$/.test(lines[j]) && !cueText.length) { continue; }
        cueText.push(lines[j]);
      }
      if (isFinite(start) && isFinite(end) && end > start && trim(cueText.join(" "))) {
        cues.push({ start: start + offset, end: end + offset, text: cueText.join(" ") });
      } else {
        invalidCues += 1;
      }
      i = j - 1;
    }
    if (invalidCues) { throw new Error("SRT contains " + invalidCues + " malformed, empty, or non-positive cue" + (invalidCues === 1 ? "" : "s") + ". Correct the timestamps before creating captions."); }
    if (source.indexOf("-->") >= 0 && !cues.length) { throw new Error("No valid SRT cues were found. Use HH:MM:SS,mmm --> HH:MM:SS,mmm timing lines."); }
    if (cues.length) {
      for (i = 0; i < cues.length; i += 1) {
        words = words.concat(wordsInCue(cues[i].text, cues[i].start, cues[i].end, frameRate));
      }
    } else {
      var plainLines = [];
      for (i = 0; i < lines.length; i += 1) {
        if (trim(lines[i])) { plainLines.push(trim(lines[i])); }
      }
      totalWeight = 0;
      for (i = 0; i < plainLines.length; i += 1) {
        lineWords = plainLines[i].split(/\s+/).length;
        weight = Math.max(1, lineWords);
        totalWeight += weight;
        plainLines[i] = { text: plainLines[i], weight: weight };
      }
      duration = finiteNumber(settings.duration, 0);
      duration = duration > 0 ? Math.max(0.1, duration) : Math.max(1, totalWeight * 0.4);
      cursor = offset;
      for (i = 0; i < plainLines.length; i += 1) {
        lineStart = cursor;
        lineEnd = i === plainLines.length - 1 ? offset + duration : cursor + duration * plainLines[i].weight / totalWeight;
        words = words.concat(wordsInCue(plainLines[i].text, lineStart, lineEnd, frameRate));
        cursor = lineEnd;
      }
    }
    if (!words.length) { throw new Error("Paste a transcript or SRT with at least one word first."); }
    return {
      provider: "Pasted transcript",
      words: words,
      text: words.map(function (word) { return word.word; }).join(" "),
      duration: words[words.length - 1].end - words[0].start,
      timelineOffset: offset,
      localTiming: true
    };
  }

  function CyberSuitAI(options) {
    this.options = options || {};
    this.nodeRequire = this.options.nodeRequire || null;
    this.lastProvider = "";
  }

  CyberSuitAI.prototype.settings = function () {
    if (typeof this.options.getSettings === "function") {
      return this.options.getSettings() || {};
    }
    return CyberSuitStore.get("settings", {});
  };

  CyberSuitAI.prototype.key = function (name) {
    var settings = this.settings();
    var value = trim(settings[name] || "");
    if (!value) {
      throw new Error(name === "groqKey" ?
        "Add your Groq API key in Settings first, or continue with Public AI." :
        "Add your Deepgram API key in Settings first.");
    }
    return value;
  };

  CyberSuitAI.prototype.providerMode = function () {
    var settings = this.settings();
    if (settings.groqKey && settings.deepgramKey) { return "Groq + Deepgram Active"; }
    if (settings.groqKey) { return "Groq Active · Public Media"; }
    if (settings.deepgramKey) { return "Deepgram Active · Public AI"; }
    return "Public AI";
  };

  CyberSuitAI.prototype.fetchResponse = function (url, options, timeoutMs, consume) {
    var controller = null;
    var timer = null;
    var cancelBody = null;
    var requestOptions = {};
    var source = options || {};
    var timeout = timeoutMs || 120000;
    var promise;
    var timeoutPromise;
    if (typeof global.fetch !== "function") {
      return Promise.reject(new Error("This CEP runtime does not provide fetch. Reload CyberSuit in a supported After Effects CEP 9+ host."));
    }
    Object.keys(source).forEach(function (key) { requestOptions[key] = source[key]; });
    if (!requestOptions.redirect) { requestOptions.redirect = "error"; }
    if (typeof global.AbortController === "function") {
      controller = new global.AbortController();
      requestOptions.signal = controller.signal;
    }
    try {
      promise = global.fetch(url, requestOptions);
    } catch (error) {
      return Promise.reject(error);
    }
    function clearTimer() {
      if (timer) { global.clearTimeout(timer); timer = null; }
      cancelBody = null;
    }
    function failed(error) {
      clearTimer();
      if (error && error.name === "AbortError") { throw new Error("The AI request was cancelled or timed out."); }
      throw error;
    }
    timeoutPromise = new Promise(function (resolve, reject) {
      timer = global.setTimeout(function () {
        if (controller) { try { controller.abort(); } catch (error) {} }
        if (cancelBody) { try { cancelBody(); } catch (error2) {} }
        reject(new Error("The AI request timed out while reading the response. Check your connection and try again."));
      }, timeout);
    });
    return Promise.race([promise, timeoutPromise]).then(function (response) {
      var bodyPromise;
      if (typeof consume !== "function") { clearTimer(); return response; }
      try {
        bodyPromise = consume(response, function (cancel) { cancelBody = cancel; });
      } catch (error) {
        bodyPromise = Promise.reject(error);
      }
      /* Keep the same deadline active until the body has been consumed. */
      return Promise.race([Promise.resolve(bodyPromise), timeoutPromise]).then(function (value) {
        clearTimer();
        return value;
      }, failed);
    }, failed);
  };

  CyberSuitAI.prototype.request = function (url, options, timeoutMs) {
    var self = this;
    return this.fetchResponse(url, options, timeoutMs, function (response) {
      return response.text().then(function (text) {
        var data = {};
        if (text) {
          try { data = JSON.parse(text); } catch (error) { data = { raw: text }; }
        }
        if (response.ok === false) {
          var apiMessage = data.error && data.error.message ? data.error.message :
            (data.message || data.error || data.raw || ("HTTP " + response.status));
          throw new Error(asString(apiMessage).substring(0, 500));
        }
        return data;
      });
    });
  };

  CyberSuitAI.prototype.requestBuffer = function (url, options, timeoutMs, maxBytes) {
    var limit = maxBytes || this.options.maxDownloadBytes || MAX_DOWNLOAD_BYTES;
    return this.fetchResponse(url, options, timeoutMs, function (response, registerCancel) {
      var contentType;
      var declared;
      function sizeError() { return new Error("The media file exceeds CyberSuit's 100 MB download limit."); }
      function finish(bytes) {
        if (bytes.length > limit) { throw sizeError(); }
        validateMediaBytes(bytes, contentType);
        return { bytes: bytes, contentType: contentType };
      }
      function joinChunks(chunks, total) {
        var bytes = new Uint8Array(total);
        var offset = 0;
        var i;
        for (i = 0; i < chunks.length; i += 1) {
          bytes.set(chunks[i], offset);
          offset += chunks[i].length;
        }
        return finish(bytes);
      }
      function readStream() {
        var reader = response.body.getReader();
        if (typeof registerCancel === "function") {
          registerCancel(function () { try { reader.cancel(); } catch (error) {} });
        }
        var chunks = [];
        var total = 0;
        function pump() {
          return reader.read().then(function (part) {
            if (part.done) { return joinChunks(chunks, total); }
            if (!part.value || !part.value.length) { return pump(); }
            total += part.value.length;
            if (total > limit) {
              try { reader.cancel(); } catch (error) {}
              throw sizeError();
            }
            chunks.push(part.value);
            return pump();
          });
        }
        return pump();
      }
      if (response.ok === false) {
        return response.text().then(function (text) {
          throw new Error("Media download failed (HTTP " + response.status + "): " + trim(text).substring(0, 300));
        });
      }
      contentType = response.headers && typeof response.headers.get === "function" ? response.headers.get("Content-Type") || "" : "";
      declared = response.headers && typeof response.headers.get === "function" ? Number(response.headers.get("Content-Length")) : 0;
      if (declared > limit) { throw sizeError(); }
      if (response.body && typeof response.body.getReader === "function") { return readStream(); }
      if (typeof response.arrayBuffer !== "function") {
        throw new Error("This CEP runtime cannot read binary media. Reload with a newer CEP runtime.");
      }
      return response.arrayBuffer().then(function (buffer) { return finish(new Uint8Array(buffer)); });
    });
  };

  CyberSuitAI.prototype.fileBlob = function (filePath, mimeType) {
    if (!this.nodeRequire) {
      throw new Error("Local file access is unavailable. Reload the panel with Node.js enabled in CSXS/manifest.xml.");
    }
    var fs = this.nodeRequire("fs");
    var data = fs.readFileSync(filePath);
    var bytes = new Uint8Array(data.length);
    for (var i = 0; i < data.length; i += 1) { bytes[i] = data[i]; }
    return new Blob([bytes], { type: mimeType || "audio/wav" });
  };

  CyberSuitAI.prototype.tempDirectory = function () {
    if (!this.nodeRequire) { throw new Error("Node.js is unavailable. Enable mixed context to save generated media."); }
    var path = this.nodeRequire("path");
    var os = this.nodeRequire("os");
    var fs = this.nodeRequire("fs");
    var directory = path.join(os.tmpdir(), "cybersuite");
    function makeDirectory(target) {
      var parent;
      if (fs.existsSync(target)) { return; }
      parent = path.dirname(target);
      if (parent && parent !== target) { makeDirectory(parent); }
      try { fs.mkdirSync(target); } catch (error) { if (!fs.existsSync(target)) { throw error; } }
    }
    makeDirectory(directory);
    return directory;
  };

  CyberSuitAI.prototype.saveBytes = function (bytes, extension, prefix) {
    if (!this.nodeRequire) { throw new Error("Node.js is unavailable. Enable mixed context to save generated media."); }
    var path = this.nodeRequire("path");
    var fs = this.nodeRequire("fs");
    var safeExtension = /^\.[a-z0-9]{1,8}$/i.test(extension || "") ? extension.toLowerCase() : ".bin";
    var allowed = /^\.(?:wav|mp3|m4a|aac|aiff?|png|jpe?g|webp|gif|mp4|mov|webm)$/i;
    if (!allowed.test(safeExtension)) { throw new Error("The provider returned an unsupported media type."); }
    validateMediaBytes(bytes, "");
    if (bytes.length > MAX_DOWNLOAD_BYTES) { throw new Error("The media file exceeds CyberSuit's 100 MB download limit."); }
    var filePath = path.join(this.tempDirectory(), "cs-" + (prefix || "media") + "-" + Date.now() + "-" + Math.floor(Math.random() * 1000000) + safeExtension);
    var BufferConstructor = this.nodeRequire("buffer").Buffer;
    var buffer = BufferConstructor.from ? BufferConstructor.from(bytes) : new BufferConstructor(bytes);
    var writeCompleted = false;
    try {
      validateMediaBytes(bytes, "", safeExtension);
      fs.writeFileSync(filePath, buffer, { flag: "wx" });
      writeCompleted = true;
      if (!fs.existsSync(filePath) || fs.statSync(filePath).size !== bytes.length) {
        throw new Error("CyberSuit could not save the complete generated media file.");
      }
      return filePath;
    } catch (error) {
      /* wx protects collisions; never remove a pre-existing file after EEXIST. */
      try { if ((writeCompleted || !error || error.code !== "EEXIST") && fs.existsSync(filePath)) { fs.unlinkSync(filePath); } } catch (cleanupError) {}
      throw error;
    }
  };

  CyberSuitAI.prototype.extensionFor = function (url, contentType, fallback) {
    var cleanUrl = asString(url).split(/[?#]/)[0];
    var match = /\.([a-z0-9]{1,5})$/i.exec(cleanUrl);
    var type = asString(contentType).toLowerCase().split(";")[0].replace(/^\s+|\s+$/g, "");
    /* A specific MIME type is stronger evidence than a misleading URL suffix. */
    if (MEDIA_MIME_EXTENSIONS[type]) { return MEDIA_MIME_EXTENSIONS[type]; }
    if (match && /^\.(?:wav|mp3|m4a|aac|aiff?|png|jpe?g|webp|gif|mp4|mov|webm)$/i.test("." + match[1])) { return "." + match[1].toLowerCase(); }
    return fallback || ".bin";
  };

  CyberSuitAI.prototype.decodeBase64 = function (value) {
    var clean = asString(value).replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
    while (clean.length % 4) { clean += "="; }
    if (clean.length > MAX_DOWNLOAD_BYTES * 1.4) { throw new Error("The base64 media exceeds CyberSuit's 100 MB download limit."); }
    var binary;
    var bytes;
    var i;
    if (!clean || !/^[a-z0-9+\/]+={0,2}$/i.test(clean)) { throw new Error("The provider returned invalid base64 media."); }
    if (typeof global.atob === "function") {
      binary = global.atob(clean);
      bytes = new Uint8Array(binary.length);
      for (i = 0; i < binary.length; i += 1) { bytes[i] = binary.charCodeAt(i); }
      return bytes;
    }
    if (this.nodeRequire) {
      var BufferConstructor = this.nodeRequire("buffer").Buffer;
      return new Uint8Array(BufferConstructor.from(clean, "base64"));
    }
    throw new Error("Base64 media decoding is unavailable in this runtime.");
  };

  CyberSuitAI.prototype.download = function (url, options) {
    var self = this;
    var settings = options || {};
    var target;
    try { target = normalizeMediaUrl(url); } catch (error) { return Promise.reject(error); }
    return this.requestBuffer(target, { method: "GET", credentials: "omit" }, settings.timeoutMs || 180000, settings.maxBytes).then(function (result) {
      var extension = self.extensionFor(target, result.contentType, settings.extension);
      var filePath = self.saveBytes(result.bytes, extension, settings.prefix || "download");
      return { filePath: filePath, url: target, contentType: result.contentType, size: result.bytes.length };
    });
  };

  CyberSuitAI.prototype.nexrayBase = function () {
    var configured = trim(this.options.nexrayBase || this.settings().nexrayBase || NEXRAY_ROOT).replace(/\/+$/, "");
    if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(configured)) {
      throw new Error("NexRay base URL must be a valid HTTPS origin.");
    }
    return configured;
  };

  CyberSuitAI.prototype.nexrayUrl = function (path, params) {
    var query = [];
    var key;
    params = params || {};
    for (key in params) {
      if (Object.prototype.hasOwnProperty.call(params, key) && params[key] !== undefined && params[key] !== null && params[key] !== "") {
        query.push(encodeURIComponent(key) + "=" + encodeURIComponent(asString(params[key])));
      }
    }
    return this.nexrayBase() + path + (query.length ? "?" + query.join("&") : "");
  };

  CyberSuitAI.prototype.nexrayRequest = function (path, params, options) {
    var settings = options || {};
    return this.request(this.nexrayUrl(path, params), {
      method: settings.method || "GET",
      headers: settings.headers || {},
      body: settings.body,
      credentials: "omit"
    }, settings.timeoutMs || 12000);
  };

  CyberSuitAI.prototype.publicChat = function (prompt, timeoutMs) {
    var self = this;
    var settings = this.settings();
    var routes = [
      { name: "heck", path: "/ai/heck", model: "openai/gpt-4o-mini" },
      { name: "duck", path: "/ai/duck", model: "gpt-4o-mini" },
      { name: "deepseek", path: "/ai/deepseek", model: settings.publicDeepseekModel || "" },
      { name: "gemini", path: "/ai/gemini", model: settings.publicGeminiModel || "" }
    ];
    var errors = [];
    var index = 0;
    function attempt() {
      if (index >= routes.length) {
        throw new Error("Public AI could not complete the request. " + errors.join(" | ").substring(0, 700));
      }
      var route = routes[index++];
      var params = { text: prompt };
      if (route.model) { params.model = route.model; }
      return self.nexrayRequest(route.path, params, { timeoutMs: timeoutMs || 12000 }).then(function (data) {
        var content = trim(textFromValue(data));
        if (!content) { return attemptWithError(new Error(route.name + " returned an empty response")); }
        self.lastProvider = "NexRay " + route.name;
        return { text: content, provider: self.lastProvider, route: route.name };
      }, function (error) { return attemptWithError(error); });
    }
    function attemptWithError(error) {
      errors.push(error && error.message ? error.message : asString(error));
      return attempt();
    }
    try {
      return Promise.resolve(attempt());
    } catch (error) {
      return Promise.reject(error);
    }
  };

  CyberSuitAI.prototype.transcribeDeepgram = function (filePath) {
    var settings = this.settings();
    var model = asString(settings.deepgramModel || "nova-2").replace(/[^a-zA-Z0-9_-]/g, "") || "nova-2";
    var url = "https://api.deepgram.com/v1/listen?smart_format=true&punctuate=true&utterances=true&model=" + encodeURIComponent(model);
    var blob;
    var apiKey;
    try {
      apiKey = this.key("deepgramKey");
      blob = this.fileBlob(filePath, "audio/wav");
    } catch (error) {
      return Promise.reject(error);
    }
    return this.request(url, {
      method: "POST",
      headers: { "Authorization": "Token " + apiKey, "Content-Type": "audio/wav" },
      body: blob
    }, 180000).then(function (data) {
      var results = data.results || {};
      var rawWords = [];
      var utterances = results.utterances || [];
      var i;
      var j;
      for (i = 0; i < utterances.length; i += 1) {
        var utteranceWords = utterances[i].words || [];
        for (j = 0; j < utteranceWords.length; j += 1) { rawWords.push(utteranceWords[j]); }
      }
      if (!rawWords.length && results.channels && results.channels[0] && results.channels[0].alternatives) {
        rawWords = results.channels[0].alternatives[0].words || [];
      }
      var words = [];
      for (i = 0; i < rawWords.length; i += 1) { words.push(cleanWord(rawWords[i])); }
      if (!words.length) { throw new Error("Deepgram returned no word timestamps. Try a clearer audio extract or a shorter work area."); }
      var transcript = results.channels && results.channels[0] && results.channels[0].alternatives ? results.channels[0].alternatives[0].transcript : "";
      return {
        provider: "Deepgram " + model,
        words: words,
        text: transcript || words.map(function (word) { return word.word; }).join(" "),
        duration: finiteNumber(results.duration, words[words.length - 1].end)
      };
    });
  };

  CyberSuitAI.prototype.transcribeGroq = function (filePath) {
    var settings = this.settings();
    var blob;
    var apiKey;
    try {
      apiKey = this.key("groqKey");
      blob = this.fileBlob(filePath, "audio/wav");
    } catch (error) {
      return Promise.reject(error);
    }
    var form = new FormData();
    var filename = filePath.split(/[\\/]/).pop() || "cybersuit.wav";
    form.append("file", blob, filename);
    form.append("model", asString(settings.whisperModel || "whisper-large-v3-turbo"));
    form.append("response_format", "verbose_json");
    form.append("timestamp_granularities[]", "word");
    form.append("temperature", "0");
    return this.request("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", headers: { "Authorization": "Bearer " + apiKey }, body: form
    }, 180000).then(function (data) {
      var rawWords = data.words || [];
      if (!rawWords.length && data.segments) {
        for (var i = 0; i < data.segments.length; i += 1) { rawWords = rawWords.concat(data.segments[i].words || []); }
      }
      var words = [];
      for (var j = 0; j < rawWords.length; j += 1) { words.push(cleanWord(rawWords[j])); }
      if (!words.length) { throw new Error("Groq Whisper returned no word timestamps. Deepgram is recommended for caption timing."); }
      return {
        provider: "Groq Whisper", words: words,
        text: data.text || words.map(function (word) { return word.word; }).join(" "),
        duration: finiteNumber(data.duration, words[words.length - 1].end)
      };
    });
  };

  CyberSuitAI.prototype.transcribe = function (filePath, provider) {
    var self = this;
    var settings = this.settings();
    var selected = provider || "auto";
    if (selected === "deepgram") { return this.transcribeDeepgram(filePath); }
    if (selected === "groq") { return this.transcribeGroq(filePath); }
    if (settings.deepgramKey) {
      return this.transcribeDeepgram(filePath).catch(function (error) {
        if (settings.groqKey && settings.whisperFallback !== false) { return self.transcribeGroq(filePath); }
        throw error;
      });
    }
    if (settings.groqKey) { return this.transcribeGroq(filePath); }
    return Promise.reject(new Error("Audio transcription needs a Deepgram or Groq key. You can instead paste a script, transcript, or SRT below—no key is required."));
  };

  CyberSuitAI.prototype.chat = function (messages, jsonResponse, timeoutMs) {
    var self = this;
    var settings = this.settings();
    var key;
    if (!settings.groqKey) {
      var prompt = (messages || []).map(function (message) {
        return asString(message.role || "user").toUpperCase() + ":\n" + asString(message.content);
      }).join("\n\n");
      if (jsonResponse) { prompt += "\n\nReturn ONLY one valid JSON object, with no markdown or explanatory text."; }
      return this.publicChat(prompt, timeoutMs || 12000).then(function (result) {
        self.lastProvider = result.provider;
        return result.text;
      });
    }
    try { key = this.key("groqKey"); } catch (error) { return Promise.reject(error); }
    var body = {
      model: asString(settings.groqModel || "llama-3.3-70b-versatile").replace(/[^a-zA-Z0-9._:-]/g, "") || "llama-3.3-70b-versatile",
      messages: messages,
      temperature: 0.2,
      max_tokens: 2400
    };
    if (jsonResponse) { body.response_format = { type: "json_object" }; }
    return this.request("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }, timeoutMs || 120000).then(function (data) {
      if (!data.choices || !data.choices[0] || !data.choices[0].message) { throw new Error("Groq returned an unexpected response."); }
      self.lastProvider = "Groq";
      return textFromValue(data.choices[0].message.content);
    });
  };

  CyberSuitAI.prototype.polishCaptions = function (words) {
    var self = this;
    if (!words || !words.length) { return Promise.reject(new Error("Transcribe audio or paste a transcript before polishing captions.")); }
    var chunkSize = 320;
    var chunks = [];
    for (var i = 0; i < words.length; i += chunkSize) { chunks.push(words.slice(i, i + chunkSize)); }
    var output = [];
    var chain = Promise.resolve();
    chunks.forEach(function (chunk, chunkIndex) {
      chain = chain.then(function () {
        var messages = [
          { role: "system", content: "You polish captions for video. Return ONLY one JSON object with a words array. The array must contain exactly the same number of entries, in the same order, as the input. Each entry must be {word:string,start:number,end:number,highlight:boolean}. Copy start and end unchanged. Correct obvious transcription phrasing and punctuation without changing timing. Set highlight true only for short punchy emphasis words; do not highlight every word. No markdown." },
          { role: "user", content: JSON.stringify({ chunk: chunkIndex + 1, words: chunk.map(function (word) { return { word: word.word, start: word.start, end: word.end }; }) }) }
        ];
        return self.chat(messages, true).then(function (content) {
          var parsed = parseJSONText(content);
          if (!parsed.words || parsed.words.length !== chunk.length) { throw new Error("The provider changed the caption word count. The original timing was kept; please retry polish."); }
          for (var j = 0; j < chunk.length; j += 1) {
            output.push(cleanWord({
              word: parsed.words[j].word || chunk[j].word,
              start: chunk[j].start, end: chunk[j].end,
              confidence: chunk[j].confidence, highlight: !!parsed.words[j].highlight,
              speaker: chunk[j].speaker
            }));
          }
        });
      });
    });
    return chain.then(function () {
      return {
        provider: (self.lastProvider || "AI") + " caption polish",
        words: output,
        text: output.map(function (word) { return word.word; }).join(" "),
        duration: output.length ? output[output.length - 1].end : 0
      };
    });
  };

  CyberSuitAI.prototype.codePrompt = function (kind, prompt, context) {
    var instruction = kind === "expression" ?
      "You are an After Effects expression engineer. Return ONLY JSON: {expression:string,notes:string}. Write a complete ready-to-paste After Effects expression using ES3-safe JavaScript (var and functions only; no let, const, arrows, modules, or external access). Use the supplied selected-property context. Do not invent properties. Keep the expression self-contained and explain setup in notes." :
      "You are an After Effects ExtendScript engineer. Return ONLY JSON: {script:string,notes:string}. Write a safe self-contained ES3 ExtendScript function body for the current selection. Use var and functions only. Do not use JSON, Node, network APIs, file deletion, application quit, external processes, rendering, or file overwrites. Validate the active comp and selection, avoid infinite loops, and explain assumptions in notes.";
    return instruction + "\n\nREQUEST:\n" + prompt + "\n\nSELECTION CONTEXT:\n" + JSON.stringify(context || {});
  };

  CyberSuitAI.prototype.publicCode = function (kind, prompt, context) {
    var self = this;
    var settings = this.settings();
    var model = asString(settings.coderModel || "qwen3-coder");
    if (CODE_MODELS.indexOf(model) < 0) { model = "qwen3-coder"; }
    return this.nexrayRequest("/ai/llamacoder", {
      text: this.codePrompt(kind, prompt, context), model: model
    }, { timeoutMs: 120000 }).then(function (data) {
      var parsed = codeFromValue(data, kind);
      self.lastProvider = "NexRay llamacoder · " + model;
      return { code: parsed.code, notes: parsed.notes, provider: self.lastProvider };
    });
  };

  CyberSuitAI.prototype.generateExpression = function (prompt, context) {
    var self = this;
    if (!this.settings().groqKey) {
      return this.publicCode("expression", prompt, context).then(function (result) {
        return { expression: result.code, notes: result.notes, provider: result.provider };
      });
    }
    var messages = [
      { role: "system", content: "You are an After Effects expression engineer. Return ONLY JSON: {expression:string,notes:string}. Write ES3-safe JavaScript and use only the supplied selection context." },
      { role: "user", content: JSON.stringify({ request: prompt, selection: context || {} }) }
    ];
    return this.chat(messages, true).then(function (content) {
      var parsed = codeFromValue(content, "expression");
      return { expression: parsed.code, notes: parsed.notes, provider: self.lastProvider || "Groq" };
    });
  };

  CyberSuitAI.prototype.generateScript = function (prompt, context) {
    var self = this;
    if (!this.settings().groqKey) {
      return this.publicCode("script", prompt, context).then(function (result) {
        return { script: result.code, notes: result.notes, provider: result.provider };
      });
    }
    var messages = [
      { role: "system", content: "You are an After Effects ExtendScript engineer. Return ONLY JSON: {script:string,notes:string}. Write a safe ES3 function body; do not use network, file deletion, processes, rendering, or external access." },
      { role: "user", content: JSON.stringify({ request: prompt, selection: context || {} }) }
    ];
    return this.chat(messages, true).then(function (content) {
      var parsed = codeFromValue(content, "script");
      return { script: parsed.code, notes: parsed.notes, provider: self.lastProvider || "Groq" };
    });
  };

  CyberSuitAI.prototype.grammarCheck = function (text) {
    var self = this;
    if (!trim(text)) { return Promise.reject(new Error("Enter text to grammar-check first.")); }
    return this.nexrayRequest("/ai/grammarcheck", { text: text }, { timeoutMs: 12000 }).then(function (data) {
      var result = trim(textFromValue(data));
      if (!result) { throw new Error("NexRay returned an empty grammar-check response."); }
      self.lastProvider = "NexRay grammarcheck";
      return { text: result, provider: self.lastProvider };
    });
  };

  CyberSuitAI.prototype.mediaRoute = function (kind, prompt, options) {
    var settings = this.settings();
    var opts = options || {};
    var ratio = opts.ratio || "16:9";
    if (["16:9", "9:16", "1:1", "4:5", "21:9"].indexOf(ratio) < 0) { ratio = "16:9"; }
    if (kind === "tts") {
      return { path: opts.engine === "dracin" || settings.ttsEngine === "dracin" ? "/ai/dracin-tts" : "/ai/gemini-tts", params: { text: prompt }, prefix: "tts", extension: ".mp3" };
    }
    if (kind === "music") { return { path: "/ai/suno", params: { prompt: prompt }, prefix: "music", extension: ".mp3" }; }
    if (kind === "image") {
      return { path: "/ai/writecreamimg", params: { prompt: prompt, ratio: ratio }, prefix: "image", extension: ".png",
        fallback: { path: "/ai/v1/flux", params: { prompt: prompt }, prefix: "image", extension: ".png" } };
    }
    if (kind === "logo") { return { path: "/ai/sologo", params: { prompt: prompt }, prefix: "logo", extension: ".png" }; }
    if (kind === "video") {
      var veo3 = opts.engine === "veo3" || settings.videoEngine === "veo3";
      var referenceUrl = trim(opts.imageUrl || "");
      if (referenceUrl) { referenceUrl = normalizeMediaUrl(referenceUrl); }
      return { path: veo3 ? "/ai/veo3" : "/ai/veo2", params: { prompt: prompt, image_url: referenceUrl }, prefix: "broll", extension: ".mp4" };
    }
    throw new Error("Unknown generative media tool: " + kind);
  };

  CyberSuitAI.prototype.resolveMedia = function (data, route, kind) {
    var self = this;
    var descriptor = mediaFromValue(data, 0, "");
    var text;
    if (!descriptor) {
      text = trim(textFromValue(data));
      if (/^https?:\/\/\S+$/i.test(text)) { descriptor = { url: text }; }
      else if (dataUri(text)) { descriptor = dataUri(text); }
    }
    if (!descriptor || (!descriptor.url && !descriptor.base64 && !descriptor.text)) {
      return Promise.reject(new Error("NexRay returned no downloadable " + kind + ". The response may require a different model or provider account."));
    }
    if (descriptor.url) {
      return this.download(descriptor.url, { extension: descriptor.extension || route.extension, prefix: route.prefix, timeoutMs: 180000 }).then(function (result) {
        result.kind = kind;
        result.provider = "NexRay " + route.path;
        return result;
      });
    }
    try {
      var bytes = descriptor.base64 ? this.decodeBase64(descriptor.base64) : new Uint8Array([]);
      if (!descriptor.base64 && descriptor.text) {
        /* Non-base64 data URIs are uncommon for media; reject rather than
           silently saving corruption. */
        throw new Error("The provider returned a non-base64 data URI; download the media URL instead.");
      }
      var extension = this.extensionFor("", descriptor.mimeType, route.extension);
      var filePath = this.saveBytes(bytes, extension, route.prefix);
      return Promise.resolve({ filePath: filePath, kind: kind, provider: "NexRay " + route.path, size: bytes.length });
    } catch (error) {
      return Promise.reject(error);
    }
  };

  CyberSuitAI.prototype.generateMedia = function (kind, prompt, options) {
    var self = this;
    var route;
    if (!trim(prompt)) { return Promise.reject(new Error("Describe the media you want to generate first.")); }
    try { route = this.mediaRoute(kind, prompt, options); } catch (error) { return Promise.reject(error); }
    function attempt(current, isFallback) {
      function useFallback(error) {
        if (!isFallback && route.fallback) { return attempt(route.fallback, true); }
        throw error;
      }
      return self.nexrayRequest(current.path, current.params, { timeoutMs: 180000 }).then(function (data) {
        return self.resolveMedia(data, current, kind).catch(useFallback);
      }, useFallback);
    }
    return attempt(route, false);
  };

  CyberSuitAI.prototype.editFrame = function (filePath, prompt, options) {
    var self = this;
    var opts = options || {};
    var blob;
    var form;
    var path = opts.engine === "nanobanana" || this.settings().frameEngine === "nanobanana" ? "/ai/nanobanana" : "/ai/gptimage";
    if (!trim(prompt)) { return Promise.reject(new Error("Describe the frame edit first.")); }
    try {
      blob = this.fileBlob(filePath, "image/png");
      form = new FormData();
      form.append("image", blob, filePath.split(/[\\/]/).pop() || "cybersuit-frame.png");
      form.append("param", prompt);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.nexrayRequest(path, {}, { method: "POST", body: form, timeoutMs: 180000 }).then(function (data) {
      return self.resolveMedia(data, { path: path, prefix: "frame-edit", extension: ".png" }, "frame edit");
    });
  };

  CyberSuitAI.prototype.imageToPrompt = function (url) {
    var self = this;
    var target;
    try { target = normalizeMediaUrl(url); } catch (error) { return Promise.reject(error); }
    return this.nexrayRequest("/ai/image2prompt", { url: target }, { timeoutMs: 120000 }).then(function (data) {
      var result = trim(textFromValue(data));
      if (!result) { throw new Error("NexRay returned no image prompt."); }
      self.lastProvider = "NexRay image2prompt";
      return { text: result, provider: self.lastProvider };
    });
  };

  CyberSuitAI.prototype.transcriptFromText = function (text, options) {
    return transcriptFromText(text, options);
  };

  /* Exported pure helpers make response and timing behavior testable offline. */
  CyberSuitAI.extractText = textFromValue;
  CyberSuitAI.extractCode = codeFromValue;
  CyberSuitAI.normalizeMediaUrl = normalizeMediaUrl;
  CyberSuitAI.validateMediaBytes = validateMediaBytes;
  CyberSuitAI.extractMedia = mediaFromValue;
  CyberSuitAI.transcriptFromText = transcriptFromText;
  CyberSuitAI.timestampSeconds = timestampSeconds;
  CyberSuitAI.codeModels = CODE_MODELS.slice(0);

  global.CyberSuitStore = CyberSuitStore;
  global.CyberSuitAI = CyberSuitAI;
}(window));
