/* CyberSuit panel router and local workflows. Vanilla JS, no build step. */
(function (global) {
  "use strict";

  var csInterface = global.csInterface || new global.CSInterface();
  var nodeRequire = csInterface.getNodeRequire();
  var state = {
    settings: null,
    context: null,
    assistantContext: null,
    assistantMode: "expression",
    assistantOutputs: { expression: "", script: "" },
    transcript: null,
    frameExport: null,
    audio: null,
    sfx: [],
    selectedSfx: -1,
    draggedSfx: -1,
    presets: [],
    selectedPreset: -1,
    presetCategory: "all",
    presetFolders: [],
    favorites: [],
    captionStyles: [],
    easeEditor: null,
    busy: 0,
    settingsOpen: false
  };
  var ai;
  var ffmpeg;
  var actions = {};

  function byId(id) {
    return document.getElementById(id);
  }

  function text(id, value) {
    var element = byId(id);
    if (element) { element.textContent = value; }
  }

  function value(id, fallback) {
    var element = byId(id);
    return element ? element.value : fallback;
  }

  function checked(id) {
    var element = byId(id);
    return element ? !!element.checked : false;
  }

  function trim(valueToTrim) {
    return String(valueToTrim === undefined || valueToTrim === null ? "" : valueToTrim).replace(/^\s+|\s+$/g, "");
  }

  function errorMessage(error) {
    if (!error) { return "Something went wrong. Please try again."; }
    return trim(error.message || error.toString()) || "Something went wrong. Please try again.";
  }

  function toast(message, type) {
    var container = byId("toasts");
    var item;
    var timer;
    if (!container) { return; }
    item = document.createElement("div");
    item.className = "toast " + (type || "info");
    item.setAttribute("role", type === "error" ? "alert" : "status");
    item.textContent = trim(message) || "Done";
    container.appendChild(item);
    while (container.children.length > 4) { container.removeChild(container.firstChild); }
    timer = global.setTimeout(function () {
      item.classList.add("leaving");
      global.setTimeout(function () {
        if (item.parentNode) { item.parentNode.removeChild(item); }
      }, 220);
    }, type === "error" ? 6500 : 3600);
    item.addEventListener("click", function () {
      global.clearTimeout(timer);
      if (item.parentNode) { item.parentNode.removeChild(item); }
    });
  }

  function busyStart(label) {
    state.busy += 1;
    text("busyLabel", label || "Working");
    byId("busyBar").hidden = false;
    byId("appShell").setAttribute("aria-busy", "true");
  }

  function busyEnd() {
    state.busy = Math.max(0, state.busy - 1);
    if (!state.busy) {
      byId("busyBar").hidden = true;
      byId("appShell").setAttribute("aria-busy", "false");
    }
  }

  function runTask(label, task, onSuccess) {
    busyStart(label);
    return Promise.resolve().then(task).then(function (result) {
      busyEnd();
      if (typeof onSuccess === "function") {
        try { onSuccess(result); } catch (error) { toast(errorMessage(error), "error"); }
      }
      return result;
    }, function (error) {
      busyEnd();
      toast(errorMessage(error), "error");
      return null;
    });
  }

  function hostCall(name, args, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = global.setTimeout(function () {
        if (settled) { return; }
        settled = true;
        reject(new Error("After Effects took too long to respond. Check the render queue or try again."));
      }, timeoutMs || 120000);
      var argsJson;
      var script;
      try {
        argsJson = JSON.stringify(args || {});
        script = "CyberSuit.invoke(" + JSON.stringify(name) + "," + JSON.stringify(argsJson) + ");";
      } catch (error) {
        global.clearTimeout(timer);
        reject(error);
        return;
      }
      try {
        csInterface.evalScript(script, function (response) {
          var parsed;
          if (settled) { return; }
          settled = true;
          global.clearTimeout(timer);
          if (typeof response !== "string" || !response) {
            reject(new Error("CyberSuit's host script did not respond. Reload the extension in After Effects."));
            return;
          }
          if (/^EvalScript error/i.test(response)) {
            reject(new Error(response.replace(/^EvalScript error:?\s*/i, "")));
            return;
          }
          try {
            parsed = JSON.parse(response);
          } catch (error) {
            reject(new Error("The AE host returned an unreadable response. Reload CyberSuit and check jsx/hostscript.jsx."));
            return;
          }
          if (parsed.ok) { resolve(parsed.result); }
          else { reject(new Error(parsed.error || "After Effects could not complete that operation.")); }
        });
      } catch (error) {
        if (!settled) {
          settled = true;
          global.clearTimeout(timer);
          reject(error);
        }
      }
    });
  }

  function hostAction(label, name, args, success, timeoutMs) {
    return runTask(label, function () {
      return hostCall(name, args, timeoutMs);
    }, function (result) {
      if (result && result.cancelled) {
        toast("Destination picker cancelled.", "info");
      } else if (typeof success === "function") {
        success(result);
      } else if (success) {
        toast(success, "success");
      }
      refreshContext(false);
    });
  }

  function defaultSettings() {
    return {
      groqKey: "",
      deepgramKey: "",
      groqModel: "llama-3.3-70b-versatile",
      deepgramModel: "nova-2",
      whisperModel: "whisper-large-v3-turbo",
      whisperFallback: true,
      coderModel: "qwen3-coder",
      ttsEngine: "gemini",
      videoEngine: "veo2",
      frameEngine: "gptimage",
      ffmpegPath: ""
    };
  }

  function normalizeSettings(raw) {
    var result = defaultSettings();
    var source = raw && typeof raw === "object" ? raw : {};
    Object.keys(result).forEach(function (key) {
      if (source[key] !== undefined && source[key] !== null) { result[key] = source[key]; }
    });
    result.whisperFallback = source.whisperFallback !== false;
    return result;
  }

  function settingsFromForm() {
    return normalizeSettings({
      groqKey: trim(value("groqKey", "")),
      deepgramKey: trim(value("deepgramKey", "")),
      groqModel: trim(value("groqModel", "llama-3.3-70b-versatile")) || "llama-3.3-70b-versatile",
      deepgramModel: value("deepgramModel", "nova-2"),
      whisperModel: trim(value("whisperModel", "whisper-large-v3-turbo")) || "whisper-large-v3-turbo",
      whisperFallback: checked("whisperFallback"),
      coderModel: value("coderModel", "qwen3-coder"),
      ttsEngine: value("ttsEngine", "gemini"),
      videoEngine: value("videoEngine", "veo2"),
      frameEngine: value("frameEngine", "gptimage"),
      ffmpegPath: trim(value("ffmpegPath", ""))
    });
  }

  function persistSettingsFromForm(notify) {
    state.settings = settingsFromForm();
    var saved = global.CyberSuitStore.set("settings", state.settings);
    if (notify) {
      toast(saved ? "Settings saved locally." : "Settings could not be written to localStorage.", saved ? "success" : "error");
    }
    updateProviderBadge();
    return saved;
  }

  function updateProviderBadge() {
    var badge = byId("providerBadge");
    if (!badge || !ai) { return; }
    badge.textContent = ai.providerMode();
    badge.classList.toggle("ready", !!(state.settings.groqKey || state.settings.deepgramKey));
    badge.title = state.settings.groqKey || state.settings.deepgramKey ?
      "Optional keys are stored only in this panel. Media generation still uses NexRay." :
      "Code, chat, polish and media use public NexRay endpoints. Audio transcription needs a key or a pasted transcript.";
  }

  function loadSettingsForm() {
    var settings = state.settings;
    byId("groqKey").value = settings.groqKey || "";
    byId("deepgramKey").value = settings.deepgramKey || "";
    byId("groqModel").value = settings.groqModel;
    byId("deepgramModel").value = settings.deepgramModel;
    byId("whisperModel").value = settings.whisperModel;
    byId("whisperFallback").checked = settings.whisperFallback !== false;
    byId("coderModel").value = settings.coderModel;
    byId("ttsEngine").value = settings.ttsEngine;
    byId("videoEngine").value = settings.videoEngine;
    byId("frameEngine").value = settings.frameEngine;
    byId("ffmpegPath").value = settings.ffmpegPath || "";
  }

  function setHostStatus(mode, label) {
    var element = byId("hostStatus");
    if (!element) { return; }
    element.classList.remove("online", "offline");
    if (mode) { element.classList.add(mode); }
    var span = element.querySelector("span");
    if (span) { span.textContent = label; }
  }

  function formatTime(seconds) {
    var total = Math.max(0, Number(seconds) || 0);
    var hours = Math.floor(total / 3600);
    var minutes = Math.floor((total % 3600) / 60);
    var secs = Math.floor(total % 60);
    var frames = Math.floor((total - Math.floor(total)) * (state.context && state.context.frameRate || 30));
    function pad(number) { return number < 10 ? "0" + number : String(number); }
    return pad(hours) + ":" + pad(minutes) + ":" + pad(secs) + ":" + pad(frames);
  }

  function detectCompRatio(context) {
    var ratios = [
      { id: "16:9", value: 16 / 9 }, { id: "9:16", value: 9 / 16 },
      { id: "1:1", value: 1 }, { id: "4:5", value: 4 / 5 }, { id: "21:9", value: 21 / 9 }
    ];
    var width = context && Number(context.width);
    var height = context && Number(context.height);
    var aspect = context && Number(context.pixelAspect);
    var actual;
    var best = ratios[0];
    var distance = Infinity;
    if (!(width > 0) || !(height > 0)) { return { ratio: "16:9", exact: false, actual: 0 }; }
    actual = width * (aspect > 0 ? aspect : 1) / height;
    ratios.forEach(function (candidate) {
      var current = Math.abs(actual - candidate.value);
      if (current < distance) { distance = current; best = candidate; }
    });
    return { ratio: best.id, exact: distance <= 0.015, actual: actual };
  }

  function updateRatioReadout() {
    var readout = byId("ratioReadout");
    if (!readout) { return; }
    if (value("imageRatio", "auto") !== "auto") {
      readout.textContent = "Fixed " + value("imageRatio", "16:9") + " · imported at the playhead";
      return;
    }
    var detected = detectCompRatio(state.context);
    readout.textContent = state.context ? "Auto · " + detected.ratio + (detected.exact ? " match" : " nearest") + " · comp " + detected.actual.toFixed(3) + ":1" : "Auto · open an active comp to detect its ratio";
  }

  function updateContext(context) {
    state.context = context;
    if (!context) {
      text("compContext", "No active composition");
      text("playheadContext", "00:00:00:00");
      updateRatioReadout();
      return;
    }
    var selected = context.selectedLayers || [];
    text("compContext", context.compName + (selected.length ? " · " + selected.length + " selected" : ""));
    text("playheadContext", formatTime(context.time));
    updateRatioReadout();
    var assistant = byId("assistantContext");
    if (assistant && !state.assistantContext) {
      assistant.textContent = selected.length ? "Layers: " + selected.join(", ") : "No layers selected. Read selection for property details.";
    }
  }

  function refreshContext(notify) {
    return hostCall("getContext", {}).then(function (context) {
      updateContext(context);
      setHostStatus("online", "AE CONNECTED");
      if (notify) { toast("Selection and playhead refreshed.", "success"); }
      return context;
    }, function (error) {
      setHostStatus("offline", "AE OFFLINE");
      if (notify) { toast(errorMessage(error), "error"); }
      return null;
    });
  }

  function readSelection() {
    return runTask("Reading AE selection…", function () {
      return hostCall("getSelectionContext", {});
    }, function (context) {
      state.assistantContext = context;
      updateContext(context);
      var properties = context.selectedProperties || [];
      var layers = context.selectedLayers || [];
      var description = [];
      if (layers.length) { description.push("Layers: " + layers.join(", ")); }
      if (properties.length) {
        description.push("Properties: " + properties.map(function (property) {
          return property.name + " (" + (property.numKeys || 0) + " keys)";
        }).join(", "));
      }
      byId("assistantContext").textContent = description.length ? description.join("\n") : "Active comp read. Select a property or layer for more specific generation.";
      byId("assistantContext").classList.add("ready");
      toast("Selection read into the assistant context.", "success");
    });
  }

  function moveIndicator() {
    var active = document.querySelector(".tab-button.active");
    var indicator = byId("tabIndicator");
    if (!active || !indicator) { return; }
    indicator.style.width = active.offsetWidth + "px";
    indicator.style.transform = "translate3d(" + active.offsetLeft + "px,0,0)";
    var track = byId("tabsTrack");
    if (track && track.scrollTo) {
      var left = active.offsetLeft - (track.clientWidth - active.offsetWidth) / 2;
      track.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
    }
  }

  function selectTab(name) {
    var buttons = document.querySelectorAll(".tab-button");
    var panels = document.querySelectorAll(".tab-panel");
    var i;
    for (i = 0; i < buttons.length; i += 1) {
      var selected = buttons[i].getAttribute("data-tab") === name;
      buttons[i].classList.toggle("active", selected);
      buttons[i].setAttribute("aria-selected", selected ? "true" : "false");
    }
    for (i = 0; i < panels.length; i += 1) {
      var active = panels[i].getAttribute("data-panel") === name;
      panels[i].hidden = !active;
      panels[i].classList.toggle("active", active);
    }
    moveIndicator();
    var panel = byId("panel-" + name);
    if (panel) { panel.scrollTop = 0; }
  }

  function openSettings() {
    var drawer = byId("settingsDrawer");
    var overlay = byId("settingsOverlay");
    state.settingsOpen = true;
    overlay.hidden = false;
    drawer.setAttribute("aria-hidden", "false");
    global.requestAnimationFrame(function () {
      overlay.classList.add("open");
      drawer.classList.add("open");
    });
    global.setTimeout(function () { byId("groqKey").focus(); }, 320);
  }

  function closeSettings() {
    var drawer = byId("settingsDrawer");
    var overlay = byId("settingsOverlay");
    state.settingsOpen = false;
    overlay.classList.remove("open");
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    global.setTimeout(function () {
      if (!state.settingsOpen) { overlay.hidden = true; }
    }, 300);
  }

  function updateAudioReadout() {
    var readout = byId("audioReadout");
    if (!state.audio) {
      readout.textContent = "No audio extracted yet. FFmpeg is only needed for media extraction.";
      readout.classList.remove("ready");
      return;
    }
    readout.textContent = "WAV ready · " + (state.audio.spec.compName || "audio") + " · timeline offset " + Number(state.audio.offset || 0).toFixed(2) + "s · " + state.audio.filePath.split(/[\\/]/).pop();
    readout.classList.add("ready");
  }

  function setTranscriptStatus(message, isError) {
    var status = byId("transcriptStatus");
    if (!status) { return; }
    status.textContent = message || "";
    status.classList.toggle("error-text", !!isError);
  }

  function updateTranscriptBadge() {
    var badge = byId("transcriptBadge");
    if (!state.transcript) {
      badge.textContent = "NO TRANSCRIPT";
      badge.classList.remove("ready");
      return;
    }
    badge.textContent = state.transcript.words.length + " WORDS";
    badge.title = (state.transcript.provider || "Transcript") + (state.transcript.localTiming ? " · local timing distribution" : " · provider word timestamps");
    badge.classList.add("ready");
  }

  function extractAudioPromise() {
    persistSettingsFromForm(false);
    if (!nodeRequire) {
      return Promise.reject(new Error("Node.js is unavailable. Reload with --enable-nodejs and --mixed-context to extract local audio."));
    }
    var mode = value("audioSource", "layer");
    var spec;
    var intermediate = "";
    function cleanupIntermediate() {
      if (intermediate) {
        ffmpeg.removeTemp(intermediate);
        intermediate = "";
      }
    }
    return hostCall("getAudioExportSpec", { mode: mode }).then(function (audioSpec) {
      spec = audioSpec;
      if (spec.mode === "comp") {
        return hostCall("renderCompAudio", { start: spec.start, duration: spec.duration }, 600000).then(function (rendered) {
          intermediate = rendered.filePath;
          spec.filePath = rendered.filePath;
          spec.seek = 0;
          spec.sourceDuration = 0;
          return spec;
        });
      }
      return spec;
    }).then(function (audioSpec) {
      return ffmpeg.extract({
        filePath: audioSpec.filePath,
        seek: audioSpec.seek || 0,
        duration: audioSpec.mode === "layer" ? (audioSpec.sourceDuration || audioSpec.duration) : 0
      }).then(function (extracted) {
        state.audio = {
          filePath: extracted.filePath,
          spec: audioSpec,
          offset: Number(audioSpec.start) || 0
        };
        updateAudioReadout();
        return state.audio;
      });
    }).then(function (result) {
      cleanupIntermediate();
      return result;
    }, function (error) {
      cleanupIntermediate();
      throw error;
    });
  }

  function transcribePromise() {
    var audioPromise = state.audio ? Promise.resolve(state.audio) : extractAudioPromise();
    return audioPromise.then(function (audio) {
      return ai.transcribe(audio.filePath, value("transcriber", "auto")).then(function (transcript) {
        var offset = Number(audio.offset) || 0;
        transcript.words = transcript.words.map(function (word) {
          var copy = {};
          Object.keys(word).forEach(function (key) { copy[key] = word[key]; });
          copy.start = Number(word.start) + offset;
          copy.end = Number(word.end) + offset;
          return copy;
        });
        transcript.timelineOffset = offset;
        state.transcript = transcript;
        updateTranscriptBadge();
        if (checked("polishCaptions")) {
          return ai.polishCaptions(transcript.words).then(function (polished) {
            polished.timelineOffset = offset;
            polished.originalProvider = transcript.provider;
            state.transcript = polished;
            updateTranscriptBadge();
            setTranscriptStatus("Polished with " + polished.provider + "; original word timing preserved.", false);
            return polished;
          }, function (error) {
            setTranscriptStatus("Caption polish skipped: " + errorMessage(error), true);
            return transcript;
          });
        }
        return transcript;
      });
    });
  }

  function updateCaptionStyles() {
    var select = byId("captionStyle");
    var current = select.value;
    var options = select.querySelectorAll("option[data-saved]");
    var i;
    for (i = 0; i < options.length; i += 1) { options[i].parentNode.removeChild(options[i]); }
    state.captionStyles.forEach(function (style) {
      var option = document.createElement("option");
      option.value = "saved:" + style.id;
      option.setAttribute("data-saved", "true");
      option.textContent = "Saved · " + (style.name || style.layerName || "Text style");
      select.appendChild(option);
    });
    if (current) { select.value = current; }
    if (select.selectedIndex < 0) { select.selectedIndex = 0; }
  }

  function saveCaptionStyle() {
    return runTask("Reading selected text style…", function () {
      return hostCall("getTextLayerStyle", {});
    }, function (style) {
      style.id = "style-" + Date.now();
      style.name = (style.layerName || "Text") + " · " + Math.round(style.fontSize) + "px";
      style.animation = value("captionStyle", "pop").indexOf("saved:") === 0 ? "pop" : value("captionStyle", "pop");
      style.highlightColor = [0.13, 0.83, 0.93, 1];
      state.captionStyles.push(style);
      if (state.captionStyles.length > 30) { state.captionStyles = state.captionStyles.slice(-30); }
      global.CyberSuitStore.set("captionStyles", state.captionStyles);
      updateCaptionStyles();
      byId("captionStyle").value = "saved:" + style.id;
      toast("Text style saved locally as " + style.name + ".", "success");
    });
  }

  function generateCaptions() {
    if (!state.transcript || !state.transcript.words.length) {
      toast("Transcribe audio before generating captions.", "error");
      return Promise.resolve(null);
    }
    var selected = value("captionStyle", "pop");
    var custom = null;
    var builtIn = selected;
    if (selected.indexOf("saved:") === 0) {
      var id = selected.substring(6);
      state.captionStyles.forEach(function (style) { if (style.id === id) { custom = style; } });
      if (!custom) {
        toast("That saved style is no longer available.", "error");
        return Promise.resolve(null);
      }
      builtIn = custom.animation || "pop";
    }
    return hostAction("Building word-timed AE text layers…", "createCaptions", {
      words: state.transcript.words,
      style: builtIn,
      customStyle: custom
    }, function (result) {
      toast("Created " + result.layers + " caption layers in " + result.cues + " cues.", "success");
    }, 180000);
  }

  function setAssistantMode(mode) {
    state.assistantOutputs[state.assistantMode] = value("assistantOutput", "");
    state.assistantMode = mode === "script" ? "script" : "expression";
    var segments = document.querySelectorAll(".segment");
    var i;
    for (i = 0; i < segments.length; i += 1) {
      segments[i].classList.toggle("active", segments[i].getAttribute("data-mode") === state.assistantMode);
    }
    text("assistantKind", state.assistantMode);
    byId("assistantOutput").value = state.assistantOutputs[state.assistantMode] || "";
    byId("assistantOutput").placeholder = state.assistantMode === "expression" ? "Generated expression appears here for review." : "Generated ES3 function body appears here for review.";
    document.querySelector("[data-action='applyAssistant']").textContent = state.assistantMode === "expression" ? "Apply expression" : "Apply expression (switch mode)";
    document.querySelector("[data-action='runAssistant']").textContent = state.assistantMode === "script" ? "Run script" : "Run script (switch mode)";
  }

  function generateAssistant() {
    var prompt = trim(value("assistantPrompt", ""));
    var mode = state.assistantMode;
    if (!prompt) {
      toast("Describe the animation or automation you want first.", "error");
      return Promise.resolve(null);
    }
    persistSettingsFromForm(false);
    return runTask("Asking " + (state.settings.groqKey ? "Groq" : "Public AI") + " for a reviewed " + mode + "…", function () {
      return hostCall("getSelectionContext", {}).then(function (context) {
        state.assistantContext = context;
        updateContext(context);
        if (mode === "expression") {
          return ai.generateExpression(prompt, context);
        }
        return ai.generateScript(prompt, context);
      }).then(function (result) {
        var code = mode === "expression" ? result.expression : result.script;
        state.assistantOutputs[mode] = code;
        if (state.assistantMode === mode) {
          byId("assistantOutput").value = code;
          byId("assistantNotes").textContent = result.notes || "Review the generated code before applying or running it.";
        }
        return result;
      });
    }, function () {
      toast("Generation complete. Review the preview before using it.", "success");
    });
  }

  function applyAssistant() {
    if (state.assistantMode !== "expression") {
      toast("Switch to Expression mode to apply this preview as an expression.", "info");
      return Promise.resolve(null);
    }
    state.assistantOutputs.expression = value("assistantOutput", "");
    return hostAction("Applying expression to selected properties…", "applyExpression", {
      expression: state.assistantOutputs.expression,
      target: "properties"
    }, function (result) { toast("Expression applied to " + result.applied + " propert" + (result.applied === 1 ? "y." : "ies."), "success"); });
  }

  function runAssistant() {
    if (state.assistantMode !== "script") {
      toast("Switch to ExtendScript mode to run this preview as a script.", "info");
      return Promise.resolve(null);
    }
    state.assistantOutputs.script = value("assistantOutput", "");
    return hostAction("Running reviewed ExtendScript…", "runUserScript", {
      script: state.assistantOutputs.script
    }, function () { toast("ExtendScript completed inside a CyberSuit undo group.", "success"); }, 180000);
  }

  /* Public generative media and keyless pasted transcripts. */
  function setMediaStatus(message, isError) {
    var status = byId("mediaStatus");
    if (!status) { return; }
    status.textContent = message || "";
    status.classList.toggle("error-text", !!isError);
  }

  function runMediaTask(label, task, onSuccess) {
    busyStart(label);
    setMediaStatus(label, false);
    return Promise.resolve().then(task).then(function (result) {
      busyEnd();
      if (typeof onSuccess === "function") { onSuccess(result); }
      return result;
    }, function (error) {
      busyEnd();
      setMediaStatus(errorMessage(error), true);
      return null;
    });
  }

  function importGeneratedMedia(result, kind) {
    return hostCall("importMediaAtPlayhead", {
      filePath: result.filePath,
      name: "CS " + kind + " " + new Date().toISOString().replace(/[:.]/g, "-")
    }, 180000).then(function (imported) {
      result.ae = imported;
      result.imported = true;
      return result;
    });
  }

  function retainUnverifiedDownload(path, result, error) {
    if (!path || (result && result.imported)) { return; }
    /* A timeout/unreadable response can arrive after AE imported the file.
       Never delete potentially referenced footage merely because import failed. */
    if (error && typeof error.message === "string" && error.message.indexOf("Import was not verified") < 0) {
      error.message += " Import was not verified; the downloaded file was retained at " + path + ". Inspect AE for a partial import before retrying or deleting it.";
    }
  }

  function generatePublicMedia(kind) {
    var prompt = trim(value("mediaPrompt", ""));
    var downloadedPath = "";
    var downloadedResult = null;
    if (!prompt) {
      setMediaStatus("Describe the " + kind + " you want to generate first.", true);
      return Promise.resolve(null);
    }
    persistSettingsFromForm(false);
    return runMediaTask("Generating " + kind + " with Public AI…", function () {
      var selectedRatio = value("imageRatio", "auto");
      var contextPromise = selectedRatio === "auto" ? refreshContext(false) : Promise.resolve(state.context);
      return contextPromise.then(function (context) {
        var detected = detectCompRatio(context);
        var ratio = selectedRatio === "auto" ? detected.ratio : selectedRatio;
        if (kind === "image" && selectedRatio === "auto" && !context) {
          throw new Error("Open an active composition for automatic ratio detection, or choose a fixed image ratio.");
        }
        return ai.generateMedia(kind, prompt, {
          ratio: ratio,
          engine: kind === "tts" ? value("ttsEngine", "gemini") : value("videoEngine", "veo2"),
          imageUrl: trim(value("videoImageUrl", ""))
        }).then(function (result) {
          downloadedResult = result;
          downloadedPath = result.filePath;
          setMediaStatus("Media downloaded. Importing into the active comp at the playhead…", false);
          return importGeneratedMedia(result, kind);
        });
      }).catch(function (error) {
        retainUnverifiedDownload(downloadedPath, downloadedResult, error);
        throw error;
      });
    }, function (result) {
      if (!result) { return; }
      setMediaStatus("Imported “" + result.ae.layer + "” at " + formatTime(result.ae.time) + ". Source: " + result.filePath + ". Keep this generated file with the project or use Collect Files; CyberSuit will not delete imported footage.", false);
      refreshContext(false);
    });
  }

  function importLocalMedia() {
    var input = byId("mediaImportFile");
    var file = input && input.files && input.files[0];
    var path = filePath(file);
    if (!path) {
      setMediaStatus("Choose a local image, video, or audio file first.", true);
      return Promise.resolve(null);
    }
    return runMediaTask("Importing local media at the playhead…", function () {
      return hostCall("importMediaAtPlayhead", { filePath: path, name: "CS Import " + file.name }, 180000);
    }, function (result) {
      setMediaStatus("Imported “" + result.layer + "” at " + formatTime(result.time) + ". The original local file was not moved or deleted.", false);
      input.value = "";
      refreshContext(false);
    });
  }

  function exportCurrentFrame() {
    return runMediaTask("Exporting the current comp frame as PNG…", function () {
      return hostCall("exportFramePng", {}, 600000).then(function (result) {
        if (state.frameExport && !state.frameExport.consumed) { ffmpeg.removeTemp(state.frameExport.filePath); }
        result.consumed = false;
        state.frameExport = result;
        return result;
      });
    }, function (result) {
      byId("frameReadout").textContent = "PNG ready: " + result.filePath;
      setMediaStatus("Frame exported to CyberSuit temp. Describe an edit, then choose Edit & import frame. The temp PNG is retained until upload or panel reload.", false);
    });
  }

  function editFrame() {
    var input = byId("frameFile");
    var picked = input && input.files && input.files[0];
    var pickedPath = filePath(picked);
    var sourcePath = pickedPath || (state.frameExport && state.frameExport.filePath) || "";
    var sourceIsTemp = !pickedPath && !!sourcePath;
    var prompt = trim(value("frameEditPrompt", ""));
    var downloadedPath = "";
    var downloadedResult = null;
    if (!sourcePath) {
      setMediaStatus("Export the current frame or choose a local PNG/JPEG first.", true);
      return Promise.resolve(null);
    }
    if (!prompt) {
      setMediaStatus("Describe the frame edit first.", true);
      return Promise.resolve(null);
    }
    persistSettingsFromForm(false);
    return runMediaTask("Uploading frame for a public AI edit…", function () {
      return ai.editFrame(sourcePath, prompt, { engine: value("frameEngine", "gptimage") }).then(function (result) {
        downloadedResult = result;
        downloadedPath = result.filePath;
        if (sourceIsTemp) {
          ffmpeg.removeTemp(sourcePath);
          if (state.frameExport && state.frameExport.filePath === sourcePath) {
            state.frameExport.consumed = true;
            state.frameExport = null;
          }
        }
        setMediaStatus("Edited image downloaded. Importing at the playhead…", false);
        return importGeneratedMedia(result, "frame edit");
      }).catch(function (error) {
        retainUnverifiedDownload(downloadedPath, downloadedResult, error);
        throw error;
      });
    }, function (result) {
      if (!result) { return; }
      byId("frameReadout").textContent = "Edited image imported: " + result.ae.layer;
      input.value = "";
      setMediaStatus("Frame edit imported as “" + result.ae.layer + "”. Source: " + result.filePath + ". Keep this generated file with the project or use Collect Files.", false);
      refreshContext(false);
    });
  }

  function imageToPrompt() {
    var url = trim(value("imagePromptUrl", ""));
    persistSettingsFromForm(false);
    return runMediaTask("Reading the public image URL with NexRay…", function () {
      return ai.imageToPrompt(url);
    }, function (result) {
      if (!result) { return; }
      byId("imagePromptOutput").value = result.text;
      setMediaStatus("Prompt generated with " + result.provider + ". Review it, then use it for image generation.", false);
    });
  }

  function usePastedTranscript() {
    try {
      var transcript = ai.transcriptFromText(value("pastedTranscript", ""), {
        start: Number(value("pastedStart", 0)) || 0,
        duration: Number(value("pastedDuration", 0)) || 0,
        frameRate: state.context && state.context.frameRate || 30
      });
      state.transcript = transcript;
      updateTranscriptBadge();
      setTranscriptStatus(transcript.words.length + " words ready · " + transcript.provider + " · " + (transcript.localTiming ? "SRT timestamps retained or untimed lines distributed locally" : "provider timestamps") + ".", false);
      return Promise.resolve(transcript);
    } catch (error) {
      setTranscriptStatus(errorMessage(error), true);
      return Promise.resolve(null);
    }
  }

  function polishExistingTranscript() {
    if (!state.transcript || !state.transcript.words.length) {
      setTranscriptStatus("Transcribe audio or use a pasted transcript first.", true);
      return Promise.resolve(null);
    }
    persistSettingsFromForm(false);
    var original = state.transcript;
    return runTask("Polishing captions while preserving every timestamp…", function () {
      return ai.polishCaptions(original.words).catch(function (error) {
        setTranscriptStatus(errorMessage(error), true);
        throw error;
      });
    }, function (polished) {
      if (!polished) { return; }
      polished.timelineOffset = original.timelineOffset || 0;
      polished.localTiming = original.localTiming;
      polished.originalProvider = original.provider;
      state.transcript = polished;
      updateTranscriptBadge();
      setTranscriptStatus("Polished with " + polished.provider + "; original word count and timing preserved.", false);
    });
  }

  /* Local SFX browser. */
  function filePath(file) {
    return file && (file.path || file.filepath) ? (file.path || file.filepath) : "";
  }

  function audioFile(file) {
    return /\.(wav|mp3|m4a|aac|aif|aiff)$/i.test(file.name || "");
  }

  function addSfxFiles(files) {
    var added = 0;
    Array.prototype.forEach.call(files || [], function (file) {
      var path = filePath(file);
      var exists = false;
      var i;
      if (!audioFile(file)) { return; }
      for (i = 0; i < state.sfx.length; i += 1) {
        if (state.sfx[i].path === path && state.sfx[i].name === file.name) { exists = true; break; }
      }
      if (!exists) {
        state.sfx.push({ name: file.name, path: path, relative: file.webkitRelativePath || "" });
        added += 1;
      }
    });
    if (added && state.selectedSfx < 0) { state.selectedSfx = 0; }
    renderSfx();
    if (added) { toast(added + " local sound" + (added === 1 ? "" : "s") + " added.", "success"); }
    else { toast("No new WAV/MP3 audio files found.", "info"); }
  }

  function renderSfx() {
    var list = byId("sfxList");
    var filter = trim(value("sfxSearch", "")).toLowerCase();
    var visible = 0;
    list.innerHTML = "";
    state.sfx.forEach(function (sound, index) {
      if (filter && (sound.name + " " + sound.relative).toLowerCase().indexOf(filter) < 0) { return; }
      visible += 1;
      var item = document.createElement("div");
      item.className = "file-item" + (index === state.selectedSfx ? " selected" : "");
      item.setAttribute("draggable", "true");
      item.setAttribute("data-action", "sfxSelect");
      item.setAttribute("data-index", index);
      item.setAttribute("title", sound.path || sound.name);
      var icon = document.createElement("span");
      icon.innerHTML = "<svg class='icon'><use xlink:href='#i-audio' href='#i-audio'></use></svg>";
      var name = document.createElement("span");
      name.className = "file-name";
      name.textContent = sound.name;
      var insert = document.createElement("button");
      insert.type = "button";
      insert.className = "file-action";
      insert.setAttribute("data-action", "sfxInsert");
      insert.setAttribute("data-index", index);
      insert.setAttribute("title", "Insert at playhead");
      insert.textContent = "+";
      var remove = document.createElement("button");
      remove.type = "button";
      remove.className = "file-action";
      remove.setAttribute("data-action", "sfxRemove");
      remove.setAttribute("data-index", index);
      remove.setAttribute("title", "Remove from list");
      remove.textContent = "×";
      item.appendChild(icon);
      item.appendChild(name);
      item.appendChild(insert);
      item.appendChild(remove);
      item.addEventListener("dragstart", function (event) {
        state.draggedSfx = index;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData("text/plain", String(index));
        }
      });
      item.addEventListener("dragend", function () { state.draggedSfx = -1; });
      item.addEventListener("dblclick", function () { insertSfxAt(index); });
      list.appendChild(item);
    });
    if (!visible) {
      list.classList.add("empty");
      list.textContent = state.sfx.length ? "No sounds match this filter." : "No local sounds loaded.";
    } else {
      list.classList.remove("empty");
    }
  }

  function insertSfxAt(index) {
    var sound = state.sfx[index];
    if (!sound) {
      toast("Choose a sound from the local list first.", "error");
      return Promise.resolve(null);
    }
    if (!sound.path) {
      toast("This browser preview cannot access local paths. Open CyberSuit inside After Effects.", "error");
      return Promise.resolve(null);
    }
    state.selectedSfx = index;
    persistSettingsFromForm(false);
    return runTask("Preparing " + sound.name + "…", function () {
      var pathPromise = checked("cleanupEnabled") ? ffmpeg.cleanup(sound.path, {
        highPass: Number(value("highPass", 80)) || 0,
        noiseReduction: Number(value("noiseReduction", 10)) || 0
      }).then(function (result) { return result.filePath; }) : Promise.resolve(sound.path);
      return pathPromise.then(function (path) {
        return hostCall("importAudioAtPlayhead", { filePath: path, name: sound.name.replace(/\.[^.]+$/, "") });
      });
    }, function (result) {
      toast("Inserted " + result.layer + " at " + formatTime(result.time) + ".", "success");
      refreshContext(false);
    });
  }

  /* Local FFX scanner and favorites. */
  function presetRecord(file, category) {
    return {
      name: (file.name || "Preset").replace(/\.ffx$/i, ""),
      fileName: file.name || "Preset.ffx",
      path: filePath(file),
      category: category || "Uncategorized"
    };
  }

  function savePresets() {
    global.CyberSuitStore.set("presets", state.presets.slice(0, 5000));
    global.CyberSuitStore.set("presetFolders", state.presetFolders);
    global.CyberSuitStore.set("favorites", state.favorites);
  }

  function addPresetRecords(records) {
    var added = 0;
    records.forEach(function (record) {
      if (!record.path || !/\.ffx$/i.test(record.fileName || record.name)) { return; }
      var exists = state.presets.some(function (preset) { return preset.path === record.path; });
      if (!exists) { state.presets.push(record); added += 1; }
    });
    if (added && state.selectedPreset < 0 && state.presets.length) { state.selectedPreset = 0; }
    savePresets();
    renderPresetCategories();
    renderPresets();
    return added;
  }

  function addPresetFiles(files) {
    var records = [];
    Array.prototype.forEach.call(files || [], function (file) {
      if (!/\.ffx$/i.test(file.name || "")) { return; }
      var relative = file.webkitRelativePath || "";
      var parts = relative.split("/");
      var category = parts.length > 1 ? parts[parts.length - 2] : "Uncategorized";
      records.push(presetRecord(file, category));
    });
    var added = addPresetRecords(records);
    toast(added ? added + " preset" + (added === 1 ? "" : "s") + " added locally." : "No new .ffx files found.", added ? "success" : "info");
  }

  function scanDirectory(root) {
    var fs = nodeRequire("fs");
    var path = nodeRequire("path");
    var records = [];
    var visited = 0;
    function walk(directory, relative, depth) {
      if (depth > 8 || visited > 5000) { return; }
      var entries;
      try { entries = fs.readdirSync(directory); } catch (error) { return; }
      entries.forEach(function (entry) {
        if (visited > 5000) { return; }
        var full = path.join(directory, entry);
        var stat;
        try { stat = fs.lstatSync(full); } catch (error) { return; }
        if (stat.isSymbolicLink()) { return; }
        if (stat.isDirectory()) {
          walk(full, relative ? relative + "/" + entry : entry, depth + 1);
        } else if (stat.isFile() && /\.ffx$/i.test(entry)) {
          visited += 1;
          records.push({
            name: entry.replace(/\.ffx$/i, ""),
            fileName: entry,
            path: full,
            category: relative ? relative.split("/")[0] : path.basename(root)
          });
        }
      });
    }
    walk(root, "", 0);
    return records;
  }

  function rootsFromFiles(files) {
    var roots = [];
    var path = nodeRequire ? nodeRequire("path") : null;
    Array.prototype.forEach.call(files || [], function (file) {
      var full = filePath(file);
      var relative = file.webkitRelativePath || "";
      var parts = relative.split("/");
      var root = full;
      if (path && full) {
        root = path.dirname(full);
        for (var i = 1; i < parts.length; i += 1) { root = path.dirname(root); }
      } else if (full && relative) {
        var suffix = relative.substring(relative.lastIndexOf("/") + 1);
        root = full.substring(0, full.length - suffix.length);
        root = root.replace(/[\\/]$/, "");
      }
      if (root && roots.indexOf(root) < 0) { roots.push(root); }
    });
    return roots;
  }

  function scanPresetRoots(roots, fallbackFiles) {
    if (!roots.length) {
      toast("Choose a folder containing .ffx presets.", "info");
      return Promise.resolve(0);
    }
    state.presetFolders = state.presetFolders.concat(roots.filter(function (root) {
      return state.presetFolders.indexOf(root) < 0;
    }));
    if (!nodeRequire) {
      var addedFallback = addPresetRecords(Array.prototype.map.call(fallbackFiles || [], function (file) {
        return presetRecord(file, "Uncategorized");
      }));
      savePresets();
      toast("Node is unavailable; added the picked files without recursive scanning.", "info");
      return Promise.resolve(addedFallback);
    }
    return runTask("Scanning local preset folders…", function () {
      var records = [];
      roots.forEach(function (root) {
        try { records = records.concat(scanDirectory(root)); } catch (error) { /* unreadable folders are skipped */ }
      });
      return addPresetRecords(records);
    }, function (added) {
      savePresets();
      toast(added + " new .ffx preset" + (added === 1 ? "" : "s") + " found.", "success");
    });
  }

  function renderPresetCategories() {
    var container = byId("presetCategories");
    var categories = [];
    state.presets.forEach(function (preset) {
      if (categories.indexOf(preset.category) < 0) { categories.push(preset.category); }
    });
    categories.sort();
    container.innerHTML = "";
    [{ id: "all", label: "All" }, { id: "favorites", label: "Favorites" }].concat(categories.map(function (category) {
      return { id: category, label: category };
    })).forEach(function (category) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "chip" + (state.presetCategory === category.id ? " active" : "");
      button.setAttribute("data-action", "presetCategory");
      button.setAttribute("data-category", category.id);
      button.textContent = category.label;
      container.appendChild(button);
    });
  }

  function renderPresets() {
    var list = byId("presetList");
    var filter = trim(value("presetSearch", "")).toLowerCase();
    var visible = 0;
    list.innerHTML = "";
    state.presets.forEach(function (preset, index) {
      var matches = !filter || (preset.name + " " + preset.category + " " + preset.path).toLowerCase().indexOf(filter) >= 0;
      if (state.presetCategory === "favorites" && state.favorites.indexOf(preset.path) < 0) { matches = false; }
      else if (state.presetCategory !== "all" && state.presetCategory !== "favorites" && state.presetCategory !== preset.category) { matches = false; }
      if (!matches) { return; }
      visible += 1;
      var item = document.createElement("div");
      item.className = "preset-item" + (index === state.selectedPreset ? " selected" : "");
      item.setAttribute("data-action", "selectPreset");
      item.setAttribute("data-index", index);
      item.setAttribute("title", preset.path);
      var icon = document.createElement("span");
      icon.innerHTML = "<svg class='icon'><use xlink:href='#i-folder' href='#i-folder'></use></svg>";
      var name = document.createElement("span");
      name.className = "preset-name";
      name.textContent = preset.name;
      var category = document.createElement("span");
      category.className = "preset-category";
      category.textContent = preset.category;
      name.appendChild(category);
      var favorite = document.createElement("button");
      favorite.type = "button";
      favorite.className = "file-action favorite" + (state.favorites.indexOf(preset.path) >= 0 ? " active" : "");
      favorite.setAttribute("data-action", "favoritePreset");
      favorite.setAttribute("data-index", index);
      favorite.setAttribute("title", "Toggle favorite");
      favorite.innerHTML = "<svg class='icon'><use xlink:href='#i-star' href='#i-star'></use></svg>";
      var apply = document.createElement("button");
      apply.type = "button";
      apply.className = "file-action";
      apply.setAttribute("data-action", "applyPresetAt");
      apply.setAttribute("data-index", index);
      apply.setAttribute("title", "Apply preset");
      apply.textContent = "+";
      item.appendChild(icon);
      item.appendChild(name);
      item.appendChild(favorite);
      item.appendChild(apply);
      item.addEventListener("dblclick", function () { applyPresetAt(index); });
      list.appendChild(item);
    });
    if (!visible) {
      list.classList.add("empty");
      list.textContent = state.presets.length ? "No presets match this view." : "Your local .ffx presets will appear here.";
    } else {
      list.classList.remove("empty");
    }
    text("presetCount", state.presets.length + " FFX");
    text("presetFoldersReadout", state.presetFolders.length ? state.presetFolders.length + " scanned folder" + (state.presetFolders.length === 1 ? "" : "s") + " · local paths only" : "Add files or scan a folder. Nothing is uploaded.");
  }

  function applyPresetAt(index) {
    if (!state.presets[index]) {
      toast("Select a local .ffx preset first.", "error");
      return Promise.resolve(null);
    }
    state.selectedPreset = index;
    renderPresets();
    var preset = state.presets[index];
    return hostAction("Applying " + preset.name + "…", "applyPreset", {
      filePath: preset.path,
      target: value("presetTarget", "selected")
    }, function (result) { toast("Preset applied to " + result.applied + " layer" + (result.applied === 1 ? "" : "s") + ".", "success"); }, 180000);
  }

  function updateReframeFields() {
    var ratio = value("reframeRatio", "16:9");
    var dimensions = {
      "16:9": [1920, 1080],
      "9:16": [1080, 1920],
      "1:1": [1080, 1080],
      "4:5": [1080, 1350]
    }[ratio];
    if (dimensions) {
      byId("reframeWidth").value = dimensions[0];
      byId("reframeHeight").value = dimensions[1];
    }
    byId("reframeWidth").disabled = false;
    byId("reframeHeight").disabled = false;
  }

  /* Action table: every button in index.html resolves here or in the router. */
  actions.toggleSettings = function () { if (state.settingsOpen) { closeSettings(); } else { openSettings(); } };
  actions.closeSettings = closeSettings;
  actions.saveSettings = function () { persistSettingsFromForm(true); };
  actions.resetKeys = function () {
    if (typeof global.confirm === "function" && !global.confirm("Reset the locally stored Groq and Deepgram keys? Public NexRay tools will remain available.")) { return; }
    state.settings.groqKey = "";
    state.settings.deepgramKey = "";
    byId("groqKey").value = "";
    byId("deepgramKey").value = "";
    global.CyberSuitStore.set("settings", state.settings);
    updateProviderBadge();
    toast("Groq and Deepgram keys erased. Public AI is active; no account is required by CyberSuit.", "success");
  };
  actions.clearKeys = actions.resetKeys;
  actions.testFfmpeg = function () {
    persistSettingsFromForm(false);
    return runTask("Checking local FFmpeg…", function () { return ffmpeg.check(); }, function () {
      toast("FFmpeg is available and ready for local media extraction.", "success");
    });
  };
  actions.extractAudio = function () {
    return runTask("Extracting temporary WAV audio…", extractAudioPromise, function () {
      toast("Temporary WAV ready. Transcribe when you are ready.", "success");
    });
  };
  actions.transcribeAudio = function () {
    persistSettingsFromForm(false);
    return runTask("Transcribing with word timestamps…", transcribePromise, function (transcript) {
      if (transcript) { toast(transcript.provider + " returned " + transcript.words.length + " timed words.", "success"); }
    });
  };
  actions.generateCaptions = generateCaptions;
  actions.saveCaptionStyle = saveCaptionStyle;
  actions.assistantMode = function (target) { setAssistantMode(target.getAttribute("data-mode")); };
  actions.refreshContext = readSelection;
  actions.generateAssistant = generateAssistant;
  actions.applyAssistant = applyAssistant;
  actions.runAssistant = runAssistant;
  actions.generateMedia = function (target) { return generatePublicMedia(target.getAttribute("data-kind")); };
  actions.importMedia = importLocalMedia;
  actions.exportFrame = exportCurrentFrame;
  actions.editFrame = editFrame;
  actions.imageToPrompt = imageToPrompt;
  actions.useImagePrompt = function () {
    var prompt = value("imagePromptOutput", "");
    if (!trim(prompt)) { setMediaStatus("Generate or enter an image prompt first.", true); return; }
    byId("mediaPrompt").value = prompt;
    setMediaStatus("Prompt copied to Public media generator. Review and choose an image or logo tool.", false);
  };
  actions.usePastedTranscript = usePastedTranscript;
  actions.polishTranscript = polishExistingTranscript;
  actions.autoTrack = function () {
    return hostAction("Preparing native Tracker and Null…", "prepareAutoTrack", { mode: value("trackMode", "both") }, function (result) {
      toast(result.message, result.trackerLaunched ? "success" : "info");
    });
  };
  actions.pickSfx = function () { byId("sfxFolder").click(); };
  actions.insertSfx = function () {
    var index = state.selectedSfx >= 0 ? state.selectedSfx : 0;
    return insertSfxAt(index);
  };
  actions.sfxSelect = function (target) {
    state.selectedSfx = Number(target.getAttribute("data-index"));
    renderSfx();
  };
  actions.sfxInsert = function (target) { return insertSfxAt(Number(target.getAttribute("data-index"))); };
  actions.sfxRemove = function (target) {
    var index = Number(target.getAttribute("data-index"));
    state.sfx.splice(index, 1);
    state.selectedSfx = -1;
    renderSfx();
  };
  actions.createTransition = function (target) {
    return hostAction("Building native " + target.getAttribute("data-transition") + " transition…", "createTransition", {
      recipe: target.getAttribute("data-transition"),
      duration: Number(value("transitionDuration", 0.6)) || 0.6,
      premium: checked("premiumEffects")
    }, function (result) { toast(result.transition + " transition created at the playhead.", "success"); }, 180000);
  };
  actions.pickPresetFiles = function () { byId("presetFiles").click(); };
  actions.scanPresetFolders = function () { byId("presetFolders").click(); };
  actions.presetCategory = function (target) {
    state.presetCategory = target.getAttribute("data-category");
    renderPresetCategories();
    renderPresets();
  };
  actions.selectPreset = function (target) {
    state.selectedPreset = Number(target.getAttribute("data-index"));
    renderPresets();
  };
  actions.favoritePreset = function (target) {
    var preset = state.presets[Number(target.getAttribute("data-index"))];
    if (!preset) { return; }
    var index = state.favorites.indexOf(preset.path);
    if (index >= 0) { state.favorites.splice(index, 1); }
    else { state.favorites.push(preset.path); }
    savePresets();
    renderPresets();
  };
  actions.applyPreset = function () { return applyPresetAt(state.selectedPreset); };
  actions.applyPresetAt = function (target) { return applyPresetAt(Number(target.getAttribute("data-index"))); };
  actions.movePlayhead = function () { return hostAction("Moving static selected layers…", "moveToPlayhead", {}, function (result) { toast(result.moved + " static layers moved; " + result.skipped + " animated/expression-driven layers protected.", result.skipped ? "info" : "success"); }); };
  actions.staircase = function () {
    return hostAction("Staircasing selected layers…", "staircaseLayers", {
      frameOffset: Number(value("frameOffset", 1)) || 1,
      startAtPlayhead: checked("staircaseStart")
    }, function (result) { toast(result.stacked + " static layers staircased; " + result.skipped + " animated/expression-driven layers protected.", result.skipped ? "info" : "success"); });
  };
  actions.precomposeEach = function () { return hostAction("Pre-composing each selected layer…", "precomposeEach", {}, function (result) { toast(result.precomposed + " individual pre-comps created with all attributes.", "success"); }, 180000); };
  actions.unprecompose = function () { return hostAction("Unpacking one simple static pre-comp…", "unprecomposeSelected", {}, function (result) { toast(result.layers + " nested layers copied, ordered, timed and verified; the simple pre-comp container was removed.", "success"); }, 180000); };
  actions.duplicateComp = function () { return hostAction("Duplicating active comp…", "duplicateComp", {}, function (result) { toast(result.comp + " created as an independent comp.", "success"); }, 180000); };
  actions.splitText = function () { return hostAction("Splitting selected text into words…", "splitTextByWords", {}, function (result) { toast(result.layers + " word layers created at " + formatTime(result.layoutTime) + "; spacing is approximate; " + result.skipped + " complex/animated layers protected.", "info"); }, 180000); };
  actions.bulkRename = function () {
    return hostAction("Renaming selected layers…", "bulkRename", {
      pattern: value("renamePattern", "CS_{n}"),
      start: Number(value("renameStart", 1)) || 0
    }, function (result) { toast(result.renamed + " layers renamed.", "success"); });
  };
  actions.fixFrameBlend = function () {
    return hostAction("Adding native Grow Bounds…", "fixFrameBlendEdges", { padding: Number(value("blendPadding", 32)) || 32 }, function (result) { toast("Grow Bounds added to " + result.fixed + " layers.", "success"); }, 180000);
  };
  actions.addReverb = function () {
    return hostAction("Adding native Reverb…", "addReverb", { wet: Number(value("reverbWet", 35)) || 0 }, function (result) { toast("Reverb updated on " + result.reverbed + " audio layers.", "success"); }, 180000);
  };
  actions.gainBoost = function () {
    var db = Math.abs(Number(value("gainDb", 6)) || 6);
    return hostAction("Boosting keyframed audio gain…", "adjustGain", { db: db }, function (result) { toast("Gain boosted on " + result.adjusted + " layers.", "success"); });
  };
  actions.gainLower = function () {
    var db = -Math.abs(Number(value("gainDb", 6)) || 6);
    return hostAction("Lowering keyframed audio gain…", "adjustGain", { db: db }, function (result) { toast("Gain lowered on " + result.adjusted + " layers.", "success"); });
  };
  actions.balanceBrightness = function () { return hostAction("Building native Auto Levels adjustment…", "balanceBrightness", {}, function (result) { toast(result.layer + " created. Auto Levels analyzes each frame; review color casts and temporal flicker.", "info"); }, 180000); };
  actions.splitCuts = function () {
    return hostAction("Applying marker-based cuts…", "splitAtCuts", { mode: value("cutMode", "adjustment") }, function (result) {
      toast(result.mode === "split" ? result.created + " duplicate segments and " + result.updated + " trimmed originals verified across " + result.cuts + " cuts." : result.layers + " empty adjustment segments created across " + result.cuts + " cuts; add effects manually.", "success");
    }, 180000);
  };
  actions.easePreset = function (target) {
    var preset = target.getAttribute("data-preset");
    state.easeEditor.setPreset(preset);
    var chips = document.querySelectorAll(".ease-presets .chip");
    for (var i = 0; i < chips.length; i += 1) { chips[i].classList.toggle("active", chips[i] === target); }
  };
  actions.previewEase = function () { state.easeEditor.preview(); };
  actions.applyEase = function () {
    var curve = state.easeEditor.getValues();
    curve.target = value("easeTarget", "properties");
    return hostAction("Applying Bezier ease to AE keyframes…", "applyBezierEase", curve, function (result) {
      if (result.adjusted || result.clamped || result.flatSegments || result.skippedProperties || result.skippedSegments) {
        toast("Ease readback: " + result.verified + " verified, " + result.adjusted + " need review; " + result.clamped + " spatial clamps; " + result.flatSegments + " flat-reference; " + (result.skippedProperties + result.skippedSegments) + " skipped.", "info");
      } else {
        toast("Curve applied and verified on " + result.verified + " keyframe segments.", "success");
      }
    }, 180000);
  };
  actions.toggleMotion = function (target) {
    return hostAction("Toggling generated motion expression…", "toggleMotionExpression", {
      mode: target.getAttribute("data-mode"),
      target: value("easeTarget", "properties")
    }, function (result) {
      toast("Expression update: " + result.enabled + " enabled, " + result.disabled + " disabled, " + result.skipped + " protected.", "success");
    });
  };
  actions.queueH264 = function () {
    return hostAction("Choosing H.264 destination…", "queueH264", {
      start: checked("startRender"),
      ameFallback: checked("ameFallback")
    }, function (result) {
      if (result.encoder === "AME") {
        toast(result.warning, "info");
      } else {
        toast(result.completed ? "H.264 render completed and verified: " + result.filePath : "Verified H.264 queued: " + result.filePath, "success");
      }
    }, 600000);
  };
  actions.saveFrame = function () {
    return hostAction("Saving current frame as PNG…", "saveFramePng", {}, function (result) { toast("PNG saved: " + result.filePath, "success"); }, 600000);
  };
  actions.resizeCenter = function () {
    return hostAction("Resizing and centering measured source bounds…", "resizeCenterSelected", { percent: Number(value("resizeScale", 100)) || 100 }, function (result) { toast(result.resized + " layers resized and source-bounds centered with readback; " + result.skipped + " protected.", "success"); });
  };
  actions.reframeComp = function () {
    return hostAction("Reframing active comp…", "reframeComp", {
      width: Number(value("reframeWidth", 1920)) || 1920,
      height: Number(value("reframeHeight", 1080)) || 1080,
      center: checked("reframeCenter")
    }, function (result) { toast("Comp reframed to " + result.width + " × " + result.height + "; " + result.shifted + " Positions shifted and " + result.skipped + " protected.", result.skipped ? "info" : "success"); }, 180000);
  };
  actions.tidyProject = function () { return hostAction("Sorting project items…", "tidyProject", {}, function (result) { toast(result.moved + " root items sorted; " + result.preservedNested + " nested items left in their existing folders.", "success"); }, 180000); };
  actions.purgeCaches = function () { return hostAction("Purging AE memory and disk cache…", "purgeCaches", {}, function () { toast("After Effects memory and disk caches purged.", "success"); }, 180000); };

  function actionTarget(start) {
    var element = start;
    while (element && element !== document) {
      if (element.getAttribute && element.getAttribute("data-action")) { return element; }
      element = element.parentNode;
    }
    return null;
  }

  function tabTarget(start) {
    var element = start;
    while (element && element !== document) {
      if (element.getAttribute && element.getAttribute("data-tab")) { return element; }
      element = element.parentNode;
    }
    return null;
  }

  function bindEvents() {
    document.addEventListener("click", function (event) {
      var tab = tabTarget(event.target);
      if (tab) {
        selectTab(tab.getAttribute("data-tab"));
        return;
      }
      var target = actionTarget(event.target);
      if (!target) { return; }
      var name = target.getAttribute("data-action");
      if (!actions[name]) { return; }
      event.preventDefault();
      event.stopPropagation();
      try {
        var result = actions[name](target, event);
        if (result && typeof result.catch === "function") {
          result.catch(function (error) { toast(errorMessage(error), "error"); });
        }
      } catch (error) {
        toast(errorMessage(error), "error");
      }
    });
    global.addEventListener("resize", moveIndicator);
    global.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && state.settingsOpen) { closeSettings(); }
    });
    byId("sfxFolder").addEventListener("change", function (event) { addSfxFiles(event.target.files); event.target.value = ""; });
    byId("sfxSearch").addEventListener("input", renderSfx);
    byId("noiseReduction").addEventListener("input", function () { text("noiseValue", value("noiseReduction", 10)); });
    byId("reverbWet").addEventListener("input", function () { text("reverbValue", value("reverbWet", 35) + "%"); });
    byId("presetFiles").addEventListener("change", function (event) { addPresetFiles(event.target.files); event.target.value = ""; });
    byId("presetFolders").addEventListener("change", function (event) {
      var files = event.target.files;
      var roots = rootsFromFiles(files);
      scanPresetRoots(roots, files);
      event.target.value = "";
    });
    byId("presetSearch").addEventListener("input", renderPresets);
    byId("reframeRatio").addEventListener("change", updateReframeFields);
    byId("imageRatio").addEventListener("change", updateRatioReadout);
    byId("frameFile").addEventListener("change", function (event) {
      var file = event.target.files && event.target.files[0];
      byId("frameReadout").textContent = file ? "Selected local frame: " + file.name : "No local frame selected.";
    });
    global.addEventListener("beforeunload", function () {
      if (state.frameExport && !state.frameExport.consumed) { ffmpeg.removeTemp(state.frameExport.filePath); }
    });
    var drop = byId("sfxDrop");
    ["dragenter", "dragover"].forEach(function (name) {
      drop.addEventListener(name, function (event) {
        event.preventDefault();
        event.stopPropagation();
        drop.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (name) {
      drop.addEventListener(name, function (event) {
        event.preventDefault();
        event.stopPropagation();
        drop.classList.remove("dragover");
      });
    });
    drop.addEventListener("drop", function (event) {
      if (state.draggedSfx >= 0) {
        var index = state.draggedSfx;
        state.draggedSfx = -1;
        insertSfxAt(index);
      } else if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
        addSfxFiles(event.dataTransfer.files);
      }
    });
    if (csInterface.addEventListener) {
      csInterface.addEventListener("com.adobe.csxs.events.ApplicationActivate", function () { refreshContext(false); });
      csInterface.addEventListener("com.adobe.csxs.events.ApplicationDeactivate", function () { /* no network or polling while inactive */ });
    }
  }

  function initialize() {
    state.settings = normalizeSettings(global.CyberSuitStore.get("settings", {}));
    state.presetFolders = global.CyberSuitStore.get("presetFolders", []) || [];
    state.favorites = global.CyberSuitStore.get("favorites", []) || [];
    state.captionStyles = global.CyberSuitStore.get("captionStyles", []) || [];
    state.presets = global.CyberSuitStore.get("presets", []) || [];
    if (!Array.isArray(state.presetFolders)) { state.presetFolders = []; }
    if (!Array.isArray(state.favorites)) { state.favorites = []; }
    if (!Array.isArray(state.captionStyles)) { state.captionStyles = []; }
    if (!Array.isArray(state.presets)) { state.presets = []; }
    ai = new global.CyberSuitAI({ nodeRequire: nodeRequire, getSettings: function () { return state.settings; } });
    ffmpeg = new global.CyberSuitFFmpeg(nodeRequire, function () { return state.settings; });
    loadSettingsForm();
    updateProviderBadge();
    updateRatioReadout();
    updateCaptionStyles();
    renderSfx();
    renderPresetCategories();
    renderPresets();
    updateAudioReadout();
    updateTranscriptBadge();
    updateReframeFields();
    state.easeEditor = new global.CyberSuitEaseEditor(byId("easeSvg"), function () {
      var chips = document.querySelectorAll(".ease-presets .chip");
      for (var i = 0; i < chips.length; i += 1) { chips[i].classList.remove("active"); }
    });
    bindEvents();
    selectTab("ai");
    global.setTimeout(moveIndicator, 60);
    refreshContext(false);
    /* Small read-only hook for CEP debugging; no credentials or host mutation are exposed. */
    global.CyberSuitPanel = { refreshContext: refreshContext, version: "1.1.0" };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize);
  } else {
    initialize();
  }
}(window));
