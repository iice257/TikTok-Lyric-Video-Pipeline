// High-DPI 60fps Audio-Reactive Visual Stage for VISUALICER Studio.
// 6 distinct engines automatically harmonized with all 16 VISUALICER dark & light themes.

export const VISUAL_MODES = [
  { id: 'kinetic', label: 'Kinetic Radial', short: 'Kinetic' },
  { id: 'liquid', label: 'Liquid Halo', short: 'Liquid' },
  { id: 'constellation', label: 'Constellation', short: 'Stars' },
  { id: 'scope', label: 'CRT Scope', short: 'Scope' },
  { id: 'monolith', label: 'Monolith Bars', short: 'Monolith' },
  { id: 'pure', label: 'Pure Studio', short: 'Pure' },
];

function parseColor(str, fallback = [226, 102, 74]) {
  if (!str) return fallback;
  const s = str.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const m = s.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (m) return [+m[1], +m[2], +m[3]];
  return fallback;
}

function rgba(rgb, a) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class StudioVisualStage {
  constructor(appEl, ringWrapEl, discEl) {
    this.app = appEl;
    this.ringWrap = ringWrapEl;
    this.disc = discEl;

    // Full-viewport reactive canvas behind the disc/lyrics
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'studioCanvas';
    this.canvas.className = 'studio-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    const shade = appEl.querySelector('.shade');
    if (shade && shade.nextSibling) {
      appEl.insertBefore(this.canvas, shade.nextSibling);
    } else {
      appEl.prepend(this.canvas);
    }
    this.ctx = this.canvas.getContext('2d', { alpha: true });

    // Subtle analog grain overlay
    this.grain = document.createElement('div');
    this.grain.className = 'studio-grain';
    this.grain.setAttribute('aria-hidden', 'true');
    this.canvas.after(this.grain);

    this.mode = 'kinetic';
    this.reactivity = 1.0; // 0.3 .. 1.8
    this.beatFlash = true;
    this.grainEnabled = true;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.time = 0;

    // Physical disc inertia
    this.spinAngle = 0;
    this.spinVelocity = 0;

    // Transient shockwaves & sparks
    this.ripples = [];
    this.sparks = [];
    this.stars = [];
    this.scopeTrail = [];
    this._initStars();

    this.palette = {
      isLight: false,
      bg: [15, 13, 10],
      bg2: [25, 19, 15],
      text: [243, 236, 223],
      accent: [226, 102, 74],
      accent2: [84, 183, 170],
    };

    this.refreshPalette();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  _initStars() {
    this.stars = [];
    for (let i = 0; i < 110; i++) {
      this.stars.push({
        angle: Math.random() * Math.PI * 2,
        radius: 0.22 + Math.random() * 0.85,
        z: 0.25 + Math.random() * 0.95,
        speed: (0.04 + Math.random() * 0.14) * (Math.random() > 0.5 ? 1 : -1),
        size: 1.0 + Math.random() * 2.2,
        hueMix: Math.random(),
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  refreshPalette() {
    const cs = getComputedStyle(document.documentElement);
    const modeAttr = document.documentElement.style.colorScheme || '';
    const bg = parseColor(cs.getPropertyValue('--bg'), [15, 13, 10]);
    const lum = (bg[0] * 0.299 + bg[1] * 0.587 + bg[2] * 0.114) / 255;
    this.palette = {
      isLight: modeAttr === 'light' || lum > 0.55,
      bg,
      bg2: parseColor(cs.getPropertyValue('--bg2'), [25, 19, 15]),
      text: parseColor(cs.getPropertyValue('--text'), [243, 236, 223]),
      accent: parseColor(cs.getPropertyValue('--accent'), [226, 102, 74]),
      accent2: parseColor(cs.getPropertyValue('--accent2'), [84, 183, 170]),
    };
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(this.width * this.dpr));
    this.canvas.height = Math.max(1, Math.floor(this.height * this.dpr));
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  setMode(modeId) {
    if (VISUAL_MODES.some((m) => m.id === modeId)) {
      this.mode = modeId;
      this.scopeTrail = [];
    }
  }

  cycleMode() {
    const idx = VISUAL_MODES.findIndex((m) => m.id === this.mode);
    const next = VISUAL_MODES[(idx + 1) % VISUAL_MODES.length];
    this.setMode(next.id);
    return next;
  }

  // Computes exact screen geometry of the central disc so canvas effects lock pixel-perfectly
  _getAnchor() {
    const r = this.disc.getBoundingClientRect();
    const rw = this.ringWrap.getBoundingClientRect();
    if (r.width > 10) {
      return {
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        discR: r.width / 2,
        ringR: Math.max(r.width * 0.72, rw.width * 0.44),
      };
    }
    const base = Math.min(this.width, this.height) * 0.16;
    return { cx: this.width / 2, cy: this.height * 0.44, discR: base, ringR: base * 1.55 };
  }

  renderFrame(telemetry, playbackState, spinArtworkEnabled) {
    const dt = telemetry.dt || 0.016;
    this.time += dt;

    const gain = this.reactivity;
    const isPlaying = Boolean(playbackState.playing);
    const sub = Math.min(1.5, telemetry.sub * gain);
    const bass = Math.min(1.5, telemetry.bass * gain);
    const mid = Math.min(1.5, telemetry.mid * gain);
    const high = Math.min(1.5, telemetry.high * gain);
    const kick = Math.min(1.4, telemetry.kick * gain);
    const snare = Math.min(1.4, telemetry.snare * gain);
    const energy = Math.min(1.5, telemetry.energy * gain);

    // Physical vinyl spin-up & coast-down inertia
    const targetVel = isPlaying && spinArtworkEnabled ? 15 + energy * 11 : 0; // deg/sec
    const accel = isPlaying ? 4.5 : 2.1;
    this.spinVelocity += (targetVel - this.spinVelocity) * (1 - Math.exp(-dt * accel));
    if (!this.reducedMotion) {
      this.spinAngle = (this.spinAngle + this.spinVelocity * dt) % 360;
    }

    // Drive subtle hardware-accelerated CSS physics on the disc & halo
    const rootStyle = document.documentElement.style;
    const bassScale = this.reducedMotion ? 1 : 1 + Math.min(0.068, sub * 0.032 + kick * 0.036);
    rootStyle.setProperty('--studio-spin', `${this.spinAngle.toFixed(2)}deg`);
    rootStyle.setProperty('--studio-bass-scale', bassScale.toFixed(4));
    rootStyle.setProperty('--studio-energy', Math.min(1, energy).toFixed(3));
    rootStyle.setProperty('--studio-kick', Math.min(1, kick).toFixed(3));
    this.grain.style.opacity = this.grainEnabled ? (this.palette.isLight ? '0.025' : '0.045') : '0';

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    if (this.reducedMotion) return;

    const anchor = this._getAnchor();
    const pal = this.palette;

    // 1. Dynamic ambient radial stage aura (shared across all modes)
    this._drawAmbientAura(ctx, anchor, pal, energy, kick, sub);

    // Spawn kick shockwaves & playhead sparks
    if (this.beatFlash && kick > 0.52 && this.mode !== 'pure') {
      const last = this.ripples[this.ripples.length - 1];
      if (!last || last.life > 0.16) {
        this.ripples.push({
          r: anchor.discR * 1.04,
          maxR: anchor.ringR * (1.85 + kick * 0.45),
          life: 0,
          strength: Math.min(1, kick),
          useAlt: Math.random() > 0.68,
        });
      }
    }

    // Mode-specific renderer
    switch (this.mode) {
      case 'kinetic':
        this._drawKineticRadial(ctx, anchor, pal, telemetry, playbackState, gain, kick, snare, sub);
        break;
      case 'liquid':
        this._drawLiquidHalo(ctx, anchor, pal, telemetry, gain, sub, mid, high, kick);
        break;
      case 'constellation':
        this._drawConstellation(ctx, anchor, pal, telemetry, gain, sub, kick, snare, dt);
        break;
      case 'scope':
        this._drawScope(ctx, anchor, pal, telemetry, gain, sub, kick);
        break;
      case 'monolith':
        this._drawMonolith(ctx, anchor, pal, telemetry, gain, sub, kick);
        break;
      case 'pure':
      default:
        // Ambient aura + subtle CSS breath only
        break;
    }

    // Update & render kick shockwaves
    this._drawRipples(ctx, anchor, pal, dt);
  }

  _drawAmbientAura(ctx, anchor, pal, energy, kick, sub) {
    const { cx, cy, ringR } = anchor;
    const radius = ringR * (2.1 + energy * 0.55 + kick * 0.25);
    const alpha = pal.isLight
      ? 0.07 + energy * 0.1 + kick * 0.06
      : 0.1 + energy * 0.18 + (this.beatFlash ? kick * 0.12 : 0);

    const grad = ctx.createRadialGradient(cx, cy, anchor.discR * 0.35, cx, cy, radius);
    grad.addColorStop(0, rgba(pal.accent, alpha));
    grad.addColorStop(0.45, rgba(pal.accent2, alpha * 0.42));
    grad.addColorStop(1, rgba(pal.accent, 0));

    ctx.save();
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'screen';
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Subtle secondary off-center atmospheric drift
    const driftX = cx + Math.cos(this.time * 0.22) * ringR * 0.45;
    const driftY = cy + Math.sin(this.time * 0.17) * ringR * 0.3;
    const driftR = ringR * (1.45 + sub * 0.4);
    const g2 = ctx.createRadialGradient(driftX, driftY, 0, driftX, driftY, driftR);
    g2.addColorStop(0, rgba(pal.accent2, alpha * 0.35));
    g2.addColorStop(1, rgba(pal.accent2, 0));
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(driftX, driftY, driftR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawRipples(ctx, anchor, pal, dt) {
    if (!this.ripples.length) return;
    ctx.save();
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'lighter';
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.life += dt * 1.35;
      if (rp.life >= 1) {
        this.ripples.splice(i, 1);
        continue;
      }
      const ease = 1 - Math.pow(1 - rp.life, 3);
      const r = rp.r + (rp.maxR - rp.r) * ease;
      const alpha = (1 - rp.life) * (1 - rp.life) * rp.strength * (pal.isLight ? 0.22 : 0.34);
      const col = rp.useAlt ? pal.accent2 : pal.accent;
      ctx.strokeStyle = rgba(col, alpha);
      ctx.lineWidth = Math.max(0.8, (1 - rp.life) * 2.6);
      ctx.beginPath();
      ctx.arc(anchor.cx, anchor.cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawKineticRadial(ctx, anchor, pal, telemetry, playback, gain, kick, snare, sub) {
    const { cx, cy, discR, ringR } = anchor;
    const bins = telemetry.bins;
    const peaks = telemetry.peaks;
    const bladeCount = 96;
    const baseR = discR * 1.12;
    const maxLen = Math.min(54, Math.max(28, (ringR - discR) * 0.96));

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle precision orbital track rings
    ctx.strokeStyle = rgba(pal.text, pal.isLight ? 0.09 : 0.08);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, baseR - 4, 0, Math.PI * 2);
    ctx.stroke();

    // Active audio-reactive radial blades (symmetric mirror feel across left/right)
    const prog = playback.duration > 0 ? playback.current / playback.duration : 0;
    const headAngle = -Math.PI / 2 + prog * Math.PI * 2;

    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'lighter';

    for (let i = 0; i < bladeCount; i++) {
      const angle = -Math.PI / 2 + (i / bladeCount) * Math.PI * 2;
      // Mirror spectrum gracefully around vertical axis so visual balance is symmetrical & musical
      const half = bladeCount / 2;
      const mirrorIdx = i < half ? i : bladeCount - 1 - i;
      const binPos = Math.floor((mirrorIdx / half) * 58);
      const val = Math.min(1.35, (bins[binPos] || 0) * gain);
      const pk = Math.min(1.4, (peaks[binPos] || 0) * gain);

      // Distance from playhead gives extra luminance near current position
      let dAng = Math.abs(((angle - headAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const headBoost = Math.exp(-dAng * 4.5) * (0.28 + snare * 0.35);

      const len = 4 + Math.pow(val, 1.15) * maxLen * (0.95 + kick * 0.25);
      const innerLen = Math.min(discR * 0.14, val * 14);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      const colorT = (mirrorIdx / half) * 0.72 + Math.min(0.28, headBoost);
      const col = mixRgb(pal.accent, pal.accent2, colorT);
      const alpha = (pal.isLight ? 0.25 : 0.28) + Math.min(0.72, val * 0.78 + headBoost * 0.5);

      ctx.strokeStyle = rgba(col, alpha);
      ctx.lineWidth = i % 4 === 0 ? 2.4 : 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cos * (baseR - innerLen), sin * (baseR - innerLen));
      ctx.lineTo(cos * (baseR + len), sin * (baseR + len));
      ctx.stroke();

      // Floating peak-hold dot
      if (pk > 0.12) {
        const pkR = baseR + 7 + Math.pow(pk, 1.15) * maxLen * 1.03;
        ctx.fillStyle = rgba(col, Math.min(0.92, pk * 0.85));
        ctx.beginPath();
        ctx.arc(cos * pkR, sin * pkR, i % 4 === 0 ? 1.8 : 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Playhead ember sparks on transients
    if (telemetry.active && (snare > 0.36 || kick > 0.55) && this.sparks.length < 48) {
      const count = kick > 0.65 ? 3 : 1;
      for (let k = 0; k < count; k++) {
        const spread = (Math.random() - 0.5) * 0.32;
        const a = headAngle + spread;
        const speed = 38 + Math.random() * 95 + kick * 70;
        this.sparks.push({
          x: Math.cos(a) * (baseR + 8),
          y: Math.sin(a) * (baseR + 8),
          vx: Math.cos(a + (Math.random() - 0.5) * 0.4) * speed,
          vy: Math.sin(a + (Math.random() - 0.5) * 0.4) * speed,
          life: 1,
          size: 1.4 + Math.random() * 2.2,
          alt: Math.random() > 0.5,
        });
      }
    }

    const dt = telemetry.dt || 0.016;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= Math.exp(-dt * 2.8);
      sp.vy *= Math.exp(-dt * 2.8);
      sp.life -= dt * 1.45;
      if (sp.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      ctx.fillStyle = rgba(sp.alt ? pal.accent2 : pal.accent, sp.life * 0.85);
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.size * sp.life, 0, Math.PI * 2);
      ctx.fill();
    }

    // Inner bass pressure ring
    ctx.strokeStyle = rgba(pal.accent, (pal.isLight ? 0.14 : 0.2) + sub * 0.42);
    ctx.lineWidth = 1.5 + sub * 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, discR * (1.03 + sub * 0.045), 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  _drawLiquidHalo(ctx, anchor, pal, telemetry, gain, sub, mid, high, kick) {
    const { cx, cy, discR, ringR } = anchor;
    const bins = telemetry.bins;
    const layers = [
      { base: discR * 1.18, amp: Math.min(44, (ringR - discR) * 0.56), col: pal.accent, speed: 0.75, harmonics: 3, alpha: 0.44, fill: 0.12 },
      { base: discR * 1.3, amp: Math.min(52, (ringR - discR) * 0.66), col: pal.accent2, speed: -0.58, harmonics: 5, alpha: 0.35, fill: 0.08 },
      { base: discR * 1.42, amp: Math.min(40, (ringR - discR) * 0.52), col: mixRgb(pal.accent, pal.text, 0.35), speed: 0.42, harmonics: 7, alpha: 0.24, fill: 0.04 },
    ];

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'screen';

    const pts = 72;
    for (let l = 0; l < layers.length; l++) {
      const cfg = layers[l];
      const coords = [];
      for (let i = 0; i < pts; i++) {
        const theta = (i / pts) * Math.PI * 2;
        const binIdx = Math.floor(((i % (pts / 2)) / (pts / 2)) * 42);
        const fVal = (bins[binIdx] || 0) * gain;
        const wave1 = Math.sin(theta * cfg.harmonics + this.time * cfg.speed * 2.2) * (10 + sub * 24);
        const wave2 = Math.cos(theta * (cfg.harmonics + 2) - this.time * cfg.speed * 1.5) * (6 + mid * 20);
        const wave3 = Math.sin(theta * 11 + this.time * 3.1) * high * 12;
        const r = cfg.base + wave1 + wave2 + wave3 + fVal * cfg.amp + kick * 16;
        coords.push([Math.cos(theta) * r, Math.sin(theta) * r]);
      }

      ctx.beginPath();
      for (let i = 0; i < pts; i++) {
        const p0 = coords[i];
        const p1 = coords[(i + 1) % pts];
        const mx = (p0[0] + p1[0]) / 2;
        const my = (p0[1] + p1[1]) / 2;
        if (i === 0) {
          const prev = coords[pts - 1];
          ctx.moveTo((prev[0] + p0[0]) / 2, (prev[1] + p0[1]) / 2);
        }
        ctx.quadraticCurveTo(p0[0], p0[1], mx, my);
      }
      ctx.closePath();

      ctx.fillStyle = rgba(cfg.col, cfg.fill * (0.7 + sub * 0.9));
      ctx.fill();
      ctx.strokeStyle = rgba(cfg.col, Math.min(0.95, cfg.alpha + sub * 0.35 + kick * 0.25));
      ctx.lineWidth = 2.2 - l * 0.4 + kick * 1.6;
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawConstellation(ctx, anchor, pal, telemetry, gain, sub, kick, snare, dt) {
    const { cx, cy, discR, ringR } = anchor;
    const maxSpan = Math.max(this.width, this.height) * 0.56;
    const projected = [];

    ctx.save();
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'lighter';

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const binVal = (telemetry.bins[i % 48] || 0) * gain;
      s.angle += s.speed * dt * (1 + sub * 2.2 + kick * 2.6);
      const radialBreath = 1 + kick * 0.14 * s.z + binVal * 0.16;
      const r = (discR * 1.12 + s.radius * (maxSpan - discR)) * radialBreath;
      const x = cx + Math.cos(s.angle) * r;
      const y = cy + Math.sin(s.angle) * r * (0.76 + s.z * 0.24);
      const size = s.size * (0.75 + s.z * 0.6 + binVal * 1.2 + kick * 0.7);
      const col = mixRgb(pal.accent, pal.accent2, s.hueMix);
      const alpha = Math.min(0.95, (pal.isLight ? 0.28 : 0.34) + s.z * 0.35 + binVal * 0.45);

      projected.push({ x, y, z: s.z, col, alpha, binVal });

      ctx.fillStyle = rgba(col, alpha);
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
    }

    // Connect nearby stars with crisp harmonic filaments
    const maxDist = 105 + snare * 45 + sub * 35;
    const maxDistSq = maxDist * maxDist;
    ctx.lineWidth = 0.85;
    for (let i = 0; i < projected.length; i++) {
      const a = projected[i];
      let links = 0;
      for (let j = i + 1; j < projected.length && links < 3; j++) {
        const b = projected[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < maxDistSq) {
          links++;
          const proximity = 1 - Math.sqrt(dSq) / maxDist;
          const alpha = proximity * (pal.isLight ? 0.16 : 0.22) * (0.65 + (a.binVal + b.binVal) * 0.8 + snare * 0.6);
          ctx.strokeStyle = rgba(a.col, alpha);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    // Orbit ring cue around disc
    ctx.strokeStyle = rgba(pal.accent, 0.22 + sub * 0.35);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR * (1.02 + kick * 0.04), 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  _drawScope(ctx, anchor, pal, telemetry, gain, sub, kick) {
    const { cx, cy, discR, ringR } = anchor;
    const wave = telemetry.wave;

    // Keep short phosphor trail
    const snap = new Float32Array(wave.length);
    snap.set(wave);
    this.scopeTrail.push(snap);
    if (this.scopeTrail.length > 5) this.scopeTrail.shift();

    ctx.save();
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'lighter';

    // 1. Horizontal wide studio oscilloscope ribbon passing cleanly behind the disc
    const spanW = Math.min(this.width * 0.92, 1180);
    const startX = cx - spanW / 2;
    const ampY = Math.min(this.height * 0.18, 120) * gain;

    for (let tIdx = 0; tIdx < this.scopeTrail.length; tIdx++) {
      const buf = this.scopeTrail[tIdx];
      const freshness = (tIdx + 1) / this.scopeTrail.length;
      const isHead = tIdx === this.scopeTrail.length - 1;
      const col = isHead ? pal.accent : pal.accent2;
      ctx.strokeStyle = rgba(col, (pal.isLight ? 0.18 : 0.16) * freshness + (isHead ? 0.55 : 0));
      ctx.lineWidth = isHead ? 2.4 : 1.1;
      ctx.beginPath();
      for (let i = 0; i < buf.length; i++) {
        const u = i / (buf.length - 1);
        // Taper edges smoothly with Hann window
        const env = Math.sin(u * Math.PI);
        const x = startX + u * spanW;
        const y = cy + buf[i] * ampY * env * (1 + kick * 0.35);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // 2. Polar oscilloscope closed ring hugging #disc
    const polarBase = discR * 1.26;
    const polarAmp = (ringR - discR) * 0.95 * gain;
    ctx.strokeStyle = rgba(pal.accent2, (pal.isLight ? 0.45 : 0.65) + sub * 0.3);
    ctx.lineWidth = 2.0 + kick * 1.2;
    ctx.beginPath();
    for (let i = 0; i <= wave.length; i++) {
      const idx = i % wave.length;
      const theta = -Math.PI / 2 + (i / wave.length) * Math.PI * 2;
      const r = polarBase + wave[idx] * polarAmp;
      const x = cx + Math.cos(theta) * r;
      const y = cy + Math.sin(theta) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();

    ctx.restore();
  }

  _drawMonolith(ctx, anchor, pal, telemetry, gain, sub, kick) {
    const bins = telemetry.bins;
    const peaks = telemetry.peaks;
    const barCount = 56;
    const totalW = Math.min(this.width * 0.88, 1080);
    const startX = (this.width - totalW) / 2;
    const slotW = totalW / barCount;
    const barW = Math.max(3, slotW * 0.6);
    const horizonY = this.height - 118;
    const maxH = Math.min(this.height * 0.25, 190);

    ctx.save();
    ctx.globalCompositeOperation = pal.isLight ? 'source-over' : 'screen';

    // Horizon line glow
    const hg = ctx.createLinearGradient(startX, horizonY, startX + totalW, horizonY);
    hg.addColorStop(0, rgba(pal.accent, 0));
    hg.addColorStop(0.5, rgba(pal.accent, 0.25 + sub * 0.45));
    hg.addColorStop(1, rgba(pal.accent2, 0));
    ctx.strokeStyle = hg;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(startX, horizonY);
    ctx.lineTo(startX + totalW, horizonY);
    ctx.stroke();

    const half = barCount / 2;
    for (let i = 0; i < barCount; i++) {
      // Center-out bass monolith symmetry
      const distCenter = Math.abs(i - (half - 0.5)) / half;
      const binIdx = Math.min(63, Math.floor(distCenter * 56));
      const val = Math.min(1.3, (bins[binIdx] || 0) * gain);
      const pk = Math.min(1.35, (peaks[binIdx] || 0) * gain);

      const h = Math.max(2, Math.pow(val, 1.15) * maxH * (1 + kick * 0.16));
      const x = startX + i * slotW + (slotW - barW) / 2;
      const col = mixRgb(pal.accent, pal.accent2, distCenter);

      // Upward architectural monolith
      const grad = ctx.createLinearGradient(x, horizonY - h, x, horizonY);
      grad.addColorStop(0, rgba(col, pal.isLight ? 0.82 : 0.92));
      grad.addColorStop(1, rgba(col, pal.isLight ? 0.14 : 0.2));
      ctx.fillStyle = grad;
      ctx.fillRect(x, horizonY - h, barW, h);

      // Floor reflection
      const refH = h * 0.34;
      const rGrad = ctx.createLinearGradient(x, horizonY, x, horizonY + refH);
      rGrad.addColorStop(0, rgba(col, pal.isLight ? 0.14 : 0.22));
      rGrad.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = rGrad;
      ctx.fillRect(x, horizonY + 1, barW, refH);

      // Peak-hold razor cap
      if (pk > 0.08) {
        const pkY = horizonY - Math.pow(pk, 1.15) * maxH - 4;
        ctx.fillStyle = rgba(col, 0.95);
        ctx.fillRect(x, pkY, barW, 2);
      }
    }

    ctx.restore();
  }
}

// Procedural, theme-harmonized geometric vinyl cover art uniquely seeded from track title.
// Gives every untagged beat its own tactile visual identity without generic gray icons.
export function generateProceduralCoverDataUrl(title, accentHex, accent2Hex, bgHex) {
  const seed = hashString(title || 'VISUALICER');
  const rng = (() => {
    let s = seed || 1;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  })();

  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  const bg = parseColor(bgHex, [18, 16, 14]);
  const a1 = parseColor(accentHex, [226, 102, 74]);
  const a2 = parseColor(accent2Hex, [84, 183, 170]);

  // Deep radial vinyl base
  const g = ctx.createRadialGradient(size * 0.35, size * 0.3, 20, size * 0.5, size * 0.5, size * 0.72);
  g.addColorStop(0, rgba(mixRgb(bg, a1, 0.32), 1));
  g.addColorStop(0.55, rgba(mixRgb(bg, a2, 0.14), 1));
  g.addColorStop(1, rgba(bg, 1));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Fine vinyl micro-grooves
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1;
  for (let r = 82; r < size * 0.49; r += 6) {
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Geometric sleeve motifs unique to this beat
  const motif = seed % 4;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.rotate(rng() * Math.PI * 2);

  if (motif === 0) {
    // Concentric broken orbital arcs
    for (let i = 0; i < 6; i++) {
      const r = 95 + i * 24;
      const start = rng() * Math.PI * 2;
      const span = 0.7 + rng() * 1.9;
      ctx.strokeStyle = rgba(i % 2 === 0 ? a1 : a2, 0.35 + rng() * 0.4);
      ctx.lineWidth = 4 + (i % 3) * 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, r, start, start + span);
      ctx.stroke();
    }
  } else if (motif === 1) {
    // Architectural offset diagonal slices
    for (let i = -5; i <= 5; i++) {
      const w = 10 + rng() * 24;
      ctx.fillStyle = rgba(i % 2 === 0 ? a1 : a2, 0.14 + rng() * 0.24);
      ctx.fillRect(-size, i * 36, size * 2, w);
    }
  } else if (motif === 2) {
    // Radial star/compass shards
    const spokes = 8 + (seed % 9);
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const len = 110 + rng() * 115;
      ctx.strokeStyle = rgba(i % 2 === 0 ? a1 : a2, 0.28 + rng() * 0.45);
      ctx.lineWidth = 2 + rng() * 5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 58, Math.sin(a) * 58);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.stroke();
    }
  } else {
    // Overlapping glowing eclipse discs
    for (let i = 0; i < 4; i++) {
      const ox = (rng() - 0.5) * 140;
      const oy = (rng() - 0.5) * 140;
      const rad = 70 + rng() * 95;
      const lg = ctx.createRadialGradient(ox, oy, 0, ox, oy, rad);
      lg.addColorStop(0, rgba(i % 2 === 0 ? a1 : a2, 0.45));
      lg.addColorStop(1, rgba(i % 2 === 0 ? a1 : a2, 0));
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(ox, oy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Tactile center vinyl label & spindle hole
  ctx.fillStyle = rgba(mixRgb(bg, a1, 0.65), 0.92);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 62, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = rgba(a2, 0.55);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 54, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = rgba(bg, 0.96);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 11, 0, Math.PI * 2);
  ctx.fill();

  return c.toDataURL('image/png');
}
