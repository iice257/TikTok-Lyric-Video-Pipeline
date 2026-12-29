// Pure client-side lightweight ID3v2 tag & embedded cover-art parser.
// Reads only the header slice of local Files/Blobs in browser memory.

function decodeText(bytes, encoding) {
  try {
    if (encoding === 0) return new TextDecoder('iso-8859-1').decode(bytes);
    if (encoding === 1) return new TextDecoder('utf-16').decode(bytes);
    if (encoding === 2) return new TextDecoder('utf-16be').decode(bytes);
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function cleanText(s) {
  return String(s || '').replace(/\0+$/g, '').trim();
}

export async function readAudioMetadata(fileOrBlob) {
  const result = { title: '', artist: '', album: '', bpm: '', key: '', artBlob: null };
  if (!fileOrBlob || typeof fileOrBlob.slice !== 'function') return result;

  try {
    const headBuf = await fileOrBlob.slice(0, 10).arrayBuffer();
    const head = new Uint8Array(headBuf);
    if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) {
      return result; // Not ID3v2
    }

    const version = head[3];
    const tagSize =
      ((head[6] & 0x7f) << 21) |
      ((head[7] & 0x7f) << 14) |
      ((head[8] & 0x7f) << 7) |
      (head[9] & 0x7f);

    const readLen = Math.min(tagSize + 10, 512 * 1024); // Cap at 512KB for speed
    const buf = await fileOrBlob.slice(0, readLen).arrayBuffer();
    const data = new Uint8Array(buf);
    let pos = 10;

    // Extended header skip (ID3v2.3 / v2.4)
    if (head[5] & 0x40) {
      if (pos + 4 <= data.length) {
        const extSize =
          version === 4
            ? ((data[pos] & 0x7f) << 21) | ((data[pos + 1] & 0x7f) << 14) | ((data[pos + 2] & 0x7f) << 7) | (data[pos + 3] & 0x7f)
            : (data[pos] << 24) | (data[pos + 1] << 16) | (data[pos + 2] << 8) | data[pos + 3];
        pos += version === 4 ? extSize : extSize + 4;
      }
    }

    while (pos + 10 < data.length) {
      if (data[pos] === 0) break;
      const frameId = String.fromCharCode(data[pos], data[pos + 1], data[pos + 2], data[pos + 3]);
      const frameSize =
        version === 4
          ? ((data[pos + 4] & 0x7f) << 21) | ((data[pos + 5] & 0x7f) << 14) | ((data[pos + 6] & 0x7f) << 7) | (data[pos + 7] & 0x7f)
          : ((data[pos + 4] << 24) | (data[pos + 5] << 16) | (data[pos + 6] << 8) | data[pos + 7]) >>> 0;

      if (frameSize <= 0 || pos + 10 + frameSize > data.length) break;
      const body = data.subarray(pos + 10, pos + 10 + frameSize);
      pos += 10 + frameSize;

      if (frameId === 'TIT2' && body.length > 1) result.title = cleanText(decodeText(body.subarray(1), body[0]));
      else if (frameId === 'TPE1' && body.length > 1) result.artist = cleanText(decodeText(body.subarray(1), body[0]));
      else if (frameId === 'TALB' && body.length > 1) result.album = cleanText(decodeText(body.subarray(1), body[0]));
      else if (frameId === 'TBPM' && body.length > 1) result.bpm = cleanText(decodeText(body.subarray(1), body[0]));
      else if (frameId === 'TKEY' && body.length > 1) result.key = cleanText(decodeText(body.subarray(1), body[0]));
      else if (frameId === 'APIC' && !result.artBlob && body.length > 16) {
        const enc = body[0];
        let p = 1;
        while (p < body.length && body[p] !== 0) p++;
        const mime = decodeText(body.subarray(1, p), 0) || 'image/jpeg';
        p += 2; // null terminator + picture type byte
        // Skip description
        if (enc === 1 || enc === 2) {
          while (p + 1 < body.length && !(body[p] === 0 && body[p + 1] === 0)) p += 2;
          p += 2;
        } else {
          while (p < body.length && body[p] !== 0) p++;
          p += 1;
        }
        if (p < body.length) {
          result.artBlob = new Blob([body.slice(p)], { type: mime });
        }
      }
    }
  } catch {
    // Gracefully fall back to filename
  }
  return result;
}
