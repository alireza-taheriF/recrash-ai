import {
  ContainerFormat,
  IndexedFrame,
  MediaValidationError,
  VideoTrackInfo,
} from "./types";

function readAscii(view: DataView, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function readUint64(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 4294967296 + lo;
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, "0").toUpperCase();
}

export function detectContainerFormat(bytes: Uint8Array): ContainerFormat {
  if (bytes.byteLength < 8) return "unknown";
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return "webm";
  }
  // MP4 / ISOBMFF top-level box types
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fourcc = readAscii(view, 4, 4);
  if (
    fourcc === "ftyp" ||
    fourcc === "moov" ||
    fourcc === "mdat" ||
    fourcc === "free" ||
    fourcc === "wide"
  ) {
    return "mp4";
  }
  return "unknown";
}

interface Mp4Box {
  type: string;
  start: number;
  dataStart: number;
  end: number;
}

function iterateMp4Boxes(
  view: DataView,
  start: number,
  end: number,
): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = view.getUint32(pos, false);
    const type = readAscii(view, pos + 4, 4);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) {
        throw new MediaValidationError(
          "MALFORMED_CONTAINER",
          `Truncated extended MP4 box "${type}" at byte ${pos}.`,
        );
      }
      size = readUint64(view, pos + 8);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) {
      throw new MediaValidationError(
        "MALFORMED_CONTAINER",
        `Invalid MP4 box "${type}" size ${size} at byte ${pos}.`,
      );
    }
    if (boxes.length >= 120_000) {
      throw new MediaValidationError("SIZE_LIMIT_EXCEEDED", "Too many MP4 boxes.");
    }
    boxes.push({
      type,
      start: pos,
      dataStart: pos + headerSize,
      end: pos + size,
    });
    pos += size;
  }
  return boxes;
}

function findBox(
  view: DataView,
  start: number,
  end: number,
  type: string,
): Mp4Box | null {
  for (const box of iterateMp4Boxes(view, start, end)) {
    if (box.type === type) return box;
  }
  return null;
}

function computeFrameRateStats(frames: IndexedFrame[]): {
  isVariableFrameRate: boolean;
  nominalFps: number | null;
  minFrameDeltaSec: number | null;
  maxFrameDeltaSec: number | null;
} {
  if (frames.length < 2) {
    const d = frames[0]?.durationSec ?? 0;
    return {
      isVariableFrameRate: false,
      nominalFps: d > 0 ? 1 / d : null,
      minFrameDeltaSec: d > 0 ? d : null,
      maxFrameDeltaSec: d > 0 ? d : null,
    };
  }
  const deltas: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].presentationTimeSec - frames[i - 1].presentationTimeSec;
    if (dt > 1e-6) deltas.push(dt);
  }
  if (!deltas.length) {
    return {
      isVariableFrameRate: false,
      nominalFps: null,
      minFrameDeltaSec: null,
      maxFrameDeltaSec: null,
    };
  }
  let minDelta = Infinity;
  let maxDelta = -Infinity;
  let sum = 0;
  for (const dt of deltas) {
    if (dt < minDelta) minDelta = dt;
    if (dt > maxDelta) maxDelta = dt;
    sum += dt;
  }
  const meanDelta = sum / deltas.length;
  const spread = maxDelta - minDelta;
  const isVariableFrameRate = spread > 0.002 && spread / meanDelta > 0.05;
  return {
    isVariableFrameRate,
    nominalFps: meanDelta > 0 ? 1 / meanDelta : null,
    minFrameDeltaSec: minDelta,
    maxFrameDeltaSec: maxDelta,
  };
}

