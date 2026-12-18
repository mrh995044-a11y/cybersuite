/* Interactive, dependency-free SVG cubic-Bezier editor. */
(function (global) {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";
  var PRESETS = {
    "easy": [0.42, 0, 0.58, 1],
    "snappy": [0.2, 0.9, 0.25, 1],
    "smooth": [0.45, 0.05, 0.55, 0.95],
    "expo": [0.16, 1, 0.3, 1],
    "punch": [0.7, -0.35, 0.3, 1.35]
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function svgElement(name, attributes) {
    var element = document.createElementNS(NS, name);
    Object.keys(attributes || {}).forEach(function (key) {
      element.setAttribute(key, attributes[key]);
    });
    return element;
  }

  function CyberSuitEaseEditor(svg, onChange) {
    if (!svg) {
      throw new Error("The ease editor SVG is missing.");
    }
    this.svg = svg;
    this.onChange = typeof onChange === "function" ? onChange : function () {};
    this.values = PRESETS.easy.slice(0);
    this.dragging = 0;
    this.left = 30;
    this.top = 18;
    this.width = 260;
    this.height = 142;
    this.minY = -0.5;
    this.maxY = 1.5;
    this.build();
    this.bind();
    this.setValues(this.values, false);
  }

  CyberSuitEaseEditor.prototype.point = function (x, y) {
    return [
      this.left + x * this.width,
      this.top + (this.maxY - y) / (this.maxY - this.minY) * this.height
    ];
  };

  CyberSuitEaseEditor.prototype.fromEvent = function (event) {
    var rect = this.svg.getBoundingClientRect();
    var viewX = (event.clientX - rect.left) / rect.width * 320;
    var viewY = (event.clientY - rect.top) / rect.height * 200;
    var x = clamp((viewX - this.left) / this.width, 0, 1);
    var y = this.maxY - (viewY - this.top) / this.height * (this.maxY - this.minY);
    return [x, clamp(y, this.minY, this.maxY)];
  };

  CyberSuitEaseEditor.prototype.build = function () {
    var self = this;
    this.svg.setAttribute("viewBox", "0 0 320 200");
    this.svg.setAttribute("role", "img");
    this.svg.setAttribute("aria-label", "Interactive cubic Bezier curve. Drag either round handle or use the number fields.");
    while (this.svg.firstChild) {
      this.svg.removeChild(this.svg.firstChild);
    }
    var grid = svgElement("g", { "class": "ease-grid" });
    [0, 0.25, 0.5, 0.75, 1].forEach(function (x) {
      var a = self.point(x, self.minY);
      var b = self.point(x, self.maxY);
      grid.appendChild(svgElement("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }));
    });
    [0, 0.5, 1].forEach(function (y) {
      var a = self.point(0, y);
      var b = self.point(1, y);
      grid.appendChild(svgElement("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], "class": y === 0 || y === 1 ? "ease-grid-major" : "" }));
    });
    this.svg.appendChild(grid);
    var start = this.point(0, 0);
    var end = this.point(1, 1);
    this.svg.appendChild(svgElement("line", {
      x1: start[0], y1: start[1], x2: end[0], y2: end[1], "class": "ease-diagonal"
    }));
    this.line1 = svgElement("line", { "class": "ease-handle-line" });
    this.line2 = svgElement("line", { "class": "ease-handle-line" });
    this.svg.appendChild(this.line1);
    this.svg.appendChild(this.line2);
    this.curve = svgElement("path", { "class": "ease-curve" });
    this.svg.appendChild(this.curve);
    this.handle1 = svgElement("circle", { r: 7, "class": "ease-handle ease-handle-one", tabindex: "0", role: "slider", "aria-label": "First Bezier control point" });
    this.handle2 = svgElement("circle", { r: 7, "class": "ease-handle ease-handle-two", tabindex: "0", role: "slider", "aria-label": "Second Bezier control point" });
    this.svg.appendChild(this.handle1);
    this.svg.appendChild(this.handle2);
    this.dot = svgElement("circle", { r: 5, "class": "ease-preview-dot", opacity: "0" });
    this.svg.appendChild(this.dot);
    this.startLabel = svgElement("text", { x: start[0] - 3, y: start[1] + 17, "class": "ease-label" });
    this.startLabel.textContent = "0";
    this.endLabel = svgElement("text", { x: end[0] - 12, y: end[1] - 9, "class": "ease-label" });
    this.endLabel.textContent = "1";
    this.svg.appendChild(this.startLabel);
    this.svg.appendChild(this.endLabel);
  };

  CyberSuitEaseEditor.prototype.bind = function () {
    var self = this;
    function down(which) {
      return function (event) {
        event.preventDefault();
        self.dragging = which;
        self.svg.classList.add("is-dragging");
        if (self.svg.setPointerCapture && event.pointerId !== undefined) {
          try { self.svg.setPointerCapture(event.pointerId); } catch (error) { /* older CEF */ }
        }
        self.move(event);
      };
    }
    this.handle1.addEventListener("pointerdown", down(1));
    this.handle2.addEventListener("pointerdown", down(2));
    this.svg.addEventListener("pointermove", function (event) {
      if (self.dragging) {
        self.move(event);
      }
    });
    function up() {
      self.dragging = 0;
      self.svg.classList.remove("is-dragging");
    }
    this.svg.addEventListener("pointerup", up);
    this.svg.addEventListener("pointercancel", up);
    global.addEventListener("pointerup", up);
    [this.handle1, this.handle2].forEach(function (handle, index) {
      handle.addEventListener("keydown", function (event) {
        var direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
        if (!direction) { return; }
        event.preventDefault();
        var amount = event.shiftKey ? 0.1 : 0.01;
        var next = self.values.slice(0);
        next[index * 2] = clamp(next[index * 2] + direction[0] * amount, 0, 1);
        next[index * 2 + 1] = clamp(next[index * 2 + 1] + direction[1] * amount, self.minY, self.maxY);
        self.setValues(next, true);
      });
    });
    ["easeX1", "easeY1", "easeX2", "easeY2"].forEach(function (id, index) {
      var input = document.getElementById(id);
      if (!input) { return; }
      input.addEventListener("input", function () {
        var next = self.values.slice(0);
        var value = Number(input.value);
        if (!isFinite(value)) { return; }
        next[index] = index % 2 === 0 ? clamp(value, 0, 1) : clamp(value, self.minY, self.maxY);
        self.setValues(next, true, index);
      });
    });
  };

  CyberSuitEaseEditor.prototype.move = function (event) {
    if (!this.dragging) { return; }
    var point = this.fromEvent(event);
    var next = this.values.slice(0);
    next[(this.dragging - 1) * 2] = point[0];
    next[(this.dragging - 1) * 2 + 1] = point[1];
    this.setValues(next, true);
  };

  CyberSuitEaseEditor.prototype.setValues = function (values, notify, skipInput) {
    this.values = [
      clamp(Number(values[0]) || 0, 0, 1),
      clamp(Number(values[1]) || 0, this.minY, this.maxY),
      clamp(Number(values[2]) || 0, 0, 1),
      clamp(Number(values[3]) || 0, this.minY, this.maxY)
    ];
    /* Preserve a legitimate zero while still accepting typed values. */
    for (var i = 0; i < 4; i += 1) {
      if (values[i] !== undefined && isFinite(Number(values[i]))) {
        this.values[i] = i % 2 === 0 ? clamp(Number(values[i]), 0, 1) : clamp(Number(values[i]), this.minY, this.maxY);
      }
    }
    var p0 = this.point(0, 0);
    var p1 = this.point(this.values[0], this.values[1]);
    var p2 = this.point(this.values[2], this.values[3]);
    var p3 = this.point(1, 1);
    this.curve.setAttribute("d", "M" + p0[0] + "," + p0[1] + " C" + p1[0] + "," + p1[1] + " " + p2[0] + "," + p2[1] + " " + p3[0] + "," + p3[1]);
    this.handle1.setAttribute("cx", p1[0]);
    this.handle1.setAttribute("cy", p1[1]);
    this.handle2.setAttribute("cx", p2[0]);
    this.handle2.setAttribute("cy", p2[1]);
    this.line1.setAttribute("x1", p0[0]);
    this.line1.setAttribute("y1", p0[1]);
    this.line1.setAttribute("x2", p1[0]);
    this.line1.setAttribute("y2", p1[1]);
    this.line2.setAttribute("x1", p3[0]);
    this.line2.setAttribute("y1", p3[1]);
    this.line2.setAttribute("x2", p2[0]);
    this.line2.setAttribute("y2", p2[1]);
    this.handle1.setAttribute("aria-valuetext", this.values[0].toFixed(2) + ", " + this.values[1].toFixed(2));
    this.handle2.setAttribute("aria-valuetext", this.values[2].toFixed(2) + ", " + this.values[3].toFixed(2));
    ["easeX1", "easeY1", "easeX2", "easeY2"].forEach(function (id, index) {
      if (index === skipInput) { return; }
      var input = document.getElementById(id);
      if (input) { input.value = Number(this.values[index].toFixed(3)); }
    }, this);
    var readout = document.getElementById("easeValue");
    if (readout) {
      readout.textContent = "cubic-bezier(" + this.values.map(function (value) { return Number(value.toFixed(3)); }).join(", ") + ")";
    }
    if (notify) {
      this.onChange(this.getValues());
    }
  };

  CyberSuitEaseEditor.prototype.getValues = function () {
    return {
      x1: this.values[0], y1: this.values[1], x2: this.values[2], y2: this.values[3]
    };
  };

  CyberSuitEaseEditor.prototype.setPreset = function (name) {
    if (!PRESETS[name]) { return; }
    this.setValues(PRESETS[name], true);
  };

  CyberSuitEaseEditor.prototype.preview = function () {
    var self = this;
    var reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var length = this.curve.getTotalLength();
    var duration = reduced ? 1 : 950;
    var started = null;
    this.dot.setAttribute("opacity", "1");
    function frame(timestamp) {
      if (started === null) { started = timestamp; }
      var progress = clamp((timestamp - started) / duration, 0, 1);
      var point = self.curve.getPointAtLength(length * progress);
      self.dot.setAttribute("cx", point.x);
      self.dot.setAttribute("cy", point.y);
      if (progress < 1) {
        global.requestAnimationFrame(frame);
      } else {
        self.dot.setAttribute("opacity", "0");
      }
    }
    global.requestAnimationFrame(frame);
  };

  CyberSuitEaseEditor.presets = PRESETS;
  global.CyberSuitEaseEditor = CyberSuitEaseEditor;
}(window));
