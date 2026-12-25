/**
 * Zero-dependency MPEG Audio (MP3) frame scanner for exact millisecond duration.
 * Supports MPEG 1 / 2 / 2.5, Layer I / II / III, CBR & VBR, and skips ID3v2 tags.
 */

const BITRATES_V1_L3 = [
  0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
];
const BITRATES_V2_L3 = [
  0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
];
const BITRATES_V1_L2 = [
  0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0,
];
const BITRATES_V1_L1 = [
  0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0,
];
const BITRATES_V2_L1 = [
  0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0,
];

const SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG 1
  2: [22050, 24000, 16000], // MPEG 2
  0: [11025, 12000, 8000], // MPEG 2.5
};

function getBitrateKbps(versionId: number, layerId: number, bitrateIdx: number): number {
  if (bitrateIdx <= 0 || bitrateIdx >= 15) return 0;
  const isV1 = versionId === 3;
  if (layerId === 1) return isV1 ? BITRATES_V1_L3[bitrateIdx] : BITRATES_V2_L3[bitrateIdx];
  if (layerId === 2) return isV1 ? BITRATES_V1_L2[bitrateIdx] : BITRATES_V2_L3[bitrateIdx];
  if (layerId === 3) return isV1 ? BITRATES_V1_L1[bitrateIdx] : BITRATES_V2_L1[bitrateIdx];
  return 0;
}

function getSamplesPerFrame(versionId: number, layerId: number): number {
  if (layerId === 3) return 384; // Layer I
  if (layerId === 2) return 1152; // Layer II
  // Layer III: 1152 for MPEG1, 576 for MPEG2/2.5
  return versionId === 3 ? 1152 : 576;
}

export function parseMp3DurationMs(buf: Buffer): number | null {
  if (!buf || buf.length < 4) return null;

  let offset = 0;

  // Skip leading ID3v2 tag if present
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const flags = buf[5];
    const tagSize =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    offset = 10 + tagSize + (flags & 0x10 ? 10 : 0);
  }

  let totalSec = 0;
  let frames = 0;

  while (offset + 4 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];

    // Check 11-bit frame sync: 11111111 111xxxxx
    if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }

    const versionId = (b1 >> 3) & 0x03; // 0=2.5, 1=reserved, 2=2, 3=1
    const layerId = (b1 >> 1) & 0x03; // 0=reserved, 1=L3, 2=L2, 3=L1
    const b2 = buf[offset + 2];
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const sampleRateIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;

    if (versionId === 1 || layerId === 0 || sampleRateIdx === 3) {
      offset += 1;
      continue;
    }

    const bitrateKbps = getBitrateKbps(versionId, layerId, bitrateIdx);
    const sampleRate = SAMPLE_RATES[versionId]?.[sampleRateIdx] ?? 0;
    if (!bitrateKbps || !sampleRate) {
      offset += 1;
      continue;
    }

    const samples = getSamplesPerFrame(versionId, layerId);
    const frameSize =
      layerId === 3
        ? (Math.floor((12 * bitrateKbps * 1000) / sampleRate) + padding) * 4
        : Math.floor(((samples / 8) * bitrateKbps * 1000) / sampleRate) + padding;

    if (frameSize < 4 || offset + frameSize > buf.length) {
      // Allow trailing truncated frame at very end only if we already parsed valid frames
      if (frames > 0) break;
      offset += 1;
      continue;
    }

    // Sanity check on first frame: confirm next frame sync exists if buffer continues
    if (frames === 0 && offset + frameSize + 2 <= buf.length) {
      const nb0 = buf[offset + frameSize];
      const nb1 = buf[offset + frameSize + 1];
      if (nb0 !== 0xff || (nb1 & 0xe0) !== 0xe0) {
        offset += 1;
        continue;
      }
    }

    totalSec += samples / sampleRate;
    frames += 1;
    offset += frameSize;
  }

  if (frames === 0 || totalSec <= 0) return null;
  return Math.round(totalSec * 1000);
}
