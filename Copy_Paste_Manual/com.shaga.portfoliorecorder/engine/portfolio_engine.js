"use strict";

/**
 * Shaga - Portfolio Timeline Recorder Engine (T5Triangle Studio v1.0)
 * -------------------------------------------------------------------
 * - Verified FFmpeg binary locator + NVENC / libx264 auto-selector
 * - Real Audio Waveform Envelope extractor (120 peaks/sec from exported Output.mp4)
 * - Real Video Filmstrip Head-Thumbnail extractor (1fps JPEG data URLs)
 * - Ultra-fast 3-Phase Premiere Smooth-Scroll Timeline Video Renderer (<Name>_Timeline.mp4)
 * - Optional Live Screen Capture mode (gdigrab / avfoundation + master audio mux)
 * - Optional Split-Screen Portfolio Breakdown Renderer (9:16 Reel / 16:9 Showcase)
 * - Built-in zero-dependency Node zlib RGBA PNG fallback for headless UXP Bridge calls
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const cp = require("child_process");
const zlib = require("zlib");
const http = require("http");

let CACHED_FFMPEG_BIN = "";
let CACHED_H264_ARGS = null;

function isWorkingFfmpeg(binPath) {
  if (!binPath) return false;
  try {
    const r = cp.spawnSync(binPath, ["-version"], { windowsHide: true, timeout: 4000 });
    if (r.error || r.status !== 0) return false;
    const out = ((r.stdout || Buffer.alloc(0)).toString("utf8") + (r.stderr || Buffer.alloc(0)).toString("utf8")).toLowerCase();
    return out.includes("ffmpeg version") || out.includes("libavcodec");
  } catch (_) {
    return false;
  }
}

function getFreshWindowsPathDirs() {
  if (process.platform !== "win32") return [];
  const dirs = [];
  for (const regKey of [
    "HKCU\\Environment",
    "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment"
  ]) {
    try {
      const r = cp.spawnSync("reg", ["query", regKey, "/v", "Path"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 2500
      });
      if (r.status === 0 && r.stdout) {
        const m = r.stdout.match(/REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i);
        if (m && m[1]) {
          const expanded = m[1].replace(/%([^%]+)%/g, (_, v) => process.env[v] || `%${v}%`);
          for (const p of expanded.split(";")) {
            if (p && p.trim()) dirs.push(p.trim());
          }
        }
      }
    } catch (_) {}
  }
  return dirs;
}

function tryFindPythonImageioFfmpeg() {
  const pyList = process.platform === "win32" ? ["py", "python"] : ["python3", "python"];
  for (const py of pyList) {
    try {
      const r = cp.spawnSync(
        py,
        ["-c", "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"],
        { encoding: "utf8", windowsHide: true, timeout: 3500 }
      );
      if (r.status === 0 && r.stdout) {
        const cand = r.stdout.trim().split(/\r?\n/).pop().trim();
        if (cand && fs.existsSync(cand)) return cand;
      }
    } catch (_) {}
  }
  return "";
}

function findFfmpegBinary() {
  if (CACHED_FFMPEG_BIN && isWorkingFfmpeg(CACHED_FFMPEG_BIN)) {
    return CACHED_FFMPEG_BIN;
  }

  const isWin = process.platform === "win32";
  const exe = isWin ? "ffmpeg.exe" : "ffmpeg";
  const candidates = [];
  const seen = new Set();

  function addCand(p) {
    if (!p) return;
    const norm = path.normalize(p);
    const key = isWin ? norm.toLowerCase() : norm;
    if (seen.has(key)) return;
    if (fs.existsSync(norm)) {
      seen.add(key);
      candidates.push(norm);
    }
  }

  addCand(path.join(__dirname, "bin", exe));

  if (isWin) {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    addCand(path.join(localApp, "Microsoft", "WinGet", "Links", "ffmpeg.exe"));
    const wingetRoot = path.join(localApp, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetRoot)) {
      try {
        for (const pkg of fs.readdirSync(wingetRoot)) {
          if (!/ffmpeg/i.test(pkg)) continue;
          const pkgDir = path.join(wingetRoot, pkg);
          addCand(path.join(pkgDir, "bin", "ffmpeg.exe"));
          for (const sub of fs.readdirSync(pkgDir)) {
            addCand(path.join(pkgDir, sub, "bin", "ffmpeg.exe"));
          }
        }
      } catch (_) {}
    }

    for (const drv of ["C:", "D:", "E:", "F:"]) {
      addCand(`${drv}\\ffmpeg\\bin\\ffmpeg.exe`);
      addCand(`${drv}\\ffmpeg\\ffmpeg.exe`);
      addCand(`${drv}\\Program Files\\ffmpeg\\bin\\ffmpeg.exe`);
    }
    addCand("C:\\ProgramData\\chocolatey\\bin\\ffmpeg.exe");
    addCand(path.join(os.homedir(), "scoop", "shims", "ffmpeg.exe"));
  } else {
    addCand("/opt/homebrew/bin/ffmpeg");
    addCand("/usr/local/bin/ffmpeg");
    addCand("/usr/bin/ffmpeg");
  }

  const allPathDirs = [
    ...(process.env.PATH || "").split(path.delimiter),
    ...getFreshWindowsPathDirs()
  ];
  for (const d of allPathDirs) {
    if (!d) continue;
    addCand(path.join(d.replace(/^"+|"+$/g, ""), exe));
  }

  const pyFf = tryFindPythonImageioFfmpeg();
  if (pyFf) addCand(pyFf);

  candidates.sort((a, b) => (/conda/i.test(a) ? 1 : 0) - (/conda/i.test(b) ? 1 : 0));

  for (const cand of candidates) {
    if (isWorkingFfmpeg(cand)) {
      CACHED_FFMPEG_BIN = cand;
      return cand;
    }
  }
  if (isWorkingFfmpeg("ffmpeg")) {
    CACHED_FFMPEG_BIN = "ffmpeg";
    return "ffmpeg";
  }

  throw new Error(
    "FFmpeg உங்கள் PC-ல் இல்லை. பிளகின் ஃபோல்டரில் உள்ள '1_CLICK_INSTALL_WINDOWS.bat' (அல்லது 'INSTALL_FFMPEG.bat') ரன் செய்யவும்."
  );
}

function getBestH264EncoderArgs(ffmpegBin) {
  if (CACHED_H264_ARGS) return CACHED_H264_ARGS;
  const trials = [
    ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "19", "-b:v", "0"],
    ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"],
    ["-c:v", "h264_mf", "-b:v", "12M"],
    ["-c:v", "libopenh264", "-b:v", "12M"],
    ["-c:v", "mpeg4", "-q:v", "2"]
  ];
  for (const enc of trials) {
    try {
      const r = cp.spawnSync(
        ffmpegBin,
        ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=0.05", "-frames:v", "1", ...enc, "-f", "null", "-"],
        { windowsHide: true, timeout: 4000 }
      );
      if (r.status === 0) {
        CACHED_H264_ARGS = enc;
        return enc;
      }
    } catch (_) {}
  }
  CACHED_H264_ARGS = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"];
  return CACHED_H264_ARGS;
}

function runCmd(bin, args, opts = {}) {
  const res = cp.spawnSync(bin, args, {
    maxBuffer: 128 * 1024 * 1024,
    windowsHide: true,
    ...opts
  });
  if (res.error) throw res.error;
  return res;
}

function summarizeStderr(buf) {
  const txt = (buf || Buffer.alloc(0)).toString("utf8").trim();
  if (!txt) return "Unknown FFmpeg error";
  const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.slice(-2).join(" | ").slice(0, 200);
}

function extractMediaTelemetry(outputMp4Path) {
  const ffmpeg = findFfmpegBinary();
  if (!outputMp4Path || !fs.existsSync(outputMp4Path)) {
    throw new Error(`Exported Output video not found at: ${outputMp4Path}`);
  }

  const probe = runCmd(ffmpeg, ["-hide_banner", "-i", outputMp4Path]);
  const stderr = (probe.stderr || Buffer.alloc(0)).toString("utf8");
  const hasAudio = /Stream\s+#\d+:\d+.*:\s*Audio:/i.test(stderr);
  let durationSec = 0;
  const dm = stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/i);
  if (dm) {
    durationSec = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
  }
  durationSec = Math.max(0.5, durationSec || 10.0);

  // 1. Extract real audio waveform envelope (120 peaks/sec)
  const peaksPerSec = 120;
  let peaks = [];
  if (hasAudio) {
    const sr = 4800; // 40 samples per peak bucket
    const hop = Math.round(sr / peaksPerSec);
    const pcmRes = runCmd(ffmpeg, [
      "-v", "error", "-i", outputMp4Path,
      "-vn", "-ac", "1", "-ar", String(sr), "-f", "s16le", "pipe:1"
    ]);
    if (pcmRes.status === 0 && pcmRes.stdout && pcmRes.stdout.length >= 4) {
      const buf = pcmRes.stdout;
      const totalSamples = Math.floor(buf.length / 2);
      const buckets = Math.ceil(totalSamples / hop);
      peaks = new Array(buckets);
      let maxFound = 0.05;
      for (let b = 0; b < buckets; b++) {
        const s0 = b * hop;
        const s1 = Math.min(totalSamples, s0 + hop);
        let pk = 0;
        for (let i = s0; i < s1; i++) {
          const v = Math.abs(buf.readInt16LE(i * 2)) / 32768.0;
          if (v > pk) pk = v;
        }
        peaks[b] = pk;
        if (pk > maxFound) maxFound = pk;
      }
      // Normalize gently so quiet dialogue waveforms still look crisp like Premiere Pro
      const normScale = maxFound < 0.85 ? Math.min(2.2, 0.90 / maxFound) : 1.0;
      for (let b = 0; b < buckets; b++) {
        peaks[b] = Number(Math.min(1.0, Math.pow(peaks[b] * normScale, 0.82)).toFixed(3));
      }
    }
  }

  // 2. Extract 1fps filmstrip head thumbnails (up to 180 frames) as compact JPEG data URLs
  const thumbnails = {};
  const tmpThumbDir = fs.mkdtempSync(path.join(os.tmpdir(), "shaga_thumbs_"));
  try {
    const thumbFps = durationSec > 180 ? (180.0 / durationSec).toFixed(4) : "1";
    const tRes = runCmd(ffmpeg, [
      "-v", "error", "-i", outputMp4Path,
      "-vf", `fps=${thumbFps},scale=-2:72`,
      "-q:v", "6", "-frames:v", "180",
      path.join(tmpThumbDir, "th_%04d.jpg")
    ]);
    if (tRes.status === 0) {
      const files = fs.readdirSync(tmpThumbDir).filter((f) => f.endsWith(".jpg")).sort();
      const stepSec = durationSec > 180 ? (durationSec / 180.0) : 1.0;
      for (let i = 0; i < files.length; i++) {
        const secKey = Math.round(i * stepSec);
        const b64 = fs.readFileSync(path.join(tmpThumbDir, files[i])).toString("base64");
        thumbnails[secKey] = `data:image/jpeg;base64,${b64}`;
      }
    }
  } catch (_) {
  } finally {
    try { fs.rmSync(tmpThumbDir, { recursive: true, force: true }); } catch (_) {}
  }

  return { durationSec, hasAudio, peaksPerSec, peaks, thumbnails };
}

function saveDataUrlToPng(dataUrl, destPath) {
  const clean = String(dataUrl || "").replace(/^data:image\/\w+;base64,/, "");
  fs.writeFileSync(destPath, Buffer.from(clean, "base64"));
}

// Pure-Node RGBA PNG writer fallback (used ONLY if headless UXP bridge is called without browser <canvas>)
function writeRawRgbaPng(destPath, width, height, rgbaBuf) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgbaBuf.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function makeChunk(typeStr, dataBuf) {
    const typeBuf = Buffer.from(typeStr, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(dataBuf.length, 0);
    const crcInput = Buffer.concat([typeBuf, dataBuf]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
  fs.writeFileSync(destPath, png);
}

function fillRectRgba(buf, W, H, x0, y0, rw, rh, r, g, b, a) {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(W, Math.floor(x0 + rw));
  const ey = Math.min(H, Math.floor(y0 + rh));
  for (let y = sy; y < ey; y++) {
    let off = (y * W + sx) * 4;
    for (let x = sx; x < ex; x++) {
      buf[off] = r; buf[off + 1] = g; buf[off + 2] = b; buf[off + 3] = a;
      off += 4;
    }
  }
}

const PREMIERE_LABEL_RGB = [
  [132, 96, 178],  [94, 120, 168],  [41, 158, 131],  [169, 123, 181],
  [47, 150, 184],  [59, 140, 79],   [212, 106, 142], [217, 139, 58],
  [130, 86, 176],  [58, 108, 194],  [36, 138, 138],  [191, 78, 148],
  [168, 144, 104], [69, 153, 84],   [140, 98, 68],   [204, 172, 58]
];

function buildHeadlessFallbackPngs(seqData, telemetry, scrollStyle, tmpDir) {
  const dur = Math.max(0.5, Number(telemetry.durationSec) || Number(seqData.durationSec) || 10);
  const V = 1736;
  let pps = scrollStyle === "overview"
    ? (V / dur)
    : Math.max(40, Math.min(185, Math.floor(12000 / dur)));
  let panoW = Math.max(V, Math.ceil((dur * pps) / 2) * 2);
  if (scrollStyle === "overview") { panoW = V; pps = V / dur; }
  const H = 1080;

  const panoBuf = Buffer.alloc(panoW * H * 4);
  fillRectRgba(panoBuf, panoW, H, 0, 0, panoW, H, 24, 25, 30, 255);
  fillRectRgba(panoBuf, panoW, H, 0, 52, panoW, 44, 19, 20, 24, 255);

  const vTracks = (seqData.videoTracks || []).filter((t) => !t.muted);
  const aTracks = (seqData.audioTracks || []).filter((t) => !t.muted);
  const vActive = Math.max(3, Math.min(8, vTracks.length || 3));
  const aActive = Math.max(3, Math.min(6, aTracks.length || 3));

  const divY = 576;
  const vRowH = Math.floor((divY - 102) / vActive);
  const aRowH = Math.floor((1044 - (divY + 10)) / aActive);

  for (let vi = 0; vi < vActive; vi++) {
    const rowY = divY - (vi + 1) * vRowH;
    fillRectRgba(panoBuf, panoW, H, 0, rowY + vRowH - 1, panoW, 1, 14, 15, 18, 255);
    const tr = vTracks[vi];
    if (!tr || !tr.clips) continue;
    for (const cl of tr.clips) {
      if (cl.disabled) continue;
      const x0 = Math.round(cl.startSec * pps);
      const cw = Math.max(3, Math.round((cl.endSec - cl.startSec) * pps) - 1);
      const rgb = cl.colorIndex >= 0 && cl.colorIndex < 16
        ? PREMIERE_LABEL_RGB[cl.colorIndex]
        : (cl.kind === "NEST" ? [46, 139, 103] : (cl.kind === "GRAPHIC" ? [158, 107, 158] : [94, 120, 168]));
      fillRectRgba(panoBuf, panoW, H, x0, rowY + 3, cw, vRowH - 6, rgb[0], rgb[1], rgb[2], 255);
      fillRectRgba(panoBuf, panoW, H, x0, rowY + 3, cw, 16, Math.min(255, rgb[0] + 28), Math.min(255, rgb[1] + 28), Math.min(255, rgb[2] + 28), 255);
    }
  }

  for (let ai = 0; ai < aActive; ai++) {
    const rowY = divY + 8 + ai * aRowH;
    fillRectRgba(panoBuf, panoW, H, 0, rowY + aRowH - 1, panoW, 1, 14, 15, 18, 255);
    const tr = aTracks[ai];
    if (!tr || !tr.clips) continue;
    for (const cl of tr.clips) {
      if (cl.disabled) continue;
      const x0 = Math.round(cl.startSec * pps);
      const cw = Math.max(3, Math.round((cl.endSec - cl.startSec) * pps) - 1);
      const rgb = cl.colorIndex >= 0 && cl.colorIndex < 16 ? PREMIERE_LABEL_RGB[cl.colorIndex] : [38, 143, 117];
      fillRectRgba(panoBuf, panoW, H, x0, rowY + 3, cw, aRowH - 6, rgb[0], rgb[1], rgb[2], 255);
      if (telemetry.peaks && telemetry.peaks.length) {
        const midY = rowY + Math.floor(aRowH / 2);
        const maxHalf = Math.floor((aRowH - 16) / 2);
        for (let px = 2; px < cw - 2; px += 2) {
          const tSec = cl.startSec + (px / pps);
          const bIdx = Math.min(telemetry.peaks.length - 1, Math.max(0, Math.floor(tSec * telemetry.peaksPerSec)));
          const amp = Math.max(1, Math.round(telemetry.peaks[bIdx] * maxHalf));
          fillRectRgba(panoBuf, panoW, H, x0 + px, midY - amp, 1, amp * 2, 138, 235, 206, 230);
        }
      }
    }
  }

  const panoPath = path.join(tmpDir, "pano.png");
  writeRawRgbaPng(panoPath, panoW, H, panoBuf);

  const chromeBuf = Buffer.alloc(1920 * H * 4);
  fillRectRgba(chromeBuf, 1920, H, 0, 0, 1920, 52, 22, 23, 27, 255);
  fillRectRgba(chromeBuf, 1920, H, 0, 52, 184, H - 52, 28, 30, 36, 255);
  fillRectRgba(chromeBuf, 1920, H, 183, 52, 2, H - 52, 11, 12, 15, 255);
  fillRectRgba(chromeBuf, 1920, H, 0, divY - 4, 1920, 8, 16, 17, 21, 255);
  fillRectRgba(chromeBuf, 1920, H, 0, 1046, 1920, 34, 20, 21, 25, 255);
  const chromePath = path.join(tmpDir, "chrome.png");
  writeRawRgbaPng(chromePath, 1920, H, chromeBuf);

  const phW = 36, phH = 996;
  const phBuf = Buffer.alloc(phW * phH * 4);
  fillRectRgba(phBuf, phW, phH, 10, 0, 16, 14, 56, 152, 255, 255);
  fillRectRgba(phBuf, phW, phH, 17, 14, 2, phH - 14, 56, 152, 255, 255);
  const phPath = path.join(tmpDir, "playhead.png");
  writeRawRgbaPng(phPath, phW, phH, phBuf);

  return { panoPath, chromePath, phPath, panoWidth: panoW, pxPerSec: pps };
}

function renderTimelineVideo(params) {
  const ffmpeg = findFfmpegBinary();
  const encArgs = getBestH264EncoderArgs(ffmpeg);

  const outputMp4Path = params.outputMp4Path;
  const timelineMp4Path = params.timelineMp4Path;
  const dur = Math.max(0.5, Number(params.durationSec) || 10.0);
  const fps = Math.max(24, Math.min(60, Math.round(Number(params.fps) || 30)));
  const hasAudio = Boolean(params.hasAudio);
  const panoWidth = Math.max(1736, Math.round(Number(params.panoWidth) || 1736));
  const pps = Number(params.pxPerSec) || (1736 / dur);
  const scrollStyle = params.scrollStyle || "smooth";

  const V = 1736;
  const L = Math.max(10, Math.round(dur * pps));
  const maxCam = scrollStyle === "overview" ? 0 : Math.max(0, panoWidth - V);
  const totalFrames = Math.ceil(dur * fps) + 4;

  const ppsStr = pps.toFixed(4);
  const cropExpr = maxCam > 0
    ? `max(0,min(${maxCam},t*${ppsStr}-868))`
    : "0";
  const phExpr = maxCam > 0
    ? `184+min(${L},t*${ppsStr})-max(0,min(${maxCam},t*${ppsStr}-868))-18`
    : `184+min(${V - 2},t*${ppsStr})-18`;

  const fc = [
    `color=c=#131417:s=1920x1080:r=${fps}:d=${dur.toFixed(3)}[bg]`,
    `[1:v]format=rgba,loop=loop=${totalFrames}:size=1:start=0,setpts=N/(${fps}*TB),crop=w=1736:h=1080:x='${cropExpr}':y=0[pano_view]`,
    `[bg][pano_view]overlay=x=184:y=0:format=auto[s1]`,
    `[s1][2:v]overlay=x=0:y=0:format=auto[s2]`,
    `[s2][3:v]overlay=x='${phExpr}':y=52:eval=frame:format=auto,format=yuv420p[outv]`
  ].join(";");

  const audioInputs = hasAudio
    ? ["-i", outputMp4Path]
    : ["-f", "lavfi", "-t", dur.toFixed(3), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000"];

  if (fs.existsSync(timelineMp4Path)) {
    try { fs.unlinkSync(timelineMp4Path); } catch (_) {}
  }

  const args = [
    "-y",
    ...audioInputs,
    "-i", params.panoPath,
    "-i", params.chromePath,
    "-i", params.phPath,
    "-filter_complex", fc,
    "-map", "[outv]",
    "-map", "0:a:0",
    ...encArgs,
    "-c:a", "aac",
    "-b:a", "192k",
    "-t", dur.toFixed(3),
    "-movflags", "+faststart",
    timelineMp4Path
  ];

  const res = runCmd(ffmpeg, args);
  if (res.status !== 0 || !fs.existsSync(timelineMp4Path)) {
    throw new Error(`Timeline video render failed: ${summarizeStderr(res.stderr)}`);
  }
  return { ok: true, timelineMp4Path };
}

function renderLiveScreenCapture(params) {
  const ffmpeg = findFfmpegBinary();
  const encArgs = getBestH264EncoderArgs(ffmpeg);
  const dur = Math.max(0.5, Number(params.durationSec) || 10.0);
  const outputMp4Path = params.outputMp4Path;
  const timelineMp4Path = params.timelineMp4Path;
  const hasAudio = Boolean(params.hasAudio);

  const tmpRaw = path.join(os.tmpdir(), `shaga_screenrec_${Date.now().toString(36)}.mp4`);
  try {
    let capArgs;
    if (process.platform === "win32") {
      capArgs = [
        "-y", "-f", "gdigrab", "-framerate", "30", "-t", dur.toFixed(3),
        "-i", "desktop", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
        ...encArgs, tmpRaw
      ];
    } else if (process.platform === "darwin") {
      capArgs = [
        "-y", "-f", "avfoundation", "-framerate", "30", "-t", dur.toFixed(3),
        "-i", "1:none", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
        ...encArgs, tmpRaw
      ];
    } else {
      throw new Error("Live Screen Capture is supported on Windows & macOS.");
    }

    const capRes = runCmd(ffmpeg, capArgs);
    if (capRes.status !== 0 || !fs.existsSync(tmpRaw)) {
      throw new Error(`Screen capture failed: ${summarizeStderr(capRes.stderr)}`);
    }

    if (fs.existsSync(timelineMp4Path)) {
      try { fs.unlinkSync(timelineMp4Path); } catch (_) {}
    }

    if (hasAudio && outputMp4Path && fs.existsSync(outputMp4Path)) {
      const muxRes = runCmd(ffmpeg, [
        "-y", "-i", tmpRaw, "-i", outputMp4Path,
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
        "-t", dur.toFixed(3), "-movflags", "+faststart", timelineMp4Path
      ]);
      if (muxRes.status !== 0) {
        fs.copyFileSync(tmpRaw, timelineMp4Path);
      }
    } else {
      fs.copyFileSync(tmpRaw, timelineMp4Path);
    }
  } finally {
    if (fs.existsSync(tmpRaw)) {
      try { fs.unlinkSync(tmpRaw); } catch (_) {}
    }
  }
  return { ok: true, timelineMp4Path };
}

function renderPortfolioSplitVideo(params) {
  const ffmpeg = findFfmpegBinary();
  const encArgs = getBestH264EncoderArgs(ffmpeg);
  const outputMp4Path = params.outputMp4Path;
  const timelineMp4Path = params.timelineMp4Path;
  const splitMp4Path = params.splitMp4Path;
  const dur = Math.max(0.5, Number(params.durationSec) || 10.0);
  const hasAudio = Boolean(params.hasAudio);
  const layout = params.splitLayout || "9x16"; // "9x16" (1080x1920) | "16x9" (1920x1080)

  let fc;
  if (layout === "16x9") {
    // 1920x1080 Showcase: Top 1920x580 (Final Out over ambient blur), Bottom 1920x500 (Synced Timeline)
    fc = [
      `[0:v]split=2[vbg][vfg]`,
      `[vbg]scale=1920:580:force_original_aspect_ratio=increase,crop=1920:580,eq=brightness=-0.18,gblur=sigma=32[top_bg]`,
      `[vfg]scale=1920:556:force_original_aspect_ratio=decrease[top_fg]`,
      `[top_bg][top_fg]overlay=(W-w)/2:(H-h)/2[top_pane]`,
      `[1:v]scale=1920:500:force_original_aspect_ratio=increase,crop=1920:500:0:(ih-500)/2[bot_pane]`,
      `color=c=#101115:s=1920x1080:d=${dur.toFixed(3)}[canvas]`,
      `[canvas][top_pane]overlay=0:0[c1]`,
      `[c1][bot_pane]overlay=0:580,drawbox=x=0:y=579:w=1920:h=2:color=#E5B84B@0.9:t=fill,format=yuv420p[outv]`
    ].join(";");
  } else {
    // 9:16 Vertical Portfolio Reel (1080x1920): Top 1080x1180 (Final Out), Bottom 1080x740 (Track Headers + Center Playhead!)
    fc = [
      `[0:v]split=2[vbg][vfg]`,
      `[vbg]scale=1080:1180:force_original_aspect_ratio=increase,crop=1080:1180,eq=brightness=-0.18,gblur=sigma=34[top_bg]`,
      `[vfg]scale=1080:1160:force_original_aspect_ratio=decrease[top_fg]`,
      `[top_bg][top_fg]overlay=(W-w)/2:(H-h)/2[top_pane]`,
      `[1:v]scale=-2:740,crop=1080:740:0:0[bot_pane]`,
      `color=c=#101115:s=1080x1920:d=${dur.toFixed(3)}[canvas]`,
      `[canvas][top_pane]overlay=0:0[c1]`,
      `[c1][bot_pane]overlay=0:1180,drawbox=x=0:y=1179:w=1080:h=2:color=#E5B84B@0.9:t=fill,format=yuv420p[outv]`
    ].join(";");
  }

  if (fs.existsSync(splitMp4Path)) {
    try { fs.unlinkSync(splitMp4Path); } catch (_) {}
  }

  const args = [
    "-y",
    "-i", outputMp4Path,
    "-i", timelineMp4Path,
    "-filter_complex", fc,
    "-map", "[outv]",
    ...(hasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "192k"] : []),
    ...encArgs,
    "-t", dur.toFixed(3),
    "-movflags", "+faststart",
    splitMp4Path
  ];

  const res = runCmd(ffmpeg, args);
  if (res.status !== 0 || !fs.existsSync(splitMp4Path)) {
    throw new Error(`Portfolio Split video render failed: ${summarizeStderr(res.stderr)}`);
  }
  return { ok: true, splitMp4Path };
}

function openFolderInExplorer(folderPath) {
  if (!folderPath || !fs.existsSync(folderPath)) return;
  try {
    if (process.platform === "win32") {
      cp.spawn("explorer.exe", [path.resolve(folderPath)], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      cp.spawn("open", [path.resolve(folderPath)], { detached: true, stdio: "ignore" }).unref();
    } else {
      cp.spawn("xdg-open", [path.resolve(folderPath)], { detached: true, stdio: "ignore" }).unref();
    }
  } catch (_) {}
}

function startLocalUxpBridge(port = 17865) {
  const srv = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }

    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "ShagaPortfolioBridge", version: "1.0.0" }));
      return;
    }

    if (req.method === "POST" && (req.url === "/telemetry" || req.url === "/render" || req.url === "/open-folder")) {
      let body = "";
      req.on("data", (ch) => { body += ch; });
      req.on("end", () => {
        try {
          const payload = JSON.parse(body || "{}");
          if (req.url === "/open-folder") {
            openFolderInExplorer(payload.folderPath);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          if (req.url === "/telemetry") {
            const tel = extractMediaTelemetry(payload.outputMp4Path);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, ...tel }));
            return;
          }
          if (req.url === "/render") {
            const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "shaga_uxp_port_"));
            try {
              const tel = payload.telemetry || extractMediaTelemetry(payload.outputMp4Path);
              if (payload.recordMode === "screen") {
                renderLiveScreenCapture({
                  outputMp4Path: payload.outputMp4Path,
                  timelineMp4Path: payload.timelineMp4Path,
                  durationSec: tel.durationSec,
                  hasAudio: tel.hasAudio
                });
              } else {
                let panoPath, chromePath, phPath, panoWidth, pxPerSec;
                if (payload.panoDataUrl && payload.chromeDataUrl && payload.phDataUrl) {
                  panoPath = path.join(tmpDir, "pano.png");
                  chromePath = path.join(tmpDir, "chrome.png");
                  phPath = path.join(tmpDir, "ph.png");
                  saveDataUrlToPng(payload.panoDataUrl, panoPath);
                  saveDataUrlToPng(payload.chromeDataUrl, chromePath);
                  saveDataUrlToPng(payload.phDataUrl, phPath);
                  panoWidth = payload.panoWidth;
                  pxPerSec = payload.pxPerSec;
                } else {
                  const fb = buildHeadlessFallbackPngs(payload.seqData || {}, tel, payload.scrollStyle || "smooth", tmpDir);
                  panoPath = fb.panoPath; chromePath = fb.chromePath; phPath = fb.phPath;
                  panoWidth = fb.panoWidth; pxPerSec = fb.pxPerSec;
                }
                if (payload.saveSnapshotPng && payload.snapshotPngPath) {
                  if (payload.snapshotDataUrl) saveDataUrlToPng(payload.snapshotDataUrl, payload.snapshotPngPath);
                  else fs.copyFileSync(panoPath, payload.snapshotPngPath);
                }
                renderTimelineVideo({
                  outputMp4Path: payload.outputMp4Path,
                  timelineMp4Path: payload.timelineMp4Path,
                  panoPath, chromePath, phPath,
                  panoWidth, pxPerSec,
                  durationSec: tel.durationSec,
                  fps: payload.fps || 30,
                  hasAudio: tel.hasAudio,
                  scrollStyle: payload.scrollStyle || "smooth"
                });
              }

              if (payload.exportSplit && payload.splitMp4Path) {
                renderPortfolioSplitVideo({
                  outputMp4Path: payload.outputMp4Path,
                  timelineMp4Path: payload.timelineMp4Path,
                  splitMp4Path: payload.splitMp4Path,
                  durationSec: tel.durationSec,
                  hasAudio: tel.hasAudio,
                  splitLayout: payload.splitLayout || "9x16"
                });
              }

              if (payload.autoOpenFolder && payload.outputFolder) {
                openFolderInExplorer(payload.outputFolder);
              }

              res.writeHead(200, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: true }));
            } finally {
              try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
            }
            return;
          }
        } catch (err) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: err.message || String(err) }));
        }
      });
      return;
    }
    res.writeHead(404); res.end();
  });

  srv.listen(port, "127.0.0.1", () => {
    console.log(`[Shaga - Portfolio Timeline Recorder] UXP Local Bridge running on http://127.0.0.1:${port}`);
  });
}

if (require.main === module && process.argv.includes("--serve")) {
  startLocalUxpBridge(17865);
}

module.exports = {
  findFfmpegBinary,
  extractMediaTelemetry,
  saveDataUrlToPng,
  buildHeadlessFallbackPngs,
  renderTimelineVideo,
  renderLiveScreenCapture,
  renderPortfolioSplitVideo,
  openFolderInExplorer
};