function parseMp4(bytes: Uint8Array): VideoTrackInfo {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const topBoxes = iterateMp4Boxes(view, 0, bytes.byteLength);
  const moov = topBoxes.find((b) => b.type === "moov");
  if (!moov) {
    throw new MediaValidationError(
      "MALFORMED_CONTAINER",
      "MP4 container is missing a moov atom.",
    );
  }

  const traks = iterateMp4Boxes(view, moov.dataStart, moov.end).filter(
    (b) => b.type === "trak",
  );

  for (const trak of traks) {
    const mdia = findBox(view, trak.dataStart, trak.end, "mdia");
    if (!mdia) continue;
    const hdlr = findBox(view, mdia.dataStart, mdia.end, "hdlr");
    if (!hdlr || hdlr.dataStart + 12 > hdlr.end) continue;
    const handlerType = readAscii(view, hdlr.dataStart + 8, 4);
    if (handlerType !== "vide") continue;

    const mdhd = findBox(view, mdia.dataStart, mdia.end, "mdhd");
    if (!mdhd || mdhd.dataStart + 20 > mdhd.end) {
      throw new MediaValidationError(
        "MALFORMED_CONTAINER",
        "MP4 video track is missing a valid mdhd box.",
      );
    }
    const mdhdVersion = view.getUint8(mdhd.dataStart);
    let timescale = 0;
    let mdhdDuration = 0;
    if (mdhdVersion === 1) {
      if (mdhd.dataStart + 32 > mdhd.end) {
        throw new MediaValidationError(
          "MALFORMED_CONTAINER",
          "Truncated version-1 mdhd box.",
        );
      }
      timescale = view.getUint32(mdhd.dataStart + 20, false);
      mdhdDuration = readUint64(view, mdhd.dataStart + 24);
    } else {
      timescale = view.getUint32(mdhd.dataStart + 12, false);
      mdhdDuration = view.getUint32(mdhd.dataStart + 16, false);
    }
    if (timescale <= 0) {
      throw new MediaValidationError(
        "MALFORMED_CONTAINER",
        "MP4 mdhd timescale must be positive.",
      );
    }

    const minf = findBox(view, mdia.dataStart, mdia.end, "minf");
    if (!minf) continue;
    const stbl = findBox(view, minf.dataStart, minf.end, "stbl");
    if (!stbl) continue;

    // 1. Parse stsd for dimensions and codec config
    let widthPx = 0;
    let heightPx = 0;
    let codec: string | null = null;
    let codecDescription: Uint8Array | null = null;
    const stsd = findBox(view, stbl.dataStart, stbl.end, "stsd");
    if (stsd && stsd.dataStart + 16 <= stsd.end) {
      const entries = iterateMp4Boxes(view, stsd.dataStart + 8, stsd.end);
      const entry = entries[0];
      if (entry && entry.dataStart + 78 <= entry.end) {
        widthPx = view.getUint16(entry.dataStart + 24, false);
        heightPx = view.getUint16(entry.dataStart + 26, false);
        codec = entry.type;
        // Sub-boxes inside visual sample entry start at dataStart + 78
        if (entry.dataStart + 86 <= entry.end) {
          const subBoxes = iterateMp4Boxes(
            view,
            entry.dataStart + 78,
            entry.end,
          );
          const avcC = subBoxes.find((b) => b.type === "avcC");
          if (avcC && avcC.dataStart + 4 <= avcC.end) {
            codecDescription = bytes.slice(avcC.dataStart, avcC.end);
            const profile = codecDescription[1];
            const compat = codecDescription[2];
            const level = codecDescription[3];
            codec = `${entry.type}.${hex2(profile)}${hex2(compat)}${hex2(level)}`;
          } else {
            const hvcC = subBoxes.find((b) => b.type === "hvcC");
            const vpcC = subBoxes.find((b) => b.type === "vpcC");
            const av1C = subBoxes.find((b) => b.type === "av1C");
            const cfg = hvcC ?? vpcC ?? av1C;
            if (cfg) {
              codecDescription = bytes.slice(cfg.dataStart, cfg.end);
            }
          }
        }
      }
    }

    // 2. Parse stts (decoding time-to-sample)
    const stts = findBox(view, stbl.dataStart, stbl.end, "stts");
    if (!stts || stts.dataStart + 8 > stts.end) {
      throw new MediaValidationError(
        "MALFORMED_CONTAINER",
        "MP4 video track is missing stts timing table.",
      );
    }
    const sttsCount = view.getUint32(stts.dataStart + 4, false);
    const dtsTicks: number[] = [];
    const durTicks: number[] = [];
    let currentDts = 0;
    let pos = stts.dataStart + 8;
    for (let i = 0; i < sttsCount; i++) {
      if (pos + 8 > stts.end) {
        throw new MediaValidationError(
          "MALFORMED_CONTAINER",
          "Truncated stts box in MP4 video track.",
        );
      }
      const sampleCount = view.getUint32(pos, false);
      if (sampleCount + dtsTicks.length > 120_000) {
        throw new MediaValidationError("SIZE_LIMIT_EXCEEDED", "MP4 index exceeds 120,000 frames.");
      }
      const sampleDelta = view.getUint32(pos + 4, false);
      pos += 8;
      for (let j = 0; j < sampleCount; j++) {
        dtsTicks.push(currentDts);
        durTicks.push(sampleDelta);
        currentDts += sampleDelta;
      }
    }
    const totalSamples = dtsTicks.length;
    if (totalSamples === 0) {
      throw new MediaValidationError(
        "NO_VIDEO_TRACK",
        "MP4 video track contains zero frames.",
      );
    }

    // 3. Parse optional ctts (composition time offset)
    const ctoTicks = new Int32Array(totalSamples);
    const ctts = findBox(view, stbl.dataStart, stbl.end, "ctts");
    if (ctts && ctts.dataStart + 8 <= ctts.end) {
      const cttsVersion = view.getUint8(ctts.dataStart);
      const entryCount = view.getUint32(ctts.dataStart + 4, false);
      let cpos = ctts.dataStart + 8;
      let idx = 0;
      for (let i = 0; i < entryCount && idx < totalSamples; i++) {
        if (cpos + 8 > ctts.end) break;
        const count = view.getUint32(cpos, false);
        const offset =
          cttsVersion === 0
            ? view.getUint32(cpos + 4, false)
            : view.getInt32(cpos + 4, false);
        cpos += 8;
        for (let j = 0; j < count && idx < totalSamples; j++) {
          ctoTicks[idx++] = offset;
        }
      }
    }

    // 4. Parse stsz (sample sizes)
    const sampleSizes = new Uint32Array(totalSamples);
    const stsz = findBox(view, stbl.dataStart, stbl.end, "stsz");
    if (stsz && stsz.dataStart + 12 <= stsz.end) {
      const uniformSize = view.getUint32(stsz.dataStart + 4, false);
      const count = view.getUint32(stsz.dataStart + 8, false);
      if (uniformSize > 0) {
        sampleSizes.fill(uniformSize);
      } else {
        const limit = Math.min(totalSamples, count);
        for (let i = 0; i < limit; i++) {
          const p = stsz.dataStart + 12 + i * 4;
          if (p + 4 > stsz.end) break;
          sampleSizes[i] = view.getUint32(p, false);
        }
      }
    }

    // 5. Parse stco / co64 (chunk offsets) and stsc (sample-to-chunk)
    const chunkOffsets: number[] = [];
    const stco = findBox(view, stbl.dataStart, stbl.end, "stco");
    const co64 = findBox(view, stbl.dataStart, stbl.end, "co64");
    if (stco && stco.dataStart + 8 <= stco.end) {
      const count = view.getUint32(stco.dataStart + 4, false);
      for (let i = 0; i < count; i++) {
        const p = stco.dataStart + 8 + i * 4;
        if (p + 4 > stco.end) break;
        chunkOffsets.push(view.getUint32(p, false));
      }
    } else if (co64 && co64.dataStart + 8 <= co64.end) {
      const count = view.getUint32(co64.dataStart + 4, false);
      for (let i = 0; i < count; i++) {
        const p = co64.dataStart + 8 + i * 8;
        if (p + 8 > co64.end) break;
        chunkOffsets.push(readUint64(view, p));
      }
    }

    const sampleOffsets = new Float64Array(totalSamples);
    const stsc = findBox(view, stbl.dataStart, stbl.end, "stsc");
    if (stsc && stsc.dataStart + 8 <= stsc.end && chunkOffsets.length > 0) {
      const entryCount = view.getUint32(stsc.dataStart + 4, false);
      const entries: { firstChunk: number; samplesPerChunk: number }[] = [];
      for (let i = 0; i < entryCount; i++) {
        const p = stsc.dataStart + 8 + i * 12;
        if (p + 12 > stsc.end) break;
        entries.push({
          firstChunk: view.getUint32(p, false),
          samplesPerChunk: view.getUint32(p + 4, false),
        });
      }
      let sampleIdx = 0;
      for (let e = 0; e < entries.length && sampleIdx < totalSamples; e++) {
        const startChunk = entries[e].firstChunk - 1;
        const endChunk =
          e + 1 < entries.length
            ? entries[e + 1].firstChunk - 1
            : chunkOffsets.length;
        for (
          let c = startChunk;
          c < endChunk && c < chunkOffsets.length && sampleIdx < totalSamples;
          c++
        ) {
          let offset = chunkOffsets[c];
          for (
            let s = 0;
            s < entries[e].samplesPerChunk && sampleIdx < totalSamples;
            s++
          ) {
            sampleOffsets[sampleIdx] = offset;
            offset += sampleSizes[sampleIdx];
            sampleIdx++;
          }
        }
      }
    }

    // 6. Parse optional stss (sync samples / keyframes)
    const stss = findBox(view, stbl.dataStart, stbl.end, "stss");
    let syncSet: Set<number> | null = null;
    if (stss && stss.dataStart + 8 <= stss.end) {
      syncSet = new Set<number>();
      const count = view.getUint32(stss.dataStart + 4, false);
      for (let i = 0; i < count; i++) {
        const p = stss.dataStart + 8 + i * 4;
        if (p + 4 > stss.end) break;
        syncSet.add(view.getUint32(p, false) - 1); // 1-based -> 0-based
      }
    }

    // Normalize PTS origin if ctts shifts the first frame above 0
    let minPtsTick = Infinity;
    for (let i = 0; i < totalSamples; i++) {
      const pt = dtsTicks[i] + ctoTicks[i];
      if (pt < minPtsTick) minPtsTick = pt;
    }
    const ptsBaseTick = minPtsTick < 0 || minPtsTick > 0 ? minPtsTick : 0;

    const frames: IndexedFrame[] = [];
    for (let i = 0; i < totalSamples; i++) {
      const ptsSec = (dtsTicks[i] + ctoTicks[i] - ptsBaseTick) / timescale;
      const dtsSec = dtsTicks[i] / timescale;
      const durationSec = durTicks[i] / timescale;
      frames.push({
        index: i,
        presentationTimeSec: Math.max(0, ptsSec),
        decodeTimeSec: Math.max(0, dtsSec),
        durationSec,
        isKeyFrame: syncSet ? syncSet.has(i) : true,
        byteOffset: sampleOffsets[i],
        byteSize: sampleSizes[i],
      });
    }

    frames.sort((a, b) => a.presentationTimeSec - b.presentationTimeSec);
    for (let i = 0; i < frames.length; i++) {
      frames[i].index = i;
    }

    const last = frames[frames.length - 1];
    const computedDuration = last.presentationTimeSec + last.durationSec;
    const durationSec =
      mdhdDuration > 0
        ? Math.max(last.presentationTimeSec, mdhdDuration / timescale)
        : computedDuration;

    const stats = computeFrameRateStats(frames);
    return {
      container: "mp4",
      codec,
      codecDescription,
      widthPx,
      heightPx,
      durationSec,
      frameCount: frames.length,
      ...stats,
      timingSource: "webcodecs",
      isApproximate: false,
      frames,
    };
  }

  throw new MediaValidationError(
    "NO_VIDEO_TRACK",
    "MP4 container does not contain a video track.",
  );
}

