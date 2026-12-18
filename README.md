# CyberSuit 1.1.0

CyberSuit is a six-workspace After Effects CEP panel for captions, reviewed AI code, native transitions, local presets, timeline tools, easing, and comp finishing. **Public AI is the default; CyberSuit has no account, login, license server, telemetry, or credit system.**

- Extension ID: `com.cybersuit.panel`
- Menu: **Window > Extensions > CyberSuit**
- Manifest host range: After Effects **17.0+** (AE 2020 and later), Windows/macOS
- Runtime: CSXS 9+ with Node.js and mixed context enabled
- Runtime assets: local HTML/CSS/JavaScript/ExtendScript; no CDN or npm build step

> **Verification status:** this is a source implementation, not an AE/CEP-certified or provider-certified release. Offline syntax, structural, and mocked logic checks are included. No live After Effects, CEP, NexRay/Groq/Deepgram, or FFmpeg-binary test has been performed, and no genuine signed ZXP is included. Numeric effect IDs and third-party plug-in behavior remain version-specific.

## Workspaces and files

The six tabs are **AI**, **Transitions**, **Presets**, **Tools**, **Ease**, and **Comp**.

```text
CyberSuit/
├── CSXS/manifest.xml       AEFT [17.0,99.9], CSXS 9, Node/mixed context, v1.1.0
├── .debug                  Development-only AEFT debugging on port 8088; not signed into ZXP
├── index.html              Six-workspace panel, public media tools, settings, privacy labels
├── css/style.css           Responsive dark-purple theme and reduced-motion rules
├── js/CSInterface.js       Local CEP bridge
├── js/ai.js                Public NexRay router, optional Groq/Deepgram, media/transcript guards
├── js/ffmpeg.js            Optional Node 8-compatible FFmpeg/temp-file helper
├── js/ease.js              Interactive SVG cubic-Bezier editor
├── js/main.js              Router, local browsers, provider settings, AE bridge
├── jsx/hostscript.jsx      ES3 host operations, preflights, readback, cleanup
├── build-zxp.sh            macOS/Linux Adobe-signer build entry point
├── build-zxp.bat           Windows Adobe-signer build entry point
├── tests/                  Offline mocks and structural/build-orchestration checks
└── README.md
```

The signed runtime allowlist consists of exactly ten files: `CSXS/manifest.xml`, `index.html`, `css/style.css`, five runtime JS files, `jsx/hostscript.jsx`, and `README.md`. Tests, `.debug`, build scripts, certificates, tool downloads, and `dist` are excluded.

## Public AI, optional keys, and privacy

### Provider behavior

| Function | Default, with no keys | Optional bring-your-own-key behavior |
|---|---|---|
| Expression / ExtendScript generation | Public NexRay coder route | A Groq key switches chat/code generation to the configured Groq model |
| Caption polish / grammar | Public NexRay | A Groq key switches polish/chat to Groq |
| Audio transcription | **Unavailable without a provider key** | Deepgram Nova or Groq Whisper; Auto can use enabled fallback |
| Voiceover, music, image, logo, B-roll, frame edit, image-to-prompt | Public NexRay media routes | Provider keys are not required by CyberSuit for these routes |
| Pasted script/transcript/SRT → captions | Local parsing and local AE caption creation | No key and no speech upload |

“Public” means **no CyberSuit account**, not that the third-party service is private, free, guaranteed, or suitable for confidential material. NexRay and other providers control availability, retries, pricing, content policy, output rights, and their own account requirements.

Open **Settings** to add optional Groq/Deepgram keys and choose models. Keys are stored in this CEP profile's `localStorage`, not in a secure enclave. **Reset Keys** erases only the stored Groq and Deepgram keys; Public AI remains available. Use it on shared machines and before sharing a CEP profile or screenshots.

### What leaves the machine

- **Prompts and selection context** sent for code/chat go directly to NexRay or Groq.
- **Pasted text is local** when you click **Use pasted transcript**. It leaves the machine only if you request **Polish + highlight** or enable polish during caption generation/transcription.
- **Extracted optional audio** goes to the Deepgram or Groq account you select. Pasted scripts/SRT do not require audio upload.
- **Exported or chosen frames and frame-edit instructions** are uploaded to NexRay.
- **Image-to-prompt URLs and optional Veo reference URLs** are sent to NexRay; that service retrieves the remote image. Use only public HTTPS URLs you are authorized to share.
- Generated media is downloaded to CyberSuit's temp directory and then imported into AE. Downloaded files are retained after successful import so the project does not depend on a file CyberSuit later deletes.
- Preset/SFX browsing, unpolished pasted-text timing, local import, FFmpeg processing, transitions, presets, easing, and timeline operations do not intentionally upload project data.

