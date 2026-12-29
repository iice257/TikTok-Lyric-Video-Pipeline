// VISUALICER Studio Orchestrator (100% Local-First, Zero OAuth / Zero Cloud)
// Wires Web Audio physics, 6 reactive visual engines, waveform scrubber, A/B loop,
// Local Folder persistence, local dev beats folder bridge, Cinema mode, and shortcuts.

import { StudioAudioEngine } from './audio-engine.js';
import { StudioVisualStage, VISUAL_MODES, generateProceduralCoverDataUrl } from './visual-canvas.js';
import { WaveformScrubber } from './waveform.js';
import { StudioLibrary } from './library.js';
import { readAudioMetadata } from './id3-lite.js';

const STUDIO_PREFS_KEY = 'visualicer_studio_prefs_v1';

const ICONS = {
  crate: '<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="18" cy="18" r="2"/>',
  fx: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  cinema: '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
  beats: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/><path d="M12 7a5 5 0 0 1 5 5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  files: '<path d="M12 16V4m-5 5 5-5 5 5M4 20h16"/>',
  spark: '<path d="m12 3 1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/>',
  prev: '<path d="M6 5v14M18 6l-9 6 9 6z" fill="currentColor"/>',
  next: '<path d="M18 5v14M6 6l9 6-9 6z" fill="currentColor"/>',
  play: '<polygon points="7 4 20 12 7 20"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  repeat: '<path d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"/>',
  volume: '<path d="M4 9h4l5-4v14l-5-4H4zm12 0a4 4 0 0 1 0 6m2-9a8 8 0 0 1 0 12"/>',
  mute: '<path d="M4 9h4l5-4v14l-5-4H4zm13 1 4 4m0-4-4 4"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
};

