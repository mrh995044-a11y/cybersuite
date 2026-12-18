#!/usr/bin/env python3
"""Offline structural checks for the CyberSuit CEP bundle."""
from html.parser import HTMLParser
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_FILES = [
    "CSXS/manifest.xml",
    "index.html",
    "css/style.css",
    "js/CSInterface.js",
    "js/ai.js",
    "js/ffmpeg.js",
    "js/ease.js",
    "js/main.js",
    "jsx/hostscript.jsx",
    "README.md",
]
errors = []
notes = []

def require(condition, message):
    if not condition:
        errors.append(message)

class PanelParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = []
        self.actions = set()
        self.tabs = set()
        self.panels = set()
        self.assets = []
        self.uses = set()
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if values.get("id"):
            self.ids.append(values["id"])
        if values.get("data-action"):
            self.actions.add(values["data-action"])
        if values.get("data-tab"):
            self.tabs.add(values["data-tab"])
        if values.get("data-panel"):
            self.panels.add(values["data-panel"])
        if tag == "script" and values.get("src"):
            self.assets.append(values["src"])
        if tag == "link" and values.get("href"):
            self.assets.append(values["href"])
        for key in ("href", "xlink:href"):
            value = values.get(key, "")
            if value.startswith("#"):
                self.uses.add(value[1:])

html = (ROOT / "index.html").read_text(encoding="utf-8")
main = (ROOT / "js/main.js").read_text(encoding="utf-8")
ease = (ROOT / "js/ease.js").read_text(encoding="utf-8")
host = (ROOT / "jsx/hostscript.jsx").read_text(encoding="utf-8")
parser = PanelParser()
parser.feed(html)

require(len(parser.ids) == len(set(parser.ids)), "Duplicate HTML IDs: " + str(sorted({x for x in parser.ids if parser.ids.count(x) > 1})))
id_set = set(parser.ids)
require(parser.tabs == parser.panels, f"Tab/panel mismatch: tabs={sorted(parser.tabs)}, panels={sorted(parser.panels)}")
for asset in parser.assets:
    require(not re.match(r"^[a-z]+://", asset), f"External runtime asset is not offline: {asset}")
    require((ROOT / asset).is_file(), f"Missing local asset: {asset}")
for use in parser.uses:
    require(use in id_set, f"Missing SVG symbol: {use}")

router_actions = set(re.findall(r"actions\.([A-Za-z0-9_]+)\s*=", main))
dynamic_actions = set(re.findall(r"setAttribute\([\"']data-action[\"'],\s*[\"']([^\"']+)[\"']\)", main))
all_actions = parser.actions | dynamic_actions
require(not (all_actions - router_actions), "Actions missing router handlers: " + str(sorted(all_actions - router_actions)))
notes.append(f"{len(parser.actions)} literal HTML actions + {len(dynamic_actions)} dynamic actions; {len(router_actions)} router handlers")

id_references = set(re.findall(r"byId\([\"']([^\"']+)[\"']\)", main))
for function in ("value", "checked", "text"):
    id_references |= set(re.findall(r"\b" + function + r"\([\"']([^\"']+)[\"']", main))
id_references |= set(re.findall(r"getElementById\([\"']([^\"']+)[\"']\)", main + ease))
id_references |= set(re.findall(r"[\"'](ease[XY][12])[\"']", ease))
# Dynamic panel IDs are checked through the data-panel equality above.
id_references = {x for x in id_references if not x.startswith("panel-")}
require(not (id_references - id_set), "Missing static element IDs: " + str(sorted(id_references - id_set)))
notes.append(f"{len(id_references)} referenced static element IDs resolved")

host_calls = set(re.findall(r"hostCall\([\"']([^\"']+)[\"']", main))
host_calls |= set(re.findall(r"hostAction\(\s*[\"'][^\"']*[\"'],\s*[\"']([^\"']+)[\"']", main, re.S))
api_block = host.split("var api = {", 1)[-1].split("};", 1)[0]
dispatchers = set(re.findall(r"\b([A-Za-z0-9_]+):\s*cs[A-Za-z0-9_]+", api_block))
require(not (host_calls - dispatchers), "Host calls missing dispatcher mappings: " + str(sorted(host_calls - dispatchers)))
notes.append(f"{len(host_calls)} frontend host calls mapped in CyberSuit.invoke")

