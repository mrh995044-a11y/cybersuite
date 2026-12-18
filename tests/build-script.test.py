#!/usr/bin/env python3
"""Offline build orchestration tests. The fake signer never creates a real ZXP."""
from pathlib import Path
import json
import os
import re
import stat
import subprocess
import tempfile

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

FAKE_SIGNER = r'''#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys

args = sys.argv[1:]
with open(os.environ["FAKE_SIGNER_LOG"], "a", encoding="utf-8") as handle:
    handle.write(json.dumps(args) + "\n")
mode = args[0] if args else ""
if mode == "-selfSignedCert":
    if os.environ.get("FAKE_CERT_FAIL") == "1":
        sys.exit(1)
    certificate = next((value for value in args[1:] if value.endswith(".p12")), "")
    if not certificate:
        sys.exit(2)
    Path(certificate).write_bytes(b"FAKE TEST CERTIFICATE - NOT ADOBE")
    sys.exit(0)
if mode == "-sign":
    stage = Path(args[1])
    output = Path(args[2])
    files = sorted(path.relative_to(stage).as_posix() for path in stage.rglob("*") if path.is_file())
    expected = sorted(json.loads(os.environ["FAKE_EXPECTED_FILES"]))
    if files != expected:
        print("Allowlist mismatch: " + repr(files), file=sys.stderr)
        sys.exit(90)
    tsa = args[args.index("-tsa") + 1] if "-tsa" in args else ""
    failures = set(filter(None, os.environ.get("FAKE_FAIL_TSA", "").split("|")))
    if os.environ.get("FAKE_SIGN_FAIL") == "1" or "*" in failures or tsa in failures:
        sys.exit(1)
    output.write_text(json.dumps({"fake": True, "files": files, "tsa": tsa}), encoding="utf-8")
    sys.exit(0)
if mode == "-verify":
    if os.environ.get("FAKE_VERIFY_FAIL") == "1":
        sys.exit(1)
    try:
        payload = json.loads(Path(args[1]).read_text(encoding="utf-8"))
    except Exception:
        sys.exit(1)
    if payload.get("fake") is not True:
        sys.exit(1)
    print("FAKE SIGNER CHECK ONLY - NOT AN ADOBE SIGNATURE")
    sys.exit(0)
sys.exit(2)
'''


def run_build(work, signer, log, extra=None, signer_path=None):
    env = os.environ.copy()
    for key in list(env):
        if key.startswith("CYBER_SUIT_") or key in {"ZXPSIGNCMD", "FAKE_SIGNER_LOG", "FAKE_EXPECTED_FILES"}:
            env.pop(key, None)
    env.update({
        "ZXPSIGNCMD": str(signer_path or signer),
        "CYBER_SUIT_DIST_DIR": str(work / "output files"),
        "CYBER_SUIT_CERT_DIR": str(work / "private certificates"),
        "CYBER_SUIT_TSA_SERVERS": "http://timestamp.one.invalid http://timestamp.two.invalid",
        "FAKE_SIGNER_LOG": str(log),
        "FAKE_EXPECTED_FILES": json.dumps(RUNTIME_FILES),
    })
    if extra:
        env.update(extra)
    return subprocess.run(
        ["bash", str(ROOT / "build-zxp.sh")],
        cwd=str(work), env=env, text=True, capture_output=True, timeout=20, check=False,
    )


def log_modes(log):
    if not log.exists():
        return []
    return [json.loads(line)[0] for line in log.read_text(encoding="utf-8").splitlines() if line]


