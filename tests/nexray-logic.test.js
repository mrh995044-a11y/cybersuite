/* Offline NexRay/router/media/transcript tests. No live network or credentials. */
"use strict";
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const assert = require("assert");

const PNG = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 1, 2, 3, 4, 5, 6, 7];
const RIFF = [82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69, 0, 0, 0, 0];

function textResponse(data, ok, status) {
  return {
    ok: ok !== false,
    status: status || (ok === false ? 400 : 200),
    text: function () { return Promise.resolve(typeof data === "string" ? data : JSON.stringify(data)); }
  };
}
function binaryResponse(bytes, contentType, declared) {
  const copy = Uint8Array.from(bytes);
  return {
    ok: true,
    status: 200,
    headers: { get: function (name) {
      if (/content-type/i.test(name)) { return contentType || "application/octet-stream"; }
      if (/content-length/i.test(name)) { return declared === undefined ? String(copy.length) : String(declared); }
      return null;
    } },
    arrayBuffer: function () { return Promise.resolve(copy.buffer); }
  };
}
function loadAI(fetchImpl, settings) {
  const requests = [];
  const writes = {};
  const deleted = [];
  const state = { failVerify: false, writeError: null, existAll: false };
  const fakeFS = {
    readFileSync: function () { return Buffer.from(PNG); },
    writeFileSync: function (file, data) {
      if (state.writeError) { throw state.writeError; }
      writes[file] = Buffer.from(data);
    },
    existsSync: function (file) { return state.existAll || Object.prototype.hasOwnProperty.call(writes, file); },
    statSync: function (file) {
      return { size: state.failVerify === "partial" ? 1 : (state.failVerify ? 0 : writes[file].length) };
    },
    unlinkSync: function (file) { deleted.push(file); delete writes[file]; }
  };
  function nodeRequire(name) {
    if (name === "path") { return path; }
    if (name === "fs") { return fakeFS; }
    if (name === "buffer") { return require("buffer"); }
    if (name === "os") { return require("os"); }
    throw new Error("Unexpected module " + name);
  }
  const store = {};
  const sandbox = {
    console: console,
    Promise: Promise,
    JSON: JSON,
    Math: Math,
    Number: Number,
    String: String,
    Date: Date,
    Uint8Array: Uint8Array,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    encodeURIComponent: encodeURIComponent,
    localStorage: {
      getItem: function (key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
      setItem: function (key, value) { store[key] = value; },
      removeItem: function (key) { delete store[key]; }
    },
    Blob: function (parts, options) { this.parts = parts; this.type = options.type; },
    FormData: function () {
      this.fields = [];
      this.append = function () { this.fields.push(Array.prototype.slice.call(arguments)); };
    },
    atob: function (value) { return Buffer.from(value, "base64").toString("binary"); },
    fetch: function (url, options) {
      requests.push({ url: url, options: options });
      return Promise.resolve(fetchImpl(url, options, requests.length));
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/ai.js"), "utf8"), sandbox, { filename: "js/ai.js" });
  const ai = new sandbox.CyberSuitAI({ nodeRequire: nodeRequire, getSettings: function () { return settings || {}; } });
  ai.tempDirectory = function () { return path.join(require("os").tmpdir(), "cybersuite"); };
  return { ai: ai, AI: sandbox.CyberSuitAI, requests: requests, writes: writes, deleted: deleted, state: state, sandbox: sandbox };
}
function paths(requests) {
  return requests.map(function (request) { return new URL(request.url).pathname; });
}

async function testPureHelpers() {
  const env = loadAI(function () { return textResponse({}); });
  const AI = env.AI;
  assert.strictEqual(AI.extractText({ result: { data: { response: { message: "Nested reply" } } } }), "Nested reply");
  const extracted = AI.extractCode({ result: "Prose\n```text\nnot this\n```\n```javascript\nvar fade = 1;\n```" }, "expression");
  assert.strictEqual(extracted.code, "var fade = 1;");
  assert.strictEqual(AI.extractMedia({ data: { image: { url: "https://cdn.example.com/a.png" } } }).url, "https://cdn.example.com/a.png");
  const base64 = Buffer.from(PNG).toString("base64");
  assert.strictEqual(AI.extractMedia({ result: { data: base64 } }).base64, base64);
  assert.strictEqual(AI.extractMedia("data:image/png;base64," + base64).mimeType, "image/png");
  assert.strictEqual(AI.normalizeMediaUrl("https://cdn.example.com/media/a.png"), "https://cdn.example.com/media/a.png");
  assert.strictEqual(AI.normalizeMediaUrl("https://cdn.example.com:8443/media/a.png?download=1"), "https://cdn.example.com:8443/media/a.png?download=1");
  [
    "http://cdn.example.com/a.png", "https://user:pass@cdn.example.com/a.png",
    "https://localhost/a.png", "https://127.0.0.1/a.png", "https://127.1/a.png",
    "https://10.0.0.1/a.png", "https://192.168.1.2/a.png", "https://8.8.8.8/a.png",
    "https://0177.0.0.1/a.png", "https://0x7f000001/a.png", "https://[::1]/a.png",
    "https://[2001:4860:4860::8888]/a.png", "https://intranet/a.png",
    "https://service.corp/a.png", "https://cdn.example.com:/a.png",
    "https://cdn.example.com:70000/a.png", "https://-bad.example.com/a.png"
  ].forEach(function (url) { assert.throws(function () { AI.normalizeMediaUrl(url); }, /HTTPS|credentials|host|IP|port|DNS/i, url); });
  assert.throws(function () { AI.validateMediaBytes(Uint8Array.from(Buffer.from("<html>error</html>")), "text/html"); }, /instead of/);
  assert.throws(function () { AI.validateMediaBytes(Uint8Array.from(Buffer.from("aGVsbG8gd29ybGQgdGhpcyBpcyBub3QgbWVkaWE=")), ""); }, /text or base64 text/);
  assert.strictEqual(AI.validateMediaBytes(Uint8Array.from(PNG), "image/png"), true);
  assert.strictEqual(AI.validateMediaBytes(Uint8Array.from(RIFF), "audio/wav"), true);
  assert.throws(function () { AI.validateMediaBytes(Uint8Array.from(PNG), "image/jpeg"); }, /do not match/);
  assert.strictEqual(env.ai.extensionFor("https://cdn.example.com/misleading.png", "image/jpeg", ".png"), ".jpg");

  assert.strictEqual(AI.timestampSeconds("1.5"), 1.5);
  assert.strictEqual(AI.timestampSeconds("00:01:02,500"), 62.5);
  const srt = AI.transcriptFromText("1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:00:04,000 --> 00:00:05,000\nAgain\n", { start: 0, frameRate: 30 });
  assert.strictEqual(srt.words.length, 3);
  assert.strictEqual(srt.words[0].start, 1);
  assert.strictEqual(srt.words[1].end, 3.5);
  assert.strictEqual(srt.words[2].start, 4);
  assert.strictEqual(srt.text, "Hello world Again");
  assert.strictEqual(srt.localTiming, true);
  const plain = AI.transcriptFromText("One two\nThree", { start: 2, duration: 3, frameRate: 30 });
  assert.strictEqual(plain.words.length, 3);
  assert.strictEqual(plain.words[0].start, 2);
  assert.strictEqual(plain.words[2].end, 5);
  const automatic = AI.transcriptFromText("One two\nThree", { start: 0, duration: 0 });
  assert(automatic.duration > 1, "zero must select automatic duration, not 0.1 seconds");
  assert.throws(function () { AI.transcriptFromText("1\n00:00:02,000 --> 00:00:01,000\nBad", {}); }, /non-positive|malformed/);
  assert.throws(function () { AI.transcriptFromText("bad --> timing\nText", {}); }, /malformed|No valid SRT/);
}

async function testChatAndCodeRoutes() {
  const env = loadAI(function (url) {
    if (url.indexOf("/ai/heck") >= 0) { return textResponse({ error: "primary unavailable" }, false, 503); }
    if (url.indexOf("/ai/duck") >= 0) { return textResponse({ data: { message: { content: "Public reply" } } }); }
    if (url.indexOf("/ai/llamacoder") >= 0) { return textResponse({ result: "```javascript\nvar fade = value;\n```" }); }
    if (url.indexOf("/ai/grammarcheck") >= 0) { return textResponse({ response: { corrected: "Correct text." } }); }
    throw new Error("Unexpected URL " + url);
  }, { coderModel: "glm-4.6" });
  const chat = await env.ai.publicChat("Hello");
  assert.strictEqual(chat.text, "Public reply");
  assert.strictEqual(chat.route, "duck");
  assert.deepStrictEqual(paths(env.requests), ["/ai/heck", "/ai/duck"]);
  assert.strictEqual(new URL(env.requests[0].url).searchParams.get("model"), "openai/gpt-4o-mini");
  assert.strictEqual(new URL(env.requests[1].url).searchParams.get("model"), "gpt-4o-mini");
  env.requests.forEach(function (request) { assert.strictEqual(request.options.credentials, "omit"); });
  const generated = await env.ai.generateExpression("Fade the selection", { selectedProperties: [{ name: "Opacity" }] });
  assert.strictEqual(generated.expression, "var fade = value;");
  const coderUrl = new URL(env.requests[2].url);
  assert.strictEqual(coderUrl.pathname, "/ai/llamacoder");
  assert.strictEqual(coderUrl.searchParams.get("model"), "glm-4.6");
  assert(coderUrl.searchParams.get("text").indexOf("Opacity") >= 0);
  const grammar = await env.ai.grammarCheck("Correct text");
  assert.strictEqual(grammar.text, "Correct text.");
  assert.strictEqual(env.ai.providerMode(), "Public AI");

  const groqEnv = loadAI(function (url) {
    assert(url.indexOf("https://api.groq.com/") === 0);
    return textResponse({ choices: [{ message: { content: "Groq reply" } }] });
  }, { groqKey: "groq-test", groqModel: "llama-3.3-70b-versatile" });
  assert.strictEqual(await groqEnv.ai.chat([{ role: "user", content: "Hello" }], false), "Groq reply");
  assert.strictEqual(groqEnv.requests[0].options.headers.Authorization, "Bearer groq-test");
  assert.strictEqual(JSON.parse(groqEnv.requests[0].options.body).model, "llama-3.3-70b-versatile");
  assert.strictEqual(groqEnv.ai.providerMode(), "Groq Active · Public Media");

  const failEnv = loadAI(function () { return textResponse({ error: "unavailable" }, false, 503); });
  await assert.rejects(failEnv.ai.publicChat("Hello"), /Public AI could not complete/);
  assert.deepStrictEqual(paths(failEnv.requests), ["/ai/heck", "/ai/duck", "/ai/deepseek", "/ai/gemini"]);
}

async function testMediaRoutesAndDownloads() {
  const env = loadAI(function () { return textResponse({}); });
  const ai = env.ai;
  assert.strictEqual(ai.mediaRoute("tts", "Hello", {}).path, "/ai/gemini-tts");
  assert.strictEqual(ai.mediaRoute("tts", "Hello", { engine: "dracin" }).path, "/ai/dracin-tts");
  assert.strictEqual(ai.mediaRoute("music", "Ambient", {}).path, "/ai/suno");
  const imageRoute = ai.mediaRoute("image", "Mountain", { ratio: "9:16" });
  assert.strictEqual(imageRoute.path, "/ai/writecreamimg");
  assert.strictEqual(imageRoute.params.ratio, "9:16");
  assert.strictEqual(imageRoute.fallback.path, "/ai/v1/flux");
  assert.strictEqual(ai.mediaRoute("logo", "Logo", {}).path, "/ai/sologo");
  const videoRoute = ai.mediaRoute("video", "City", { engine: "veo3", imageUrl: "https://cdn.example.com/ref.png" });
  assert.strictEqual(videoRoute.path, "/ai/veo3");
  assert.strictEqual(videoRoute.params.image_url, "https://cdn.example.com/ref.png");
  assert.throws(function () { ai.mediaRoute("video", "City", { engine: "veo3", imageUrl: "http://cdn.example.com/ref.png" }); }, /HTTPS/);
  assert.throws(function () { ai.mediaRoute("video", "City", { engine: "veo3", imageUrl: "https://127.0.0.1/ref.png" }); }, /host|IP/);

  const imageEnv = loadAI(function (url) {
    if (url.indexOf("/ai/writecreamimg") >= 0) { return textResponse({ error: "try fallback" }, false, 503); }
    if (url.indexOf("/ai/v1/flux") >= 0) { return textResponse({ data: { image: { url: "https://cdn.example.com/generated.png" } } }); }
    if (url.indexOf("cdn.example.com") >= 0) { return binaryResponse(PNG, "image/png"); }
    throw new Error("Unexpected URL " + url);
  });
  const image = await imageEnv.ai.generateMedia("image", "Mountain", { ratio: "9:16" });
  assert(/\.png$/i.test(image.filePath));
  assert.strictEqual(Object.keys(imageEnv.writes).length, 1);
  assert.deepStrictEqual(paths(imageEnv.requests), ["/ai/writecreamimg", "/ai/v1/flux", "/generated.png"]);
  assert.strictEqual(new URL(imageEnv.requests[0].url).searchParams.get("ratio"), "9:16");
  imageEnv.requests.forEach(function (request) {
    assert.strictEqual(request.options.credentials, "omit");
    assert.strictEqual(request.options.redirect, "error", "AI/media requests must not follow unvalidated redirects");
  });

  const emptyFallbackEnv = loadAI(function () { return textResponse({ result: "no media" }); });
  await assert.rejects(emptyFallbackEnv.ai.generateMedia("image", "Mountain", { ratio: "1:1" }), /no downloadable image/);
  assert.deepStrictEqual(paths(emptyFallbackEnv.requests), ["/ai/writecreamimg", "/ai/v1/flux"], "fallback must run at most once");

  const ttsEnv = loadAI(function (url) {
    assert(url.indexOf("/ai/dracin-tts") >= 0);
    return textResponse({ result: { audio: { base64: Buffer.from(RIFF).toString("base64"), mimeType: "audio/wav" } } });
  });
  const tts = await ttsEnv.ai.generateMedia("tts", "Hello", { engine: "dracin" });
  assert(/\.wav$/i.test(tts.filePath));
  assert.strictEqual(Object.keys(ttsEnv.writes).length, 1);

  const frameEnv = loadAI(function (url, options) {
    if (url.indexOf("/ai/gptimage") >= 0) {
      assert.strictEqual(options.method, "POST");
      assert.strictEqual(options.credentials, "omit");
      assert(options.body.fields.some(function (field) { return field[0] === "image"; }));
      assert(options.body.fields.some(function (field) { return field[0] === "param" && field[1] === "Remove background"; }));
      return textResponse({ response: { image: { url: "https://cdn.example.com/edit.png" } } });
    }
    return binaryResponse(PNG, "image/png");
  });
  const edited = await frameEnv.ai.editFrame("/tmp/source.png", "Remove background", { engine: "gptimage" });
  assert(/\.png$/i.test(edited.filePath));
  assert.deepStrictEqual(paths(frameEnv.requests), ["/ai/gptimage", "/edit.png"]);

  const nanoEnv = loadAI(function (url) {
    assert.strictEqual(new URL(url).pathname, "/ai/nanobanana");
    return textResponse({ data: { image: { base64: Buffer.from(PNG).toString("base64"), mimeType: "image/png" } } });
  });
  await nanoEnv.ai.editFrame("/tmp/source.png", "Change lighting", { engine: "nanobanana" });
  assert.strictEqual(paths(nanoEnv.requests)[0], "/ai/nanobanana");

  const promptEnv = loadAI(function (url) {
    assert.strictEqual(new URL(url).pathname, "/ai/image2prompt");
    assert.strictEqual(new URL(url).searchParams.get("url"), "https://cdn.example.com/source.png");
    return textResponse({ message: "A detailed reusable prompt" });
  });
  assert.strictEqual((await promptEnv.ai.imageToPrompt("https://cdn.example.com/source.png")).text, "A detailed reusable prompt");
  await assert.rejects(promptEnv.ai.imageToPrompt("http://cdn.example.com/source.png"), /HTTPS/);
  await assert.rejects(promptEnv.ai.imageToPrompt("https://localhost/source.png"), /host|IP/);
}

async function testDownloadGuardsAndCleanup() {
  const textTimeoutEnv = loadAI(function () {
    return { ok: true, status: 200, text: function () { return new Promise(function () {}); } };
  });
  await assert.rejects(textTimeoutEnv.ai.request("https://api.nexray.eu.cc/ai/heck", {}, 20), /timed out while reading/);

  let timeoutCancelled = false;
  const streamTimeoutEnv = loadAI(function () {
    return {
      ok: true, status: 200,
      headers: { get: function () { return null; } },
      body: { getReader: function () { return {
        read: function () { return new Promise(function () {}); },
        cancel: function () { timeoutCancelled = true; return Promise.resolve(); }
      }; } }
    };
  });
  await assert.rejects(streamTimeoutEnv.ai.requestBuffer("https://cdn.example.com/file.png", {}, 20), /timed out while reading/);
  assert.strictEqual(timeoutCancelled, true, "a body timeout must cancel a locked stream reader when possible");

  const streamEnvSuccess = loadAI(function () {
    let index = 0;
    const chunks = [Uint8Array.from(PNG.slice(0, 8)), Uint8Array.from(PNG.slice(8))];
    return {
      ok: true, status: 200,
      headers: { get: function (name) { return /content-type/i.test(name) ? "image/png" : null; } },
      body: { getReader: function () { return {
        read: function () { return Promise.resolve(index < chunks.length ? { done: false, value: chunks[index++] } : { done: true }); },
        cancel: function () { return Promise.resolve(); }
      }; } }
    };
  });
  const streamed = await streamEnvSuccess.ai.requestBuffer("https://cdn.example.com/file.png", {}, 1000, 1000);
  assert.strictEqual(streamed.bytes.length, PNG.length);

  let cancelled = false;
  const streamEnv = loadAI(function () {
    let index = 0;
    const chunks = [Uint8Array.from([1, 2, 3, 4]), Uint8Array.from([5, 6, 7, 8])];
    return {
      ok: true, status: 200,
      headers: { get: function () { return null; } },
      body: { getReader: function () { return {
        read: function () { return Promise.resolve(index < chunks.length ? { done: false, value: chunks[index++] } : { done: true }); },
        cancel: function () { cancelled = true; }
      }; } }
    };
  });
  await assert.rejects(streamEnv.ai.requestBuffer("https://cdn.example.com/file", {}, 1000, 4), /download limit/);
  assert.strictEqual(cancelled, true);

  let arrayRead = false;
  const lengthEnv = loadAI(function () {
    const response = binaryResponse(PNG, "image/png", 1000);
    response.arrayBuffer = function () { arrayRead = true; return Promise.resolve(Uint8Array.from(PNG).buffer); };
    return response;
  });
  await assert.rejects(lengthEnv.ai.requestBuffer("https://cdn.example.com/file", {}, 1000, 10), /download limit/);
  assert.strictEqual(arrayRead, false, "Content-Length must fail before reading the body");

  const htmlEnv = loadAI(function () { return binaryResponse(Buffer.from("<html>not media</html>"), "text/html"); });
  await assert.rejects(htmlEnv.ai.download("https://cdn.example.com/error.png"), /instead of/);
  assert.strictEqual(Object.keys(htmlEnv.writes).length, 0);

  const mismatchEnv = loadAI(function () { return binaryResponse(PNG, "image/jpeg"); });
  await assert.rejects(mismatchEnv.ai.download("https://cdn.example.com/misleading.png"), /do not match/);
  assert.strictEqual(Object.keys(mismatchEnv.writes).length, 0);

  const cleanEnv = loadAI(function () { return textResponse({}); });
  cleanEnv.state.failVerify = true;
  assert.throws(function () { cleanEnv.ai.saveBytes(Uint8Array.from(PNG), ".png", "image"); }, /could not save/);
  assert.strictEqual(cleanEnv.deleted.length, 1, "failed post-write verification must remove partial output");
  assert.strictEqual(Object.keys(cleanEnv.writes).length, 0);
  cleanEnv.state.failVerify = "partial";
  assert.throws(function () { cleanEnv.ai.saveBytes(Uint8Array.from(PNG), ".png", "image"); }, /complete generated media/);
  assert.strictEqual(cleanEnv.deleted.length, 2, "a byte-count mismatch must remove partial output");
  cleanEnv.state.failVerify = false;
  assert.throws(function () { cleanEnv.ai.saveBytes(Uint8Array.from(PNG), ".jpg", "image"); }, /do not match/);
  assert.throws(function () { cleanEnv.ai.saveBytes(Uint8Array.from(PNG), ".exe", "image"); }, /unsupported media type/);
  const collision = new Error("mock collision");
  collision.code = "EEXIST";
  cleanEnv.state.writeError = collision;
  cleanEnv.state.existAll = true;
  const deletionsBeforeCollision = cleanEnv.deleted.length;
  assert.throws(function () { cleanEnv.ai.saveBytes(Uint8Array.from(PNG), ".png", "image"); }, /mock collision/);
  assert.strictEqual(cleanEnv.deleted.length, deletionsBeforeCollision, "EEXIST cleanup must never delete a pre-existing file");
}

async function main() {
  await testPureHelpers();
  console.log("PASS nested AI extraction, safe media URLs/bytes, SRT and local transcript timing");
  await testChatAndCodeRoutes();
  console.log("PASS NexRay chat fallback, coder models, grammar, Groq preference and provider modes");
  await testMediaRoutesAndDownloads();
  console.log("PASS media route shapes, image fallback, base64 TTS, multipart frame edit and image-to-prompt");
  await testDownloadGuardsAndCleanup();
  console.log("PASS streamed/Content-Length limits, error-payload rejection and partial-file cleanup");
  console.log("NexRay/frontend mocks only; no live provider, CEP, FFmpeg or AE runtime was used.");
}
main().catch(function (error) {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
