/* Optional local Node + FFmpeg helper. No npm packages are required. */
(function (global) {
  "use strict";

  function CyberSuitFFmpeg(nodeRequire, getSettings) {
    this.nodeRequire = nodeRequire || null;
    this.getSettings = getSettings || function () { return {}; };
  }

  CyberSuitFFmpeg.prototype.settings = function () {
    return this.getSettings() || {};
  };

  CyberSuitFFmpeg.prototype.tempDirectory = function () {
    if (!this.nodeRequire) {
      throw new Error("Node.js is not available in this CEP session.");
    }
    var path = this.nodeRequire("path");
    var os = this.nodeRequire("os");
    var fs = this.nodeRequire("fs");
    var directory = path.join(os.tmpdir(), "cybersuite");
    function makeDirectory(target) {
      var parent;
      if (fs.existsSync(target)) { return; }
      parent = path.dirname(target);
      if (parent && parent !== target) { makeDirectory(parent); }
      try {
        fs.mkdirSync(target);
      } catch (error) {
        if (!fs.existsSync(target)) { throw error; }
      }
    }
    /* Node 8 in CEP 9 does not support mkdirSync's recursive option. */
    makeDirectory(directory);
    return directory;
  };

  CyberSuitFFmpeg.prototype.tempFile = function (extension) {
    var path = this.nodeRequire("path");
    var suffix = extension || ".wav";
    return path.join(this.tempDirectory(), "cs-" + Date.now() + "-" + Math.floor(Math.random() * 1000000) + suffix);
  };

  CyberSuitFFmpeg.prototype.binary = function () {
    var configured = this.settings().ffmpegPath;
    return configured && String(configured).replace(/^\s+|\s+$/g, "") ? String(configured).replace(/^\s+|\s+$/g, "") : "ffmpeg";
  };

  CyberSuitFFmpeg.prototype.run = function (args, timeoutMs) {
    var self = this;
    if (!this.nodeRequire) {
      return Promise.reject(new Error("Node.js is unavailable. Enable --enable-nodejs and --mixed-context, then reload CyberSuit."));
    }
    var execFile = this.nodeRequire("child_process").execFile;
    return new Promise(function (resolve, reject) {
      execFile(self.binary(), args, {
        windowsHide: true,
        timeout: timeoutMs || 120000,
        maxBuffer: 1024 * 1024
      }, function (error, stdout, stderr) {
        if (error) {
          var detail = String(stderr || error.message || "FFmpeg failed").replace(/^\s+|\s+$/g, "");
          if (error.code === "ENOENT") {
            reject(new Error("FFmpeg was not found. Install it and add it to PATH, or set its full path in CyberSuit Settings."));
          } else {
            reject(new Error(detail.substring(detail.length - 900) || "FFmpeg could not process this media."));
          }
          return;
        }
        resolve({ stdout: stdout, stderr: stderr });
      });
    });
  };

  CyberSuitFFmpeg.prototype.check = function () {
    return this.run(["-version"], 15000).then(function () {
      return true;
    });
  };

  CyberSuitFFmpeg.prototype.extract = function (spec) {
    var self = this;
    var options = spec || {};
    if (!options.filePath) {
      return Promise.reject(new Error("No source media path was supplied."));
    }
    var output;
    try {
      output = this.tempFile(".wav");
    } catch (error) {
      return Promise.reject(error);
    }
    var args = ["-y", "-hide_banner", "-loglevel", "error"];
    var seek = Math.max(0, Number(options.seek) || 0);
    var duration = Math.max(0, Number(options.duration) || 0);
    if (seek > 0) {
      args.push("-ss", String(seek));
    }
    if (duration > 0) {
      args.push("-t", String(duration));
    }
    args.push("-i", options.filePath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output);
    return this.run(args, 180000).then(function () {
      var fs = self.nodeRequire("fs");
      if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
        throw new Error("FFmpeg did not produce audio. Check that the source has an audio stream.");
      }
      return { filePath: output, source: options.filePath, seek: seek, duration: duration };
    });
  };

  CyberSuitFFmpeg.prototype.cleanup = function (filePath, options) {
    var self = this;
    var settings = options || {};
    var output;
    try {
      output = this.tempFile(".wav");
    } catch (error) {
      return Promise.reject(error);
    }
    var filters = [];
    var highPass = Math.max(0, Math.min(1000, Number(settings.highPass) || 0));
    var noiseReduction = Math.max(0, Math.min(30, Number(settings.noiseReduction) || 0));
    if (highPass > 0) {
      filters.push("highpass=f=" + highPass);
    }
    if (noiseReduction > 0) {
      filters.push("afftdn=nr=" + noiseReduction + ":nf=-25");
    }
    var args = ["-y", "-hide_banner", "-loglevel", "error", "-i", filePath];
    if (filters.length) {
      args.push("-af", filters.join(","));
    }
    args.push("-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", output);
    return this.run(args, 180000).then(function () {
      var fs = self.nodeRequire("fs");
      if (!fs.existsSync(output) || fs.statSync(output).size === 0) {
        throw new Error("FFmpeg did not produce a cleaned audio file. Check the source and filter settings.");
      }
      return { filePath: output, filters: filters };
    });
  };

  CyberSuitFFmpeg.prototype.removeTemp = function (filePath) {
    if (!this.nodeRequire || !filePath) {
      return false;
    }
    try {
      var path = this.nodeRequire("path");
      var fs = this.nodeRequire("fs");
      var os = this.nodeRequire("os");
      var directory = path.resolve(this.tempDirectory());
      var aeDirectory = path.resolve(path.join(os.tmpdir(), "CyberSuit"));
      var resolved = path.resolve(filePath);
      var parent = path.dirname(resolved);
      var base = path.basename(resolved);
      /* Only CyberSuit's own direct temp files; never an arbitrary imported path. */
      if ((parent !== directory && parent !== aeDirectory) || !/^cs-(?:(?:comp|frame|tts|music|image|logo|broll|download)-|frame-edit-)?[0-9]+-[0-9]+\.(?:wav|mp3|m4a|aac|aiff?|png|jpe?g|webp|gif|mp4|mov|webm)$/i.test(base)) {
        return false;
      }
      if (fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
      return true;
    } catch (error) {
      return false;
    }
  };

  global.CyberSuitFFmpeg = CyberSuitFFmpeg;
}(window));
