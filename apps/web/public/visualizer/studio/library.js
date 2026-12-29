// Unified Local-First Crate, Queue, Local Folder Persistence (IndexedDB),
// Dev Local Beats Folder Bridge, Star/Notes metadata, and OS MediaSession.
// Strictly local: zero OAuth, zero external servers, no audio leaves the device.

import { readAudioMetadata } from './id3-lite.js';
import { generateSyntheticDemoBeatBlob } from './audio-engine.js';

const HANDLE_DB = 'visualicer-studio-handles-v1';
const HANDLE_STORE = 'folders';
const NOTES_KEY = 'visualicer_track_notes_v1';
const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|aac|ogg|opus|webm|aiff|aif)$/i;
const LYRICS_EXT_RE = /\.(srt|lrc|txt)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif)$/i;

function cleanTitle(filename) {
  return String(filename || 'Untitled')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function openHandleDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(HANDLE_DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
          req.result.createObjectStore(HANDLE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveFolderHandle(handle) {
  const db = await openHandleDb();
  if (!db) return;
  try {
    const tx = db.transaction(HANDLE_STORE, 'readwrite');
    tx.objectStore(HANDLE_STORE).put({ handle, name: handle.name, savedAt: Date.now() }, 'lastLocalFolder');
  } catch {}
}

async function loadSavedFolderRecord() {
  const db = await openHandleDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get('lastLocalFolder');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function clearSavedFolderRecord() {
  const db = await openHandleDb();
  if (!db) return;
  try {
    const tx = db.transaction(HANDLE_STORE, 'readwrite');
    tx.objectStore(HANDLE_STORE).delete('lastLocalFolder');
  } catch {}
}

function loadMetaMap() {
  try {
    return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveMetaMap(map) {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(map));
  } catch {}
}

export class StudioLibrary {
  constructor({ onLibraryChange, onTrackLoad, onStatus }) {
    this.onLibraryChange = onLibraryChange;
    this.onTrackLoad = onTrackLoad;
    this.onStatus = onStatus;

    this.tracks = [];
    this.queue = [];
    this.queuePos = -1;
    this.currentTrackId = null;

    this.shuffle = false;
    this.repeat = 'all'; // 'off' | 'all' | 'one'
    this.filter = 'all'; // 'all' | 'starred'
    this.sortBy = 'order'; // 'order' | 'title' | 'duration' | 'starred'
    this.searchQuery = '';

    this.sourceLabel = '';
    this.savedFolder = null;
    this.devBeatsAvailable = false;
    this.metaMap = loadMetaMap();

    this._loadVersion = 0;
  }

  async init({ skipDevAutoLoad = false } = {}) {
    this.savedFolder = await loadSavedFolderRecord();
    if (!skipDevAutoLoad) {
      await this.loadDevLocalBeats({ silentIfMissing: true });
    }
    this.onLibraryChange?.();
  }

  // Loads the local beats folder directly in localhost dev preview (zero OAuth, strictly local)
  async loadDevLocalBeats({ silentIfMissing = false } = {}) {
    try {
      const resp = await fetch('/api/local-beats', { cache: 'no-store' });
      if (!resp.ok) return { count: 0 };
      const data = await resp.json();
      if (!data?.available || !Array.isArray(data.tracks) || !data.tracks.length) {
        return { count: 0 };
      }

      this.devBeatsAvailable = true;
      const mapped = data.tracks.map((t, idx) => ({
        id: t.id || `dev-beat-${idx + 1}`,
        source: 'local',
        name: t.relPath || `${t.title}.mp3`,
        title: t.title || cleanTitle(t.relPath),
        artist: '',
        album: data.folderName || 'Local Beats',
        duration: typeof t.duration === 'number' ? t.duration : null,
        size: 0,
        streamUrl: t.url,
        file: null,
        fileHandle: null,
        persistKey: `devbeats:${t.relPath || t.id}`,
      }));

      this.tracks = mapped;
      this.sourceLabel = data.folderName || 'Local Beats';
      this.currentTrackId = null;
      this._rebuildQueue(false);
      this.onLibraryChange?.();

      // Queue track 1 ready to play without autoplaying audio unexpectedly
      await this.playQueueIndex(0, false);
      return { count: mapped.length };
    } catch {
      if (!silentIfMissing) {
        this.onStatus?.('Local beats preview folder not found.');
      }
      return { count: 0 };
    }
  }

  getTrackKey(track) {
    return track.persistKey || `${track.source}:${track.name}:${track.size || 0}`;
  }

  getTrackMeta(track) {
    return this.metaMap[this.getTrackKey(track)] || { starred: false, note: '' };
  }

  toggleStar(trackId) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t) return false;
    const key = this.getTrackKey(t);
    const cur = this.metaMap[key] || { starred: false, note: '' };
    cur.starred = !cur.starred;
    this.metaMap[key] = cur;
    saveMetaMap(this.metaMap);
    this.onLibraryChange?.();
    return cur.starred;
  }

  setNote(trackId, note) {
    const t = this.tracks.find((x) => x.id === trackId);
    if (!t) return;
    const key = this.getTrackKey(t);
    const cur = this.metaMap[key] || { starred: false, note: '' };
    cur.note = String(note || '').slice(0, 140);
    this.metaMap[key] = cur;
    saveMetaMap(this.metaMap);
  }

  getCurrentTrack() {
    if (this.queuePos < 0 || this.queuePos >= this.queue.length) return null;
    return this.tracks[this.queue[this.queuePos]] || null;
  }

  _rebuildQueue(keepCurrent = true) {
    const curId = keepCurrent ? this.currentTrackId : null;
    const allIdx = this.tracks.map((_, i) => i);

    if (this.shuffle) {
      const curIdx = curId ? this.tracks.findIndex((t) => t.id === curId) : -1;
      const pool = allIdx.filter((i) => i !== curIdx);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      this.queue = curIdx >= 0 ? [curIdx, ...pool] : pool;
      this.queuePos = curIdx >= 0 ? 0 : (this.queue.length ? 0 : -1);
    } else {
      this.queue = allIdx;
      if (curId) {
        this.queuePos = this.tracks.findIndex((t) => t.id === curId);
      } else {
        this.queuePos = this.tracks.length ? 0 : -1;
      }
    }
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    this._rebuildQueue(true);
    this.onLibraryChange?.();
    return this.shuffle;
  }

  cycleRepeat() {
    const order = ['all', 'one', 'off'];
    this.repeat = order[(order.indexOf(this.repeat) + 1) % order.length];
    this.onLibraryChange?.();
    return this.repeat;
  }

  getFilteredTracks() {
    const q = this.searchQuery.trim().toLocaleLowerCase();
    let list = this.tracks.map((track, index) => ({
      track,
      index,
      meta: this.getTrackMeta(track),
    }));

    if (this.filter === 'starred') list = list.filter((x) => x.meta.starred);

    if (q) {
      list = list.filter((x) =>
        x.track.title.toLocaleLowerCase().includes(q) ||
        (x.track.artist || '').toLocaleLowerCase().includes(q) ||
        (x.meta.note || '').toLocaleLowerCase().includes(q)
      );
    }

    if (this.sortBy === 'title') {
      list.sort((a, b) => a.track.title.localeCompare(b.track.title, undefined, { numeric: true }));
    } else if (this.sortBy === 'duration') {
      list.sort((a, b) => (b.track.duration || 0) - (a.track.duration || 0));
    } else if (this.sortBy === 'starred') {
      list.sort((a, b) => Number(b.meta.starred) - Number(a.meta.starred) || a.index - b.index);
    }

    return list;
  }

  async openLocalFolder() {
    if (typeof window.showDirectoryPicker !== 'function') {
      return { unsupported: true };
    }
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
      await saveFolderHandle(dirHandle);
      this.savedFolder = { handle: dirHandle, name: dirHandle.name, savedAt: Date.now() };
      return await this._ingestDirectoryHandle(dirHandle);
    } catch (err) {
      if (err?.name === 'AbortError') return { cancelled: true };
      throw err;
    }
  }

  async reconnectSavedFolder() {
    if (!this.savedFolder?.handle) return { missing: true };
    const handle = this.savedFolder.handle;
    let perm = await handle.queryPermission({ mode: 'read' });
    if (perm !== 'granted') {
      perm = await handle.requestPermission({ mode: 'read' });
    }
    if (perm !== 'granted') {
      throw new Error('Folder read permission was not granted.');
    }
    return await this._ingestDirectoryHandle(handle);
  }

  async forgetSavedFolder() {
    await clearSavedFolderRecord();
    this.savedFolder = null;
    this.onLibraryChange?.();
  }

  async _ingestDirectoryHandle(dirHandle) {
    this.onStatus?.(`Scanning "${dirHandle.name}" locally...`);
    const found = [];

    const walk = async (handle, prefix = '', depth = 0) => {
      if (depth > 4) return;
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' && AUDIO_EXT_RE.test(entry.name)) {
          found.push({ entry, relPath: prefix ? `${prefix}/${entry.name}` : entry.name });
        } else if (entry.kind === 'directory' && !entry.name.startsWith('.')) {
          await walk(entry, prefix ? `${prefix}/${entry.name}` : entry.name, depth + 1);
        }
      }
    };

    await walk(dirHandle);
    found.sort((a, b) => a.relPath.localeCompare(b.relPath, undefined, { numeric: true }));

    if (!found.length) {
      this.onStatus?.(`No audio files found in "${dirHandle.name}".`);
      return { count: 0 };
    }

    const newTracks = found.map((item, idx) => ({
      id: `local-${Date.now()}-${idx}`,
      source: 'local',
      name: item.entry.name,
      relPath: item.relPath,
      title: cleanTitle(item.entry.name),
      artist: '',
      album: dirHandle.name,
      duration: null,
      size: 0,
      fileHandle: item.entry,
      file: null,
      streamUrl: null,
      persistKey: `local:${dirHandle.name}/${item.relPath}`,
    }));

    this.tracks = newTracks;
    this.sourceLabel = dirHandle.name;
    this.currentTrackId = null;
    this._rebuildQueue(false);
    this.onLibraryChange?.();
    this.onStatus?.(`Loaded ${newTracks.length} local tracks from "${dirHandle.name}".`);

    await this.playQueueIndex(0, false);
    return { count: newTracks.length, folderName: dirHandle.name };
  }

  async addLocalFiles(fileList, { replace = false, label = '' } = {}) {
    const files = Array.from(fileList || []);
    const audioFiles = files.filter((f) => f.type.startsWith('audio/') || AUDIO_EXT_RE.test(f.name));
    const lyricFile = files.find((f) => LYRICS_EXT_RE.test(f.name));
    const imageFile = files.find((f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name));

    if (!audioFiles.length) {
      return { audioCount: 0, lyricFile, imageFile };
    }

    audioFiles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

    const mapped = audioFiles.map((file, idx) => ({
      id: `file-${Date.now()}-${idx}`,
      source: 'local',
      name: file.name,
      title: cleanTitle(file.name),
      artist: '',
      album: label || 'Local Crate',
      duration: null,
      size: file.size,
      lastModified: file.lastModified,
      file,
      fileHandle: null,
      streamUrl: null,
      persistKey: `local:${file.name}:${file.size}`,
    }));

    const startIndex = replace ? 0 : this.tracks.length;
    this.tracks = replace ? mapped : [...this.tracks, ...mapped];
    if (replace || !this.sourceLabel) {
      this.sourceLabel = label || (mapped.length === 1 ? 'Single track' : `${mapped.length} local files`);
    }
    this._rebuildQueue(!replace);
    this.onLibraryChange?.();

    const targetQueuePos = this.queue.indexOf(startIndex);
    await this.playQueueIndex(targetQueuePos >= 0 ? targetQueuePos : 0, true);
    return { audioCount: mapped.length, lyricFile, imageFile };
  }

  async loadDemoBeat() {
    this.onStatus?.('Synthesizing local 128 BPM test beat in browser memory...');
    const blob = generateSyntheticDemoBeatBlob();
    const demoTrack = {
      id: `demo-${Date.now()}`,
      source: 'demo',
      name: 'Studio Synth Demo (128 BPM).wav',
      title: 'Studio Synth Demo',
      artist: 'VISUALICER Engine · 128 BPM',
      album: 'In-Browser Synthesis',
      duration: 11.25,
      size: blob.size,
      file: new File([blob], 'Studio Synth Demo.wav', { type: 'audio/wav' }),
      streamUrl: null,
      persistKey: 'demo:studio-synth-128bpm',
    };
    const existingIdx = this.tracks.findIndex((t) => t.source === 'demo');
    if (existingIdx >= 0) {
      this.tracks[existingIdx] = demoTrack;
      const qPos = this.queue.indexOf(existingIdx);
      await this.playQueueIndex(qPos >= 0 ? qPos : 0, true);
    } else {
      this.tracks.unshift(demoTrack);
      if (!this.sourceLabel) this.sourceLabel = 'Demo Session';
      this._rebuildQueue(false);
      this.onLibraryChange?.();
      await this.playQueueIndex(0, true);
    }
  }

  async playTrackById(trackId, autoplay = true) {
    const trackIndex = this.tracks.findIndex((t) => t.id === trackId);
    if (trackIndex < 0) return;
    let qPos = this.queue.indexOf(trackIndex);
    if (qPos < 0) {
      this._rebuildQueue(false);
      qPos = this.queue.indexOf(trackIndex);
    }
    await this.playQueueIndex(qPos, autoplay);
  }

  async playQueueIndex(qPos, autoplay = true) {
    if (qPos < 0 || qPos >= this.queue.length) return;
    const track = this.tracks[this.queue[qPos]];
    if (!track) return;

    const version = ++this._loadVersion;
    this.queuePos = qPos;
    this.currentTrackId = track.id;
    this.onLibraryChange?.();

    try {
      let blobOrFile = track.file;
      let directUrl = track.streamUrl || null;

      if (!blobOrFile && track.fileHandle) {
        blobOrFile = await track.fileHandle.getFile();
        track.size = blobOrFile.size;
        track.lastModified = blobOrFile.lastModified;
      }

      if (version !== this._loadVersion) return;

      let artBlob = null;
      if (blobOrFile) {
        const meta = await readAudioMetadata(blobOrFile);
        if (version !== this._loadVersion) return;
        if (meta.title) track.title = meta.title;
        if (meta.artist) track.artist = meta.artist;
        if (meta.album) track.album = meta.album;
        if (meta.bpm) track.tagBpm = meta.bpm;
        if (meta.key) track.tagKey = meta.key;
        artBlob = meta.artBlob || null;
      }

      const cacheKey = `${track.persistKey}:${track.size || 0}:${track.lastModified || ''}`;
      this.onTrackLoad?.({
        track,
        blob: blobOrFile,
        directUrl,
        artBlob,
        cacheKey,
        autoplay,
        isCurrentVersion: () => version === this._loadVersion,
      });
      this.onLibraryChange?.();
    } catch (err) {
      if (version === this._loadVersion) {
        this.onStatus?.(err?.message || 'Could not load track.');
      }
    }
  }

  async next(fromAutoAdvance = false) {
    if (!this.queue.length) return false;
    if (fromAutoAdvance && this.repeat === 'one') {
      await this.playQueueIndex(this.queuePos, true);
      return true;
    }
    if (this.queuePos + 1 < this.queue.length) {
      await this.playQueueIndex(this.queuePos + 1, true);
      return true;
    }
    if (this.repeat === 'all') {
      await this.playQueueIndex(0, true);
      return true;
    }
    return false;
  }

  async prev(currentTime = 0) {
    if (!this.queue.length) return false;
    if (currentTime > 3 && this.queuePos >= 0) {
      return 'restart';
    }
    if (this.queuePos > 0) {
      await this.playQueueIndex(this.queuePos - 1, true);
      return true;
    }
    if (this.repeat === 'all') {
      await this.playQueueIndex(this.queue.length - 1, true);
      return true;
    }
    return 'restart';
  }

  updateCurrentDuration(sec) {
    const t = this.getCurrentTrack();
    if (t && Number.isFinite(sec) && sec > 0 && t.duration !== sec) {
      t.duration = sec;
      this.onLibraryChange?.();
    }
  }
}