// --- WebM / EBML parser ---

function readEbmlVint(
  bytes: Uint8Array,
  offset: number,
  end: number,
  keepMarker: boolean,
): { value: number; length: number; isUnknown: boolean } {
  if (offset >= end) {
    throw new MediaValidationError(
      "MALFORMED_CONTAINER",
      `Unexpected EOF reading EBML VINT at byte ${offset}.`,
    );
  }
  const first = bytes[offset];
  if (first === 0) {
    throw new MediaValidationError(
      "MALFORMED_CONTAINER",
      `Invalid EBML VINT leading zero at byte ${offset}.`,
    );
  }
  let mask = 0x80;
  let length = 1;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > end) {
    throw new MediaValidationError(
      "MALFORMED_CONTAINER",
      `Truncated EBML VINT at byte ${offset}.`,
    );
  }
  let value = keepMarker ? first : first & ~mask;
  let allOnes = (first & ~mask) === mask - 1;
  for (let i = 1; i < length; i++) {
    const b = bytes[offset + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length, isUnknown: !keepMarker && allOnes };
}

function readEbmlUint(bytes: Uint8Array, start: number, end: number): number {
  let v = 0;
  for (let i = start; i < end; i++) {
    v = v * 256 + bytes[i];
  }
  return v;
}

function readEbmlFloat(bytes: Uint8Array, start: number, end: number): number {
  const len = end - start;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, len);
  if (len === 4) return view.getFloat32(0, false);
  if (len === 8) return view.getFloat64(0, false);
  return 0;
}

