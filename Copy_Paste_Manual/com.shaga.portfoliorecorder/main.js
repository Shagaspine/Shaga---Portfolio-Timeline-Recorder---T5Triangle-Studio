"use strict";

/**
 * Shaga - Portfolio Timeline Recorder (T5Triangle Studio v1.0)
 * ------------------------------------------------------------
 * Automatically exports:
 *   1. <Name>_Output.mp4     — Final rendered video output from active Sequence
 *   2. <Name>_Timeline.mp4   — Full recorded Premiere Pro Timeline Playhead video (synced audio + real waveforms + filmstrip thumbnails)
 *   3. <Name>_Breakdown.mp4  — Optional Split-Screen Portfolio Reel (9:16 or 16:9)
 *   4. <Name>_Timeline.png   — Optional High-Res Timeline Cut-Map image
 * All placed directly inside the user's chosen Portfolio folder!
 */

const IS_UXP = (typeof window.__adobe_cep__ === "undefined") && (typeof require === "function");
let uxpMod = null;
let uxpFs = null;
let uxpFormats = {};
let ppro = null;
let nodeFs = null;
let nodePath = null;
let nodeOs = null;
let nodeCp = null;
let portEngine = null;

if (IS_UXP) {
  try {
    uxpMod = require("uxp");
    uxpFs = uxpMod.storage.localFileSystem;
    uxpFormats = uxpMod.storage.formats || {};
    ppro = require("premierepro");
  } catch (err) {
    console.error("[ShagaPortfolio] UXP load error:", err);
  }
} else if (typeof require === "function") {
  try {
    nodeFs = require("fs");
    nodePath = require("path");
    nodeOs = require("os");
    nodeCp = require("child_process");
    const extRoot = decodeURIComponent(window.location.pathname || "")
      .replace(/^\/([A-Za-z]:)/, "$1")
      .replace(/[\\/][^\\/]*$/, "");
    portEngine = require(nodePath.join(extRoot, "engine", "portfolio_engine.js"));
  } catch (err) {
    console.error("[ShagaPortfolio] CEP Node init error:", err);
  }
}

const TICKS_PER_SECOND = 254016000000;

// Official Adobe Premiere Pro 16 Label Colors
const PREMIERE_COLORS = [
  "#8460B2", // 0: Violet
  "#5E78A8", // 1: Iris (Default Video)
  "#299E83", // 2: Caribbean (Default Audio)
  "#A97BB5", // 3: Lavender (Default Graphic)
  "#2F96B8", // 4: Cerulean
  "#3B8C4F", // 5: Forest (Default Sequence/Nest)
  "#D46A8E", // 6: Rose
  "#D98B3A", // 7: Mango
  "#8256B0", // 8: Purple
  "#3A6CC2", // 9: Blue
  "#248A8A", // 10: Teal
  "#BF4E94", // 11: Magenta
  "#A89068", // 12: Tan
  "#459954", // 13: Green
  "#8C6244", // 14: Brown
  "#CCAC3A"  // 15: Yellow
];

const LS = {
  LOGO_DATA: "shaga_port_logo_v1",
  OUT_PATH: "shaga_port_out_dir_v1",
  OUT_TOKEN: "shaga_port_out_token_v1",
  PRESET_CACHE: "shaga_port_h264_epr_v1",
  EXPORT_SPLIT: "shaga_port_split_on_v1",
  SPLIT_LAYOUT: "shaga_port_split_layout_v1"
};

const state = {
  seqData: null,
  uxpActiveSeq: null,
  uxpOutFolderEntry: null,
  uxpInternalPresetEntry: null,
  uxpInternalPresetXml: "",
  cepInternalPresetPath: "",
  outputFolderPath: "",
  useInOutRange: false,
  recordMode: "studio",    // "studio" | "screen"
  scrollStyle: "smooth",   // "smooth" | "overview"
  renderFps: 30,           // 30 | 60
  exportSplit: true,
  splitLayout: "9x16",     // "9x16" | "16x9"
  savePngMap: true,
  autoOpenFolder: true,
  isBusy: false
};

// ============================================================================
// UTILITY & BRIDGE HELPERS
// ============================================================================

function evalCep(code) {
  return new Promise((resolve) => {
    if (window.__adobe_cep__ && typeof window.__adobe_cep__.evalScript === "function") {
      window.__adobe_cep__.evalScript(code, resolve);
    } else {
      resolve('{"ok":false,"error":"Open inside Premiere Pro -> Window -> Extensions -> Shaga - Portfolio Recorder."}');
    }
  });
}

function setBanner(msg, level) {
  const el = document.getElementById("statusBanner");
  if (!el) return;
  el.className = level === "ok" ? "status-strip ok" : (level === "warn" ? "status-strip warn" : "status-strip");
  el.textContent = msg;
}

function setSwitchVisual(id, on) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle("on", Boolean(on));
}

