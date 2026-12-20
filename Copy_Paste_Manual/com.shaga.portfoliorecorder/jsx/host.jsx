/*
 * Shaga - Portfolio Timeline Recorder (T5Triangle Studio v1.0) — Strict ES3 Host
 * Works on Paid & Offline/Non-CC Premiere Pro 2020 - 2026.
 *
 * Capabilities:
 *   1. Deep Sequence Inspection: Extracts all Video Tracks (V1..Vn), Audio Tracks (A1..An),
 *      clip start/end times, clip names, nested sequence flags, track lock/mute states,
 *      Premiere 16 native Color Labels, Sequence Markers, FPS, Resolution, and In/Out range.
 *   2. Zero-EPR Final Output ("Out") Exporter: Exports the active Sequence (Full or In-to-Out)
 *      with all visible upper/lower layers & locked watermarks into the chosen Portfolio folder.
 *   3. Live Playback Trigger (optional for Live Screen Window Capture mode).
 */

function _shagaEsc(val) {
    var s = String(val === null || val === undefined ? "" : val);
    s = s.replace(/\\/g, "\\\\")
         .replace(/"/g, '\\"')
         .replace(/\r/g, "\\r")
         .replace(/\n/g, "\\n")
         .replace(/\t/g, "\\t");
    return '"' + s + '"';
}

function _shagaIsTrackMuted(tr) {
    try {
        if (tr && typeof tr.isMuted === "function") return (tr.isMuted() === true);
    } catch (eM) {}
    return false;
}

function _shagaIsTrackLocked(tr) {
    try {
        if (tr && typeof tr.isLocked === "function") return (tr.isLocked() === true);
    } catch (eL) {}
    return false;
}

function _shagaClassifyClipKind(isNest, mediaPath) {
    if (isNest) return "NEST";
    var mp = String(mediaPath || "");
    if (!mp) return "GRAPHIC";
    var low = mp.toLowerCase();
    if (/\.(png|jpg|jpeg|webp|psd|ai|svg|bmp|gif|tif|tiff|eps|mogrt|prproj)$/.test(low)) {
        return "GRAPHIC";
    }
    return "VIDEO";
}

function shagaInspectSequenceForPortfolio() {
    try {
        if (!app || !app.project || !app.project.activeSequence) {
            return '{"ok":false,"error":"Timeline-ல் ஒரு Sequence-ஐ ஓப்பன் செய்து கிளிக் செய்யவும்."}';
        }
        var proj = app.project;
        var seq = proj.activeSequence;
        var activeId = String(seq.sequenceID || "");

        var w = Number(seq.frameSizeHorizontal) || 1920;
        var h = Number(seq.frameSizeVertical) || 1080;
        var fps = 30.0;
        try {
            if (seq.timebase && Number(seq.timebase) > 1000) {
                fps = 254016000000 / Number(seq.timebase);
            }
        } catch (eTb) {}

        // Build lookup for Nested Sequences
        var seqByNodeId = {};
        var seqByName = {};
        var numSeqs = proj.sequences ? proj.sequences.numSequences : 0;
        for (var s = 0; s < numSeqs; s++) {
            var sq = proj.sequences[s];
            if (!sq) continue;
            try {
                if (sq.projectItem && sq.projectItem.nodeId) {
                    seqByNodeId[String(sq.projectItem.nodeId)] = sq;
                }
            } catch (eN) {}
            if (sq.name && String(sq.sequenceID || "") !== activeId && !seqByName[sq.name]) {
                seqByName[sq.name] = sq;
            }
        }

        // Check In / Out Points
        var inSec = -1;
        var outSec = -1;
        var hasInOut = false;
        try {
            inSec = Number(seq.getInPoint());
            outSec = Number(seq.getOutPoint());
            if (!isNaN(inSec) && !isNaN(outSec) && inSec >= 0 && outSec > inSec + 0.1) {
                hasInOut = true;
            }
        } catch (eIo) {}

        var maxEndSec = 0;
        try {
            if (seq.end) {
                var endTicksNum = Number(seq.end);
                if (!isNaN(endTicksNum) && endTicksNum > 0) {
                    maxEndSec = endTicksNum / 254016000000;
                }
            }
        } catch (eEnd) {}

        var vTracksJson = [];
        var totalVClips = 0;
        var numV = seq.videoTracks ? seq.videoTracks.numTracks : 0;

        for (var vt = 0; vt < numV; vt++) {
            var vtr = seq.videoTracks[vt];
            if (!vtr) continue;
            var vMuted = _shagaIsTrackMuted(vtr);
            var vLocked = _shagaIsTrackLocked(vtr);
            var vcCount = (vtr.clips && vtr.clips.numItems) ? vtr.clips.numItems : 0;
            var vClipsArr = [];

            for (var vc = 0; vc < vcCount; vc++) {
                var cl = vtr.clips[vc];
                if (!cl) continue;
                var dis = false;
                try { dis = (cl.disabled === true); } catch (eD) {}
                var st = (cl.start && cl.start.seconds !== undefined) ? Number(cl.start.seconds) : 0;
                var en = (cl.end && cl.end.seconds !== undefined) ? Number(cl.end.seconds) : 0;
                if (en - st <= 0.01) continue;
                if (!vMuted && !dis && en > maxEndSec) maxEndSec = en;

                var rawName = String(cl.name || "Clip");
                var pItem = null;
                try { pItem = cl.projectItem; } catch (ePi) {}

                var nestedSeq = null;
                var mediaPath = "";
                var colorIdx = -1;

                if (pItem) {
                    try {
                        if (typeof pItem.getColorLabel === "function") {
                            colorIdx = Number(pItem.getColorLabel());
                        }
                    } catch (eCol) {}
                    try {
                        if (typeof pItem.getMediaPath === "function") {
                            mediaPath = String(pItem.getMediaPath() || "");
                        }
                    } catch (eMp) {}
                    try {
                        if (pItem.nodeId && seqByNodeId[String(pItem.nodeId)]) {
                            nestedSeq = seqByNodeId[String(pItem.nodeId)];
                        }
                    } catch (eNid) {}
                    var isSeqFlag = false;
                    try {
                        if (typeof pItem.isSequence === "function") isSeqFlag = (pItem.isSequence() === true);
                    } catch (eSf) {}
                    if (!nestedSeq && (isSeqFlag || !mediaPath)) {
                        var pn = String(pItem.name || "");
                        nestedSeq = seqByName[pn] || seqByName[rawName] || null;
                    }
                }

                var isNest = nestedSeq ? true : false;
                var kind = _shagaClassifyClipKind(isNest, mediaPath);
                var dispName = nestedSeq ? String(nestedSeq.name || rawName) : rawName;
                totalVClips++;

                vClipsArr.push(
                    '{"name":' + _shagaEsc(dispName) +
                    ',"startSec":' + st.toFixed(4) +
                    ',"endSec":' + en.toFixed(4) +
                    ',"disabled":' + (dis ? "true" : "false") +
                    ',"kind":' + _shagaEsc(kind) +
                    ',"colorIndex":' + (isNaN(colorIdx) ? -1 : colorIdx) + '}'
                );
            }

            vTracksJson.push(
                '{"index":' + vt +
                ',"name":' + _shagaEsc("V" + (vt + 1)) +
                ',"muted":' + (vMuted ? "true" : "false") +
                ',"locked":' + (vLocked ? "true" : "false") +
                ',"clips":[' + vClipsArr.join(",") + ']}'
            );
        }

        var aTracksJson = [];
        var totalAClips = 0;
        var numA = seq.audioTracks ? seq.audioTracks.numTracks : 0;

        for (var at = 0; at < numA; at++) {
            var atr = seq.audioTracks[at];
            if (!atr) continue;
            var aMuted = _shagaIsTrackMuted(atr);
            var aLocked = _shagaIsTrackLocked(atr);
            var acCount = (atr.clips && atr.clips.numItems) ? atr.clips.numItems : 0;
            var aClipsArr = [];

            for (var ac = 0; ac < acCount; ac++) {
                var acl = atr.clips[ac];
                if (!acl) continue;
                var adis = false;
                try { adis = (acl.disabled === true); } catch (eAd) {}
                var ast = (acl.start && acl.start.seconds !== undefined) ? Number(acl.start.seconds) : 0;
                var aen = (acl.end && acl.end.seconds !== undefined) ? Number(acl.end.seconds) : 0;
                if (aen - ast <= 0.01) continue;
                if (!aMuted && !adis && aen > maxEndSec) maxEndSec = aen;

                var aName = String(acl.name || "Audio");
                var aColor = -1;
                try {
                    if (acl.projectItem && typeof acl.projectItem.getColorLabel === "function") {
                        aColor = Number(acl.projectItem.getColorLabel());
                    }
                } catch (eAc) {}
                totalAClips++;

                aClipsArr.push(
                    '{"name":' + _shagaEsc(aName) +
                    ',"startSec":' + ast.toFixed(4) +
                    ',"endSec":' + aen.toFixed(4) +
                    ',"disabled":' + (adis ? "true" : "false") +
                    ',"colorIndex":' + (isNaN(aColor) ? -1 : aColor) + '}'
                );
            }

            aTracksJson.push(
                '{"index":' + at +
                ',"name":' + _shagaEsc("A" + (at + 1)) +
                ',"muted":' + (aMuted ? "true" : "false") +
                ',"locked":' + (aLocked ? "true" : "false") +
                ',"clips":[' + aClipsArr.join(",") + ']}'
            );
        }

        // Collect Sequence Markers
        var markersJson = [];
        try {
            if (seq.markers && seq.markers.numMarkers > 0) {
                var mk = seq.markers.getFirstMarker();
                while (mk) {
                    var mt = (mk.start && mk.start.seconds !== undefined) ? Number(mk.start.seconds) : 0;
                    var mc = 0;
                    try {
                        if (typeof mk.getColorByIndex === "function") mc = Number(mk.getColorByIndex()) || 0;
                    } catch (eMc) {}
                    markersJson.push(
                        '{"timeSec":' + mt.toFixed(4) +
                        ',"name":' + _shagaEsc(mk.name || "") +
                        ',"colorIndex":' + mc + '}'
                    );
                    mk = seq.markers.getNextMarker(mk);
                }
            }
        } catch (eMk) {}

        if (maxEndSec <= 0.05) {
            return '{"ok":false,"error":"Active Sequence காலியாக உள்ளது (வீடியோ/ஆடியோ கிளிப்கள் இல்லை)."}';
        }

        return '{' +
            '"ok":true,' +
            '"seqId":' + _shagaEsc(activeId) + ',' +
            '"seqName":' + _shagaEsc(seq.name || "Sequence") + ',' +
            '"width":' + Math.round(w) + ',' +
            '"height":' + Math.round(h) + ',' +
            '"fps":' + fps.toFixed(4) + ',' +
            '"durationSec":' + maxEndSec.toFixed(4) + ',' +
            '"hasInOut":' + (hasInOut ? "true" : "false") + ',' +
            '"inSec":' + (hasInOut ? inSec.toFixed(4) : "0") + ',' +
            '"outSec":' + (hasInOut ? outSec.toFixed(4) : maxEndSec.toFixed(4)) + ',' +
            '"totalVClips":' + totalVClips + ',' +
            '"totalAClips":' + totalAClips + ',' +
            '"videoTracks":[' + vTracksJson.join(",") + '],' +
            '"audioTracks":[' + aTracksJson.join(",") + '],' +
            '"markers":[' + markersJson.join(",") + ']' +
            '}';
    } catch (err) {
        return '{"ok":false,"error":' + _shagaEsc(err.toString()) + '}';
    }
}

function _shagaScoreTemplate(fname, parentName) {
    var low = String(fname || "").toLowerCase();
    var pLow = String(parentName || "").toLowerCase();
    if (low.indexOf(".epr") === -1) return -1;
    if (low.indexOf("audio only") !== -1 || low.indexOf("3gpp") !== -1 || low.indexOf("dnxhd") !== -1 ||
        low.indexOf("prores") !== -1 || low.indexOf("hevc") !== -1 || low.indexOf("h.265") !== -1 ||
        low.indexOf("mp3") !== -1 || low.indexOf("wav") !== -1) {
        return -1;
    }
    var bonus = (pLow.indexOf("4e49434b_48323634") !== -1 || pLow.indexOf("48323634") !== -1 || pLow.indexOf("h264") !== -1) ? 40 : 0;
    if (low.indexOf("match source") !== -1 && low.indexOf("adaptive high") !== -1) return 100 + bonus;
    if (low.indexOf("adaptive high bitrate") !== -1) return 98 + bonus;
    if (low.indexOf("match source") !== -1 && low.indexOf("high") !== -1) return 95 + bonus;
    if (low.indexOf("match source") !== -1) return 82 + bonus;
    return bonus > 0 ? (55 + bonus) : -1;
}

function shagaGetInternalExporterPath() {
    var roots = [];
    try {
        if (Folder.startup && Folder.startup.fsName) {
            roots.push(String(Folder.startup.fsName));
            if (Folder.startup.parent) roots.push(String(Folder.startup.parent.fsName));
        }
    } catch (e1) {}
    try {
        if (app && app.path) roots.push(String(app.path));
    } catch (e2) {}

    var drives = ["C:", "D:", "E:", "F:", "G:", "H:"];
    for (var d = 0; d < drives.length; d++) {
        var ad = new Folder(drives[d] + "/Program Files/Adobe");
        if (ad.exists) {
            var subs = ad.getFiles();
            for (var s = 0; s < subs.length; s++) {
                if (subs[s] instanceof Folder && decodeURI(subs[s].name).indexOf("Premiere") !== -1) {
                    roots.push(String(subs[s].fsName));
                }
            }
        }
    }

    for (var r = 0; r < roots.length; r++) {
        var cleanRoot = String(roots[r] || "").replace(/[\\\/]+$/, "");
        if (!cleanRoot) continue;
        var sys = new Folder(cleanRoot + "/MediaIO/systempresets");
        if (!sys.exists) sys = new Folder(cleanRoot + "/Contents/MediaIO/systempresets");
        if (!sys.exists) continue;
        var subDirs = sys.getFiles();
        if (!subDirs) continue;
        var best = null;
        var bestSc = -1;
        for (var i = 0; i < subDirs.length; i++) {
            if (!(subDirs[i] instanceof Folder)) continue;
            var pName = decodeURI(subDirs[i].name || "");
            var files = subDirs[i].getFiles("*.epr");
            if (!files) continue;
            for (var j = 0; j < files.length; j++) {
                if (!(files[j] instanceof File)) continue;
                var sc = _shagaScoreTemplate(decodeURI(files[j].name || ""), pName);
                if (sc > bestSc) { bestSc = sc; best = files[j]; }
            }
        }
        if (best && best.exists) return '{"ok":true,"path":' + _shagaEsc(best.fsName) + '}';
    }
    return '{"ok":false,"path":""}';
}

function shagaExportSequenceOut(useInOutRange, outFullPath, primaryPresetPath, fallbackPresetPath) {
    try {
        if (!app || !app.project || !app.project.activeSequence) {
            return '{"ok":false,"error":"No active sequence"}';
        }
        var seq = app.project.activeSequence;
        var preFile = new File(primaryPresetPath);
        if (!preFile.exists && fallbackPresetPath) preFile = new File(fallbackPresetPath);
        if (!preFile.exists) return '{"ok":false,"error":"Internal Premiere H.264 exporter template not found"}';

        var workArea = useInOutRange ? 1 : 0; // 1 = ENCODE_IN_TO_OUT, 0 = ENCODE_ENTIRE
        try {
            if (app.encoder) {
                if (useInOutRange && app.encoder.ENCODE_IN_TO_OUT !== undefined) {
                    workArea = app.encoder.ENCODE_IN_TO_OUT;
                } else if (!useInOutRange && app.encoder.ENCODE_ENTIRE !== undefined) {
                    workArea = app.encoder.ENCODE_ENTIRE;
                }
            }
        } catch (eWa) {}

        var outFile = new File(outFullPath);
        if (outFile.exists) { try { outFile.remove(); } catch (eR) {} }

        var res = seq.exportAsMediaDirect(outFullPath, preFile.fsName, workArea);
        var verifyOut = new File(outFullPath);
        if (verifyOut.exists || res === "No Error" || res === 0 || res === true || res === "") {
            return '{"ok":true}';
        }

        if (fallbackPresetPath && fallbackPresetPath !== preFile.fsName) {
            var fbFile = new File(fallbackPresetPath);
            if (fbFile.exists) {
                var outFile2 = new File(outFullPath);
                if (outFile2.exists) { try { outFile2.remove(); } catch (eR2) {} }
                var res2 = seq.exportAsMediaDirect(outFullPath, fbFile.fsName, workArea);
                var verifyOut2 = new File(outFullPath);
                if (verifyOut2.exists || res2 === "No Error" || res2 === 0 || res2 === true || res2 === "") {
                    return '{"ok":true}';
                }
            }
        }
        return '{"ok":false,"error":' + _shagaEsc(String(res)) + '}';
    } catch (err) {
        return '{"ok":false,"error":' + _shagaEsc(err.toString()) + '}';
    }
}

function shagaControlLivePlayback(action, startSec) {
    try {
        if (!app || !app.project || !app.project.activeSequence) {
            return '{"ok":false}';
        }
        var seq = app.project.activeSequence;
        var ticks = String(Math.round((Number(startSec) || 0) * 254016000000));
        if (action === "start") {
            try { seq.setPlayerPosition(ticks); } catch (e1) {}
            try {
                app.enableQE();
                var qSeq = qe.project.getActiveSequence();
                if (qSeq && qSeq.player) qSeq.player.play(1);
            } catch (e2) {}
        } else if (action === "stop") {
            try {
                app.enableQE();
                var qSeq2 = qe.project.getActiveSequence();
                if (qSeq2 && qSeq2.player) qSeq2.player.stop();
            } catch (e3) {}
        }
        return '{"ok":true}';
    } catch (err) {
        return '{"ok":false}';
    }
}