Media downloads require a direct public HTTPS **DNS hostname**, omit credentials, refuse redirects, enforce a 100 MB maximum, and check MIME/extension signatures. IP literals, local/intranet names, misleading text/HTML/JSON payloads, and partial writes are rejected. DNS resolution is **not pinned**, so URL filtering is not a complete SSRF defense; use trusted providers and media URLs.

## AI workflows

### Auto Captions

1. For audio, choose **Selected layer** or **Comp work area**, then **Extract WAV** and **Transcribe**. Layer extraction uses FFmpeg. Comp extraction uses AE's render queue and then FFmpeg.
2. Comp rendering requires an installed WAV/AIFF output template that reads back **Audio Output On** and **Video Output Off**. `Auto` is deliberately refused because it can produce silence. Review comp/layer audio switches: a nonempty file does not prove non-silent content. `RQItemStatus` readback is mandatory. If a failed render leaves AE busy, stop it and follow the error's manual temporary-item/file cleanup instruction.
3. Transcription requires a Deepgram or Groq key. Deepgram word timestamps are preferred; Groq Whisper is optional fallback.
4. Alternatively, paste a script, plain transcript, or SRT and click **Use pasted transcript**—no key or network is needed. Set timeline start and, for untimed text, duration. Zero/blank duration selects automatic weighting. Valid SRT cue times are retained; malformed/non-positive cues are rejected.
5. **Polish + highlight** sends the words to the active AI. Each chunk must return the same word count; CyberSuit reuses the original start/end values instead of trusting returned timestamps. A mismatch keeps the original transcript and reports an error.
6. Choose **Pop / bounce**, **Karaoke highlight**, **Clean minimal**, or a saved local layer style, then **Generate captions**. Caption construction runs locally in AE.

Temporary transcription WAVs are created in the OS temp directory. Successfully imported generated/cleaned media must be retained with the project or consolidated with **Collect Files**.

### Expression / Script Assistant

1. Select properties or layers and click **Read selection**.
2. Describe the result and click **Generate code**. Prompts and selection context go to the active provider.
3. Review and edit the preview. **Apply expression** and **Run script** are separate explicit actions.

Generated ExtendScript is screened for obvious file-deletion, network, process, render, and undo-group commands. This is a safety aid, **not a sandbox**; generated code can still be wrong or harmful. Review it before running.

### Public AI media generator

1. Enter a shared prompt and choose the media button: **Voiceover**, **Music**, **Image**, **Logo**, or **B-roll video**.
2. Voiceover offers Gemini/Dracin TTS. B-roll offers Veo 2 or Veo 3; Veo 3 accepts an optional public HTTPS reference-image URL.
3. Image ratio can be fixed or **Auto · active comp**. Auto reads the active comp's dimensions and requires an open comp; it does not guess from a selected layer.
4. CyberSuit requests the public route, validates the response, downloads to temp, and calls AE import at the current playhead. AE readback checks the imported item/layer, name, start, and span. Failed imports attempt layer rollback and remove only newly created project items; reused footage is preserved. If import success or rollback is uncertain, the downloaded file is **retained** and the error includes its path for manual inspection rather than risking deletion of footage AE may be using.
5. After success, keep the reported source file with the project or use Collect Files. Generation availability and codec compatibility are not guaranteed.

**Import local media** imports a chosen image/video/audio file at the playhead without moving or deleting the original. Accepted extensions are WAV/MP3/M4A/AAC/AIF/AIFF, PNG/JPEG/WebP/GIF, and MP4/MOV/WebM, subject to AE codec support.

### AI frame edit

- **Export current frame** writes a temporary PNG of the active comp at its current time and waits for AE's render result when exposed.
- Or choose a local PNG/JPEG. Enter an edit instruction, select **GPT Image** or **Nano Banana**, then **Edit & import frame**.
- The source frame and instruction are uploaded to NexRay. The edited result is downloaded, validated, and imported at the playhead. Temporary source PNGs are removed after upload/replacement. If edited-output import is unverified, the downloaded output is retained and its path is included in the error; successfully imported output remains available for project consolidation.

### Image to prompt

Enter a public HTTPS image URL, click **Generate prompt from image**, review/edit the returned text, then **Use in media prompt**. The URL is processed by NexRay; this is not a local vision model.

## Other workspaces

