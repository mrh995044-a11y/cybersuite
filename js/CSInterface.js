/*
 * CyberSuit's small CEP bridge.
 * It implements the CSInterface methods used by the panel and deliberately has
 * no library dependency. In a browser it fails softly so the UI can be previewed.
 */
(function (global) {
  "use strict";

  function cep() {
    return global.__adobe_cep__ || null;
  }

  function CSInterface() {
    this.events = {};
  }

  CSInterface.prototype.evalScript = function (script, callback) {
    var done = typeof callback === "function" ? callback : function () {};
    var bridge = cep();
    if (bridge && typeof bridge.evalScript === "function") {
      try {
        bridge.evalScript(script, done);
      } catch (error) {
        done("EvalScript error: " + error.message);
      }
      return;
    }
    global.setTimeout(function () {
      done("EvalScript error: CyberSuit is not running inside After Effects.");
    }, 0);
  };

  CSInterface.prototype.getHostEnvironment = function () {
    var bridge = cep();
    if (bridge && typeof bridge.getHostEnvironment === "function") {
      try {
        var value = bridge.getHostEnvironment();
        return typeof value === "string" ? JSON.parse(value) : value;
      } catch (error) {
        return { appName: "AEFT", appVersion: "unknown", appSkinInfo: {} };
      }
    }
    return {
      appName: "Browser preview",
      appVersion: "0",
      appLocale: "en_US",
      appSkinInfo: { baseFontFamily: "Arial", baseFontSize: 12 }
    };
  };

  CSInterface.prototype.getSystemPath = function (pathType) {
    var bridge = cep();
    if (bridge && typeof bridge.getSystemPath === "function") {
      try {
        return decodeURI(bridge.getSystemPath(pathType));
      } catch (error) {
        return "";
      }
    }
    return "";
  };

  CSInterface.prototype.getOSInformation = function () {
    var bridge = cep();
    if (bridge && typeof bridge.getOSInformation === "function") {
      try {
        var value = bridge.getOSInformation();
        return typeof value === "string" ? JSON.parse(value) : value;
      } catch (error) {
        return { platform: "unknown" };
      }
    }
    return { platform: "browser" };
  };

  CSInterface.prototype.openURLInDefaultBrowser = function (url) {
    var bridge = cep();
    if (bridge && typeof bridge.openURLInDefaultBrowser === "function") {
      return bridge.openURLInDefaultBrowser(url);
    }
    return false;
  };

  CSInterface.prototype.addEventListener = function (type, listener, scope) {
    if (!this.events[type]) {
      this.events[type] = [];
    }
    this.events[type].push({ listener: listener, scope: scope });
    var bridge = cep();
    if (bridge && typeof bridge.addEventListener === "function") {
      return bridge.addEventListener(type, listener, scope);
    }
    return false;
  };

  CSInterface.prototype.removeEventListener = function (type, listener) {
    var list = this.events[type] || [];
    for (var i = list.length - 1; i >= 0; i -= 1) {
      if (list[i].listener === listener) {
        list.splice(i, 1);
      }
    }
    var bridge = cep();
    if (bridge && typeof bridge.removeEventListener === "function") {
      return bridge.removeEventListener(type, listener);
    }
    return false;
  };

  CSInterface.prototype.getNodeRequire = function () {
    /* Mixed-context releases expose different Node bridges. */
    if (global.cep_node && typeof global.cep_node.require === "function") {
      return global.cep_node.require.bind(global.cep_node);
    }
    if (typeof global.nodeRequire === "function") {
      return global.nodeRequire;
    }
    if (typeof global.require === "function") {
      return global.require;
    }
    if (global.process && global.process.versions && global.process.versions.node &&
        typeof global.process.mainModule !== "undefined" && global.process.mainModule) {
      return global.process.mainModule.require.bind(global.process.mainModule);
    }
    return null;
  };

  CSInterface.prototype.isNodeEnabled = function () {
    return !!this.getNodeRequire();
  };

  CSInterface.prototype.getExtensionID = function () {
    return "com.cybersuit.panel";
  };

  CSInterface.prototype.getVersion = function () {
    return "1.0.0";
  };

  global.CSInterface = CSInterface;
  if (!global.csInterface) {
    global.csInterface = new CSInterface();
  }
}(window));