xml_roots = {}
for relative in ("CSXS/manifest.xml", ".debug"):
    try:
        xml_roots[relative] = ET.parse(ROOT / relative).getroot()
        notes.append(f"XML parsed: {relative}")
    except Exception as exc:
        errors.append(f"XML parse failed for {relative}: {exc}")
manifest = (ROOT / "CSXS/manifest.xml").read_text(encoding="utf-8")
require('com.cybersuit.panel' in manifest, "Extension ID missing from manifest")
require('jsx/hostscript.jsx' in manifest, "Host script path missing from manifest")
require('AEFT' in manifest and '[17.0,99.9]' in manifest, "AEFT host range missing")
require((ROOT / "jsx/hostscript.jsx").is_file(), "Manifest host script does not exist")
manifest_root = xml_roots.get("CSXS/manifest.xml")
manifest_versions = {None}
if manifest_root is not None:
    manifest_versions = {manifest_root.attrib.get("ExtensionBundleVersion")}
    manifest_versions |= {node.attrib.get("Version") for node in manifest_root.findall("./ExtensionList/Extension") if node.attrib.get("Id") == "com.cybersuit.panel"}
footer_version = re.search(r"<footer[^>]*>.*?v(\d+\.\d+\.\d+)</span>", html, re.S)
debug_version = re.search(r"CyberSuitPanel\s*=\s*\{[^}]*version:\s*[\"'](\d+\.\d+\.\d+)[\"']", main, re.S)
require(None not in manifest_versions and len(manifest_versions) == 1, "Manifest bundle/extension versions differ: " + repr(manifest_versions))
require(footer_version is not None, "Panel footer version is missing")
require(debug_version is not None, "CyberSuitPanel debug version is missing")
if footer_version and debug_version and len(manifest_versions) == 1:
    versions = set(manifest_versions) | {footer_version.group(1), debug_version.group(1)}
    require(len(versions) == 1, "Panel/manifest/debug versions differ: " + repr(versions))
    notes.append("Synchronized extension version: " + next(iter(versions)))

build_script = (ROOT / "build-zxp.sh").read_text(encoding="utf-8")
allowlist_block = re.search(r"RUNTIME_FILES=\(\n(.*?)\n\)", build_script, re.S)
require(allowlist_block is not None, "Unix build runtime allowlist is missing")
if allowlist_block:
    build_files = re.findall(r'^\s+"([^"]+)"$', allowlist_block.group(1), re.M)
    require(build_files == RUNTIME_FILES, "Static checker and Unix build allowlists differ")

require("app.project.items.length" not in host, "Legacy app.project.items.length remains")
require(not re.search(r"\.key(?:In|Out)(?:InterpolationType|TemporalEase|Influence)\([^)]*\)\s*=(?!=)", host), "Read-only keyframe getter assignment remains")
require("formatSet" not in host, "Unverified formatSet flag remains")
require("nullLayer.nullLayer" not in host, "Read-only nullLayer assignment remains")
require(not re.search(r"\beval\(\"\(function\(\)\{\\n\" \+ script \+ \"\\n\}\)\.\(\)\"\)", host), "Malformed user-script IIFE remains")
require("removeTemp(downloadedPath)" not in main, "Unverified imports must not delete potentially referenced downloads")
require(main.count("retainUnverifiedDownload(downloadedPath, downloadedResult, error)") == 2, "Generated media and frame-edit failures must both retain unverified downloads")

bundle_files = [ROOT / relative for relative in RUNTIME_FILES]
for path in bundle_files:
    require(path.is_file() and not path.is_symlink(), f"Runtime allowlist file is missing or a symlink: {path.relative_to(ROOT)}")
bundle_size = sum(path.stat().st_size for path in bundle_files if path.is_file())
require(bundle_size < 2 * 1024 * 1024, f"Bundle is too large: {bundle_size}")
notes.append(f"Signed runtime allowlist: {len(bundle_files)} files, {bundle_size} bytes (tests/.debug/build tools/certificates excluded)")

if errors:
    print("STATIC CHECK FAILED", file=sys.stderr)
    for error in errors:
        print(" - " + error, file=sys.stderr)
    sys.exit(1)
for note in notes:
    print("PASS " + note)
print("PASS offline structural checks; these do not certify AE/CEP runtime behavior")