- **Transitions:** native AE recipes for Shake Flash, Zoom, Smooth Parallel, Warp Flash, Hyperlapse, Glitch + Shake, and related recipes. Optional Sapphire/BCC/Deep Glow accents depend on installed third-party plug-ins; native Glow may be used when available.
- **Presets:** local `.ffx` file/folder browsing, search, categories, favorites, selected-layer application, or a new adjustment layer. No preset paths are uploaded.
- **Tools:** static Move/Staircase, pre-compose, simple Un-precompose, comp duplication, word splitting, frame-blend edge padding, renaming, native Reverb, keyframe-aware gain, Auto Levels, and marker-based cuts.
- **Ease:** editable SVG cubic-Bezier curves, per-segment temporal ease/influence readback, and generated-expression Overshoot/Bounce toggles. Existing custom expressions are protected.
- **Comp:** verified-template H.264 queuing, manual AME handoff, PNG frame export, measured Resize & Center, reframe, root-level Project Tidy, and cache purge.

## Safety limits—read before production use

- **Simple Un-precompose is not full Un-precompose.** It accepts one neutral, static, unparented 2D pre-comp and refuses complex timing, expressions, references, mattes, parenting, 3D, and unreadable setups without intentional changes. A partial-write failure must be undone. Use AE/manual tooling for complex containers.
- **Auto Levels is not automated exposure correction.** It adds a native per-frame Auto Levels adjustment layer over the work area. Color casts, exposure shifts, and temporal flicker are possible; review or remove the layer.
- **Auto Track is a helper, not automated tracking.** CyberSuit creates a Null and transform link and tries to open AE's Tracker. You must perform the track, choose the Null as Edit Target, and Apply. If the localized command cannot be opened, the panel gives manual Tracker instructions.
- **Move and Staircase are static-only.** They inspect selected layers and skip keyframed, marker-bearing, expression-driven, or unreadable-timing layers. They do not provide animated Move/Staircase. Before moving supposedly independent layers, inspect inbound expressions/references, parenting, and mattes in the rest of the comp.
- **Effect writes are version-sensitive.** CyberSuit tries AE's exact match-name resolver, then constrained display-identity lookup, and verifies values after writing. Unknown/unreadable controls are refused rather than written by numeric index. Third-party IDs and numeric suffixes still require testing in your AE/plug-in versions.
- **Resize & Center** uses measured source bounds at the current time; masks and effects are not included. **Word splitting** uses approximate current-time spacing and refuses complex/animated layouts.
- **H.264:** AE rendering requires a template whose actual format reads back as H.264. AME handoff does not auto-start and cannot verify AME's preset; choose H.264, verify the destination, and press Start in AME. Unrelated armed render-queue items are refused.
- Host operations use undo groups and readback where exposed, but mocks and documentation do not certify AE behavior. Save/version the project and review every result.

## Development installation

Signed installation is recommended for normal use. The following folder method is for local development only.

### Windows

1. Close AE and copy the folder containing `index.html` and `CSXS` to:
   `%APPDATA%\Adobe\CEP\extensions\CyberSuit`.
2. Enable unsigned development extensions for the **installed** CEP runtime. For CSXS 9, run as your user:

   ```bat
   reg add "HKCU\Software\Adobe\CSXS.9" /v PlayerDebugMode /t REG_SZ /d 1 /f
   ```

   Newer runtimes may use `CSXS.10`, `CSXS.11`, or later. Do not change the manifest's minimum runtime merely to match a debug key.
3. Enable **Allow Scripts to Write Files and Access Network** under AE's Scripting & Expressions preferences.
4. Relaunch AE and open **Window > Extensions > CyberSuit**.

### macOS

1. Close AE and copy the folder to `~/Library/Application Support/Adobe/CEP/extensions/CyberSuit` (or the system CEP extensions directory with administrator permission).
2. For CSXS 9:

   ```bash
   defaults write com.adobe.CSXS.9 PlayerDebugMode 1
   ```

   Use the domain for the runtime installed by your AE version.
3. Enable **Allow Scripts to Write Files and Access Network**, relaunch AE, and open the panel.

PlayerDebugMode reduces signature enforcement and is not appropriate for shared/production machines. Newer AE/CEP releases can enforce signatures despite debug settings.

## Build a genuine signed ZXP