function sanitizeStem(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/[\\/:*?"<>|\r\n\t]+/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  return s || "Portfolio_Edit";
}

function joinPath(dir, file) {
  if (nodePath) return nodePath.join(dir, file);
  const clean = String(dir || "").replace(/[\\/]+$/, "");
  const sep = (clean.includes("\\") || /^[A-Za-z]:/.test(clean)) ? "\\" : "/";
  return `${clean}${sep}${file}`;
}

function formatDurationShort(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function formatSmpte(sec, fps) {
  const s = Math.max(0, Number(sec) || 0);
  const fRate = Math.max(1, Math.round(Number(fps) || 30));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const frm = Math.floor((s - Math.floor(s)) * fRate);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}:${String(frm).padStart(2, "0")}`;
}

function lightenHex(hex, amt) {
  const c = String(hex || "#5E78A8").replace("#", "");
  const num = parseInt(c, 16) || 0x5E78A8;
  const r = Math.min(255, Math.max(0, ((num >> 16) & 255) + amt));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 255) + amt));
  const b = Math.min(255, Math.max(0, (num & 255) + amt));
  return `rgb(${r},${g},${b})`;
}

function resolveClipColor(clip, isAudio) {
  const idx = Number(clip.colorIndex);
  if (idx >= 0 && idx < PREMIERE_COLORS.length) return PREMIERE_COLORS[idx];
  if (isAudio) return PREMIERE_COLORS[2]; // Caribbean
  if (clip.kind === "NEST") return PREMIERE_COLORS[5]; // Forest
  if (clip.kind === "GRAPHIC") return PREMIERE_COLORS[3]; // Lavender
  return PREMIERE_COLORS[1]; // Iris
}

function getEffectivePrefix() {
  const typed = document.getElementById("projectPrefixInput").value.trim();
  if (typed) return sanitizeStem(typed);
  if (state.seqData && state.seqData.seqName) return sanitizeStem(state.seqData.seqName);
  return "Portfolio_Edit";
}

function updateDeliverablePreviewNames() {
  const stem = getEffectivePrefix();
  document.getElementById("previewOutName").textContent = `${stem}_Output.mp4`;
  document.getElementById("previewTlName").textContent = `${stem}_Timeline.mp4`;
}

// ============================================================================
// CUSTOM LOGO LOADER
// ============================================================================

function applyCustomLogoUrl(dataUrl) {
  const img = document.getElementById("brandCustomImg");
  img.src = dataUrl;
  document.getElementById("brandImgWrap").classList.remove("hidden");
  document.getElementById("brandSvgWrap").classList.add("hidden");
}

async function initBrandLogo() {
  const saved = localStorage.getItem(LS.LOGO_DATA);
  if (saved) { applyCustomLogoUrl(saved); return; }
  if (!IS_UXP && nodeFs && nodePath) {
    try {
      const extRoot = decodeURIComponent(window.location.pathname || "")
        .replace(/^\/([A-Za-z]:)/, "$1")
        .replace(/[\\/][^\\/]*$/, "");
      for (const rel of ["assets/custom_logo.png", "assets/custom_logo.svg"]) {
        const p = nodePath.join(extRoot, rel);
        if (nodeFs.existsSync(p)) {
          const b64 = nodeFs.readFileSync(p).toString("base64");
          applyCustomLogoUrl(`data:${rel.endsWith(".svg") ? "image/svg+xml" : "image/png"};base64,${b64}`);
          return;
        }
      }
    } catch (_) {}
  }
}

async function pickCustomLogo() {
  try {
    if (!IS_UXP && window.cep && window.cep.fs && nodeFs) {
      const r = window.cep.fs.showOpenDialogEx(false, false, "Select Brand Logo (PNG / SVG)", "", ["png", "svg", "jpg"]);
      if (r && r.data && r.data[0]) {
        const b64 = nodeFs.readFileSync(r.data[0]).toString("base64");
        const url = `data:${r.data[0].toLowerCase().endsWith(".svg") ? "image/svg+xml" : "image/png"};base64,${b64}`;
        localStorage.setItem(LS.LOGO_DATA, url);
        applyCustomLogoUrl(url);
      }
    } else if (IS_UXP && uxpFs) {
      const f = await uxpFs.getFileForOpening({ types: ["png", "svg", "jpg"] });
      if (f) {
        const buf = await f.read({ format: uxpFormats.binary });
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const url = `data:${f.name.toLowerCase().endsWith(".svg") ? "image/svg+xml" : "image/png"};base64,${btoa(bin)}`;
        localStorage.setItem(LS.LOGO_DATA, url);
        applyCustomLogoUrl(url);
      }
    }
  } catch (_) {}
}

// ============================================================================
// SEQUENCE INSPECTION (CEP + UXP) & MINI TIMELINE RADAR CANVAS
// ============================================================================

async function tickToSecUxp(t) {
  if (!t) return 0;
  if (typeof t === "number") return t;
  if (typeof t.seconds === "number") return t.seconds;
  if (typeof t.getSeconds === "function") return (await t.getSeconds()) || 0;
  if (t.ticks !== undefined) return Number(t.ticks) / TICKS_PER_SECOND;
  return 0;
}

async function inspectActiveSequence() {
  let data = null;

  if (!IS_UXP) {
    const raw = await evalCep("shagaInspectSequenceForPortfolio()");
    try { data = JSON.parse(raw); } catch (_) {}
    if (!data || !data.ok) {
      setBanner((data && data.error) || "Open a Sequence in Premiere Pro and click Refresh.", "warn");
      drawMiniTimelineRadar(null);
      return null;
    }
  } else if (ppro && ppro.Project) {
    try {
      const proj = await ppro.Project.getActiveProject();
      const seq = proj ? await proj.getActiveSequence() : null;
      if (!seq) {
        setBanner("Timeline-ல் ஒரு Sequence-ஐ ஓப்பன் செய்து கிளிக் செய்யவும்.", "warn");
        drawMiniTimelineRadar(null);
        return null;
      }
      state.uxpActiveSeq = seq;
      const seqName = (typeof seq.getName === "function" ? await seq.getName() : seq.name) || "Sequence";
      const activeGuid = (typeof seq.getGuid === "function" ? await seq.getGuid() : seq.guid) || "";

      let width = 1920, height = 1080;
      try {
        if (typeof seq.getFrameSize === "function") {
          const r = await seq.getFrameSize();
          if (r && r.width) { width = Math.round(r.width); height = Math.round(r.height); }
          else if (r && r.right) { width = Math.round(r.right - (r.left || 0)); height = Math.round(r.bottom - (r.top || 0)); }
        }
      } catch (_) {}

      const allSeqs = (typeof proj.getSequences === "function" ? await proj.getSequences() : []) || [];
      const seqNames = new Set();
      for (const sq of allSeqs) {
        const g = (typeof sq.getGuid === "function" ? await sq.getGuid() : sq.guid) || "";
        const n = (typeof sq.getName === "function" ? await sq.getName() : sq.name) || "";
        if (n && g !== activeGuid) seqNames.add(n);
      }

      const clipConst = (ppro.Constants && ppro.Constants.TrackItemType && ppro.Constants.TrackItemType.CLIP) ? ppro.Constants.TrackItemType.CLIP : 1;
      const vCount = typeof seq.getVideoTrackCount === "function" ? await seq.getVideoTrackCount() : 1;
      const aCount = typeof seq.getAudioTrackCount === "function" ? await seq.getAudioTrackCount() : 1;

      let maxEnd = 0;
      let totalV = 0, totalA = 0;
      const videoTracks = [];
      for (let vt = 0; vt < vCount; vt++) {
        const tr = await seq.getVideoTrack(vt);
        if (!tr) continue;
        let muted = false, locked = false;
        try { if (typeof tr.isMuted === "function") muted = Boolean(await tr.isMuted()); } catch (_) {}
        try { if (typeof tr.isLocked === "function") locked = Boolean(await tr.isLocked()); } catch (_) {}
        const items = (await Promise.resolve(tr.getTrackItems(clipConst, false))) || [];
        const clips = [];
        for (const ti of items) {
          const st = await tickToSecUxp(typeof ti.getStartTime === "function" ? await ti.getStartTime() : ti.startTime);
          const en = await tickToSecUxp(typeof ti.getEndTime === "function" ? await ti.getEndTime() : ti.endTime);
          if (en - st <= 0.01) continue;
          let dis = false;
          try { if (typeof ti.isDisabled === "function") dis = Boolean(await ti.isDisabled()); } catch (_) {}
          if (!muted && !dis && en > maxEnd) maxEnd = en;
          const nm = (typeof ti.getName === "function" ? await ti.getName() : ti.name) || "Clip";
          const isNest = seqNames.has(nm);
          const kind = isNest ? "NEST" : (/\.(png|jpg|jpeg|webp|psd|svg|mogrt)$/i.test(nm) ? "GRAPHIC" : "VIDEO");
          clips.push({ name: nm, startSec: st, endSec: en, disabled: dis, kind, colorIndex: -1 });
          totalV++;
        }
        videoTracks.push({ index: vt, name: `V${vt + 1}`, muted, locked, clips });
      }

      const audioTracks = [];
      for (let at = 0; at < aCount; at++) {
        const atr = typeof seq.getAudioTrack === "function" ? await seq.getAudioTrack(at) : null;
        if (!atr) continue;
        let muted = false, locked = false;
        try { if (typeof atr.isMuted === "function") muted = Boolean(await atr.isMuted()); } catch (_) {}
        try { if (typeof atr.isLocked === "function") locked = Boolean(await atr.isLocked()); } catch (_) {}
        const items = (await Promise.resolve(atr.getTrackItems(clipConst, false))) || [];
        const clips = [];
        for (const ti of items) {
          const st = await tickToSecUxp(typeof ti.getStartTime === "function" ? await ti.getStartTime() : ti.startTime);
          const en = await tickToSecUxp(typeof ti.getEndTime === "function" ? await ti.getEndTime() : ti.endTime);
          if (en - st <= 0.01) continue;
          let dis = false;
          try { if (typeof ti.isDisabled === "function") dis = Boolean(await ti.isDisabled()); } catch (_) {}
          if (!muted && !dis && en > maxEnd) maxEnd = en;
          const nm = (typeof ti.getName === "function" ? await ti.getName() : ti.name) || "Audio";
          clips.push({ name: nm, startSec: st, endSec: en, disabled: dis, colorIndex: -1 });
          totalA++;
        }
        audioTracks.push({ index: at, name: `A${at + 1}`, muted, locked, clips });
      }

      let inSec = 0, outSec = maxEnd, hasInOut = false;
      try {
        if (typeof seq.getInPoint === "function" && typeof seq.getOutPoint === "function") {
          const ip = await tickToSecUxp(await seq.getInPoint());
          const op = await tickToSecUxp(await seq.getOutPoint());
          if (ip >= 0 && op > ip + 0.1 && op <= maxEnd + 1) {
            inSec = ip; outSec = op; hasInOut = true;
          }
        }
      } catch (_) {}

      data = {
        ok: true,
        seqName,
        width,
        height,
        fps: 30,
        durationSec: Math.max(0.5, maxEnd),
        hasInOut,
        inSec,
        outSec,
        totalVClips: totalV,
        totalAClips: totalA,
        videoTracks,
        audioTracks,
        markers: []
      };
    } catch (eUxp) {
      setBanner(`UXP Sequence inspect error: ${eUxp.message || eUxp}`, "warn");
      return null;
    }
  }

  if (!data) return null;
  state.seqData = data;

  document.getElementById("activeSeqBadge").textContent = data.seqName;
  document.getElementById("seqDot").classList.remove("idle");

  const activeVCount = (data.videoTracks || []).filter((t) => !t.muted && t.clips && t.clips.length > 0).length;
  const activeACount = (data.audioTracks || []).filter((t) => !t.muted && t.clips && t.clips.length > 0).length;
  const effDur = (state.useInOutRange && data.hasInOut)
    ? Math.max(0.5, Number(data.outSec) - Number(data.inSec))
    : Number(data.durationSec);

  document.getElementById("statDuration").textContent = formatDurationShort(effDur);
  document.getElementById("statTracks").textContent = `${activeVCount}V / ${activeACount}A`;
  document.getElementById("statClips").textContent = String((data.totalVClips || 0) + (data.totalAClips || 0));
  document.getElementById("statFormat").textContent = `${data.width}x${data.height}`;

  updateDeliverablePreviewNames();
  drawMiniTimelineRadar(data);
  setBanner(`Ready: '${data.seqName}' (${activeVCount} Video + ${activeACount} Audio tracks, ${formatDurationShort(effDur)})`, "ok");
  return data;
}

function getTrimmedTimelineModel(seqData, exactDurOverride) {
  const useRange = Boolean(state.useInOutRange && seqData.hasInOut);
  const offset = useRange ? Math.max(0, Number(seqData.inSec) || 0) : 0;
  const rawSpan = useRange
    ? Math.max(0.5, (Number(seqData.outSec) || seqData.durationSec) - offset)
    : Math.max(0.5, Number(seqData.durationSec) || 10);
  const durationSec = Math.max(0.5, Number(exactDurOverride) || rawSpan);
  const endCutoff = offset + durationSec;

  function sliceClips(clips) {
    const out = [];
    for (const c of (clips || [])) {
      if (c.disabled) continue;
      const cs = Number(c.startSec) || 0;
      const ce = Number(c.endSec) || 0;
      if (ce <= offset + 0.005 || cs >= endCutoff - 0.005) continue;
      out.push({
        ...c,
        startSec: Math.max(0, cs - offset),
        endSec: Math.min(durationSec, ce - offset)
      });
    }
    return out;
  }

  // Keep up to highest non-empty track (minimum 3 V and 3 A tracks for authentic Premiere NLE look)
  const rawV = seqData.videoTracks || [];
  let maxVIdx = 2;
  for (let i = 0; i < rawV.length; i++) {
    if (!rawV[i].muted && rawV[i].clips && rawV[i].clips.length > 0) maxVIdx = Math.max(maxVIdx, i);
  }
  maxVIdx = Math.min(maxVIdx, 9);
  const videoTracks = [];
  for (let i = 0; i <= maxVIdx; i++) {
    const src = rawV[i] || { index: i, name: `V${i + 1}`, muted: false, locked: false, clips: [] };
    videoTracks.push({ ...src, clips: src.muted ? [] : sliceClips(src.clips) });
  }

  const rawA = seqData.audioTracks || [];
  let maxAIdx = 2;
  for (let i = 0; i < rawA.length; i++) {
    if (!rawA[i].muted && rawA[i].clips && rawA[i].clips.length > 0) maxAIdx = Math.max(maxAIdx, i);
  }
  maxAIdx = Math.min(maxAIdx, 7);
  const audioTracks = [];
  for (let i = 0; i <= maxAIdx; i++) {
    const src = rawA[i] || { index: i, name: `A${i + 1}`, muted: false, locked: false, clips: [] };
    audioTracks.push({ ...src, clips: src.muted ? [] : sliceClips(src.clips) });
  }

  const markers = [];
  for (const m of (seqData.markers || [])) {
    const mt = Number(m.timeSec) || 0;
    if (mt >= offset && mt <= endCutoff) {
      markers.push({ ...m, timeSec: mt - offset });
    }
  }

  return {
    seqName: seqData.seqName || "Sequence",
    width: seqData.width || 1920,
    height: seqData.height || 1080,
    fps: Number(seqData.fps) || 30,
    durationSec,
    videoTracks,
    audioTracks,
    markers
  };
}

function drawMiniTimelineRadar(seqData) {
  const cv = document.getElementById("miniTimelineCanvas");
  if (!cv || !cv.getContext) return;
  const ctx = cv.getContext("2d");
  const W = cv.width;
  const H = cv.height;

  ctx.fillStyle = "#0F1014";
  ctx.fillRect(0, 0, W, H);

  if (!seqData) {
    ctx.fillStyle = "#5C6170";
    ctx.font = "600 20px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Open a Premiere Sequence to preview tracks", W / 2, H / 2 + 6);
    return;
  }

  const model = getTrimmedTimelineModel(seqData);
  const hdrW = 44;
  const viewW = W - hdrW - 8;
  const divY = Math.round(H * 0.56);

  // Left header background
  ctx.fillStyle = "#191B22";
  ctx.fillRect(0, 0, hdrW, H);

  const vCount = model.videoTracks.length;
  const aCount = model.audioTracks.length;
  const vH = Math.max(8, Math.floor((divY - 10) / vCount));
  const aH = Math.max(8, Math.floor((H - divY - 10) / aCount));

  ctx.font = "700 13px Consolas, monospace";
  ctx.textAlign = "center";

  // Draw V tracks bottom-up
  for (let i = 0; i < vCount; i++) {
    const tr = model.videoTracks[i];
    const y = divY - 4 - (i + 1) * vH;
    ctx.fillStyle = "#15171D";
    ctx.fillRect(hdrW + 2, y, viewW, vH - 2);
    ctx.fillStyle = "#7D8394";
    ctx.fillText(tr.name, hdrW / 2, y + vH - 5);

    for (const cl of tr.clips) {
      const x0 = hdrW + 2 + (cl.startSec / model.durationSec) * viewW;
      const cw = Math.max(2, ((cl.endSec - cl.startSec) / model.durationSec) * viewW - 1);
      ctx.fillStyle = resolveClipColor(cl, false);
      ctx.fillRect(x0, y + 1, cw, Math.max(4, vH - 4));
    }
  }

  // Center Divider
  ctx.fillStyle = "#2C303C";
  ctx.fillRect(0, divY - 2, W, 3);

  // Draw A tracks top-down
  for (let i = 0; i < aCount; i++) {
    const tr = model.audioTracks[i];
    const y = divY + 4 + i * aH;
    ctx.fillStyle = "#14161B";
    ctx.fillRect(hdrW + 2, y, viewW, aH - 2);
    ctx.fillStyle = "#6E7889";
    ctx.fillText(tr.name, hdrW / 2, y + aH - 5);

    for (const cl of tr.clips) {
      const x0 = hdrW + 2 + (cl.startSec / model.durationSec) * viewW;
      const cw = Math.max(2, ((cl.endSec - cl.startSec) / model.durationSec) * viewW - 1);
      ctx.fillStyle = resolveClipColor(cl, true);
      ctx.fillRect(x0, y + 1, cw, Math.max(4, aH - 4));
    }
  }

  // Playhead preview line at 28%
  const px = Math.round(hdrW + viewW * 0.28);
  ctx.fillStyle = "#3898FF";
  ctx.fillRect(px, 4, 2, H - 8);
}

// ============================================================================
// FULL 1080P PREMIERE PRO NLE TIMELINE CANVAS GENERATOR
// ============================================================================

function loadThumbImagesMap(thumbnailsObj) {
  const entries = Object.entries(thumbnailsObj || {});
  if (!entries.length) return Promise.resolve({});
  return new Promise((resolve) => {
    const loaded = {};
    let pending = entries.length;
    for (const [secKey, dataUrl] of entries) {
      const img = new Image();
      img.onload = () => {
        loaded[secKey] = img;
        if (--pending <= 0) resolve(loaded);
      };
      img.onerror = () => {
        if (--pending <= 0) resolve(loaded);
      };
      img.src = dataUrl;
    }
  });
}

async function generateStudioTimelinePngAssets(seqData, telemetry, scrollStyle) {
  const canUseCanvas = typeof document !== "undefined" && (() => {
    const c = document.createElement("canvas");
    return Boolean(c && typeof c.getContext === "function" && c.getContext("2d"));
  })();
  if (!canUseCanvas) return null;

  const model = getTrimmedTimelineModel(seqData, telemetry.durationSec);
  const dur = model.durationSec;
  const H = 1080;
  const HDR_W = 184;
  const VIEW_W = 1920 - HDR_W; // 1736 px

  let pps;
  let panoW;
  if (scrollStyle === "overview") {
    panoW = VIEW_W;
    pps = VIEW_W / dur;
  } else {
    // Keep panorama width <= 15,200 px so HTML5 Canvas + FFmpeg decode at maximum speed
    pps = Math.max(42, Math.min(185, Math.floor(14800 / dur)));
    panoW = Math.max(VIEW_W, Math.min(15360, Math.ceil((dur * pps) / 2) * 2));
    if (dur * pps > panoW) pps = panoW / dur;
  }

  const thumbImgs = await loadThumbImagesMap(telemetry.thumbnails || {});

  const topBarH = 52;
  const rulerH = 44;
  const tracksTop = topBarH + rulerH; // y = 96
  const bottomBarY = 1046;
  const usableH = bottomBarY - tracksTop; // 950 px

  const vCount = model.videoTracks.length;
  const aCount = model.audioTracks.length;
  const vShare = Math.max(0.46, Math.min(0.66, vCount / Math.max(1, vCount + aCount * 0.85)));
  const divY = tracksTop + Math.round(usableH * vShare);

  const vRowH = Math.floor((divY - 5 - tracksTop) / vCount);
  const aRowH = Math.floor((bottomBarY - (divY + 5)) / aCount);

  // ---------------- 1. PANORAMA CANVAS (RULER + CLIPS + WAVEFORMS + THUMBS) ----------------
  const panoCv = document.createElement("canvas");
  panoCv.width = panoW;
  panoCv.height = H;
  const pCtx = panoCv.getContext("2d");

  // Track bed background
  pCtx.fillStyle = "#17181C";
  pCtx.fillRect(0, 0, panoW, H);

  // Timecode Ruler Strip (y = 52 .. 96)
  pCtx.fillStyle = "#131418";
  pCtx.fillRect(0, topBarH, panoW, rulerH);
  pCtx.fillStyle = "#2A2D36";
  pCtx.fillRect(0, tracksTop - 2, panoW, 2);
  // Work-area subtle blue-gray bar
  pCtx.fillStyle = "#282C37";
  pCtx.fillRect(0, tracksTop - 7, Math.round(dur * pps), 5);
  pCtx.fillStyle = "#3898FF";
  pCtx.fillRect(0, tracksTop - 7, 4, 5);
  pCtx.fillRect(Math.max(0, Math.round(dur * pps) - 4), tracksTop - 7, 4, 5);

  let majorSec = 1;
  if (pps < 25) majorSec = 10;
  else if (pps < 55) majorSec = 5;
  else if (pps < 105) majorSec = 2;

  pCtx.font = "600 11px Consolas, 'Segoe UI', monospace";
  pCtx.textAlign = "left";
  const maxTickSec = Math.ceil(panoW / pps) + majorSec;
  for (let s = 0; s <= maxTickSec; s++) {
    const tx = Math.round(s * pps);
    if (tx > panoW) break;
    const isMajor = (s % majorSec) === 0;
    pCtx.fillStyle = isMajor ? "#6E7485" : "#343844";
    pCtx.fillRect(tx, isMajor ? (topBarH + 18) : (topBarH + 27), 1, isMajor ? 18 : 10);
    if (isMajor) {
      pCtx.fillStyle = "#9BA1B2";
      pCtx.fillText(formatSmpte(s, model.fps), tx + 4, topBarH + 15);
    }
  }

  // Sequence Markers on Ruler
  for (const mk of model.markers) {
    const mx = Math.round(mk.timeSec * pps);
    pCtx.fillStyle = "#4AC26B";
    pCtx.beginPath();
    pCtx.moveTo(mx - 5, topBarH + 22);
    pCtx.lineTo(mx + 5, topBarH + 22);
    pCtx.lineTo(mx + 5, topBarH + 29);
    pCtx.lineTo(mx, topBarH + 35);
    pCtx.lineTo(mx - 5, topBarH + 29);
    pCtx.closePath();
    pCtx.fill();
  }

  // Draw Video Tracks (Bottom-Up: V1 closest to divY)
  for (let vi = 0; vi < vCount; vi++) {
    const tr = model.videoTracks[vi];
    const rowY = (divY - 5) - (vi + 1) * vRowH;

    pCtx.fillStyle = vi % 2 === 0 ? "#181A1F" : "#16181C";
    pCtx.fillRect(0, rowY, panoW, vRowH);
    pCtx.fillStyle = "#0F1013";
    pCtx.fillRect(0, rowY, panoW, 1);

    for (const cl of tr.clips) {
      const x0 = Math.round(cl.startSec * pps);
      const cw = Math.max(3, Math.round((cl.endSec - cl.startSec) * pps) - 1);
      const cy = rowY + 2;
      const ch = Math.max(14, vRowH - 4);
      const baseHex = resolveClipColor(cl, false);

      pCtx.save();
      pCtx.beginPath();
      pCtx.rect(x0, cy, cw, ch);
      pCtx.clip();

      // Clip Body & Brighter Premiere Header Band
      pCtx.fillStyle = baseHex;
      pCtx.fillRect(x0, cy, cw, ch);
      const hdrBandH = Math.min(20, Math.max(13, Math.round(ch * 0.28)));
      pCtx.fillStyle = lightenHex(baseHex, 24);
      pCtx.fillRect(x0, cy, cw, hdrBandH);

      // Head Filmstrip Thumbnail inside Video / Nest clips
      if ((cl.kind === "VIDEO" || cl.kind === "NEST") && cw > 38 && ch >= 36) {
        const secKey = Math.max(0, Math.round(cl.startSec));
        const thImg = thumbImgs[secKey] || thumbImgs[secKey - 1] || thumbImgs[secKey + 1];
        if (thImg && thImg.width > 0 && thImg.height > 0) {
          const thH = ch - hdrBandH - 4;
          const thW = Math.min(cw - 6, Math.round(thH * (thImg.width / thImg.height)));
          if (thW > 14 && thH > 12) {
            pCtx.drawImage(thImg, x0 + 2, cy + hdrBandH + 2, thW, thH);
            pCtx.strokeStyle = "rgba(0,0,0,0.45)";
            pCtx.lineWidth = 1;
            pCtx.strokeRect(x0 + 2, cy + hdrBandH + 2, thW, thH);
          }
        }
      }

      // [fx] Badge & Clip Filename
      if (cw > 22) {
        pCtx.fillStyle = cl.kind === "NEST" ? "#FFD54F" : "rgba(15,16,20,0.62)";
        pCtx.fillRect(x0 + 4, cy + 3, 14, hdrBandH - 6);
        pCtx.fillStyle = cl.kind === "NEST" ? "#111215" : "#E8ECF4";
        pCtx.font = "700 9px 'Segoe UI', sans-serif";
        pCtx.fillText("fx", x0 + 6, cy + hdrBandH - 5);

        if (cw > 44) {
          pCtx.fillStyle = "#0F1014";
          pCtx.font = "600 11px 'Segoe UI', sans-serif";
          pCtx.fillText(cl.name, x0 + 23, cy + hdrBandH - 4);
          pCtx.fillStyle = "#F6F8FC";
          pCtx.fillText(cl.name, x0 + 22, cy + hdrBandH - 5);
        }
      }

      // Premiere Opacity Rubber-Band Keyframe Line
      const lineY = cy + hdrBandH + Math.round((ch - hdrBandH) * 0.48);
      pCtx.fillStyle = "rgba(255,255,255,0.42)";
      pCtx.fillRect(x0 + 1, lineY, Math.max(1, cw - 2), 1);

      // Diagonal hatch overlay if track is locked (Premiere Pro locked-track look!)
      if (tr.locked) {
        pCtx.strokeStyle = "rgba(14,15,19,0.26)";
        pCtx.lineWidth = 2;
        for (let hx = x0 - ch; hx < x0 + cw + ch; hx += 14) {
          pCtx.beginPath();
          pCtx.moveTo(hx, cy + ch);
          pCtx.lineTo(hx + ch, cy);
          pCtx.stroke();
        }
      }

      // Crisp 1px clip border
      pCtx.strokeStyle = "#0C0D10";
      pCtx.lineWidth = 1.5;
      pCtx.strokeRect(x0 + 0.5, cy + 0.5, Math.max(1, cw - 1), Math.max(1, ch - 1));
      pCtx.restore();
    }
  }

  // Center Video / Audio Splitter Track Bed
  pCtx.fillStyle = "#101115";
  pCtx.fillRect(0, divY - 5, panoW, 10);
  pCtx.fillStyle = "#2A2D37";
  pCtx.fillRect(0, divY - 1, panoW, 1);

  // Draw Audio Tracks (Top-Down: A1 closest to divY)
  const peaks = telemetry.peaks || [];
  const pRate = telemetry.peaksPerSec || 120;

  for (let ai = 0; ai < aCount; ai++) {
    const tr = model.audioTracks[ai];
    const rowY = (divY + 5) + ai * aRowH;

    pCtx.fillStyle = ai % 2 === 0 ? "#16181D" : "#15171B";
    pCtx.fillRect(0, rowY, panoW, aRowH);
    pCtx.fillStyle = "#0E0F12";
    pCtx.fillRect(0, rowY + aRowH - 1, panoW, 1);

    for (const cl of tr.clips) {
      const x0 = Math.round(cl.startSec * pps);
      const cw = Math.max(3, Math.round((cl.endSec - cl.startSec) * pps) - 1);
      const cy = rowY + 2;
      const ch = Math.max(14, aRowH - 4);
      const baseHex = resolveClipColor(cl, true);

      pCtx.save();
      pCtx.beginPath();
      pCtx.rect(x0, cy, cw, ch);
      pCtx.clip();

      pCtx.fillStyle = baseHex;
      pCtx.fillRect(x0, cy, cw, ch);
      const hdrBandH = Math.min(18, Math.max(12, Math.round(ch * 0.25)));
      pCtx.fillStyle = lightenHex(baseHex, 20);
      pCtx.fillRect(x0, cy, cw, hdrBandH);

      // REAL Audio Waveform Bars inside Audio Clip!
      const waveTop = cy + hdrBandH + 2;
      const waveH = Math.max(8, ch - hdrBandH - 4);
      const midY = waveTop + waveH / 2;
      const maxAmp = (waveH / 2) * 0.92;

      pCtx.fillStyle = "rgba(170, 248, 224, 0.82)";
      for (let px = 1; px < cw - 1; px += 2) {
        const tSec = cl.startSec + (px / pps);
        let ampNorm = 0.22;
        if (peaks.length > 0) {
          const bIdx = Math.min(peaks.length - 1, Math.max(0, Math.floor(tSec * pRate)));
          ampNorm = peaks[bIdx];
        } else {
          ampNorm = 0.2 + 0.45 * Math.abs(Math.sin(tSec * 11.3) * Math.cos(tSec * 4.7));
        }
        const barHalf = Math.max(1, ampNorm * maxAmp);
        pCtx.fillRect(x0 + px, midY - barHalf, 1.4, barHalf * 2);
      }

      // Volume dB Rubber-Band Line
      pCtx.fillStyle = "rgba(255,255,255,0.48)";
      pCtx.fillRect(x0 + 1, Math.round(midY), Math.max(1, cw - 2), 1);

      if (cw > 36) {
        pCtx.fillStyle = "#0D1210";
        pCtx.font = "600 10.5px 'Segoe UI', sans-serif";
        pCtx.fillText(cl.name, x0 + 7, cy + hdrBandH - 3);
        pCtx.fillStyle = "#F2FBF8";
        pCtx.fillText(cl.name, x0 + 6, cy + hdrBandH - 4);
      }

      pCtx.strokeStyle = "#0B0D0E";
      pCtx.lineWidth = 1.5;
      pCtx.strokeRect(x0 + 0.5, cy + 0.5, Math.max(1, cw - 1), Math.max(1, ch - 1));
      pCtx.restore();
    }
  }

  // ---------------- 2. FIXED NLE CHROME OVERLAY (1920 x 1080 TRANSPARENT) ----------------
  const chCv = document.createElement("canvas");
  chCv.width = 1920;
  chCv.height = H;
  const cCtx = chCv.getContext("2d");
  cCtx.clearRect(0, 0, 1920, H);

  // Top Premiere Pro Sequence Tab Bar (y = 0 .. 52)
  cCtx.fillStyle = "#15161A";
  cCtx.fillRect(0, 0, 1920, topBarH);
  cCtx.fillStyle = "#262932";
  cCtx.fillRect(0, topBarH - 1, 1920, 1);

  // Active Sequence Tab
  cCtx.fillStyle = "#202229";
  cCtx.fillRect(14, 8, 340, topBarH - 9);
  cCtx.fillStyle = "#3898FF";
  cCtx.fillRect(14, 8, 340, 2.5);
  cCtx.fillStyle = "#F0F2F7";
  cCtx.font = "700 13px 'Segoe UI', sans-serif";
  cCtx.fillText(`≡   ${model.seqName.slice(0, 34)}`, 28, 32);

  // Top-Right Sequence Specs & T5 Studio Tag
  cCtx.textAlign = "right";
  cCtx.fillStyle = "#E5B84B";
  cCtx.font = "700 11.5px Consolas, monospace";
  cCtx.fillText(
    `${model.width}×${model.height}  •  ${Math.round(model.fps)} FPS  •  ${vCount}V / ${aCount}A  •  ${formatSmpte(dur, model.fps)}`,
    1898,
    31
  );
  cCtx.textAlign = "left";

  // Left Track Header Column (x = 0 .. 184, y = 52 .. 1080)
  cCtx.fillStyle = "#1C1E24";
  cCtx.fillRect(0, topBarH, HDR_W, H - topBarH);
  cCtx.fillStyle = "#141519";
  cCtx.fillRect(0, topBarH, HDR_W, rulerH);

  // Premiere Blue Timecode Readout in Top-Left Ruler Corner
  cCtx.fillStyle = "#489EFF";
  cCtx.font = "700 15px Consolas, monospace";
  cCtx.fillText("00:00:00:00", 16, topBarH + 28);

  // Draw Video Track Headers
  for (let vi = 0; vi < vCount; vi++) {
    const tr = model.videoTracks[vi];
    const rowY = (divY - 5) - (vi + 1) * vRowH;

    cCtx.fillStyle = "#1E2027";
    cCtx.fillRect(0, rowY, HDR_W - 2, vRowH);
    cCtx.fillStyle = "#101115";
    cCtx.fillRect(0, rowY, HDR_W, 1);

    const midY = rowY + Math.floor(vRowH / 2);

    // Eye & Lock indicators
    cCtx.fillStyle = "#8D93A5";
    cCtx.beginPath();
    cCtx.arc(22, midY, 4.5, 0, Math.PI * 2);
    cCtx.strokeStyle = "#8D93A5";
    cCtx.lineWidth = 1.4;
    cCtx.stroke();
    cCtx.fill();

    // Lock badge
    cCtx.strokeStyle = tr.locked ? "#E5B84B" : "#565B6B";
    cCtx.strokeRect(38, midY - 4, 10, 8);

    // Premiere Blue Source/Target Track Pill [V1], [V2]...
    const isTarget = vi <= 1;
    cCtx.fillStyle = isTarget ? "#2B6CB0" : "#282B34";
    cCtx.fillRect(62, midY - 10, 38, 20);
    cCtx.strokeStyle = isTarget ? "#4A90E2" : "#383C48";
    cCtx.strokeRect(62, midY - 10, 38, 20);

    cCtx.fillStyle = "#F2F4F8";
    cCtx.font = "700 11.5px 'Segoe UI', sans-serif";
    cCtx.fillText(tr.name, 73, midY + 4);

    cCtx.fillStyle = "#AEB4C4";
    cCtx.fillRect(108, midY - 10, 38, 20);
    cCtx.fillStyle = "#252831";
    cCtx.fillRect(109, midY - 9, 36, 18);
    cCtx.fillStyle = "#C9CEDB";
    cCtx.fillText(tr.name, 119, midY + 4);
  }

  // Center Divider in Header
  cCtx.fillStyle = "#101115";
  cCtx.fillRect(0, divY - 5, HDR_W, 10);

  // Draw Audio Track Headers
  for (let ai = 0; ai < aCount; ai++) {
    const tr = model.audioTracks[ai];
    const rowY = (divY + 5) + ai * aRowH;

    cCtx.fillStyle = "#1D1F25";
    cCtx.fillRect(0, rowY, HDR_W - 2, aRowH);
    cCtx.fillStyle = "#101115";
    cCtx.fillRect(0, rowY + aRowH - 1, HDR_W, 1);

    const midY = rowY + Math.floor(aRowH / 2);

    // M (Mute) & S (Solo) mini boxes
    cCtx.fillStyle = "#262932";
    cCtx.fillRect(14, midY - 8, 17, 16);
    cCtx.fillRect(35, midY - 8, 17, 16);
    cCtx.fillStyle = "#8F95A6";
    cCtx.font = "700 10px 'Segoe UI', sans-serif";
    cCtx.fillText("M", 18, midY + 4);
    cCtx.fillText("S", 40, midY + 4);

    const isTarget = ai <= 1;
    cCtx.fillStyle = isTarget ? "#2B6CB0" : "#282B34";
    cCtx.fillRect(62, midY - 10, 38, 20);
    cCtx.strokeStyle = isTarget ? "#4A90E2" : "#383C48";
    cCtx.strokeRect(62, midY - 10, 38, 20);

    cCtx.fillStyle = "#F2F4F8";
    cCtx.font = "700 11.5px 'Segoe UI', sans-serif";
    cCtx.fillText(tr.name, 73, midY + 4);

    cCtx.fillStyle = "#252831";
    cCtx.fillRect(108, midY - 10, 38, 20);
    cCtx.fillStyle = "#C9CEDB";
    cCtx.fillText(tr.name, 119, midY + 4);
  }

  // Vertical Separator Border + Drop Shadow on Right Edge of Header (x = 184)
  cCtx.fillStyle = "#0A0B0D";
  cCtx.fillRect(HDR_W - 2, topBarH, 2, H - topBarH);
  const shGrad = cCtx.createLinearGradient(HDR_W, 0, HDR_W + 14, 0);
  shGrad.addColorStop(0, "rgba(0,0,0,0.45)");
  shGrad.addColorStop(1, "rgba(0,0,0,0)");
  cCtx.fillStyle = shGrad;
  cCtx.fillRect(HDR_W, topBarH, 14, bottomBarY - topBarH);

  // Bottom Timeline Scrollbar Bar (y = 1046 .. 1080)
  cCtx.fillStyle = "#16171C";
  cCtx.fillRect(0, bottomBarY, 1920, H - bottomBarY);
  cCtx.fillStyle = "#282B34";
  cCtx.fillRect(0, bottomBarY, 1920, 1);
  cCtx.fillStyle = "#2B2E38";
  cCtx.fillRect(HDR_W + 16, bottomBarY + 9, VIEW_W - 32, 14);

  // ---------------- 3. PLAYHEAD NEEDLE SPRITE (36 x 994 TRANSPARENT) ----------------
  const phCv = document.createElement("canvas");
  phCv.width = 36;
  phCv.height = bottomBarY - topBarH; // 994 px (y = 52 .. 1046)
  const phCtx = phCv.getContext("2d");
  phCtx.clearRect(0, 0, 36, phCv.height);

  // Subtle cyan glow around needle
  phCtx.fillStyle = "rgba(56, 152, 255, 0.22)";
  phCtx.fillRect(15, 16, 6, phCv.height - 16);

  // Crisp 2px Playhead vertical line
  phCtx.fillStyle = "#3898FF";
  phCtx.fillRect(17, 15, 2, phCv.height - 15);

  // Iconic Premiere Pro Pentagon Playhead Cap centered at x = 18
  phCtx.fillStyle = "#3898FF";
  phCtx.beginPath();
  phCtx.moveTo(9, 2);
  phCtx.lineTo(27, 2);
  phCtx.lineTo(27, 11);
  phCtx.lineTo(18, 19);
  phCtx.lineTo(9, 11);
  phCtx.closePath();
  phCtx.fill();
  phCtx.strokeStyle = "#8CC8FF";
  phCtx.lineWidth = 1;
  phCtx.stroke();

  // ---------------- 4. COMPOSITE FULL TIMELINE SNAPSHOT PNG ----------------
  const snapW = Math.min(4096, HDR_W + panoW);
  const snapCv = document.createElement("canvas");
  snapCv.width = snapW;
  snapCv.height = H;
  const sCtx = snapCv.getContext("2d");
  sCtx.fillStyle = "#15161A";
  sCtx.fillRect(0, 0, snapW, H);
  sCtx.drawImage(panoCv, 0, 0, panoW, H, HDR_W, 0, snapW - HDR_W, H);
  sCtx.drawImage(chCv, 0, 0);

  return {
    panoDataUrl: panoCv.toDataURL("image/png"),
    chromeDataUrl: chCv.toDataURL("image/png"),
    phDataUrl: phCv.toDataURL("image/png"),
    snapshotDataUrl: snapCv.toDataURL("image/png"),
    panoWidth: panoW,
    pxPerSec: pps
  };
}

// ============================================================================
// INTERNAL PREMIERE H.264 PRESET RESOLVER (ZERO EPR POPUP!)
// ============================================================================

function scoreH264Template(fileName, parentDirName) {
  const low = String(fileName || "").toLowerCase();
  const pLow = String(parentDirName || "").toLowerCase();
  if (!low.endsWith(".epr")) return -1;
  if (/audio only|3gpp|ipod|ntsc dv|pal dv|blu-ray|dnxhd|mxf|prores|hevc|h\.265|jpeg|png|tiff|dpx|gif|mp3|wav|aiff/i.test(low)) {
    return -1;
  }
  const bonus = (pLow.includes("4e49434b_48323634") || pLow.includes("48323634") || pLow.includes("h264")) ? 40 : 0;
  if (low.includes("match source") && low.includes("adaptive high")) return 100 + bonus;
  if (low === "adaptive high bitrate.epr" || low.includes("adaptive high bitrate")) return 98 + bonus;
  if (low.includes("match source") && low.includes("high")) return 95 + bonus;
  if (low.includes("match source")) return 82 + bonus;
  return bonus > 0 ? (55 + bonus) : -1;
}

async function resolveCepPresetPaths() {
  if (!state.cepInternalPresetPath || (nodeFs && !nodeFs.existsSync(state.cepInternalPresetPath))) {
    if (nodeFs && nodePath) {
      try {
        const extRoot = decodeURIComponent(window.location.pathname || "")
          .replace(/^\/([A-Za-z]:)/, "$1")
          .replace(/[\\/][^\\/]*$/, "");
        const bundled = nodePath.join(extRoot, "auto_match_h264.epr");
        if (nodeFs.existsSync(bundled)) state.cepInternalPresetPath = bundled;
      } catch (_) {}
    }
    if (!state.cepInternalPresetPath) {
      const cached = localStorage.getItem(LS.PRESET_CACHE);
      if (cached && (!nodeFs || nodeFs.existsSync(cached))) state.cepInternalPresetPath = cached;
    }
    if (!state.cepInternalPresetPath) {
      const raw = await evalCep("shagaGetInternalExporterPath()");
      try {
        const r = JSON.parse(raw);
        if (r && r.ok && r.path) {
          state.cepInternalPresetPath = r.path;
          localStorage.setItem(LS.PRESET_CACHE, r.path);
        }
      } catch (_) {}
    }
    if (!state.cepInternalPresetPath && nodeFs && nodePath && nodeCp && process.platform === "win32") {
      try {
        const exePath = nodeCp.execSync(
          'powershell -NoProfile -Command "(Get-Process | Where-Object { $_.ProcessName -like \'*Premiere*\' } | Select-Object -First 1).Path"',
          { encoding: "utf8", timeout: 2500, windowsHide: true }
        ).trim();
        if (exePath && nodeFs.existsSync(exePath)) {
          const spDir = nodePath.join(nodePath.dirname(exePath), "MediaIO", "systempresets");
          if (nodeFs.existsSync(spDir)) {
            let bestP = "", bestSc = -1;
            for (const sd of nodeFs.readdirSync(spDir)) {
              const fullSd = nodePath.join(spDir, sd);
              if (!nodeFs.statSync(fullSd).isDirectory()) continue;
              for (const fn of nodeFs.readdirSync(fullSd)) {
                const sc = scoreH264Template(fn, sd);
                if (sc > bestSc) { bestSc = sc; bestP = nodePath.join(fullSd, fn); }
              }
            }
            if (bestP) {
              state.cepInternalPresetPath = bestP;
              localStorage.setItem(LS.PRESET_CACHE, bestP);
            }
          }
        }
      } catch (_) {}
    }
  }

  const base = state.cepInternalPresetPath;
  if (!base) return { primaryPath: "", fallbackPath: "" };
  if (nodeFs && nodePath && nodeOs && nodeFs.existsSync(base)) {
    try {
      const xml = nodeFs.readFileSync(base, "utf8");
      if (xml.includes("<PremiereData")) {
        const tuned = xml
          .replace(/<UseMaxRenderQuality>\s*false\s*<\/UseMaxRenderQuality>/gi, "<UseMaxRenderQuality>true</UseMaxRenderQuality>")
          .replace(/<UseMaxBitDepth>\s*false\s*<\/UseMaxBitDepth>/gi, "<UseMaxBitDepth>true</UseMaxBitDepth>")
          .replace(/<UseFrameBlending>\s*true\s*<\/UseFrameBlending>/gi, "<UseFrameBlending>false</UseFrameBlending>");
        const tmpP = nodePath.join(nodeOs.tmpdir(), "Shaga_Portfolio_AutoMatch.epr");
        nodeFs.writeFileSync(tmpP, tuned, "utf8");
        return { primaryPath: tmpP, fallbackPath: base };
      }
    } catch (_) {}
  }
  return { primaryPath: base, fallbackPath: base };
}

async function tryGetUxpEntry(nativeOrSlashPath) {
  if (!uxpFs || !nativeOrSlashPath) return null;
  const raw = String(nativeOrSlashPath).trim();
  const slash = raw.replace(/\\/g, "/").replace(/^file:\/*/i, "").replace(/\/+$/, "");
  if (!slash) return null;
  const isWin = /^[A-Za-z]:/.test(slash);
  const enc = encodeURI(slash);
  const cands = isWin
    ? [`file:/${enc}`, `file:///${enc}`, `file:/${slash}`, `file:///${slash}`, raw.replace(/\//g, "\\")]
    : [`file://${enc.startsWith("/") ? "" : "/"}${enc}`, `/${slash.replace(/^\/+/, "")}`];
  for (const c of cands) {
    try {
      const e = await uxpFs.getEntryWithUrl(c);
      if (e) return e;
    } catch (_) {}
  }
  return null;
}

async function resolveUxpPresetPaths() {
  if (!uxpFs) return { primaryPath: "", fallbackPath: "" };
  if (!state.uxpInternalPresetEntry) {
    try {
      const pDir = await uxpFs.getPluginFolder();
      const hit = await pDir.getEntry("auto_match_h264.epr");
      if (hit && hit.isFile && hit.nativePath) state.uxpInternalPresetEntry = hit;
    } catch (_) {}

    if (!state.uxpInternalPresetEntry) {
      const cached = localStorage.getItem(LS.PRESET_CACHE);
      if (cached) {
        const ce = await tryGetUxpEntry(cached);
        if (ce && ce.isFile && ce.nativePath) state.uxpInternalPresetEntry = ce;
      }
    }

    if (!state.uxpInternalPresetEntry) {
      const roots = ["/Applications"];
      for (const d of ["C:", "D:", "E:", "F:", "G:", "H:"]) {
        roots.push(`${d}/Program Files/Adobe`, `${d}/Adobe`);
      }
      let bestEntry = null, bestSc = -1;
      for (const r of roots) {
        const re = await tryGetUxpEntry(r);
        if (!re || !re.isFolder) continue;
        let apps = [];
        try { apps = await re.getEntries(); } catch (_) { continue; }
        for (const appDir of apps) {
          if (!appDir.isFolder || !/Premiere|Media Encoder/i.test(appDir.name)) continue;
          for (const rel of ["MediaIO/systempresets", "Contents/MediaIO/systempresets"]) {
            const sp = await tryGetUxpEntry(`${appDir.nativePath}/${rel}`);
            if (!sp || !sp.isFolder) continue;
            let subs = [];
            try { subs = await sp.getEntries(); } catch (_) { continue; }
            for (const sd of subs) {
              if (!sd.isFolder) continue;
              let files = [];
              try { files = await sd.getEntries(); } catch (_) { continue; }
              for (const f of files) {
                if (!f.isFile) continue;
                const sc = scoreH264Template(f.name, sd.name);
                if (sc > bestSc) { bestSc = sc; bestEntry = f; }
              }
            }
          }
        }
        if (bestSc >= 135) break;
      }
      if (bestEntry && bestEntry.nativePath) {
        state.uxpInternalPresetEntry = bestEntry;
        localStorage.setItem(LS.PRESET_CACHE, bestEntry.nativePath);
      }
    }
  }

  if (!state.uxpInternalPresetEntry || !state.uxpInternalPresetEntry.nativePath) {
    return { primaryPath: "", fallbackPath: "" };
  }

  const fallbackPath = state.uxpInternalPresetEntry.nativePath;
  try {
    if (!state.uxpInternalPresetXml) {
      state.uxpInternalPresetXml = String(
        uxpFormats.utf8
          ? await state.uxpInternalPresetEntry.read({ format: uxpFormats.utf8 })
          : await state.uxpInternalPresetEntry.read()
      );
    }
    if (state.uxpInternalPresetXml.includes("<PremiereData")) {
      const tuned = state.uxpInternalPresetXml
        .replace(/<UseMaxRenderQuality>\s*false\s*<\/UseMaxRenderQuality>/gi, "<UseMaxRenderQuality>true</UseMaxRenderQuality>")
        .replace(/<UseMaxBitDepth>\s*false\s*<\/UseMaxBitDepth>/gi, "<UseMaxBitDepth>true</UseMaxBitDepth>")
        .replace(/<UseFrameBlending>\s*true\s*<\/UseFrameBlending>/gi, "<UseFrameBlending>false</UseFrameBlending>");
      const tmpDir = await uxpFs.getTemporaryFolder();
      const tmpFile = await tmpDir.createFile("Shaga_Portfolio_AutoMatch.epr", { overwrite: true });
      if (uxpFormats.utf8) await tmpFile.write(tuned, { format: uxpFormats.utf8 });
      else await tmpFile.write(tuned);
      if (tmpFile && tmpFile.nativePath) return { primaryPath: tmpFile.nativePath, fallbackPath };
    }
  } catch (_) {}
  return { primaryPath: fallbackPath, fallbackPath };
}

// ============================================================================
// FOLDER PICKER & MAIN 1-CLICK PORTFOLIO EXPORT PIPELINE
// ============================================================================

async function pickDestinationFolder() {
  if (!IS_UXP && window.cep && window.cep.fs) {
    const r = window.cep.fs.showOpenDialogEx(false, true, "Select Portfolio Output Folder", state.outputFolderPath || "", []);
    if (r && r.data && r.data[0]) {
      state.outputFolderPath = r.data[0];
      document.getElementById("outDirInput").value = r.data[0];
      localStorage.setItem(LS.OUT_PATH, r.data[0]);
    }
  } else if (IS_UXP && uxpFs) {
    const f = await uxpFs.getFolder();
    if (f) {
      state.uxpOutFolderEntry = f;
      state.outputFolderPath = f.nativePath || "";
      document.getElementById("outDirInput").value = state.outputFolderPath;
      localStorage.setItem(LS.OUT_PATH, state.outputFolderPath);
      try {
        const tok = await uxpFs.createPersistentToken(f);
        localStorage.setItem(LS.OUT_TOKEN, tok);
      } catch (_) {}
    }
  }
}

async function openDestinationFolderNow() {
  const dir = document.getElementById("outDirInput").value.trim() || state.outputFolderPath;
  if (!dir) {
    setBanner("முதலில் Portfolio Output Folder செலக்ட் செய்யவும்.", "warn");
    return;
  }
  if (!IS_UXP && portEngine) {
    portEngine.openFolderInExplorer(dir);
  } else if (IS_UXP) {
    try {
      await fetch("http://127.0.0.1:17865/open-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folderPath: dir })
      });
    } catch (_) {
      setBanner(`Saved in: ${dir}`, "info");
    }
  }
}