def test_unix_build_orchestration():
    with tempfile.TemporaryDirectory(prefix="cyber suit build ") as temporary:
        work = Path(temporary)
        signer = work / "fake signer"
        signer.write_text(FAKE_SIGNER, encoding="utf-8")
        signer.chmod(0o755)
        log = work / "signer log.jsonl"
        output = work / "output files" / "CyberSuit.zxp"
        certificate = work / "private certificates" / "CyberSuit.p12"
        password = work / "private certificates" / "CyberSuit.pass"

        first = run_build(work, signer, log, {"FAKE_FAIL_TSA": "http://timestamp.one.invalid"})
        assert first.returncode == 0, first.stdout + first.stderr
        assert output.is_file() and certificate.is_file() and password.is_file()
        assert stat.S_IMODE(password.stat().st_mode) == 0o600
        assert stat.S_IMODE(certificate.stat().st_mode) == 0o600
        payload = json.loads(output.read_text(encoding="utf-8"))
        assert payload["fake"] is True and payload["files"] == sorted(RUNTIME_FILES)
        assert payload["tsa"] == "http://timestamp.two.invalid"
        assert log_modes(log) == ["-selfSignedCert", "-sign", "-sign", "-verify"]
        assert not (work / "output files" / ".cybersuit-build").exists()

        second = run_build(work, signer, log)
        assert second.returncode == 0, second.stdout + second.stderr
        modes = log_modes(log)
        assert modes.count("-selfSignedCert") == 1, "certificate must be reused"
        assert modes[-2:] == ["-sign", "-verify"]
        assert "Reusing certificate" in second.stdout

        before_failure = len(modes)
        rejected = run_build(work, signer, log, {"FAKE_VERIFY_FAIL": "1"})
        assert rejected.returncode != 0
        assert not output.exists(), "unverified output must be deleted"
        assert "verification failed" in rejected.stderr
        assert log_modes(log)[-1] == "-verify"
        assert len(log_modes(log)) == before_failure + 2

        no_timestamp = run_build(work, signer, log, {"FAKE_FAIL_TSA": "*"})
        assert no_timestamp.returncode != 0
        assert not output.exists()
        assert "All timestamp servers failed" in no_timestamp.stderr
        assert not (work / "output files" / ".cybersuit-build").exists()

        output.write_text("stale package", encoding="utf-8")
        missing = run_build(work, signer, log, signer_path=work / "missing signer")
        assert missing.returncode == 1
        assert not output.exists(), "a failed build must not leave stale output behind"
        assert "ZXPSIGNCMD must point to an executable" in missing.stderr

    print("PASS Unix build allowlist, certificate reuse, TSA fallback, verification and cleanup (fake signer)")


def test_script_allowlist_parity():
    unix = (ROOT / "build-zxp.sh").read_text(encoding="utf-8")
    windows = (ROOT / "build-zxp.bat").read_text(encoding="utf-8")
    block = re.search(r"RUNTIME_FILES=\(\n(.*?)\n\)", unix, re.S)
    assert block, "Unix runtime allowlist not found"
    unix_files = re.findall(r'^\s+"([^"]+)"$', block.group(1), re.M)
    win_block = re.search(r"for %%F in \(\n(.*?)\n\) do \(", windows, re.S)
    assert win_block, "Windows runtime allowlist not found"
    windows_files = [value.replace("\\", "/") for value in re.findall(r'"([^"]+)"', win_block.group(1))]
    assert unix_files == RUNTIME_FILES, (unix_files, RUNTIME_FILES)
    assert windows_files == RUNTIME_FILES, (windows_files, RUNTIME_FILES)
    count_check = re.search(r'find /c /v ""\'\) do if not "%%N"=="(\d+)"', windows)
    assert count_check and int(count_check.group(1)) == len(RUNTIME_FILES), "Windows staged-file count differs from the allowlist"
    assert "%%~fF" not in windows, "Windows staging must not absolutize then re-prefix relative paths"
    for token in ("-selfSignedCert", "-sign", "-verify", "-tsa", "CYBER_SUIT_ALLOW_UNTIMESTAMPED"):
        assert token in unix and token in windows, token
    subprocess.run(["bash", "-n", str(ROOT / "build-zxp.sh")], check=True, timeout=10)
    print("PASS Unix/Windows runtime allowlist parity and Unix shell syntax")


def main():
    test_script_allowlist_parity()
    test_unix_build_orchestration()
    print("Build-script mocks only; no Adobe ZXPSignCmd, genuine ZXP, AE or CEP runtime was used.")


if __name__ == "__main__":
    main()