Use **Adobe's `ZXPSignCmd`**, currently distributed in the [Adobe CEP Resources 4.1.3 toolkit](https://github.com/Adobe-CEP/CEP-Resources/tree/master/ZXPSignCMD/4.1.3). The tool is not bundled. Follow [Adobe's packaging guide](https://github.com/Adobe-CEP/Getting-Started-guides/tree/master/Package%20Distribute%20Install) for certificate and distribution requirements.

### macOS/Linux

```bash
export ZXPSIGNCMD="/full/path/to/ZXPSignCmd"
bash build-zxp.sh
```

### Windows Command Prompt

```bat
set "ZXPSIGNCMD=C:\full\path\to\ZXPSignCmd.exe"
build-zxp.bat
```

The scripts:

1. Delete stale output and stage only the explicit ten-file runtime allowlist.
2. Reuse `.certs/CyberSuit.p12`, or ask `ZXPSignCmd -selfSignedCert` to create a local development identity. A random password is generated when possible and stored in `.certs/CyberSuit.pass` with owner-only permissions where supported.
3. Try timestamped `ZXPSignCmd -sign` servers in order. Set `CYBER_SUIT_TSA_SERVERS` to a space-separated override list. Untimestamped signing requires explicit `CYBER_SUIT_ALLOW_UNTIMESTAMPED=1`; it can expire with the certificate.
4. Move the candidate to `dist/CyberSuit.zxp` only after signing, then require `ZXPSignCmd -verify … -certinfo -skipOnlineRevocationChecks` to succeed. Failed verification deletes the output and build directory.

For an existing/commercial certificate, set `CYBER_SUIT_CERT_FILE` and `CYBER_SUIT_CERT_PASSWORD`, or use a protected `CYBER_SUIT_PASS_FILE`. `CYBER_SUIT_CERT_DIR`, `CYBER_SUIT_DIST_DIR`, and certificate identity fields also have environment overrides. Certificate passwords appear in the signer command line because Adobe's tool requires them; use a dedicated development identity, protect the files, and never commit `.certs` or `dist`.

A self-signed certificate is not automatically OS-trusted and may show installer warnings; it does not by itself satisfy Adobe Exchange or enterprise trust requirements. Timestamping is recommended. **`ZXPSignCmd -verify` verifies the signature, not extension content, AE behavior, provider behavior, or safety.** Do not rename a ZIP or use OpenSSL output as a substitute ZXP.

Install the verified ZXP with your Adobe-approved distribution/install method, then open **Window > Extensions > CyberSuit**.

## Offline checks

```bash
node --check js/ai.js
node --check js/main.js
node --check < jsx/hostscript.jsx
node tests/frontend-logic.test.js
node tests/nexray-logic.test.js
node tests/host-logic.test.js
python3 tests/static-check.py
python3 tests/build-script.test.py
git diff --check
```

The tests cover provider-route shapes, extraction, transcript timing, caption-polish integrity, URL/payload/download guards, body timeouts, partial-file cleanup, FFmpeg arguments/temp restrictions, host preflights/readback/rollback, effect identity, comp-audio switches/status, media import/frame export, XML/ID/action/dispatcher consistency, version synchronization, and build allowlist/retry/verification orchestration.

**Provider, AE, CEP, and signer interactions in these suites are mocks.** `tests/build-script.test.py` executes the Unix script against temporary local files and a fake signer; it never creates a real ZXP. The Windows batch file receives static allowlist/parity checks only and still needs execution on Windows with Adobe's signer. These checks do not replace live AE/CEP testing, provider testing with non-confidential data, FFmpeg-binary testing, Windows build testing, or Adobe signature verification on the packaging machine.

## Remote debugging (development only)

The excluded `.debug` file configures AEFT port **8088**. With the panel open and development mode enabled, browse to `http://localhost:8088/`. `window.CyberSuitPanel.refreshContext()` performs a read-only context refresh. Do not paste API keys into the debugger or shared screenshots.

## Troubleshooting

- **Panel absent:** check folder level, extension ID/version, AEFT host range, installed CSXS debug domain or signature trust, and restart AE.
- **Host script did not respond:** reload the panel; check `jsx/hostscript.jsx` and AE's script file/network permission.
- **Public route fails:** check network access and NexRay availability. The service may change routes, require its own account, or reject content; CyberSuit does not guarantee a fallback result.
- **Media download refused:** use a direct public HTTPS DNS URL without credentials or redirects. Check the 100 MB limit and that bytes match the declared image/audio/video format.
- **Audio transcription unavailable:** add a Deepgram/Groq key or use pasted script/SRT. For comp audio, verify Audio Output On, Video Output Off, comp/layer switches, and render status.
- **FFmpeg not found:** install it, restart AE so PATH changes are inherited, or set its full path under **Settings > Local media helper**. FFmpeg is not needed for pasted captions, transitions, presets, easing, or most timeline tools.
- **H.264 unavailable:** create/select a verified H.264 output-module template, or use the manual AME handoff and choose/start the encode there.
- **Effect parameter not found/readback failed:** the installed AE/plug-in version may use different identities or clamp the value. Undo the step and use a manually verified effect setup.