async function runFullPortfolioExport() {
  if (state.isBusy) return;

  const seqData = await inspectActiveSequence();
  if (!seqData) return;

  state.outputFolderPath = document.getElementById("outDirInput").value.trim();
  if (!state.outputFolderPath || (IS_UXP && !state.uxpOutFolderEntry)) {
    await pickDestinationFolder();
    state.outputFolderPath = document.getElementById("outDirInput").value.trim();
    if (!state.outputFolderPath) {
      setBanner("முதலில் Portfolio Output Folder தேர்வு செய்யவும்.", "warn");
      return;
    }
  }

  const presetPaths = IS_UXP ? await resolveUxpPresetPaths() : await resolveCepPresetPaths();
  if (!presetPaths.primaryPath) {
    setBanner("Premiere internal H.264 exporter கண்டறிய முடியவில்லை. 1_CLICK_INSTALL_WINDOWS.bat ரன் செய்யவும்.", "warn");
    return;
  }

  const stem = getEffectivePrefix();
  const outDir = state.outputFolderPath;
  const outputMp4Path = joinPath(outDir, `${stem}_Output.mp4`);
  const timelineMp4Path = joinPath(outDir, `${stem}_Timeline.mp4`);
  const splitSuffix = state.splitLayout === "16x9" ? "Breakdown_16x9" : "Breakdown_9x16";
  const splitMp4Path = joinPath(outDir, `${stem}_${splitSuffix}.mp4`);
  const snapshotPngPath = joinPath(outDir, `${stem}_Timeline_Map.png`);

  const useRange = Boolean(state.useInOutRange && seqData.hasInOut);

  const btn = document.getElementById("btnRunPortfolio");
  const prog = document.getElementById("exportProgressBar");
  const stepTxt = document.getElementById("stepReadout");
  state.isBusy = true;
  btn.disabled = true;
  prog.style.width = "8%";

  try {
    // ---------------- STEP 1: EXPORT FINAL SEQUENCE OUTPUT ("OUT") ----------------
    stepTxt.textContent = "Step 1/3: Exporting Final Output...";
    setBanner(`Step 1: Exporting Final Video Out (${stem}_Output.mp4)...`, "info");
    await new Promise((r) => setTimeout(r, 45));

    if (!IS_UXP) {
      if (nodeFs) {
        nodeFs.mkdirSync(outDir, { recursive: true });
        if (nodeFs.existsSync(outputMp4Path)) {
          try { nodeFs.unlinkSync(outputMp4Path); } catch (_) {}
        }
      }
      const rawExp = await evalCep(
        `shagaExportSequenceOut(${useRange ? "true" : "false"}, ${JSON.stringify(outputMp4Path)}, ${JSON.stringify(presetPaths.primaryPath)}, ${JSON.stringify(presetPaths.fallbackPath)})`
      );
      let parsed = null;
      try { parsed = JSON.parse(rawExp); } catch (_) {}
      if (!parsed || !parsed.ok) {
        throw new Error((parsed && parsed.error) || "Premiere Final Output export failed");
      }
    } else {
      if (state.uxpOutFolderEntry) {
        try {
          const ex = await state.uxpOutFolderEntry.getEntry(`${stem}_Output.mp4`);
          if (ex && ex.isFile) await ex.delete();
        } catch (_) {}
      }
      const encMgr = ppro.EncoderManager.getManager();
      const expType = (ppro.Constants && ppro.Constants.ExportType && ppro.Constants.ExportType.IMMEDIATELY !== undefined)
        ? ppro.Constants.ExportType.IMMEDIATELY
        : 0;
      let ok = await encMgr.exportSequence(state.uxpActiveSeq, expType, outputMp4Path, presetPaths.primaryPath, !useRange);
      if (ok === false && presetPaths.fallbackPath !== presetPaths.primaryPath) {
        ok = await encMgr.exportSequence(state.uxpActiveSeq, expType, outputMp4Path, presetPaths.fallbackPath, !useRange);
      }
      if (ok === false) throw new Error("Premiere UXP EncoderManager returned false");
    }

    prog.style.width = "42%";

    // ---------------- STEP 2: RECORD / RENDER FULL TIMELINE VIDEO ----------------
    stepTxt.textContent = "Step 2/3: Recording Timeline Video...";
    setBanner(`Step 2: Extracting Audio Waveforms & Recording Full Timeline (${stem}_Timeline.mp4)...`, "info");
    await new Promise((r) => setTimeout(r, 45));

    if (!IS_UXP) {
      if (!portEngine) throw new Error("Portfolio Engine unavailable in CEP.");
      const telemetry = portEngine.extractMediaTelemetry(outputMp4Path);

      if (state.recordMode === "screen") {
        const startAt = useRange ? (Number(seqData.inSec) || 0) : 0;
        await evalCep(`shagaControlLivePlayback("start", ${startAt})`);
        try {
          portEngine.renderLiveScreenCapture({
            outputMp4Path,
            timelineMp4Path,
            durationSec: telemetry.durationSec,
            hasAudio: telemetry.hasAudio
          });
        } finally {
          await evalCep(`shagaControlLivePlayback("stop", 0)`);
        }
      } else {
        const pngAssets = await generateStudioTimelinePngAssets(seqData, telemetry, state.scrollStyle);
        const tmpDir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "shaga_tl_render_"));
        try {
          const panoPath = nodePath.join(tmpDir, "pano.png");
          const chromePath = nodePath.join(tmpDir, "chrome.png");
          const phPath = nodePath.join(tmpDir, "playhead.png");
          portEngine.saveDataUrlToPng(pngAssets.panoDataUrl, panoPath);
          portEngine.saveDataUrlToPng(pngAssets.chromeDataUrl, chromePath);
          portEngine.saveDataUrlToPng(pngAssets.phDataUrl, phPath);

          if (state.savePngMap) {
            portEngine.saveDataUrlToPng(pngAssets.snapshotDataUrl, snapshotPngPath);
          }

          portEngine.renderTimelineVideo({
            outputMp4Path,
            timelineMp4Path,
            panoPath,
            chromePath,
            phPath,
            panoWidth: pngAssets.panoWidth,
            pxPerSec: pngAssets.pxPerSec,
            durationSec: telemetry.durationSec,
            fps: state.renderFps,
            hasAudio: telemetry.hasAudio,
            scrollStyle: state.scrollStyle
          });
        } finally {
          try { nodeFs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
        }
      }

      prog.style.width = "78%";

      // ---------------- STEP 3: OPTIONAL PORTFOLIO SPLIT-SCREEN BREAKDOWN ----------------
      if (state.exportSplit) {
        stepTxt.textContent = "Step 3/3: Building Split Breakdown...";
        setBanner(`Step 3: Rendering Split-Screen Portfolio Reel (${stem}_${splitSuffix}.mp4)...`, "info");
        await new Promise((r) => setTimeout(r, 40));
        portEngine.renderPortfolioSplitVideo({
          outputMp4Path,
          timelineMp4Path,
          splitMp4Path,
          durationSec: telemetry.durationSec,
          hasAudio: telemetry.hasAudio,
          splitLayout: state.splitLayout
        });
      }

      if (state.autoOpenFolder) {
        portEngine.openFolderInExplorer(outDir);
      }
    } else {
      // Premiere Pro 25.0+ UXP Mode via Local Portfolio Bridge (127.0.0.1:17865)
      let telResp;
      try {
        telResp = await fetch("http://127.0.0.1:17865/telemetry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ outputMp4Path })
        });
      } catch (_) {
        throw new Error("Final Output saved! For Timeline Video in UXP 25+, start START_UXP_PORTFOLIO_BRIDGE.bat (or use Window > Extensions > Shaga - Portfolio Recorder).");
      }
      const telemetry = await telResp.json();
      if (!telemetry.ok) throw new Error(telemetry.error || "Telemetry failed");

      const pngAssets = state.recordMode === "studio"
        ? await generateStudioTimelinePngAssets(seqData, telemetry, state.scrollStyle)
        : null;

      prog.style.width = "68%";
      const trimmedModel = getTrimmedTimelineModel(seqData, telemetry.durationSec);
      const renResp = await fetch("http://127.0.0.1:17865/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outputMp4Path,
          timelineMp4Path,
          splitMp4Path,
          snapshotPngPath,
          outputFolder: outDir,
          telemetry,
          seqData: trimmedModel,
          recordMode: state.recordMode,
          scrollStyle: state.scrollStyle,
          fps: state.renderFps,
          exportSplit: state.exportSplit,
          splitLayout: state.splitLayout,
          saveSnapshotPng: state.savePngMap,
          autoOpenFolder: state.autoOpenFolder,
          panoDataUrl: pngAssets ? pngAssets.panoDataUrl : "",
          chromeDataUrl: pngAssets ? pngAssets.chromeDataUrl : "",
          phDataUrl: pngAssets ? pngAssets.phDataUrl : "",
          snapshotDataUrl: pngAssets ? pngAssets.snapshotDataUrl : "",
          panoWidth: pngAssets ? pngAssets.panoWidth : 0,
          pxPerSec: pngAssets ? pngAssets.pxPerSec : 0
        })
      });
      const renJson = await renResp.json();
      if (!renJson.ok) throw new Error(renJson.error || "Timeline render failed");
    }

    prog.style.width = "100%";
    stepTxt.textContent = "Completed";
    const countVideos = state.exportSplit ? 3 : 2;
    setBanner(
      `Portfolio Ready (${countVideos} Videos saved in folder): ${stem}_Output.mp4 + ${stem}_Timeline.mp4${state.exportSplit ? ` + ${stem}_${splitSuffix}.mp4` : ""}`,
      "ok"
    );
  } catch (err) {
    console.error("[ShagaPortfolio] Export pipeline failed:", err);
    setBanner(`Error: ${err.message || err}`, "warn");
    stepTxt.textContent = "Failed";
  } finally {
    state.isBusy = false;
    btn.disabled = false;
  }
}