function readEbmlString(bytes: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end; i++) {
    if (bytes[i] === 0) break;
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

interface EbmlElement {
  id: number;
  dataStart: number;
  end: number;
}

const WEBM_MASTER_IDS = new Set<number>([
  0x1a45dfa3, // EBML
  0x18538067, // Segment
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0xae, // TrackEntry
  0xe0, // Video
  0x1f43b675, // Cluster
  0xa0, // BlockGroup
]);

function iterateEbml(
  bytes: Uint8Array,
  start: number,
  end: number,
  stopAtCluster = false,
): EbmlElement[] {
  const elements: EbmlElement[] = [];
  let pos = start;
  while (pos < end) {
    const idInfo = readEbmlVint(bytes, pos, end, true);
    if (stopAtCluster && elements.length > 0 && idInfo.value === 0x1f43b675) {
      break;
    }
    const sizeInfo = readEbmlVint(bytes, pos + idInfo.length, end, false);
    const dataStart = pos + idInfo.length + sizeInfo.length;
    let elemEnd: number;
    if (sizeInfo.isUnknown) {
      if (idInfo.value === 0x18538067) {
        elemEnd = end;
      } else if (idInfo.value === 0x1f43b675) {
        // Scan until next Cluster or end
        elemEnd = end;
      } else {
        elemEnd = end;
      }
    } else {
      elemEnd = dataStart + sizeInfo.value;
      if (elemEnd > end) {
        throw new MediaValidationError(
          "MALFORMED_CONTAINER",
          `Truncated EBML element 0x${idInfo.value.toString(16)} at byte ${pos}.`,
        );
      }
    }
    if (elements.length >= 120_000) throw new MediaValidationError("SIZE_LIMIT_EXCEEDED", "Too many EBML elements.");
    elements.push({ id: idInfo.value, dataStart, end: elemEnd });
    pos = elemEnd;
  }
  return elements;
}

function mapWebmCodecId(codecId: string): string {
  switch (codecId) {
    case "V_VP8":
      return "vp8";
    case "V_VP9":
      return "vp09.00.10.08";
    case "V_AV1":
      return "av01.0.04M.08";
    default:
      return codecId;
  }
}

function parseWebm(bytes: Uint8Array): VideoTrackInfo {
  const top = iterateEbml(bytes, 0, bytes.byteLength);
  const ebml = top.find((e) => e.id === 0x1a45dfa3);
  const segment = top.find((e) => e.id === 0x18538067);
  if (!ebml || !segment) {
    throw new MediaValidationError(
      "MALFORMED_CONTAINER",
      "WebM container is missing EBML header or Segment.",
    );
  }

  let timestampScaleNs = 1_000_000; // Default 1 ms
  let infoDurationTicks = 0;
  let videoTrackNumber: number | null = null;
  let widthPx = 0;
  let heightPx = 0;
  let codec: string | null = null;
  let codecDescription: Uint8Array | null = null;
  let defaultDurationNs = 0;
  const rawFrames: {
    ptsSec: number;
    isKeyFrame: boolean;
    byteOffset: number;
    byteSize: number;
  }[] = [];

  const segChildren = iterateEbml(bytes, segment.dataStart, segment.end);
  for (const child of segChildren) {
    if (child.id === 0x1549a966) {
      // Info
      for (const item of iterateEbml(bytes, child.dataStart, child.end)) {
        if (item.id === 0x2ad7b1) {
          timestampScaleNs = readEbmlUint(bytes, item.dataStart, item.end);
        } else if (item.id === 0x4489) {
          infoDurationTicks = readEbmlFloat(bytes, item.dataStart, item.end);
        }
      }
    } else if (child.id === 0x1654ae6b) {
      // Tracks
      for (const entry of iterateEbml(bytes, child.dataStart, child.end)) {
        if (entry.id !== 0xae) continue;
        let trackNum = 0;
        let trackType = 0;
        let codecId = "";
        let codecPriv: Uint8Array | null = null;
        let w = 0;
        let h = 0;
        let defDur = 0;
        for (const f of iterateEbml(bytes, entry.dataStart, entry.end)) {
          if (f.id === 0xd7) trackNum = readEbmlUint(bytes, f.dataStart, f.end);
          else if (f.id === 0x83)
            trackType = readEbmlUint(bytes, f.dataStart, f.end);
          else if (f.id === 0x86)
            codecId = readEbmlString(bytes, f.dataStart, f.end);
          else if (f.id === 0x63a2)
            codecPriv = bytes.slice(f.dataStart, f.end);
          else if (f.id === 0x23e383)
            defDur = readEbmlUint(bytes, f.dataStart, f.end);
          else if (f.id === 0xe0) {
            for (const vf of iterateEbml(bytes, f.dataStart, f.end)) {
              if (vf.id === 0xb0)
                w = readEbmlUint(bytes, vf.dataStart, vf.end);
              else if (vf.id === 0xba)
                h = readEbmlUint(bytes, vf.dataStart, vf.end);
            }
          }
        }
        if (trackType === 1 && videoTrackNumber === null) {
          videoTrackNumber = trackNum;
          widthPx = w;
          heightPx = h;
          codec = codecId ? mapWebmCodecId(codecId) : null;
          codecDescription = codecPriv;
          defaultDurationNs = defDur;
        }
      }
    } else if (child.id === 0x1f43b675) {
      // Cluster
      let clusterTimestamp = 0;
      for (const item of iterateEbml(bytes, child.dataStart, child.end)) {
        if (item.id === 0xe7) {
          clusterTimestamp = readEbmlUint(bytes, item.dataStart, item.end);
        } else if (item.id === 0xa3 || item.id === 0xa0) {
          // SimpleBlock (0xA3) or BlockGroup (0xA0) -> Block (0xA1)
          let blockStart = item.dataStart;
          let blockEnd = item.end;
          let isSimple = item.id === 0xa3;
          let hasReferenceBlock = false;
          if (!isSimple) {
            let foundBlock = false;
            for (const bg of iterateEbml(bytes, item.dataStart, item.end)) {
              if (bg.id === 0xa1) {
                blockStart = bg.dataStart;
                blockEnd = bg.end;
                foundBlock = true;
              } else if (bg.id === 0xfb) {
                hasReferenceBlock = true;
              }
            }
            if (!foundBlock) continue;
          }
          if (blockStart + 4 > blockEnd) continue;
          const trackVint = readEbmlVint(bytes, blockStart, blockEnd, false);
          if (videoTrackNumber !== null && trackVint.value !== videoTrackNumber)
            continue;
          const headerPos = blockStart + trackVint.length;
          if (headerPos + 3 > blockEnd) continue;
          const view = new DataView(
            bytes.buffer,
            bytes.byteOffset + headerPos,
            3,
          );
          const relTime = view.getInt16(0, false);
          const flags = view.getUint8(2);
          const isKeyFrame = isSimple
            ? (flags & 0x80) !== 0
            : !hasReferenceBlock;
          const payloadOffset = headerPos + 3;
          const ptsSec =
            ((clusterTimestamp + relTime) * timestampScaleNs) / 1e9;
          if (rawFrames.length >= 120_000) {
            throw new MediaValidationError("SIZE_LIMIT_EXCEEDED", "WebM index exceeds 120,000 frames.");
          }
          rawFrames.push({
            ptsSec: Math.max(0, ptsSec),
            isKeyFrame,
            byteOffset: payloadOffset,
            byteSize: blockEnd - payloadOffset,
          });
        }
      }
    }
  }

  if (videoTrackNumber === null || rawFrames.length === 0) {
    throw new MediaValidationError(
      "NO_VIDEO_TRACK",
      "WebM container does not contain any video frames.",
    );
  }

  rawFrames.sort((a, b) => a.ptsSec - b.ptsSec);
  const infoDurationSec =
    infoDurationTicks > 0 ? (infoDurationTicks * timestampScaleNs) / 1e9 : 0;
  const fallbackFrameDur =
    defaultDurationNs > 0
      ? defaultDurationNs / 1e9
      : rawFrames.length > 1
        ? (rawFrames[rawFrames.length - 1].ptsSec - rawFrames[0].ptsSec) /
          (rawFrames.length - 1)
        : 0;

  const frames: IndexedFrame[] = rawFrames.map((f, i) => {
    const next = rawFrames[i + 1];
    const dur = next
      ? Math.max(0, next.ptsSec - f.ptsSec)
      : infoDurationSec > f.ptsSec
        ? infoDurationSec - f.ptsSec
        : fallbackFrameDur;
    return {
      index: i,
      presentationTimeSec: f.ptsSec,
      decodeTimeSec: f.ptsSec,
      durationSec: dur,
      isKeyFrame: f.isKeyFrame,
      byteOffset: f.byteOffset,
      byteSize: f.byteSize,
    };
  });

  const last = frames[frames.length - 1];
  const durationSec = Math.max(
    infoDurationSec,
    last.presentationTimeSec + last.durationSec,
  );
  const stats = computeFrameRateStats(frames);

  return {
    container: "webm",
    codec,
    codecDescription,
    widthPx,
    heightPx,
    durationSec,
    frameCount: frames.length,
    ...stats,
    timingSource: "webcodecs",
    isApproximate: false,
    frames,
  };
}

/**
 * Parses an MP4 (ISOBMFF) or WebM (Matroska/EBML) binary buffer and extracts
 * an exact presentation-timestamp index for the primary video track.
 * Throws MediaValidationError on empty, unsupported, or malformed inputs.
 */
export function parseVideoContainer(
  input: ArrayBuffer | Uint8Array,
): VideoTrackInfo {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new MediaValidationError(
      "EMPTY_INPUT",
      "Video input buffer is empty.",
    );
  }
  const format = detectContainerFormat(bytes);
  if (format === "mp4") return parseMp4(bytes);
  if (format === "webm") return parseWebm(bytes);
  throw new MediaValidationError(
    "UNSUPPORTED_CONTAINER",
    "Unsupported or malformed video container. Provide an MP4 or WebM file.",
  );
}

// Re-export constant for tests if needed
export { WEBM_MASTER_IDS };