function iconSvg(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function fmtSec(sec) {
  const s = Math.max(0, Number.isFinite(sec) ? Math.floor(sec) : 0);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function loadPrefs() {
  try {
    return {
      visualMode: 'kinetic',
      reactivity: 1.0,
      beatFlash: true,
      grain: true,
      autoHide: true,
      showHud: true,
      beatsStageMode: true,
      ...JSON.parse(localStorage.getItem(STUDIO_PREFS_KEY) || '{}'),
    };
  } catch {
    return {
      visualMode: 'kinetic',
      reactivity: 1.0,
      beatFlash: true,
      grain: true,
      autoHide: true,
      showHud: true,
      beatsStageMode: true,
    };
  }
}

function savePrefs(p) {
  try {
    localStorage.setItem(STUDIO_PREFS_KEY, JSON.stringify(p));
  } catch {}
}

function bootStudio() {
  const app = document.getElementById('app');
  const ringWrap = document.getElementById('ringWrap');
  const disc = document.getElementById('disc');
  const artwork = document.getElementById('artwork');
  const audioEl = document.getElementById('audio');
  const infoEl = document.getElementById('info');
  if (!app || !ringWrap || !disc || !audioEl) return;

  const searchStr = (() => {
    try { return window.top?.location?.search || window.location.search; } catch { return window.location.search; }
  })();
  const urlParams = new URLSearchParams(searchStr);
  const skipDevAutoLoad = urlParams.get('nolocal') === '1';

  const prefs = loadPrefs();
  const audioEngine = new StudioAudioEngine(audioEl);
  const visualStage = new StudioVisualStage(app, ringWrap, disc);

  visualStage.setMode(prefs.visualMode);
  visualStage.reactivity = prefs.reactivity;
  visualStage.beatFlash = prefs.beatFlash;
  visualStage.grainEnabled = prefs.grain;
  app.dataset.visualMode = prefs.visualMode;
  app.classList.add('studio-ready');
  artwork.classList.add('studio-physics-art');

  // Keep default metadata labels clean (no clunky "Artist: / Album:" prefixes by default)
  if (window.state?.settings) {
    window.state.settings.metadataLabels = false;
    const ml = document.getElementById('metadataLabels');
    if (ml) ml.checked = false;
  }

  let userUploadedArt = false;
  let activeCoverDataUrl = '';
  let activeAudioObjectUrl = null;
  let activeArtObjectUrl = null;

  const artInput = document.getElementById('artInput');
  if (artInput) {
    artInput.addEventListener('change', () => {
      if (artInput.files?.[0]) userUploadedArt = true;
    });
  }

  // Top Controls
  const topLeft = document.createElement('div');
  topLeft.className = 'studio-top-left';
  topLeft.innerHTML = `
    <button type="button" class="studio-pill" id="crateToggle" title="Open Beats Crate (Q)">
      ${iconSvg('crate')}<span>Crate</span><span class="studio-count" id="crateCount" hidden>0</span>
    </button>
    <button type="button" class="studio-pill" id="beatsModeToggle" title="Toggle Beats / Lyrics Layout (B)">
      ${iconSvg('beats')}<span id="beatsModeLabel">Beats</span>
    </button>
  `;

  const topRightExtra = document.createElement('div');
  topRightExtra.className = 'studio-top-right-extra';
  topRightExtra.innerHTML = `
    <button type="button" class="studio-pill" id="fxToggle" title="Visuals & Sound FX Rack (X)">
      ${iconSvg('fx')}<span>Studio FX</span>
    </button>
    <button type="button" class="studio-pill" id="cinemaToggle" title="Fullscreen Cinema Mode (F)">
      ${iconSvg('cinema')}<span>Cinema</span>
    </button>
  `;

  // Live Telemetry HUD
  const hud = document.createElement('div');
  hud.className = 'studio-hud';
  hud.id = 'studioHud';
  hud.innerHTML = `
    <span class="studio-hud-dot" aria-hidden="true"></span>
    <button type="button" class="studio-hud-mode" id="hudModeBtn" title="Cycle Visual Engine (V)">Kinetic Radial</button>
    <span class="studio-hud-sep" id="hudBpmSep" hidden>·</span>
    <span id="hudBpm" hidden>— BPM</span>
    <span class="studio-hud-sep" id="hudFxSep" hidden>·</span>
    <span class="studio-hud-fx" id="hudFx" hidden></span>
  `;
  if (infoEl) infoEl.after(hud);

  // Floating Studio Bottom Dock
  const dock = document.createElement('section');
  dock.className = 'studio-dock';
  dock.id = 'studioDock';
  dock.setAttribute('aria-label', 'Studio playback dock');
  dock.innerHTML = `
    <div class="dock-now">
      <div class="dock-thumb" id="dockThumb" title="Open Crate (Q)"></div>
      <div class="dock-meta">
        <div class="dock-title-row">
          <span class="dock-title" id="dockTitle">Load a folder or pick a beat</span>
          <button type="button" class="crate-star" id="dockStar" title="Star track" hidden>☆</button>
        </div>
        <span class="dock-sub" id="dockSub">Local-first · stays on this device</span>
      </div>
    </div>

    <div class="dock-center">
      <div class="dock-controls-row">
        <div class="dock-transport">
          <button type="button" class="dock-btn" id="dockShuffle" title="Shuffle (S)">${iconSvg('shuffle')}</button>
          <button type="button" class="dock-btn" id="dockPrev" title="Previous (P)">${iconSvg('prev')}</button>
          <button type="button" class="dock-btn play-main" id="dockPlay" title="Play / Pause (Space)">${iconSvg('play')}</button>
          <button type="button" class="dock-btn" id="dockNext" title="Next (N)">${iconSvg('next')}</button>
          <button type="button" class="dock-btn" id="dockRepeat" title="Repeat mode (R)">${iconSvg('repeat')}</button>
        </div>
        <div class="dock-loop-group">
          <button type="button" class="dock-micro" id="loopABtn" title="Set Loop Start ([)">A</button>
          <button type="button" class="dock-micro" id="loopBBtn" title="Set Loop End (])">B</button>
          <button type="button" class="dock-micro" id="loopClearBtn" title="Clear A/B Loop (\\)" hidden>×</button>
        </div>
      </div>
      <div class="dock-wave-row">
        <span class="dock-time" id="dockCurrent">0:00</span>
        <div class="waveform-wrap" id="waveformWrap"></div>
        <span class="dock-time" id="dockDuration">0:00</span>
      </div>
    </div>

    <div class="dock-right">
      <button type="button" class="dock-mode-btn" id="dockModeBtn" title="Cycle Visualizer Engine (V)">
        ${iconSvg('spark')}<span id="dockModeLabel">Kinetic</span>
      </button>
      <div class="dock-vol-wrap">
        <button type="button" class="dock-btn" id="dockMute" title="Mute (M)">${iconSvg('volume')}</button>
        <input type="range" class="dock-vol" id="dockVol" min="0" max="1" step="0.01" value="1" aria-label="Volume">
      </div>
      <button type="button" class="dock-micro" id="keysHelpBtn" title="Keyboard shortcuts (?)">?</button>
    </div>
  `;

  // Slide-over Left Crate Drawer (100% Local — Zero OAuth / Drive)
  const crate = document.createElement('aside');
  crate.className = 'studio-crate';
  crate.id = 'studioCrate';
  crate.setAttribute('aria-label', 'Beats & Tracks Crate');
  crate.innerHTML = `
    <div class="crate-head">
      <div class="crate-head-title">
        <strong>Beats Crate</strong>
        <span id="crateSubtitle">100% local · stays on this device</span>
      </div>
      <button type="button" class="dock-btn" id="closeCrate" aria-label="Close crate">${iconSvg('close')}</button>
    </div>

    <div class="crate-sources">
      <div class="crate-source-row">
        <button type="button" class="crate-action-btn primary" id="openFolderBtn">${iconSvg('folder')}<span>Open Folder</span></button>
        <button type="button" class="crate-action-btn" id="addFilesBtn">${iconSvg('files')}<span>Add Audio Files</span></button>
      </div>
      <div class="crate-source-row">
        <button type="button" class="crate-action-btn" id="localBeatsReloadBtn" hidden>${iconSvg('beats')}<span>Local Beats Folder</span></button>
        <button type="button" class="crate-action-btn" id="demoBeatBtn">${iconSvg('spark')}<span>Demo Synth Beat</span></button>
      </div>
      <div class="crate-reconnect" id="reconnectBanner" hidden>
        <span id="reconnectLabel">Saved folder ready</span>
        <div>
          <button type="button" id="reconnectBtn">Reconnect</button>
          <button type="button" id="forgetFolderBtn" title="Forget saved folder">×</button>
        </div>
      </div>
      <input type="file" id="fallbackFolderInput" webkitdirectory directory multiple hidden>
      <input type="file" id="multiFileInput" accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus" multiple hidden>
    </div>

    <div class="crate-toolbar">
      <div class="crate-search-row">
        <input type="search" class="crate-search" id="crateSearch" placeholder="Search beats, tags, notes...">
        <select class="crate-sort" id="crateSort" aria-label="Sort tracks">
          <option value="order">Order</option>
          <option value="title">A–Z</option>
          <option value="duration">Length</option>
          <option value="starred">Starred</option>
        </select>
      </div>
      <div class="crate-filters" id="crateFilters">
        <button type="button" class="crate-chip active" data-filter="all">All</button>
        <button type="button" class="crate-chip" data-filter="starred">★ Starred</button>
      </div>
    </div>

    <ul class="crate-list" id="crateList"></ul>
  `;

  // Studio FX & Visual Engine Popover
  const fxPanel = document.createElement('aside');
  fxPanel.className = 'studio-fx';
  fxPanel.id = 'studioFx';
  fxPanel.hidden = true;
  fxPanel.setAttribute('aria-label', 'Visual Engine and Sound FX');
  fxPanel.innerHTML = `
    <div class="fx-head">
      <strong>Visual Engine &amp; Listening FX</strong>
      <button type="button" class="dock-btn" id="closeFx" aria-label="Close FX">${iconSvg('close')}</button>
    </div>

    <div class="fx-section">
      <span class="fx-label">Audio-Reactive Engine [V]</span>
      <div class="fx-mode-grid" id="fxModeGrid"></div>
      <label class="fx-slider-row">
        <span>Reactivity</span>
        <input type="range" id="fxReactivity" min="0.3" max="1.8" step="0.05" value="${prefs.reactivity}">
        <output id="fxReactivityOut">${Math.round(prefs.reactivity * 100)}%</output>
      </label>
      <div class="fx-toggle-row">
        <button type="button" class="crate-chip ${prefs.beatFlash ? 'active' : ''}" id="fxBeatFlash">Kick Shockwaves</button>
        <button type="button" class="crate-chip ${prefs.grain ? 'active' : ''}" id="fxGrain">Film Grain</button>
        <button type="button" class="crate-chip ${prefs.autoHide ? 'active' : ''}" id="fxAutoHide">Cinema Auto-Hide</button>
        <button type="button" class="crate-chip ${prefs.showHud ? 'active' : ''}" id="fxShowHud">Live HUD</button>
      </div>
    </div>

    <div class="fx-section">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <span class="fx-label">Tape Speed &amp; Space</span>
        <div style="display:flex;gap:5px;">
          <button type="button" class="dock-micro" id="fxSlowedPreset">Slowed + Reverb</button>
          <button type="button" class="dock-micro" id="fxResetBtn">Reset</button>
        </div>
      </div>
      <label class="fx-slider-row">
        <span>Speed</span>
        <input type="range" id="fxRate" min="0.7" max="1.3" step="0.01" value="1">
        <output id="fxRateOut">1.00×</output>
      </label>
      <label class="fx-slider-row">
        <span>Reverb</span>
        <input type="range" id="fxReverb" min="0" max="1" step="0.02" value="0">
        <output id="fxReverbOut">0%</output>
      </label>
      <div class="fx-toggle-row">
        <button type="button" class="crate-chip" id="fxTapePitch" title="When active, slowing speed lowers pitch like vinyl/tape">Tape Pitch Shift</button>
        <button type="button" class="crate-chip" id="fxMono" title="Sum stereo to mono to test phone/club translation">Mono Check</button>
      </div>
    </div>

    <div class="fx-section">
      <span class="fx-label">3-Band Listening EQ</span>
      <label class="fx-slider-row">
        <span>Sub / Bass</span>
        <input type="range" id="fxBass" min="-10" max="10" step="0.5" value="0">
        <output id="fxBassOut">0 dB</output>
      </label>
      <label class="fx-slider-row">
        <span>Mid</span>
        <input type="range" id="fxMid" min="-10" max="10" step="0.5" value="0">
        <output id="fxMidOut">0 dB</output>
      </label>
      <label class="fx-slider-row">
        <span>Air / High</span>
        <input type="range" id="fxHigh" min="-10" max="10" step="0.5" value="0">
        <output id="fxHighOut">0 dB</output>
      </label>
    </div>
  `;

  // Drag & Drop Overlay
  const dropOverlay = document.createElement('div');
  dropOverlay.className = 'studio-drop-overlay';
  dropOverlay.innerHTML = `
    <div class="studio-drop-copy">
      <strong>Drop Beats, Folders, Lyrics or Artwork</strong>
      <span>Stays 100% on your device — zero uploads.</span>
    </div>
  `;

  // Keyboard Shortcuts Modal
  const keysModal = document.createElement('div');
  keysModal.className = 'studio-keys-modal';
  keysModal.hidden = true;
  keysModal.innerHTML = `
    <div class="studio-keys-card">
      <div class="fx-head">
        <strong>Studio Shortcuts</strong>
        <button type="button" class="dock-btn" id="closeKeys">${iconSvg('close')}</button>
      </div>
      <div class="studio-keys-grid">
        <div class="studio-key-item"><span>Play / Pause</span><kbd>Space</kbd></div>
        <div class="studio-key-item"><span>Open Crate</span><kbd>Q</kbd></div>
        <div class="studio-key-item"><span>Cycle Visual Mode</span><kbd>V</kbd></div>
        <div class="studio-key-item"><span>Studio FX Rack</span><kbd>X</kbd></div>
        <div class="studio-key-item"><span>Next / Prev Track</span><kbd>N / P</kbd></div>
        <div class="studio-key-item"><span>Seek ±5 sec</span><kbd>← / →</kbd></div>
        <div class="studio-key-item"><span>Shuffle / Repeat</span><kbd>S / R</kbd></div>
        <div class="studio-key-item"><span>Beats / Lyrics View</span><kbd>B</kbd></div>
        <div class="studio-key-item"><span>A / B Section Loop</span><kbd>[ / ]</kbd></div>
        <div class="studio-key-item"><span>Clear Loop</span><kbd>\\</kbd></div>
        <div class="studio-key-item"><span>Cinema Fullscreen</span><kbd>F</kbd></div>
        <div class="studio-key-item"><span>Mute</span><kbd>M</kbd></div>
      </div>
    </div>
  `;

  app.append(topLeft, topRightExtra, dock, crate, fxPanel, dropOverlay, keysModal);

  // Waveform Scrubber
  const waveform = new WaveformScrubber(document.getElementById('waveformWrap'), {
    onSeek: (ratio) => {
      const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0
        ? audioEl.duration
        : (window.state?.playback?.duration || 0);
      if (dur > 0) {
        const target = ratio * dur;
        if (typeof window.setCurrent === 'function') window.setCurrent(target);
        else audioEl.currentTime = target;
      }
    },
    onLoopChange: (a, b) => {
      document.getElementById('loopABtn').classList.toggle('active', a !== null);
      document.getElementById('loopBBtn').classList.toggle('active', b !== null);
      document.getElementById('loopClearBtn').hidden = a === null && b === null;
      document.getElementById('loopABtn').textContent = a !== null ? `A ${fmtSec(a)}` : 'A';
      document.getElementById('loopBBtn').textContent = b !== null ? `B ${fmtSec(b)}` : 'B';
    },
  });

  function applyCoverForTrack(title, artBlob) {
    if (activeArtObjectUrl) {
      URL.revokeObjectURL(activeArtObjectUrl);
      activeArtObjectUrl = null;
    }

    if (artBlob) {
      activeArtObjectUrl = URL.createObjectURL(artBlob);
      activeCoverDataUrl = activeArtObjectUrl;
      artwork.style.backgroundImage = `url("${activeCoverDataUrl}")`;
      artwork.classList.add('visible');
      document.getElementById('dockThumb').style.backgroundImage = `url("${activeCoverDataUrl}")`;
      if (window.state?.media) window.state.media.hasArt = true;
      return;
    }

    if (userUploadedArt && window.state?.media?.artUrl) {
      document.getElementById('dockThumb').style.backgroundImage = `url("${window.state.media.artUrl}")`;
      return;
    }

    const cs = getComputedStyle(document.documentElement);
    const dataUrl = generateProceduralCoverDataUrl(
      title,
      cs.getPropertyValue('--accent'),
      cs.getPropertyValue('--accent2'),
      cs.getPropertyValue('--bg2')
    );
    activeCoverDataUrl = dataUrl;
    artwork.style.backgroundImage = `url("${dataUrl}")`;
    artwork.classList.add('visible');
    document.getElementById('dockThumb').style.backgroundImage = `url("${dataUrl}")`;
    if (window.state?.media) window.state.media.hasArt = true;
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !('MediaMetadata' in window) || !track) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist || 'VISUALICER Studio',
        album: track.album || 'Local Beats',
        artwork: activeCoverDataUrl ? [{ src: activeCoverDataUrl, sizes: '512x512', type: 'image/png' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => window.playing?.(true));
      navigator.mediaSession.setActionHandler('pause', () => window.playing?.(false));
      navigator.mediaSession.setActionHandler('previoustrack', () => handlePrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => library.next(false));
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && typeof window.setCurrent === 'function') {
          window.setCurrent(details.seekTime);
        }
      });
    } catch {}
  }

  // Unified Local Library
  const library = new StudioLibrary({
    onStatus: (msg) => {
      if (typeof window.announce === 'function') window.announce(msg);
    },
    onLibraryChange: () => renderCrate(),
    onTrackLoad: ({ track, blob, directUrl, artBlob, cacheKey, autoplay, isCurrentVersion }) => {
      audioEngine.resetTrackStats();
      waveform.clearLoop();

      if (activeAudioObjectUrl) {
        URL.revokeObjectURL(activeAudioObjectUrl);
        activeAudioObjectUrl = null;
      }

      let srcUrl = directUrl;
      if (blob) {
        activeAudioObjectUrl = URL.createObjectURL(blob);
        srcUrl = activeAudioObjectUrl;
      }

      audioEl.src = srcUrl || '';
      if (window.state) {
        window.state.media.audioUrl = srcUrl;
        window.state.playback.hasAudio = Boolean(srcUrl);
        window.state.playback.audioFile = blob || null;
        window.state.playback.title = track.title;
        window.state.playback.artist = track.artist || '';
        window.state.playback.album = track.album || '';
        window.state.playback.current = 0;
        if (track.duration) window.state.playback.duration = track.duration;
        const ti = document.getElementById('titleInput');
        if (ti) ti.value = track.title;
        const ai = document.getElementById('artistInput');
        if (ai) ai.value = track.artist || '';
        const ali = document.getElementById('albumInput');
        if (ali) ali.value = track.album || '';
      }

      applyCoverForTrack(track.title, artBlob);
      updateDockNowPlaying();
      updateMediaSession(track);
      window.render?.();

      // Decode waveform client-side: from Blob immediately, or fetch same-origin local preview stream
      if (blob) {
        waveform.analyzeBlob(blob, cacheKey);
      } else if (directUrl) {
        fetch(directUrl, { cache: 'no-store' })
          .then((r) => (r.ok ? r.blob() : null))
          .then(async (fetchedBlob) => {
            if (!fetchedBlob || !isCurrentVersion()) return;
            waveform.analyzeBlob(fetchedBlob, cacheKey);
            const meta = await readAudioMetadata(fetchedBlob);
            if (!isCurrentVersion()) return;
            if (meta.artBlob) applyCoverForTrack(track.title, meta.artBlob);
            if (meta.bpm && !track.tagBpm) track.tagBpm = meta.bpm;
            if (meta.key && !track.tagKey) track.tagKey = meta.key;
            updateDockNowPlaying();
          })
          .catch(() => {});
      }

      if (autoplay) {
        audioEngine.ensureContext();
        if (window.state?.playback) window.state.playback.playing = false;
        window.playing?.(true);
      } else {
        if (window.state?.playback) window.state.playback.playing = false;
        audioEl.pause();
        updateDockTransportState();
      }
    },
  });

  // Wire legacy single-file audio input into the Crate too
  const legacyAudioInput = document.getElementById('audioInput');
  if (legacyAudioInput) {
    legacyAudioInput.multiple = true;
    legacyAudioInput.addEventListener('change', (e) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        e.stopImmediatePropagation();
        library.addLocalFiles(files, { replace: false, label: 'Loaded Files' });
      }
    }, true);
  }

  audioEl.addEventListener('play', () => {
    audioEngine.ensureContext();
    updateDockTransportState();
  });
  audioEl.addEventListener('pause', () => updateDockTransportState());
  audioEl.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      library.updateCurrentDuration(audioEl.duration);
    }
  });
  audioEl.addEventListener('ended', async () => {
    if (library.queue.length > 0) {
      const advanced = await library.next(true);
      if (advanced) return;
    }
    updateDockTransportState();
  });

  async function handlePrev() {
    const res = await library.prev(audioEl.currentTime || 0);
    if (res === 'restart') {
      if (typeof window.setCurrent === 'function') window.setCurrent(0);
      else audioEl.currentTime = 0;
    }
  }

  // Sync canvas & procedural cover on theme/color switch
  if (typeof window.theme === 'function') {
    const origTheme = window.theme;
    window.theme = function (...args) {
      const out = origTheme.apply(this, args);
      visualStage.refreshPalette();
      const cur = library.getCurrentTrack();
      if (cur && !userUploadedArt && !activeArtObjectUrl) {
        applyCoverForTrack(cur.title, null);
      }
      waveform.draw();
      return out;
    };
  }
  for (const id of ['bgColor', 'textColor', 'accentColor', 'secondaryColor', 'darkMode', 'lightMode']) {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => { visualStage.refreshPalette(); waveform.draw(); });
      el.addEventListener('click', () => setTimeout(() => { visualStage.refreshPalette(); waveform.draw(); }, 30));
    }
  }

  function applyBeatsStageMode() {
    app.classList.toggle('beats-stage-mode', prefs.beatsStageMode);
    const btn = document.getElementById('beatsModeToggle');
    const lbl = document.getElementById('beatsModeLabel');
    btn.classList.toggle('active', prefs.beatsStageMode);
    lbl.textContent = prefs.beatsStageMode ? 'Beats Mode' : 'Lyrics Mode';
  }

  function syncModeLabels() {
    const m = VISUAL_MODES.find((x) => x.id === visualStage.mode) || VISUAL_MODES[0];
    document.getElementById('dockModeLabel').textContent = m.short;
    document.getElementById('hudModeBtn').textContent = m.label;
    app.dataset.visualMode = m.id;
    document.querySelectorAll('#fxModeGrid .fx-mode-chip').forEach((el) => {
      el.classList.toggle('active', el.dataset.mode === m.id);
    });
  }

  function setVisualMode(id) {
    visualStage.setMode(id);
    prefs.visualMode = visualStage.mode;
    savePrefs(prefs);
    syncModeLabels();
  }

  function updateDockNowPlaying() {
    const cur = library.getCurrentTrack();
    const titleEl = document.getElementById('dockTitle');
    const subEl = document.getElementById('dockSub');
    const starBtn = document.getElementById('dockStar');

    if (cur) {
      titleEl.textContent = cur.title;
      titleEl.title = cur.title;
      const parts = [];
      if (cur.artist) parts.push(cur.artist);
      if (cur.tagBpm) parts.push(`${cur.tagBpm} BPM`);
      if (cur.tagKey) parts.push(cur.tagKey);
      parts.push(cur.source === 'demo' ? 'Synth Demo' : cur.album || 'Local');
      subEl.textContent = parts.join(' · ');

      const meta = library.getTrackMeta(cur);
      starBtn.hidden = false;
      starBtn.textContent = meta.starred ? '★' : '☆';
      starBtn.classList.toggle('starred', meta.starred);
    } else {
      titleEl.textContent = window.state?.playback?.title || 'Load a folder or pick a beat';
      subEl.textContent = 'Local-first · stays on this device';
      starBtn.hidden = true;
    }
  }

  function updateDockTransportState() {
    const isPlaying = Boolean(window.state?.playback?.playing || (!audioEl.paused && !audioEl.ended));
    document.getElementById('dockPlay').innerHTML = iconSvg(isPlaying ? 'pause' : 'play');
    document.getElementById('dockShuffle').classList.toggle('active', library.shuffle);
    const repBtn = document.getElementById('dockRepeat');
    repBtn.classList.toggle('active', library.repeat !== 'off');
    repBtn.title = `Repeat: ${library.repeat} (R)`;
    repBtn.style.opacity = library.repeat === 'off' ? '0.45' : '1';
    if (library.repeat === 'one') {
      repBtn.innerHTML = `${iconSvg('repeat')}<span style="position:absolute;font-size:8px;font-weight:800;">1</span>`;
      repBtn.style.position = 'relative';
    } else {
      repBtn.innerHTML = iconSvg('repeat');
    }

    document.querySelectorAll('.crate-eq').forEach((eq) => eq.classList.toggle('paused', !isPlaying));
  }

  function updateFxHud() {
    const f = audioEngine.fx;
    const tags = [];
    if (Math.abs(f.rate - 1) > 0.01) tags.push(`${f.rate.toFixed(2)}×`);
    if (!f.preservesPitch) tags.push('TAPE');
    if (f.reverb > 0.02) tags.push('REVERB');
    if (Math.abs(f.bassDb) > 0.4 || Math.abs(f.midDb) > 0.4 || Math.abs(f.highDb) > 0.4) tags.push('EQ');
    if (f.mono) tags.push('MONO');

    const fxEl = document.getElementById('hudFx');
    const sepEl = document.getElementById('hudFxSep');
    fxEl.textContent = tags.join(' · ');
    fxEl.hidden = tags.length === 0;
    sepEl.hidden = tags.length === 0;
    document.getElementById('fxToggle').classList.toggle('active', !fxPanel.hidden || tags.length > 0);
  }

  function renderCrate() {
    const countEl = document.getElementById('crateCount');
    countEl.textContent = String(library.tracks.length);
    countEl.hidden = library.tracks.length === 0;

    const trackWord = library.tracks.length === 1 ? 'track' : 'tracks';
    document.getElementById('crateSubtitle').textContent = library.tracks.length
      ? `${library.tracks.length} ${trackWord} · ${library.sourceLabel || 'Local'}`
      : '100% local · stays on this device';

    document.getElementById('localBeatsReloadBtn').hidden = !library.devBeatsAvailable;

    // Show reconnect banner only if user previously saved a custom folder handle and isn't currently browsing it
    const banner = document.getElementById('reconnectBanner');
    if (library.savedFolder && library.sourceLabel !== library.savedFolder.name) {
      banner.hidden = false;
      document.getElementById('reconnectLabel').textContent = `Folder: "${library.savedFolder.name}"`;
    } else {
      banner.hidden = true;
    }

    const listEl = document.getElementById('crateList');
    const items = library.getFilteredTracks();
    const isPlaying = Boolean(window.state?.playback?.playing);

    if (!items.length) {
      listEl.innerHTML = `<li class="crate-empty">${
        library.tracks.length
          ? 'No tracks match that filter.'
          : 'Click <strong>Open Folder</strong>, drag &amp; drop beats anywhere on the stage, or audition the built-in <strong>Demo Synth Beat</strong>.'
      }</li>`;
      updateDockNowPlaying();
      updateDockTransportState();
      return;
    }

    const frag = document.createDocumentFragment();
    items.forEach(({ track, index, meta }) => {
      const isCurrent = track.id === library.currentTrackId;
      const li = document.createElement('li');
      li.className = `crate-row${isCurrent ? ' active' : ''}`;

      const main = document.createElement('div');
      main.className = 'crate-row-main';
      main.innerHTML = `
        <span class="crate-idx">${
          isCurrent
            ? `<span class="crate-eq${isPlaying ? '' : ' paused'}"><i></i><i></i><i></i></span>`
            : String(index + 1).padStart(2, '0')
        }</span>
        <div class="crate-track-copy">
          <span class="crate-name"></span>
          <span class="crate-sub">
            <span class="crate-badge">${track.source === 'demo' ? 'Demo' : 'Local'}</span>
            <span class="crate-artist-line"></span>
          </span>
        </div>
        <span class="crate-dur">${track.duration ? fmtSec(track.duration) : '—'}</span>
      `;
      main.querySelector('.crate-name').textContent = track.title;
      main.querySelector('.crate-artist-line').textContent = meta.note || track.artist || track.album || '';

      const star = document.createElement('button');
      star.type = 'button';
      star.className = `crate-star${meta.starred ? ' starred' : ''}`;
      star.textContent = meta.starred ? '★' : '☆';
      star.title = meta.starred ? 'Unstar beat' : 'Star beat';
      star.addEventListener('click', (e) => {
        e.stopPropagation();
        library.toggleStar(track.id);
      });
      main.append(star);

      main.addEventListener('click', () => {
        if (isCurrent) {
          audioEngine.ensureContext();
          window.playing?.(!window.state?.playback?.playing);
        } else {
          library.playTrackById(track.id, true);
        }
      });

      li.append(main);

      if (isCurrent) {
        const noteWrap = document.createElement('div');
        noteWrap.className = 'crate-note-row';
        const noteIn = document.createElement('input');
        noteIn.type = 'text';
        noteIn.className = 'crate-note-input';
        noteIn.placeholder = 'Add private note or tag (e.g. 140 BPM, dark trap, keeper)...';
        noteIn.value = meta.note || '';
        noteIn.addEventListener('input', () => library.setNote(track.id, noteIn.value));
        noteWrap.append(noteIn);
        li.append(noteWrap);
      }

      frag.append(li);
    });

    listEl.replaceChildren(frag);
    updateDockNowPlaying();
    updateDockTransportState();
  }

  // Populate 6 visual mode chips in FX panel
  const fxModeGrid = document.getElementById('fxModeGrid');
  VISUAL_MODES.forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fx-mode-chip';
    b.dataset.mode = m.id;
    b.textContent = m.short;
    b.title = m.label;
    b.addEventListener('click', () => setVisualMode(m.id));
    fxModeGrid.append(b);
  });

  // Panel mutual exclusion so right-side panels never stack over each other
  function closeOtherRightPanels(keep) {
    if (keep !== 'fx') { fxPanel.hidden = true; updateFxHud(); }
    if (keep !== 'editor') document.getElementById('editor')?.classList.remove('open');
    if (keep !== 'info') {
      document.getElementById('infoPanel')?.classList.remove('open');
      document.getElementById('infoToggle')?.setAttribute('aria-expanded', 'false');
    }
  }

  document.getElementById('editToggle')?.addEventListener('click', () => closeOtherRightPanels('editor'), true);
  document.getElementById('infoToggle')?.addEventListener('click', () => closeOtherRightPanels('info'), true);

  function toggleCrate(force) {
    const open = typeof force === 'boolean' ? force : !crate.classList.contains('open');
    crate.classList.toggle('open', open);
    app.classList.toggle('crate-open', open);
    document.getElementById('crateToggle').classList.toggle('active', open);
    if (open) {
      closeOtherRightPanels('none');
      wakeCinema();
    }
    // Recalculate waveform & canvas anchor cleanly after layout shift
    setTimeout(() => waveform.resize(), 340);
  }

  function toggleFx(force) {
    const open = typeof force === 'boolean' ? force : fxPanel.hidden;
    if (open) closeOtherRightPanels('fx');
    fxPanel.hidden = !open;
    updateFxHud();
    if (open) wakeCinema();
  }

  document.getElementById('crateToggle').addEventListener('click', () => toggleCrate());
  document.getElementById('closeCrate').addEventListener('click', () => toggleCrate(false));
  document.getElementById('dockThumb').addEventListener('click', () => toggleCrate());

  document.getElementById('fxToggle').addEventListener('click', () => toggleFx());
  document.getElementById('closeFx').addEventListener('click', () => toggleFx(false));

  document.getElementById('beatsModeToggle').addEventListener('click', () => {
    prefs.beatsStageMode = !prefs.beatsStageMode;
    savePrefs(prefs);
    applyBeatsStageMode();
  });

  document.getElementById('cinemaToggle').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {}
  });
  document.addEventListener('fullscreenchange', () => {
    document.getElementById('cinemaToggle').classList.toggle('active', Boolean(document.fullscreenElement));
  });

  // Crate Sources
  document.getElementById('openFolderBtn').addEventListener('click', async () => {
    try {
      const res = await library.openLocalFolder();
      if (res?.unsupported) document.getElementById('fallbackFolderInput').click();
    } catch (err) {
      window.announce?.(err?.message || 'Could not open folder.');
    }
  });

  document.getElementById('fallbackFolderInput').addEventListener('change', (e) => {
    const files = e.target.files;
    if (files?.length) {
      const folderName = files[0].webkitRelativePath?.split('/')[0] || 'Local Folder';
      library.addLocalFiles(files, { replace: true, label: folderName });
    }
    e.target.value = '';
  });

  document.getElementById('addFilesBtn').addEventListener('click', () => {
    document.getElementById('multiFileInput').click();
  });

  document.getElementById('multiFileInput').addEventListener('change', (e) => {
    if (e.target.files?.length) {
      library.addLocalFiles(e.target.files, { replace: false, label: 'Local Crate' });
    }
    e.target.value = '';
  });

  document.getElementById('localBeatsReloadBtn').addEventListener('click', () => {
    library.loadDevLocalBeats();
  });

  document.getElementById('demoBeatBtn').addEventListener('click', () => {
    library.loadDemoBeat();
  });

  document.getElementById('reconnectBtn').addEventListener('click', async () => {
    try {
      await library.reconnectSavedFolder();
    } catch (err) {
      window.announce?.(err?.message || 'Could not reconnect folder.');
    }
  });

  document.getElementById('forgetFolderBtn').addEventListener('click', () => {
    library.forgetSavedFolder();
  });

  // Crate Search, Sort, Filter
  document.getElementById('crateSearch').addEventListener('input', (e) => {
    library.searchQuery = e.target.value;
    renderCrate();
  });
  document.getElementById('crateSort').addEventListener('change', (e) => {
    library.sortBy = e.target.value;
    renderCrate();
  });
  document.getElementById('crateFilters').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]');
    if (!chip) return;
    library.filter = chip.dataset.filter;
    document.querySelectorAll('#crateFilters .crate-chip').forEach((c) => c.classList.toggle('active', c === chip));
    renderCrate();
  });

  // Dock Transport
  document.getElementById('dockPlay').addEventListener('click', () => {
    audioEngine.ensureContext();
    window.playing?.(!window.state?.playback?.playing);
    updateDockTransportState();
  });
  document.getElementById('dockPrev').addEventListener('click', () => handlePrev());
  document.getElementById('dockNext').addEventListener('click', () => library.next(false));
  document.getElementById('dockShuffle').addEventListener('click', () => library.toggleShuffle());
  document.getElementById('dockRepeat').addEventListener('click', () => library.cycleRepeat());
  document.getElementById('dockStar').addEventListener('click', () => {
    if (library.currentTrackId) library.toggleStar(library.currentTrackId);
  });

  // A/B Loop
  document.getElementById('loopABtn').addEventListener('click', () => {
    waveform.setLoopA(audioEl.currentTime || window.state?.playback?.current || 0);
  });
  document.getElementById('loopBBtn').addEventListener('click', () => {
    waveform.setLoopB(audioEl.currentTime || window.state?.playback?.current || 0);
  });
  document.getElementById('loopClearBtn').addEventListener('click', () => waveform.clearLoop());

  const cycleVisual = () => {
    const next = visualStage.cycleMode();
    prefs.visualMode = next.id;
    savePrefs(prefs);
    syncModeLabels();
    window.announce?.(`Visual engine: ${next.label}`);
  };
  document.getElementById('dockModeBtn').addEventListener('click', cycleVisual);
  document.getElementById('hudModeBtn').addEventListener('click', cycleVisual);

  // Volume + Mute
  const dockVol = document.getElementById('dockVol');
  const dockMute = document.getElementById('dockMute');
  function syncVolUi() {
    const silent = audioEngine.fx.muted || audioEngine.fx.volume === 0;
    dockVol.value = silent ? '0' : String(audioEngine.fx.volume);
    dockMute.innerHTML = iconSvg(silent ? 'mute' : 'volume');
  }
  dockVol.addEventListener('input', () => {
    const v = Number(dockVol.value);
    audioEngine.setFx({ volume: v, muted: v === 0 });
    syncVolUi();
  });
  dockMute.addEventListener('click', () => {
    const silent = audioEngine.fx.muted || audioEngine.fx.volume === 0;
    audioEngine.setFx({ muted: !silent, volume: silent && audioEngine.fx.volume === 0 ? 0.85 : audioEngine.fx.volume });
    syncVolUi();
  });

  // FX Sliders & Toggles
  const bindRange = (id, outId, fmtFn, onChange) => {
    const el = document.getElementById(id);
    const out = document.getElementById(outId);
    el.addEventListener('input', () => {
      const v = Number(el.value);
      out.textContent = fmtFn(v);
      onChange(v);
    });
    return (v) => { el.value = String(v); out.textContent = fmtFn(v); };
  };

  bindRange('fxReactivity', 'fxReactivityOut', (v) => `${Math.round(v * 100)}%`, (v) => {
    visualStage.reactivity = v;
    prefs.reactivity = v;
    savePrefs(prefs);
  });
  const setRateUi = bindRange('fxRate', 'fxRateOut', (v) => `${v.toFixed(2)}×`, (v) => {
    audioEngine.setFx({ rate: v });
    updateFxHud();
  });
  const setReverbUi = bindRange('fxReverb', 'fxReverbOut', (v) => `${Math.round(v * 100)}%`, (v) => {
    audioEngine.ensureContext();
    audioEngine.setFx({ reverb: v });
    updateFxHud();
  });
  const setBassUi = bindRange('fxBass', 'fxBassOut', (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) => {
    audioEngine.ensureContext();
    audioEngine.setFx({ bassDb: v });
    updateFxHud();
  });
  const setMidUi = bindRange('fxMid', 'fxMidOut', (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) => {
    audioEngine.ensureContext();
    audioEngine.setFx({ midDb: v });
    updateFxHud();
  });
  const setHighUi = bindRange('fxHigh', 'fxHighOut', (v) => `${v > 0 ? '+' : ''}${v} dB`, (v) => {
    audioEngine.ensureContext();
    audioEngine.setFx({ highDb: v });
    updateFxHud();
  });

  document.getElementById('fxBeatFlash').addEventListener('click', (e) => {
    prefs.beatFlash = !prefs.beatFlash;
    visualStage.beatFlash = prefs.beatFlash;
    e.currentTarget.classList.toggle('active', prefs.beatFlash);
    savePrefs(prefs);
  });
  document.getElementById('fxGrain').addEventListener('click', (e) => {
    prefs.grain = !prefs.grain;
    visualStage.grainEnabled = prefs.grain;
    e.currentTarget.classList.toggle('active', prefs.grain);
    savePrefs(prefs);
  });
  document.getElementById('fxAutoHide').addEventListener('click', (e) => {
    prefs.autoHide = !prefs.autoHide;
    e.currentTarget.classList.toggle('active', prefs.autoHide);
    if (!prefs.autoHide) app.classList.remove('cinema-idle');
    savePrefs(prefs);
  });
  document.getElementById('fxShowHud').addEventListener('click', (e) => {
    prefs.showHud = !prefs.showHud;
    hud.classList.toggle('hidden', !prefs.showHud);
    e.currentTarget.classList.toggle('active', prefs.showHud);
    savePrefs(prefs);
  });

  document.getElementById('fxTapePitch').addEventListener('click', (e) => {
    const nextPreserves = !audioEngine.fx.preservesPitch;
    audioEngine.setFx({ preservesPitch: nextPreserves });
    e.currentTarget.classList.toggle('active', !nextPreserves);
    updateFxHud();
  });
  document.getElementById('fxMono').addEventListener('click', (e) => {
    audioEngine.ensureContext();
    const nextMono = !audioEngine.fx.mono;
    audioEngine.setFx({ mono: nextMono });
    e.currentTarget.classList.toggle('active', nextMono);
    updateFxHud();
  });
  document.getElementById('fxSlowedPreset').addEventListener('click', () => {
    audioEngine.ensureContext();
    audioEngine.applySlowedReverbPreset();
    setRateUi(audioEngine.fx.rate);
    setReverbUi(audioEngine.fx.reverb);
    setBassUi(audioEngine.fx.bassDb);
    setMidUi(audioEngine.fx.midDb);
    setHighUi(audioEngine.fx.highDb);
    document.getElementById('fxTapePitch').classList.add('active');
    updateFxHud();
  });
  document.getElementById('fxResetBtn').addEventListener('click', () => {
    audioEngine.resetFx();
    setRateUi(1);
    setReverbUi(0);
    setBassUi(0);
    setMidUi(0);
    setHighUi(0);
    document.getElementById('fxTapePitch').classList.remove('active');
    document.getElementById('fxMono').classList.remove('active');
    updateFxHud();
  });

  // Shortcuts modal
  document.getElementById('keysHelpBtn').addEventListener('click', () => { keysModal.hidden = false; });
  document.getElementById('closeKeys').addEventListener('click', () => { keysModal.hidden = true; });
  keysModal.addEventListener('click', (e) => { if (e.target === keysModal) keysModal.hidden = true; });

  // Drag & Drop (Files + Whole Folders)
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    dropOverlay.classList.add('visible');
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove('visible');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    dragDepth = 0;
    dropOverlay.classList.remove('visible');

    const items = Array.from(e.dataTransfer?.items || []);
    for (const item of items) {
      if (typeof item.getAsFileSystemHandle === 'function') {
        try {
          const handle = await item.getAsFileSystemHandle();
          if (handle?.kind === 'directory') {
            await library._ingestDirectoryHandle(handle);
            return;
          }
        } catch {}
      }
    }

    const res = await library.addLocalFiles(e.dataTransfer?.files, { replace: false, label: 'Dropped Beats' });
    if (res.lyricFile && typeof window.setLyrics === 'function') {
      const txt = await res.lyricFile.text();
      window.setLyrics(txt);
      prefs.beatsStageMode = false;
      applyBeatsStageMode();
    }
    if (res.imageFile && typeof window.replace === 'function') {
      userUploadedArt = true;
      window.replace('artUrl', res.imageFile);
    }
  }, true);

  // Cinema Auto-Hide Chrome timer
  let idleTimer = 0;
  function wakeCinema() {
    app.classList.remove('cinema-idle');
    clearTimeout(idleTimer);
    if (!prefs.autoHide) return;
    idleTimer = setTimeout(() => {
      const isPlaying = Boolean(window.state?.playback?.playing);
      const modalOpen =
        crate.classList.contains('open') ||
        !fxPanel.hidden ||
        !keysModal.hidden ||
        document.getElementById('editor')?.classList.contains('open') ||
        document.getElementById('infoPanel')?.classList.contains('open');
      if (isPlaying && !modalOpen) app.classList.add('cinema-idle');
    }, 3200);
  }
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) {
    window.addEventListener(ev, wakeCinema, { passive: true });
  }

  // Global Studio Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'Escape') {
      if (!keysModal.hidden) { keysModal.hidden = true; e.stopImmediatePropagation(); return; }
      if (!fxPanel.hidden) { toggleFx(false); e.stopImmediatePropagation(); return; }
      if (crate.classList.contains('open')) { toggleCrate(false); e.stopImmediatePropagation(); return; }
      return;
    }

    const k = e.key.toLowerCase();
    if (k === 'q') { e.preventDefault(); toggleCrate(); }
    else if (k === 'v') { e.preventDefault(); cycleVisual(); }
    else if (k === 'x') { e.preventDefault(); toggleFx(); }
    else if (k === 'b') { e.preventDefault(); document.getElementById('beatsModeToggle').click(); }
    else if (k === 'f') { e.preventDefault(); document.getElementById('cinemaToggle').click(); }
    else if (k === 'n') { e.preventDefault(); library.next(false); }
    else if (k === 'p') { e.preventDefault(); handlePrev(); }
    else if (k === 's') { e.preventDefault(); library.toggleShuffle(); }
    else if (k === 'r') { e.preventDefault(); library.cycleRepeat(); }
    else if (k === 'm') { e.preventDefault(); dockMute.click(); }
    else if (e.key === '[') { e.preventDefault(); waveform.setLoopA(audioEl.currentTime || 0); }
    else if (e.key === ']') { e.preventDefault(); waveform.setLoopB(audioEl.currentTime || 0); }
    else if (e.key === '\\') { e.preventDefault(); waveform.clearLoop(); }
    else if (e.key === '?') { e.preventDefault(); keysModal.hidden = !keysModal.hidden; }
    else if (e.key === 'ArrowRight') {
      e.preventDefault();
      window.setCurrent?.((audioEl.currentTime || window.state?.playback?.current || 0) + 5);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      window.setCurrent?.(Math.max(0, (audioEl.currentTime || window.state?.playback?.current || 0) - 5));
    }
  }, true);

  // Unified 60fps Studio Animation Loop
  let lastBpmText = '';
  let lastCurrStr = '';
  let lastDurStr = '';
  const dockCurrEl = document.getElementById('dockCurrent');
  const dockDurEl = document.getElementById('dockDuration');
  const hudBpmEl = document.getElementById('hudBpm');
  const hudBpmSep = document.getElementById('hudBpmSep');

  function studioTick() {
    const pb = window.state?.playback || { playing: !audioEl.paused, hasAudio: false, current: 0, duration: 0 };
    const isPlaying = Boolean(pb.playing);
    const hasAudio = Boolean(pb.hasAudio);

    if (isPlaying && hasAudio && waveform.loopA !== null && waveform.loopB !== null) {
      if (audioEl.currentTime >= waveform.loopB || audioEl.currentTime < waveform.loopA - 0.15) {
        audioEl.currentTime = waveform.loopA;
      }
    }

    const telemetry = audioEngine.sample(isPlaying, hasAudio);
    const spinOn = window.state?.settings?.spinArtwork !== false;
    visualStage.renderFrame(telemetry, pb, spinOn);

    const curSec = hasAudio ? (audioEl.currentTime || 0) : (pb.current || 0);
    const durSec = hasAudio && Number.isFinite(audioEl.duration) && audioEl.duration > 0
      ? audioEl.duration
      : (pb.duration || 0);

    waveform.setProgress(curSec, durSec);
    waveform.draw(telemetry.energy);

    const cs = fmtSec(curSec);
    const ds = fmtSec(durSec);
    if (cs !== lastCurrStr) { dockCurrEl.textContent = cs; lastCurrStr = cs; }
    if (ds !== lastDurStr) { dockDurEl.textContent = ds; lastDurStr = ds; }

    const curTrack = library.getCurrentTrack();
    const bpmVal = curTrack?.tagBpm || (telemetry.bpm > 0 ? telemetry.bpm : 0);
    const bpmTxt = bpmVal ? `${bpmVal} BPM` : '';
    if (bpmTxt !== lastBpmText) {
      lastBpmText = bpmTxt;
      hudBpmEl.textContent = bpmTxt;
      hudBpmEl.hidden = !bpmTxt;
      hudBpmSep.hidden = !bpmTxt;
    }

    requestAnimationFrame(studioTick);
  }

  hud.classList.toggle('hidden', !prefs.showHud);
  applyBeatsStageMode();
  syncModeLabels();
  syncVolUi();
  updateFxHud();
  library.init({ skipDevAutoLoad });
  requestAnimationFrame(studioTick);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootStudio);
} else {
  bootStudio();
}