// ============================================================================
// INITIALIZATION & EVENT WIRING
// ============================================================================

document.addEventListener("DOMContentLoaded", async () => {
  await initBrandLogo();

  const savedOut = localStorage.getItem(LS.OUT_PATH);
  if (savedOut) {
    state.outputFolderPath = savedOut;
    document.getElementById("outDirInput").value = savedOut;
  }

  const savedSplit = localStorage.getItem(LS.EXPORT_SPLIT);
  if (savedSplit === "0") {
    state.exportSplit = false;
    setSwitchVisual("swSplitToggle", false);
    document.getElementById("splitLayoutRow").classList.add("hidden");
  }

  const savedLayout = localStorage.getItem(LS.SPLIT_LAYOUT);
  if (savedLayout === "16x9" || savedLayout === "9x16") {
    state.splitLayout = savedLayout;
    document.getElementById("split9x16").classList.toggle("active", savedLayout === "9x16");
    document.getElementById("split16x9").classList.toggle("active", savedLayout === "16x9");
  }

  if (IS_UXP && uxpFs) {
    const tok = localStorage.getItem(LS.OUT_TOKEN);
    if (tok) {
      try {
        const ent = await uxpFs.getEntryForPersistentToken(tok);
        if (ent && ent.isFolder) {
          state.uxpOutFolderEntry = ent;
          state.outputFolderPath = ent.nativePath || "";
          document.getElementById("outDirInput").value = state.outputFolderPath;
        }
      } catch (_) {}
    }
    resolveUxpPresetPaths();
  } else {
    resolveCepPresetPaths();
  }

  document.getElementById("brandLogoTrigger").addEventListener("click", pickCustomLogo);
  document.getElementById("btnRefreshSeq").addEventListener("click", inspectActiveSequence);
  document.getElementById("btnPickOutDir").addEventListener("click", pickDestinationFolder);

  document.getElementById("outDirInput").addEventListener("change", (e) => {
    state.outputFolderPath = e.target.value.trim();
    localStorage.setItem(LS.OUT_PATH, state.outputFolderPath);
  });

  document.getElementById("projectPrefixInput").addEventListener("input", updateDeliverablePreviewNames);

  // Export Range pills
  document.getElementById("areaFull").addEventListener("click", () => {
    state.useInOutRange = false;
    document.getElementById("areaFull").classList.add("active");
    document.getElementById("areaInOut").classList.remove("active");
    if (state.seqData) inspectActiveSequence();
  });
  document.getElementById("areaInOut").addEventListener("click", () => {
    state.useInOutRange = true;
    document.getElementById("areaInOut").classList.add("active");
    document.getElementById("areaFull").classList.remove("active");
    if (state.seqData) inspectActiveSequence();
  });

  // Recording Mode pills
  document.getElementById("modeStudio").addEventListener("click", () => {
    state.recordMode = "studio";
    document.getElementById("modeStudio").classList.add("active");
    document.getElementById("modeScreen").classList.remove("active");
    document.getElementById("studioMotionOpts").classList.remove("hidden");
    document.getElementById("recModeTag").textContent = "1920x1080 • Audio Synced";
  });
  document.getElementById("modeScreen").addEventListener("click", () => {
    state.recordMode = "screen";
    document.getElementById("modeScreen").classList.add("active");
    document.getElementById("modeStudio").classList.remove("active");
    document.getElementById("studioMotionOpts").classList.add("hidden");
    document.getElementById("recModeTag").textContent = "Live Desktop Grab • 30fps";
  });

  // Camera Motion & FPS pills
  document.getElementById("camSmooth").addEventListener("click", () => {
    state.scrollStyle = "smooth";
    document.getElementById("camSmooth").classList.add("active");
    document.getElementById("camOverview").classList.remove("active");
  });
  document.getElementById("camOverview").addEventListener("click", () => {
    state.scrollStyle = "overview";
    document.getElementById("camOverview").classList.add("active");
    document.getElementById("camSmooth").classList.remove("active");
  });
  document.getElementById("fps30").addEventListener("click", () => {
    state.renderFps = 30;
    document.getElementById("fps30").classList.add("active");
    document.getElementById("fps60").classList.remove("active");
  });
  document.getElementById("fps60").addEventListener("click", () => {
    state.renderFps = 60;
    document.getElementById("fps60").classList.add("active");
    document.getElementById("fps30").classList.remove("active");
  });

  // Deliverable Switches
  document.getElementById("rowSplitToggle").addEventListener("click", () => {
    state.exportSplit = !state.exportSplit;
    setSwitchVisual("swSplitToggle", state.exportSplit);
    document.getElementById("splitLayoutRow").classList.toggle("hidden", !state.exportSplit);
    localStorage.setItem(LS.EXPORT_SPLIT, state.exportSplit ? "1" : "0");
  });
  document.getElementById("split9x16").addEventListener("click", () => {
    state.splitLayout = "9x16";
    document.getElementById("split9x16").classList.add("active");
    document.getElementById("split16x9").classList.remove("active");
    localStorage.setItem(LS.SPLIT_LAYOUT, "9x16");
  });
  document.getElementById("split16x9").addEventListener("click", () => {
    state.splitLayout = "16x9";
    document.getElementById("split16x9").classList.add("active");
    document.getElementById("split9x16").classList.remove("active");
    localStorage.setItem(LS.SPLIT_LAYOUT, "16x9");
  });

  document.getElementById("rowPngToggle").addEventListener("click", () => {
    state.savePngMap = !state.savePngMap;
    setSwitchVisual("swPngToggle", state.savePngMap);
  });
  document.getElementById("rowAutoOpen").addEventListener("click", () => {
    state.autoOpenFolder = !state.autoOpenFolder;
    setSwitchVisual("swAutoOpen", state.autoOpenFolder);
  });

  document.getElementById("btnRunPortfolio").addEventListener("click", runFullPortfolioExport);
  document.getElementById("btnOpenFolderNow").addEventListener("click", openDestinationFolderNow);

  await inspectActiveSequence();
});
