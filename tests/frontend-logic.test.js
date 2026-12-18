/* Dependency-free frontend mocks; no network, credentials, or AE runtime required. */
"use strict";
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const os = require("os");
const assert = require("assert");

function load(file, sandbox) {
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), sandbox, { filename: file });
  return sandbox;
}
function response(data, ok) {
  return {
    ok: ok !== false,
    status: ok === false ? 400 : 200,
    text: function () { return Promise.resolve(typeof data === "string" ? data : JSON.stringify(data)); }
  };
}

async function main() {
  // CEP mixed-context Node bridge and browser fallback.
  const cepSandbox = {
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    cep_node: {
      require: function (name) { return this === cepSandbox.cep_node ? "node:" + name : "wrong"; }
    }
  };
  load("js/CSInterface.js", cepSandbox);
  assert.strictEqual(cepSandbox.csInterface.getNodeRequire()("fs"), "node:fs");
  const browserSandbox = { console: console, setTimeout: setTimeout, clearTimeout: clearTimeout };
  load("js/CSInterface.js", browserSandbox);
  assert.strictEqual(browserSandbox.csInterface.getNodeRequire(), null);
  assert.strictEqual(browserSandbox.csInterface.getHostEnvironment().appName, "Browser preview");
  const bridgeError = await new Promise(function (resolve) {
    browserSandbox.csInterface.evalScript("1+1", resolve);
  });
  assert(/not running inside After Effects/.test(bridgeError));

  // FFmpeg uses real PCM WAV conversion arguments and only deletes its own temp files.
  const tempRoot = path.join(os.tmpdir(), "cybersuite");
  const aeTempRoot = path.join(os.tmpdir(), "CyberSuit");
  const files = new Set();
  const deleted = [];
  const fakeFS = {
    existsSync: function (file) { return file === tempRoot || files.has(file) || /\.wav$/i.test(file); },
    mkdirSync: function () { throw new Error("unexpected mkdir"); },
    statSync: function () { return { size: 128 }; },
    unlinkSync: function (file) { deleted.push(file); files.delete(file); }
  };
  function mediaRequire(name) {
    if (name === "path") { return path; }
    if (name === "os") { return os; }
    if (name === "fs") { return fakeFS; }
    throw new Error("Unexpected module " + name);
  }
  const mediaSandbox = { console: console, Promise: Promise, Date: Date, Math: Math };
  load("js/ffmpeg.js", mediaSandbox);
  const ffmpeg = new mediaSandbox.CyberSuitFFmpeg(mediaRequire, function () { return {}; });
  const ownNodeFile = path.join(tempRoot, "cs-123-456.wav");
  const ownAEFile = path.join(aeTempRoot, "cs-comp-123-456.aiff");
  const outsideFile = path.join(os.tmpdir(), "cs-123-456.wav");
  files.add(ownNodeFile); files.add(ownAEFile); files.add(outsideFile);
  assert.strictEqual(ffmpeg.removeTemp(ownNodeFile), true);
  assert.strictEqual(ffmpeg.removeTemp(ownAEFile), true);
  assert.strictEqual(ffmpeg.removeTemp(outsideFile), false);
  assert.strictEqual(files.has(outsideFile), true);
  assert.strictEqual(deleted.length, 2);
  let extractArgs = null;
  ffmpeg.run = function (args) { extractArgs = args; return Promise.resolve({ stdout: "", stderr: "" }); };
  const extracted = await ffmpeg.extract({ filePath: "source.mov", seek: 1.5, duration: 2.5 });
  assert.strictEqual(path.dirname(extracted.filePath), tempRoot);
  assert.strictEqual(extractArgs[extractArgs.indexOf("-ss") + 1], "1.5");
  assert.strictEqual(extractArgs[extractArgs.indexOf("-t") + 1], "2.5");
  assert.strictEqual(extractArgs[extractArgs.indexOf("-c:a") + 1], "pcm_s16le");
  assert.strictEqual(extractArgs[extractArgs.indexOf("-ar") + 1], "16000");
  assert.strictEqual(extractArgs[extractArgs.indexOf("-ac") + 1], "1");
  assert(extractArgs.indexOf("-ss") < extractArgs.indexOf("-i"));

  // AI clients: normalization, direct request shapes, fallback, and local key guards.
  const store = {};
  const requests = [];
  const aiSandbox = {
    console: console,
    Promise: Promise,
    JSON: JSON,
    Math: Math,
    Number: Number,
    String: String,
    Uint8Array: Uint8Array,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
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
    fetch: function (url, options) {
      requests.push({ url: url, options: options });
      if (url.indexOf("deepgram") >= 0) {
        return Promise.resolve(response({ results: {
          channels: [{ alternatives: [{
            transcript: "Hello world",
            words: [
              { word: "Hello", punctuated_word: "Hello,", start: 0, end: 0.5, confidence: 0.9 },
              { word: "world", start: 0.5, end: 1, confidence: 0.8 }
            ]
          }] }],
          duration: 1
        } }));
      }
      return Promise.resolve(response({
        text: "Hello world",
        words: [{ word: "Hello", start: 0, end: 0.5 }, { word: "world", start: 0.5, end: 1 }],
        duration: 1
      }));
    }
  };
  load("js/ai.js", aiSandbox);
  aiSandbox.CyberSuitStore.set("test", { ok: true });
  assert.strictEqual(aiSandbox.CyberSuitStore.get("test", null).ok, true);
  let reads = 0;
  function aiRequire(name) {
    assert.strictEqual(name, "fs");
    return { readFileSync: function () { reads += 1; return Buffer.from([1, 2, 3]); } };
  }
  const settings = { deepgramKey: "dg-test", groqKey: "groq-test", deepgramModel: "nova-2" };
  const ai = new aiSandbox.CyberSuitAI({ nodeRequire: aiRequire, getSettings: function () { return settings; } });
  const deepgram = await ai.transcribeDeepgram("sample.wav");
  assert.strictEqual(deepgram.words[0].word, "Hello,");
  assert.strictEqual(deepgram.words[1].start, 0.5);
  assert.strictEqual(requests[0].options.headers.Authorization, "Token dg-test");
  assert.strictEqual(reads, 1);
  const groq = await ai.transcribeGroq("sample.wav");
  assert.strictEqual(groq.words.length, 2);
  assert.strictEqual(requests[1].options.headers.Authorization, "Bearer groq-test");
  assert(requests[1].options.body.fields.some(function (field) { return field[0] === "timestamp_granularities[]" && field[1] === "word"; }));
  ai.transcribeDeepgram = function () { return Promise.reject(new Error("primary failed")); };
  ai.transcribeGroq = function () { return Promise.resolve({ provider: "fallback", words: [] }); };
  assert.strictEqual((await ai.transcribe("sample.wav", "auto")).provider, "fallback");
  const noKeyAI = new aiSandbox.CyberSuitAI({ nodeRequire: aiRequire, getSettings: function () { return {}; } });
  const readsBeforeGuard = reads;
  await assert.rejects(noKeyAI.transcribeDeepgram("must-not-read.wav"), /Deepgram API key/);
  assert.strictEqual(reads, readsBeforeGuard, "key guard must run before reading audio");
  ai.chat = function (messages) {
    const payload = JSON.parse(messages[1].content);
    return Promise.resolve(JSON.stringify({ words: payload.words.map(function (word, index) {
      return { word: word.word + (index ? "!" : ""), start: 999, end: 999, highlight: index === 1 };
    }) }));
  };
  const polished = await ai.polishCaptions([
    { word: "Hello", start: 2, end: 2.4, confidence: 0.9 },
    { word: "world", start: 2.5, end: 3, confidence: 0.8 }
  ]);
  assert.strictEqual(polished.words[0].start, 2);
  assert.strictEqual(polished.words[0].end, 2.4);
  assert.strictEqual(polished.words[1].start, 2.5);
  assert.strictEqual(polished.words[1].word, "world!");
  assert.strictEqual(polished.words[1].highlight, true);
  aiSandbox.fetch = null;
  await assert.rejects(ai.request("https://example.invalid", {}), /does not provide fetch/);

  console.log("PASS CEP cep_node bridge and browser fallback");
  console.log("PASS FFmpeg PCM WAV arguments and restricted temp cleanup");
  console.log("PASS Deepgram/Groq normalization, request headers and fallback");
  console.log("PASS AI key/fetch guards and polish timing preservation");
  console.log("Frontend mocks only; no live provider, FFmpeg binary, CEP or AE runtime was used.");
}

main().catch(function (error) {
  console.error(error && error.stack || error);
  process.exitCode = 1;
});
