/*
 * Animated ASCII Portrait
 * ---------------------
 * Turns a photo into ASCII characters on a <canvas> and brings it to life in a
 * cinematic full-window scene: a camera pull-back reveal, breathing, swaying hair,
 * blinking eyes that follow your cursor, a drifting ASCII backdrop with a beam
 * of light, film grain, a soft spotlight under the cursor, and click ripples.
 *
 * Plain JavaScript, no libraries, no build step. MIT licensed.
 */
(() => {
  "use strict";

  // ---------- Settings you can tweak ----------
  // Light → dense. Smooth photographic ASCII ramp for crisp facial shading.
  const RAMP = "  .,:;~-=+*!?#%8@0"; // a space means "leave this spot black"
  const BG_RAMP = " .,:;~-";           // characters for the drifting backdrop
  const SCRAMBLE = "!<>-_\\/[]{}=+*^?#%@$&01";
  const FONT = "'Courier New', ui-monospace, Menlo, monospace";
  const CHAR_ASPECT = 0.6;             // monospace glyph width ÷ height
  const CHAR_SIZE = 4.5;               // character height in px: smaller = clearer portrait detail
  const REVEAL_SECONDS = 3.4;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const canvas = document.getElementById("portrait");
  const ctx = canvas.getContext("2d");

  let settings = window.PORTRAIT_SETTINGS || {};
  let theme = localStorage.getItem("ascii-theme") || "dark"; // "dark" | "paper"
  let image = null;
  let cells = [];        // every visible character of the portrait
  let grid = [];         // grid[row][col] -> cell or null
  let eyes = [];
  let cols = 0, rows = 0, cellW = 0, cellH = 0, offsetX = 0, offsetY = 0;
  let stage = { x: 0, y: 0, w: 0, h: 0 };   // the scene area (the whole window)
  let bg = { cols: 0, rows: 0, w: 0, h: 0, skip: null };
  let mouseRadius = 180;
  let grain = null;
  let startTime = performance.now();
  let debug = false;
  let clearLayer = true; // Subtle feathered photo underlay for crisp facial recognition (toggle with V)
  let photoLayer = null;

  // Birthday celebration & multi-photo playlist state
  const bdayCfg = Object.assign(
    {
      title: "Happy Birthday, My Dear Bestiee! ✨",
      subtitle: "Wishing you endless smiles, laughter, and magic today and always 🎂💖",
      slideSeconds: 9,
      confetti: true,
    },
    window.BIRTHDAY_CONFIG || {}
  );
  let playlist = [];       // [{ src, settings }]
  let currentIndex = 0;
  let isPlaying = true;
  let confettiOn = bdayCfg.confetti !== false;
  const PARTY_COLORS = ["#ffd166", "#ff8fab", "#bde0fe", "#caffbf", "#ffc6ff", "#fdffb6"];
  const confetti = Array.from({ length: 55 }, () => ({
    x: Math.random(), y: Math.random(),
    vy: 0.04 + Math.random() * 0.08,
    vx: (Math.random() - 0.5) * 0.03,
    size: 2 + Math.random() * 3.5,
    rot: Math.random() * 6.28,
    vrot: (Math.random() - 0.5) * 3,
    color: PARTY_COLORS[Math.floor(Math.random() * PARTY_COLORS.length)],
    kind: Math.random() > 0.72 ? "spark" : "ribbon",
  }));
  const bursts = [];       // celebratory bursts on click / slide transition

  // Mouse: raw position, a smoothed position that glides after it, and a 0..1
  // "presence" that fades in and out so the effect never pops.
  const mouse = { x: 0, y: 0, sx: 0, sy: 0, active: false, presence: 0 };
  const gaze = { x: 0, y: 0 };
  const ripples = [];
  const dust = Array.from({ length: 90 }, () => ({
    x: Math.random(), y: Math.random(), s: 0.2 + Math.random() * 0.8, p: Math.random() * 6.28,
  }));

  // ---------- Helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const hash = (a, b, c = 0) => {
    const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };

  // Is point (x, y) inside the polygon [[x, y], ...]?
  const pointInPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  // ---------- Layout: the portrait framed inside the window ----------
  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stage = { x: 0, y: 0, w: W, h: H };
    if (!image) return;

    // The scene fills the whole window: no bars or frame, the backdrop runs edge to edge.
    stage = { x: 0, y: 0, w: W, h: H };

    // Portrait fills the frame height and runs off the bottom edge, like a film close-up.
    const imgAspect = image.width / image.height;
    const portraitH = W >= H ? stage.h * (imgAspect > 1 ? 1.0 : 1.1) : Math.min(stage.h * 0.9, (stage.w * 0.96) / imgAspect);
    rows = clamp(Math.round(portraitH / CHAR_SIZE), 80, 260);   // high-detail ASCII grid so face is clearly visible
    cols = Math.round((rows * imgAspect) / CHAR_ASPECT);
    cellH = portraitH / rows; cellW = cellH * CHAR_ASPECT;
    offsetX = stage.x + (stage.w - cols * cellW) / 2;
    offsetY = W >= H ? stage.y + stage.h * 0.04 : stage.y + (stage.h - rows * cellH) / 2;
    mouseRadius = Math.max(100, stage.h * 0.16);

    // Shrink the photo to one pixel per character and read the pixels.
    const off = document.createElement("canvas");
    off.width = cols; off.height = rows;
    const octx = off.getContext("2d", { willReadFrequently: true });
    octx.imageSmoothingQuality = "high";
    octx.drawImage(image, 0, 0, cols, rows);
    const px = octx.getImageData(0, 0, cols, rows).data;
    const lumAt = (c, r) => {
      const j = (clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)) * 4;
      return (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
    };
    const localMean = (c, r) => {
      let sum = 0, n = 0;
      for (let y = r - 2; y <= r + 2; y++) for (let x = c - 4; x <= c + 4; x++) { sum += lumAt(x, y); n++; }
      return sum / n;
    };

    // Keep photo background intact (only skip truly transparent pixels).
    const isBackdrop = (c, r) => px[(r * cols + c) * 4 + 3] < 80;
    const bgMask = new Uint8Array(cols * rows);
    const stack = [];
    for (let c = 0; c < cols; c++) stack.push(c, 0, c, rows - 1);
    for (let r = 0; r < rows; r++) stack.push(0, r, cols - 1, r);
    while (stack.length) {
      const r = stack.pop(), c = stack.pop();
      if (c < 0 || r < 0 || c >= cols || r >= rows || bgMask[r * cols + c] || !isBackdrop(c, r)) continue;
      bgMask[r * cols + c] = 1;
      stack.push(c + 1, r, c - 1, r, c, r + 1, c, r - 1);
    }
    const bgAt = (c, r) => c < 0 || r < 0 || c >= cols || r >= rows ? r < rows : bgMask[r * cols + c];

    const hand = settings.hand && settings.hand.length > 2 ? settings.hand : null;
    const fingers = (settings.fingers || []).map((line) => line.map(([x, y]) => [x * cols, y * rows]));
    // Distance from cell (c, r) to a finger line, plus position along it (0..1).
    const distToLine = (c, r, pts) => {
      let best = 1e9, bestU = 0, total = 0, run = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
        const k = clamp(((c - ax) * dx + (r - ay) * dy) / len2, 0, 1);
        const d = Math.hypot((ax + dx * k - c) * CHAR_ASPECT, ay + dy * k - r);
        if (d < best) { best = d; bestU = (run + k * len) / total; }
        run += len;
      }
      return [best, bestU];
    };

    const face = settings.face || { x: 0.5, y: 0.35, w: 0.22, h: 0.28 };
    const fcx = face.x * cols, fcy = face.y * rows;
    cells = []; grid = Array.from({ length: rows }, () => new Array(cols).fill(null));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 4;
        // Skip the background, and trim one cell off its edge to remove halos.
        if (bgAt(c, r) || bgAt(c - 1, r) || bgAt(c + 1, r) || bgAt(c, r - 1) || bgAt(c, r + 1)) continue;
        const R = px[i], G = px[i + 1], B = px[i + 2];
        // Brightness, with gentle local contrast so eyes, nose, and lips stay clear without clipping.
        const base = lumAt(c, r);
        const detail = base - localMean(c, r);
        const inHand = hand && pointInPoly(c / cols, r / rows, hand);
        const lum = clamp(base + detail * 0.7, 0, 1);

        const cell = { c, r, R, G, B, lum };
        // Face oval distance (1 = on the edge). Hair = darker cells outside the face.
        const fd = Math.hypot((c - fcx) / (face.w * cols), (r - fcy) / (face.h * rows));
        const onBody = (settings.body || []).some((poly) => pointInPoly(c / cols, r / rows, poly));
        cell.hair = fd > 1 && lum < 0.33 && !onBody ? clamp((fd - 1) * 1.4, 0, 1) * smooth(fcy - face.h * rows, rows * 0.7, r) : 0;
        cell.body = r / rows;   // 0 at the top → 1 at the bottom (used for breathing)
        // Reveal from the face outwards, with a little randomness.
        cell.delay = 0.4 + clamp(fd / 3.2, 0, 1) * (REVEAL_SECONDS - 1.2) + hash(c, r) * 0.6;
        cell.seed = hash(r, c, 7);
        if (inHand && fingers.length) {
          // Find the nearest finger line (distance in character heights) and how far along it we are.
          let d1 = 1e9, d2 = 1e9, best = -1, along = 0;
          fingers.forEach((line, fi) => {
            const [d, u] = distToLine(c, r, line);
            if (d < d1) { d2 = d1; d1 = d; best = fi; along = u; } else if (d < d2) d2 = d;
          });
          if (d1 < 2.2) {
            cell.finger = best;                 // which finger (0 = index)
            cell.along = along;                 // 0 at the knuckle → 1 at the tip
            cell.crease = d2 - d1 < 0.6;        // halfway between two fingers = the gap
            cell.core = d1 < 0.7;               // the middle of the finger
          }
        }
        if (cell.hair) {
          // Split hair into thin strands that follow the hair's gentle curve.
          // Every strand gets its own speed, swing and timing so they move independently.
          const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
          cell.sPhase = hash(strand, 1) * 6.283;
          cell.sSpeed = 0.6 + hash(strand, 2) * 0.8;
          // Only some strands catch the wind: about 1 in 4, plus loose strands at the outer
          // edge on the windward side. The rest stay almost still, like real hair.
          // (worked out below, once we know which cells are at the edge)
          cell.strand = strand;
          cell.windSide = smooth(face.x - 0.05, face.x + 0.3, c / cols);   // 0 = sheltered side
        }
        cells.push(cell);
        grid[r][c] = cell;
      }
    }

    // Backdrop grid: bigger, faint characters. Skip spots hidden behind the portrait.
    bg.h = cellH * 2; bg.w = bg.h * CHAR_ASPECT;
    bg.cols = Math.ceil(stage.w / bg.w); bg.rows = Math.ceil(stage.h / bg.h);
    bg.skip = new Uint8Array(bg.cols * bg.rows);
    for (let r = 0; r < bg.rows; r++) for (let c = 0; c < bg.cols; c++) {
      const gc = Math.floor((stage.x + (c + 0.5) * bg.w - offsetX) / cellW);
      const gr = Math.floor((stage.y + (r + 0.5) * bg.h - offsetY) / cellH);
      if (grid[gr] && grid[gr][gc]) bg.skip[r * bg.cols + c] = 1;
    }

    // Stretch the tones so the darkest 3% and brightest 3% use the full ramp.
    const sorted = cells.map((k) => k.lum).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.03)] || 0, hi = sorted[Math.floor(sorted.length * 0.97)] || 1;
    for (const k of cells) if (!k.hand) k.lum = clamp((k.lum - lo) / (hi - lo || 1), 0, 1);

    // Soft 14px border feather so the full photo (person + background) stays sharp and clear.
    const FEATHER = Math.max(3, Math.round(14 / cellH));
    const dist = new Float32Array(cols * rows).fill(FEATHER);
    const queue = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (bgMask[i]) { dist[i] = 0; queue.push(i); }
      else {
        const edge = Math.min(c + 1, cols - c, r + 1, rows - r);   // distance to the photo's border
        if (edge < FEATHER) { dist[i] = edge; queue.push(i); }
      }
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], c = i % cols, r = (i / cols) | 0, d = dist[i] + 1;
      if (d >= FEATHER) continue;
      for (const j of [c > 0 ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, r > 0 ? i - cols : -1, r < rows - 1 ? i + cols : -1]) {
        if (j >= 0 && dist[j] > d) { dist[j] = d; queue.push(j); }
      }
    }
    for (const k of cells) {
      const f = smooth(0, FEATHER, dist[k.r * cols + k.c]);
      k.fade = f;
      if (k.hair) {
        const loose = f < 0.9;
        const active = hash(k.strand, 4) > 0.75 || (loose && hash(k.strand, 5) > 0.4);
        k.sAmp = active ? (0.6 + hash(k.strand, 3) * 0.9) * (0.3 + 0.7 * k.windSide) : 0.08;
      }
    }

    // Build a feathered soft-edge photo layer so the clarity boost melts into the backdrop with no border.
    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = cols; maskCanvas.height = rows;
    const mctx = maskCanvas.getContext("2d");
    const mImg = mctx.createImageData(cols, rows);
    for (let i = 0; i < cols * rows; i++) {
      const a = Math.round(smooth(0, FEATHER, dist[i]) * 255);
      mImg.data[i * 4 + 3] = a;
    }
    mctx.putImageData(mImg, 0, 0);

    // Full-HD soft-edge photo layer so her face & background are crystal clear.
    const pCanvas = document.createElement("canvas");
    const ph = Math.min(1600, Math.max(image.height, Math.round(portraitH * 2)));
    pCanvas.height = ph;
    pCanvas.width = Math.max(1, Math.round(ph * imgAspect));
    const pctx = pCanvas.getContext("2d");
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = "high";
    pctx.drawImage(image, 0, 0, pCanvas.width, pCanvas.height);
    pctx.globalCompositeOperation = "destination-in";
    pctx.drawImage(maskCanvas, 0, 0, pCanvas.width, pCanvas.height);
    photoLayer = pCanvas;

    addFlyaways();
    applyTheme();
    buildEyes();
  }

  // Flyaway hairs: thin strands that reach out over the photo's white background.
  // They are only a pixel or two wide, so we look at the photo in finer detail (4×4 samples
  // per character), measure how much of each background spot is covered by dark hair, and
  // work out which way the strand runs so it can be drawn as - / | \ .
  function addFlyaways() {
    const SUB = 4, w = cols * SUB, h = rows * SUB;
    const hi = document.createElement("canvas");
    hi.width = w; hi.height = h;
    const hctx = hi.getContext("2d", { willReadFrequently: true });
    hctx.drawImage(image, 0, 0, w, h);
    const d = hctx.getImageData(0, 0, w, h).data;
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const j = i * 4;
      if (d[j + 3] < 128) continue;
      if ((0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255 < 0.8) dark[i] = 1;
    }
    const face = settings.face || { x: 0.5 };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c]) continue;   // already a normal character
        // Skip spots touching the hair's solid edge, otherwise the edge itself would be traced
        // as an outline. Real flyaways reach further out than that.
        let touching = false;
        for (let y = r - 1; y <= r + 1 && !touching; y++) for (let x = c - 1; x <= c + 1; x++) if (grid[y]?.[x]) { touching = true; break; }
        if (touching) continue;
        // How much of this spot is hair, and the average hair colour.
        let n = 0, R = 0, G = 0, B = 0;
        for (let y = r * SUB; y < (r + 1) * SUB; y++) for (let x = c * SUB; x < (c + 1) * SUB; x++) {
          const i = y * w + x;
          if (dark[i]) { n++; R += d[i * 4]; G += d[i * 4 + 1]; B += d[i * 4 + 2]; }
        }
        const cover = n / (SUB * SUB);
        if (cover < 0.06 || cover > 0.55) continue;   // thin strands only, not solid hair
        // Direction of the strand: spread of dark samples in a 3×3-character window.
        let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
        for (let y = (r - 1) * SUB; y < (r + 2) * SUB; y++) for (let x = (c - 1) * SUB; x < (c + 2) * SUB; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h || !dark[y * w + x]) continue;
          const X = x * CHAR_ASPECT, Y = y;   // undo the narrow character shape
          m++; sx += X; sy += Y; sxx += X * X; syy += Y * Y; sxy += X * Y;
        }
        const mx = sx / m, my = sy / m;
        const cxx = sxx / m - mx * mx, cyy = syy / m - my * my, cxy = sxy / m - mx * my;
        const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);           // strand direction
        const spread = Math.sqrt((cxx - cyy) ** 2 + 4 * cxy * cxy) / (cxx + cyy + 1e-6);
        let ch = "~";
        if (spread > 0.35) {
          const a = ((angle % Math.PI) + Math.PI) % Math.PI;          // 0..π, y points down
          ch = a < Math.PI / 8 || a > (7 * Math.PI) / 8 ? "-" : a < (3 * Math.PI) / 8 ? "\\" : a < (5 * Math.PI) / 8 ? "|" : "/";
        }
        const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
        cells.push({
          c, r, R: R / n, G: G / n, B: B / n, lum: 0.3, wisp: ch,
          fade: clamp(cover * 2.2, 0.25, 0.85),          // thin strands are faint
          hair: 1, strand, body: r / rows,
          sPhase: hash(strand, 1) * 6.283, sSpeed: 0.6 + hash(strand, 2) * 0.8,
          // Flyaways always catch the wind, more on the windward side.
          sAmp: (0.7 + hash(strand, 3) * 0.8) * (0.4 + 0.6 * smooth(face.x - 0.05, face.x + 0.3, c / cols)),
          delay: 0.4 + (REVEAL_SECONDS - 1.2) + hash(c, r) * 0.6, seed: hash(r, c, 7),
        });
      }
    }
  }

  // Character + colour for every cell depend on the theme.
  function applyTheme() {
    document.body.dataset.theme = theme;
    for (const cell of cells) {
      const { lum, R, G, B } = cell;
      // Balanced tonal curve so facial features stay shaded instead of solid blocks.
      const n = clamp(((theme === "dark" ? lum : 1 - lum) - 0.02) / 0.96, 0, 1);
      // Dark hair still gets light strokes; edge characters get lighter so the outline dissolves.
      const ink = clamp(0.06 + 0.94 * Math.pow(n, 1.15), 0, 1) * (0.45 + 0.55 * cell.fade);
      cell.ink = ink;
      cell.ch = cell.wisp || RAMP[clamp(Math.round(ink * (RAMP.length - 1)), 0, RAMP.length - 1)];

      // Colour: the photo's own colour, slightly enhanced, preserving full shadow-to-highlight contrast.
      const grey = (R + G + B) / 3, sat = 1.25;
      let r = grey + (R - grey) * sat, g = grey + (G - grey) * sat, b = grey + (B - grey) * sat;
      const m = Math.max(r, g, b, 1);
      const value = theme === "dark" ? 45 + ink * 210 : 100 - ink * 95;
      r = clamp((r / m) * value, 0, 255) | 0; g = clamp((g / m) * value, 0, 255) | 0; b = clamp((b / m) * value, 0, 255) | 0;
      cell.color = `rgb(${r},${g},${b})`;
    }
    // Film grain texture, made once.
    grain = document.createElement("canvas");
    grain.width = grain.height = 160;
    const g = grain.getContext("2d");
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grain = ctx.createPattern(grain, "repeat");
  }

  // Collect the cells inside each eye so we can blink and move the pupils.
  function buildEyes() {
    eyes = (settings.eyes || []).map((e) => {
      const cx = e.x * cols, cy = e.y * rows, rx = (e.w * cols) / 2, ry = Math.max((e.h * rows) / 2, 1.5);
      const list = [];
      for (let r = Math.floor(cy - ry); r <= Math.ceil(cy + ry); r++) {
        for (let c = Math.floor(cx - rx); c <= Math.ceil(cx + rx); c++) {
          const cell = grid[r] && grid[r][c];
          if (!cell) continue;
          const u = (c - cx) / rx, v = (r - cy) / ry;
          if (u * u + v * v <= 1) { cell.eye = { u, v }; list.push(cell); }
        }
      }
      // Eyelid colour = skin just above the eye.
      const lid = grid[Math.round(cy - ry - 1.5)]?.[Math.round(cx)] || list[0];
      for (const cell of list) cell.eye.lid = lid;
      return { cells: list, cx, cy, rx, ry };
    });
  }

  // 0 = open, 1 = closed. Blinks every few seconds, sometimes twice.
  function blinkAmount(t) {
    const period = 4.2;
    const n = Math.floor(t / period);
    const local = t - n * period - hash(n, 3) * 1.5;
    const one = (x) => (x > 0 && x < 0.22 ? Math.sin((x / 0.22) * Math.PI) : 0);
    return Math.max(one(local), hash(n, 9) > 0.7 ? one(local - 0.3) : 0);
  }

  // ---------- Draw one frame ----------
  function frame(now) {
    requestAnimationFrame(frame);
    const W = window.innerWidth, H = window.innerHeight;
    const t = (now - startTime) / 1000;
    const motion = calib && !calib.done ? 0 : reduceMotion ? 0.2 : 1;   // hold still during set-up
    const dark = theme === "dark";
    const S = stage;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(S.x, S.y, S.w, S.h); ctx.clip();
    ctx.fillStyle = dark ? "#050505" : "#f2f2f2";
    ctx.fillRect(S.x, S.y, S.w, S.h);
    if (!cells.length) { ctx.restore(); return; }

    // Smooth mouse: glide toward the pointer, fade in/out.
    mouse.sx += (mouse.x - mouse.sx) * 0.14;
    mouse.sy += (mouse.y - mouse.sy) * 0.14;
    mouse.presence += ((mouse.active ? 1 : 0) - mouse.presence) * 0.06;

    drawBackdrop(t, motion, dark);

    // Camera: starts close on the eyes and pulls back during the reveal,
    // then keeps a slow drift and gentle push-in.
    const face = settings.face || { x: 0.5, y: 0.35 };
    const eyeY = eyes.length ? eyes[0].cy / rows : face.y;
    const intro = easeOut(t / (REVEAL_SECONDS + 1.6));
    const fx = offsetX + face.x * cols * cellW;
    const fy = offsetY + (eyeY + (face.y - eyeY) * intro) * rows * cellH;
    const zoom = (1 + (1 - intro) * 0.9 * motion) *
                 (1 + motion * 0.05 * smooth(REVEAL_SECONDS, REVEAL_SECONDS + 5, t) * (0.5 - 0.5 * Math.cos(t * 0.14)));
    const driftX = Math.sin(t * 0.21) * 8 * motion, driftY = Math.cos(t * 0.17) * 5 * motion;
    const breathe = Math.sin(t * 1.25) * motion;  // ~12 breaths a minute
    ctx.save();
    ctx.translate(fx + driftX, fy + driftY);
    ctx.scale(zoom, zoom);
    ctx.translate(-fx, -fy);

    // Screen → portrait space (so the cursor lines up even while zoomed).
    const toWorld = (sx, sy) => [(sx - fx - driftX) / zoom + fx, (sy - fy - driftY) / zoom + fy];
    const [mx, my] = toWorld(mouse.sx, mouse.sy);
    const R = mouseRadius / zoom, pres = mouse.presence;

    // Soft spotlight under the cursor.
    if (pres > 0.01) {
      const spot = ctx.createRadialGradient(mx, my, 0, mx, my, R * 1.3);
      spot.addColorStop(0, dark ? `rgba(255,255,255,${0.12 * pres})` : `rgba(255,255,255,${0.5 * pres})`);
      spot.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = spot;
      ctx.fillRect(mx - R * 1.3, my - R * 1.3, R * 2.6, R * 2.6);
    }

    // Eyes follow the cursor (or wander when idle).
    const eyeMidX = offsetX + (eyes.length ? eyes.reduce((s, e) => s + e.cx, 0) / eyes.length : 0) * cellW;
    const eyeMidY = offsetY + (eyes.length ? eyes[0].cy : 0) * cellH;
    const wanderX = Math.sin(t * 0.4) * 0.4, wanderY = Math.sin(t * 0.3) * 0.2;
    const targetX = wanderX + (clamp((mx - eyeMidX) / 300, -1, 1) - wanderX) * pres;
    const targetY = wanderY + (clamp((my - eyeMidY) / 300, -1, 1) - wanderY) * pres;
    gaze.x += (targetX - gaze.x) * 0.08; gaze.y += (targetY - gaze.y) * 0.08;
    const blink = blinkAmount(t);
    const wind = settings.wind || { x: 1, y: 0 };
    const chestX = offsetX + cols * cellW * 0.5;

    for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t > 2.5) ripples.splice(i, 1);
    const rippleWorld = ripples.map((rp) => { const [x, y] = toWorld(rp.x, rp.y); return { x, y, age: t - rp.t }; });

    if (clearLayer && photoLayer) {
      const revealAlpha = smooth(0.3, REVEAL_SECONDS * 0.65, t);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.filter = "brightness(1.06) contrast(1.04)";
      ctx.globalAlpha = revealAlpha;
      ctx.drawImage(photoLayer, offsetX, offsetY, cols * cellW, rows * cellH);
      ctx.restore();
    }

    ctx.font = `600 ${cellH * 1.05}px ${FONT}`;
    ctx.textBaseline = "top";
    let lastStyle = "";
    const glowing = [];   // characters to re-draw with a light overlay
    const asciiMix = clearLayer ? 0.06 : 1.0;

    for (const cell of cells) {
      // Reveal: characters scramble, then settle cleanly into the crisp photo.
      const p = (t - cell.delay) / 0.7;
      if (p <= 0) continue;
      let ch = cell.ch, color = cell.color, alpha = cell.fade * (p < 1 ? 0.78 : asciiMix);
      if (p < 1) {
        alpha *= p;
        ch = SCRAMBLE[(Math.floor(t * 30 + cell.seed * 100)) % SCRAMBLE.length];
      }

      let x = offsetX + cell.c * cellW;
      let y = offsetY + cell.r * cellH;
      let glow = 0;

      // Shoulders rise and fall a little with each breath.
      // Breathing moves the whole lower body: the chest rises, widens slightly and settles,
      // and the shoulders sway a touch from side to side.
      const lower = smooth(0.45, 1, cell.body);
      y -= breathe * 3.2 * lower;
      x += (x - chestX) * 0.006 * breathe * lower + Math.sin(t * 0.55) * 1.6 * lower * motion;

      // Hair sways like it is caught in a soft breeze.
      // Hair: gusts push the strands that catch the wind in the wind's direction,
      // then they settle back. The push grows toward the tips.
      if (cell.hair) {
        const w = cell.hair * motion * cell.sAmp;
        const sp = cell.sSpeed, ph = cell.sPhase;
        const gust = Math.pow(0.5 + 0.5 * Math.sin(t * sp + ph - cell.r * 0.09), 2);   // 0..1
        const flutter = Math.sin(t * sp * 3.1 + cell.r * 0.35 + ph * 2) * 0.25;
        x += (wind.x * gust * 2.4 + flutter) * w * cellW;
        y += (wind.y * gust * 2.4) * w * cellH * 0.6;
      }

      // Fingers: a dark gap between them, a brighter core, and a glint that runs
      // from knuckle to fingertip, one finger after another.
      if (cell.finger !== undefined && p >= 1) {
        if (cell.crease) { ch = ":"; alpha *= 0.5; }
        else {
          if (cell.core) ch = "@";
          const wave = (t * 0.7 - cell.finger * 0.18) % 2.5;         // each finger a little later
          const glint = 1 - Math.abs(wave * 1.6 - cell.along) * 4;      // bright spot sliding along
          glow = Math.max(glow, cell.core ? 0.25 : 0.1, glint > 0 ? glint * 0.9 : 0);
        }
      }

      // Eyes: move pupils toward the gaze, close the lids when blinking.
      if (cell.eye && p >= 1) {
        const src = grid[cell.r - Math.round(gaze.y)]?.[cell.c - Math.round(gaze.x * 2)];
        if (src && src.eye && Math.abs(cell.eye.u) < 0.85) { ch = src.ch; color = src.color; }
        const lidLine = -1 + 2.2 * blink;   // lid moves from top (-1) to bottom
        if (cell.eye.v < lidLine - 0.35) { ch = cell.eye.lid.ch; color = cell.eye.lid.color; }
        else if (cell.eye.v < lidLine + 0.35 && blink > 0.05) { ch = "-"; color = dark ? "#2a2a2a" : "#111"; }
      }

      // Cursor: soft water-like ripples that keep rolling outward from the pointer.
      if (pres > 0.01) {
        const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
        if (d2 < R * R) {
          const d = Math.sqrt(d2) || 1;
          const f = Math.pow(1 - d2 / (R * R), 2) * pres;        // fades out toward the edge
          const wave = Math.sin(d * 0.09 - t * 6);               // rings moving outward
          const push = wave * f * 4.5 * motion;                  // small, subtle movement
          x += (dx / d) * push; y += (dy / d) * push;
          glow = Math.max(0, wave) * f * 0.6;                   // crests catch the light
        }
      }

      // Click ripples: an expanding ring that lifts and lights the characters.
      for (const rp of rippleWorld) {
        const radius = rp.age * 420;
        const rdx = x - rp.x, rdy = y - rp.y, rd = Math.hypot(rdx, rdy);
        const band = 1 - Math.abs(rd - radius) / 50;
        if (band > 0) {
          const k = band * band * (1 - rp.age / 2.5);
          x += (rdx / (rd || 1)) * k * 10; y += (rdy / (rd || 1)) * k * 10;
          glow = Math.max(glow, k);
        }
      }

      // Shimmer: a few random characters twinkle each moment.
      if (p >= 1 && hash(cell.c, cell.r, Math.floor(t * 4)) > 0.996) glow = Math.max(glow, 0.6);

      if (ch === " ") continue;
      if (color + alpha !== lastStyle) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha; lastStyle = color + alpha;
      }
      ctx.fillText(ch, x, y);
      if (glow > 0.03) glowing.push(ch, x, y, glow * cell.fade);
    }

    // Light overlay for glowing characters: fades smoothly with the glow amount.
    ctx.fillStyle = dark ? "#ffffff" : "#000000";
    for (let i = 0; i < glowing.length; i += 4) {
      ctx.globalAlpha = Math.min(1, glowing[i + 3] * 0.8);
      ctx.fillText(glowing[i], glowing[i + 1], glowing[i + 2]);
    }
    ctx.globalAlpha = 1;

    if (debug) {   // press D to check eye/face positions against the photo
      ctx.globalAlpha = 0.4;
      ctx.drawImage(image, offsetX, offsetY, cols * cellW, rows * cellH);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "lime"; ctx.lineWidth = 1;
      const f = settings.face || {};
      ctx.beginPath();
      ctx.ellipse(offsetX + f.x * cols * cellW, offsetY + f.y * rows * cellH, f.w * cols * cellW, f.h * rows * cellH, 0, 0, 6.29);
      for (const e of eyes) { ctx.moveTo(offsetX + (e.cx + e.rx) * cellW, offsetY + e.cy * cellH); ctx.ellipse(offsetX + e.cx * cellW, offsetY + e.cy * cellH, e.rx * cellW, e.ry * cellH, 0, 0, 6.29); }
      for (const poly of settings.body || []) {
        poly.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
        ctx.closePath();
      }
      for (const line of settings.fingers || []) {
        line.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
      }
      if (settings.hand) {
        settings.hand.forEach(([hx, hy], i) => ctx[i ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
        ctx.closePath();
      }
      ctx.stroke();
    }
    ctx.restore();

    if (dark && !clearLayer) drawBloom(W, H);
    drawLens(t, dark);
    if (confettiOn && cells.length) drawBirthdayEffects(W, H, t);
    ctx.restore();

    // Auto-advance playlist when 2+ photos are loaded
    if (playlist.length > 1 && isPlaying && !calib && t >= bdayCfg.slideSeconds) {
      nextSlide(1);
    }
  }

  function spawnBurst(cx, cy, count = 26) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.35;
      const spd = 60 + Math.random() * 190;
      bursts.push({
        x: cx, y: cy,
        vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 30,
        life: 0, maxLife: 1.1 + Math.random() * 0.7,
        size: 2 + Math.random() * 2.5,
        color: PARTY_COLORS[i % PARTY_COLORS.length],
      });
    }
  }

  function drawBirthdayEffects(W, H, t) {
    // 1. Gentle floating birthday ribbons & sparkles
    for (const p of confetti) {
      const y = ((p.y + t * p.vy) % 1.08) - 0.04;
      const x = (p.x + Math.sin(t * 1.1 + p.rot) * 0.025 + t * p.vx + 10) % 1;
      const px = x * W, py = y * H;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot + t * p.vrot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = 0.65;
      if (p.kind === "spark") {
        ctx.fillText("✦", -p.size, -p.size);
      } else {
        ctx.fillRect(-p.size, -p.size * 0.45, p.size * 2, p.size * 0.9);
      }
      ctx.restore();
    }
    // 2. Click / slide-change sparkle bursts
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      b.life += 0.016;
      if (b.life >= b.maxLife) { bursts.splice(i, 1); continue; }
      const k = 1 - b.life / b.maxLife;
      const bx = b.x + b.vx * b.life;
      const by = b.y + b.vy * b.life + 90 * b.life * b.life;
      ctx.save();
      ctx.globalAlpha = k;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(bx, by, b.size * k, 0, 6.283);
      ctx.fill();
      ctx.restore();
    }
  }

  // Faint drifting ASCII "fog" behind the portrait, brighter inside a beam of light.
  function drawBackdrop(t, motion, dark) {
    const S = stage;
    ctx.font = `${bg.h * 0.95}px ${FONT}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = dark ? "rgb(200,200,200)" : "rgb(90,90,90)";
    const tm = t * motion;
    const fade = smooth(0, 1.5, t);
    for (let r = 0; r < bg.rows; r++) {
      for (let c = 0; c < bg.cols; c++) {
        if (bg.skip[r * bg.cols + c]) continue;
        // Layered waves = cheap smooth noise.
        const n = Math.sin(c * 0.09 + tm * 0.35) + Math.sin(r * 0.15 - tm * 0.25 + c * 0.03) +
                  Math.sin((c + r) * 0.05 + tm * 0.2);
        const v = (n + 3) / 6;                                   // 0..1
        // Diagonal beam from the top-left corner.
        const u = c / bg.cols, w = r / bg.rows;
        const beam = Math.exp(-Math.pow((u - 0.15 - w * 0.55) * 4.2, 2)) * (1 - w * 0.5);
        const level = v * (0.35 + beam * 0.9);
        if (level < 0.26) continue;
        ctx.globalAlpha = fade * clamp((level - 0.26) * (dark ? 0.9 : 0.6), 0, 0.45);
        ctx.fillText(BG_RAMP[clamp(Math.floor(level * BG_RAMP.length), 1, BG_RAMP.length - 1)], S.x + c * bg.w, S.y + r * bg.h);
      }
    }
    ctx.globalAlpha = 1;

    // Floating dust motes.
    ctx.fillStyle = dark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.2)";
    for (const d of dust) {
      const x = S.x + ((d.x + t * 0.004 * d.s) % 1) * S.w;
      const y = S.y + ((d.y - t * 0.006 * d.s + 1) % 1) * S.h + Math.sin(t * 0.5 + d.p) * 8;
      ctx.fillRect(x, y, d.s * 1.8, d.s * 1.8);
    }
  }

  // Glow: a blurred copy of the frame added on top, so the white characters bloom
  // like a bright screen. Done at low resolution so it stays fast.
  const bloom = document.createElement("canvas");
  const bctx = bloom.getContext("2d");
  function drawBloom(W, H) {
    const bw = Math.ceil(W / 3), bh = Math.ceil(H / 3);
    if (bloom.width !== bw || bloom.height !== bh) { bloom.width = bw; bloom.height = bh; }
    bctx.drawImage(canvas, 0, 0, bloom.width, bloom.height);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.22;
    ctx.filter = "blur(3px)";
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.restore();
  }

  // Finishing touches over the whole frame: vignette, film grain, fade from black.
  function drawLens(t, dark) {
    const S = stage, cx = S.x + S.w / 2, cy = S.y + S.h / 2;
    const vig = ctx.createRadialGradient(cx, cy, S.h * 0.58, cx, cy, S.w * 0.78);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, dark ? (clearLayer ? "rgba(0,0,0,0.12)" : "rgba(0,0,0,0.22)") : "rgba(0,0,0,0.10)");
    ctx.fillStyle = vig;
    ctx.fillRect(S.x, S.y, S.w, S.h);

    if (grain && !clearLayer) {
      ctx.save();
      ctx.globalAlpha = dark ? 0.05 : 0.06;
      ctx.globalCompositeOperation = "overlay";
      ctx.translate(Math.random() * 160, Math.random() * 160);
      ctx.fillStyle = grain;
      ctx.fillRect(S.x - 160, S.y - 160, S.w + 160, S.h + 160);
      ctx.restore();
    }

    const fadeIn = 1 - smooth(0, 1.2, t);
    if (fadeIn > 0) { ctx.fillStyle = `rgba(0,0,0,${fadeIn})`; ctx.fillRect(S.x, S.y, S.w, S.h); }
  }

  // ---------- Loading photos ----------
  function load(src, newSettings) {
    const img = new Image();
    img.onload = () => {
      image = img;
      if (newSettings) settings = newSettings;
      startTime = performance.now();
      build();
    };
    img.src = src;
  }

  // ---------- Choosing multiple photos & Birthday Playlist ----------
  const welcome = document.getElementById("welcome");
  const toast = document.getElementById("toast");
  const wishBanner = document.getElementById("wish-banner");
  const wishTitleEl = document.getElementById("wish-title");
  const wishSubEl = document.getElementById("wish-subtitle");
  const hud = document.getElementById("hud");
  const slideCounter = document.getElementById("slide-counter");
  const btnPrev = document.getElementById("btn-prev");
  const btnPlay = document.getElementById("btn-play");
  const btnNext = document.getElementById("btn-next");
  const btnEditWish = document.getElementById("btn-edit-wish");
  const btnClarity = document.getElementById("btn-clarity");
  const btnMusic = document.getElementById("btn-music");
  const btnConfetti = document.getElementById("btn-confetti");
  const btnExport = document.getElementById("btn-export");
  const wishModal = document.getElementById("wish-modal");
  const inputTitle = document.getElementById("input-title");
  const inputSub = document.getElementById("input-subtitle");
  const inputSecs = document.getElementById("input-seconds");
  const showToast = (html) => { toast.innerHTML = html; toast.hidden = !html; };

  function renderWishBanner() {
    if (wishTitleEl) wishTitleEl.textContent = bdayCfg.title;
    if (wishSubEl) wishSubEl.textContent = bdayCfg.subtitle;
  }

  function updateHud() {
    if (!hud) return;
    hud.hidden = playlist.length === 0;
    if (wishBanner) wishBanner.hidden = playlist.length === 0;
    if (slideCounter) slideCounter.textContent = `${currentIndex + 1} / ${Math.max(1, playlist.length)}`;
    if (btnPlay) btnPlay.textContent = isPlaying ? "❚❚" : "▶";
    if (btnClarity) btnClarity.classList.toggle("active", clearLayer);
    if (btnConfetti) btnConfetti.classList.toggle("active", confettiOn);
  }

  function showSlide(index) {
    if (!playlist.length) return;
    currentIndex = (index + playlist.length) % playlist.length;
    const item = playlist[currentIndex];
    updateHud();
    if (confettiOn) spawnBurst(window.innerWidth * 0.5, window.innerHeight * 0.28, 28);
    load(item.src, item.settings);
  }

  function nextSlide(dir = 1) {
    if (playlist.length <= 1) { startTime = performance.now(); return; }
    showSlide(currentIndex + dir);
  }

  // Compress oversized mobile photos cleanly so 3-4 photos run fast & export compactly
  function readAndFitImage(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const tmp = new Image();
        tmp.onload = () => {
          const maxDim = 1500;
          if (tmp.width <= maxDim && tmp.height <= maxDim) { resolve(reader.result); return; }
          const scale = maxDim / Math.max(tmp.width, tmp.height);
          const c = document.createElement("canvas");
          c.width = Math.round(tmp.width * scale);
          c.height = Math.round(tmp.height * scale);
          c.getContext("2d").drawImage(tmp, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.92));
        };
        tmp.onerror = () => resolve(reader.result);
        tmp.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(fileList) {
    const imgs = Array.from(fileList || []).filter((f) => f && f.type.startsWith("image/"));
    if (!imgs.length) return;
    const base = window.PORTRAIT_SETTINGS || {};
    const firstNewIdx = playlist.length;
    for (const file of imgs) {
      const src = await readAndFitImage(file);
      playlist.push({
        src,
        settings: { face: base.face || { x: 0.5, y: 0.42, w: 0.18, h: 0.28 }, wind: base.wind },
      });
    }
    if (welcome) welcome.hidden = true;
    showSlide(firstNewIdx);
    if (!musicOn) setMusic(true);
    showToast(
      `Loaded ${imgs.length} photo${imgs.length > 1 ? "s" : ""} (${playlist.length} total)! ` +
      `Click <b>⬇ Offline Gift</b> anytime to save a standalone offline HTML file.`
    );
    setTimeout(() => { if (!calib) showToast(""); }, 6000);
  }

  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });
  const picker = document.getElementById("picker");
  if (picker) picker.addEventListener("change", () => { addFiles(picker.files); picker.value = ""; });
  const pickerMore = document.getElementById("picker-more");
  if (pickerMore) pickerMore.addEventListener("change", () => { addFiles(pickerMore.files); pickerMore.value = ""; });

  if (btnPrev) btnPrev.addEventListener("click", () => nextSlide(-1));
  if (btnNext) btnNext.addEventListener("click", () => nextSlide(1));
  if (btnPlay) btnPlay.addEventListener("click", () => { isPlaying = !isPlaying; updateHud(); });
  if (btnClarity) btnClarity.addEventListener("click", () => { clearLayer = !clearLayer; updateHud(); });
  if (btnConfetti) btnConfetti.addEventListener("click", () => { confettiOn = !confettiOn; updateHud(); });

  // Wish editor modal
  if (btnEditWish) btnEditWish.addEventListener("click", () => {
    if (inputTitle) inputTitle.value = bdayCfg.title;
    if (inputSub) inputSub.value = bdayCfg.subtitle;
    if (inputSecs) inputSecs.value = bdayCfg.slideSeconds;
    if (wishModal) wishModal.hidden = false;
  });
  const btnWishCancel = document.getElementById("btn-wish-cancel");
  const btnWishSave = document.getElementById("btn-wish-save");
  if (btnWishCancel) btnWishCancel.addEventListener("click", () => { wishModal.hidden = true; });
  if (btnWishSave) btnWishSave.addEventListener("click", () => {
    bdayCfg.title = (inputTitle?.value || "").trim() || bdayCfg.title;
    bdayCfg.subtitle = (inputSub?.value || "").trim() || bdayCfg.subtitle;
    bdayCfg.slideSeconds = clamp(Number(inputSecs?.value) || 9, 4, 30);
    renderWishBanner();
    wishModal.hidden = true;
  });

  // Proper Happy Birthday song (F Major, scheduled cleanly with Web Audio API + warm chords)
  let audioCtx = null, musicTimer = null, musicOn = false;
  // [melodyHz, durationSec, optionalChordHzArray]
  const HAPPY_BDAY_SCORE = [
    // "Hap-py Birth-day to you"
    [261.63, 0.36, [174.61, 220.00]], [261.63, 0.18],
    [293.66, 0.54], [261.63, 0.54], [349.23, 0.54, [174.61, 220.00]],
    [329.63, 1.08, [130.81, 196.00, 233.08]],
    // "Hap-py Birth-day to you"
    [261.63, 0.36], [261.63, 0.18],
    [293.66, 0.54, [130.81, 196.00, 233.08]], [261.63, 0.54], [392.00, 0.54],
    [349.23, 1.08, [174.61, 220.00, 261.63]],
    // "Hap-py Birth-day dear Bes-tiee"
    [261.63, 0.36], [261.63, 0.18],
    [523.25, 0.54, [174.61, 220.00]], [440.00, 0.54], [349.23, 0.54],
    [329.63, 0.54, [233.08, 293.66]], [293.66, 1.08],
    // "Hap-py Birth-day to you!"
    [466.16, 0.36, [233.08, 293.66]], [466.16, 0.18],
    [440.00, 0.54, [174.61, 261.63]], [349.23, 0.54], [392.00, 0.54, [130.81, 233.08]],
    [349.23, 1.35, [174.61, 220.00, 261.63]],
  ];

  function triggerTone(freq, when, dur, vol, type) {
    if (!audioCtx || !musicOn) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, when);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(vol, when + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur * 0.96);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(when);
    osc.stop(when + dur + 0.02);
  }

  function scheduleBirthdaySong() {
    if (!musicOn || !audioCtx) return;
    let cursor = audioCtx.currentTime + 0.05;
    let totalDur = 0;
    for (const [freq, dur, chord] of HAPPY_BDAY_SCORE) {
      triggerTone(freq, cursor, dur * 1.15, 0.14, "sine");       // sweet bell fundamental
      triggerTone(freq * 2, cursor, dur * 0.55, 0.035, "sine"); // soft octave sparkle
      if (chord) {
        for (const chHz of chord) {
          triggerTone(chHz, cursor, dur * 1.8, 0.04, "triangle"); // warm accompaniment chord
        }
      }
      cursor += dur;
      totalDur += dur;
    }
    musicTimer = setTimeout(scheduleBirthdaySong, totalDur * 1000 + 450);
  }

  function setMusic(enabled) {
    musicOn = enabled;
    if (btnMusic) {
      btnMusic.classList.toggle("active", musicOn);
      btnMusic.textContent = musicOn ? "♫ Playing" : "♫ Song";
    }
    if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
    if (musicOn) {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      scheduleBirthdaySong();
    } else if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }
  if (btnMusic) btnMusic.addEventListener("click", () => setMusic(!musicOn));

  // Export all 3-4 photos + wish + app into ONE standalone offline HTML file
  async function exportOfflineGift() {
    if (!playlist.length) return;
    showToast("Packaging offline birthday gift HTML...");
    let cssText = "", jsText = "";
    try {
      [cssText, jsText] = await Promise.all([
        fetch("./style.css").then((r) => r.text()),
        fetch("./animated-ascii.js").then((r) => r.text()),
      ]);
    } catch {
      for (const sheet of document.styleSheets) {
        try { cssText += Array.from(sheet.cssRules).map((r) => r.cssText).join("\n"); } catch {}
      }
      const inlineApp = document.getElementById("embedded-ascii-js");
      if (inlineApp) jsText = inlineApp.textContent;
    }
    if (!jsText) {
      showToast("Open via <b>http://127.0.0.1:5500</b> (or deploy) to use 1-click Offline Gift download, or run <code>node tools/embed-photo.js pic1.jpg pic2.jpg pic3.jpg</code>.");
      return;
    }
    const safeJson = (v) => JSON.stringify(v).replace(/<\/script/gi, "<\\/script");
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${bdayCfg.title.replace(/</g, "&lt;")}</title>
  <style>${cssText}</style>
</head>
<body>
  <canvas id="portrait" aria-label="Animated Birthday ASCII Portrait"></canvas>
  <header id="wish-banner" hidden>
    <div id="wish-title"></div>
    <div id="wish-subtitle"></div>
  </header>
  <div id="welcome" hidden></div>
  <nav id="hud" hidden>
    <button id="btn-prev" title="Previous photo">◀</button>
    <button id="btn-play" title="Play / Pause">❚❚</button>
    <button id="btn-next" title="Next photo">▶</button>
    <span id="slide-counter">1 / 1</span>
    <span class="sep"></span>
    <button id="btn-clarity" class="hud-btn active" title="Toggle clear photo vs pure ASCII (V)">Clear</button>
    <button id="btn-music" class="hud-btn" title="Play Happy Birthday song">♫ Song</button>
    <button id="btn-confetti" class="hud-btn active" title="Toggle sparkles (B)">✨</button>
  </nav>
  <div id="toast" hidden></div>
  <script>
    window.PORTRAIT_SETTINGS = ${safeJson(window.PORTRAIT_SETTINGS || {})};
    window.BIRTHDAY_CONFIG = ${safeJson(bdayCfg)};
    window.PORTRAIT_PLAYLIST = ${safeJson(playlist)};
  </script>
  <script id="embedded-ascii-js">${jsText.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>`;
    const blob = new Blob([html], { type: "text/html" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "happy-birthday-bestiee.html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    showToast("Downloaded <b>happy-birthday-bestiee.html</b>! Double-click it anytime — runs 100% offline.");
    setTimeout(() => showToast(""), 6000);
  }
  if (btnExport) btnExport.addEventListener("click", exportOfflineGift);

  // ---------- Set-up mode (press C): click left eye, right eye, chin ----------
  let calib = null;
  const CALIB_STEPS = ["the centre of the eye on the <b>left</b> of the screen",
                       "the centre of the eye on the <b>right</b> of the screen",
                       "the <b>bottom of the chin</b>"];
  function startCalib() {
    if (!image) return;
    calib = { pts: [] };
    startTime = performance.now() - 60000;   // skip the intro so the camera stands still
    showToast(`Set-up 1/3: click ${CALIB_STEPS[0]}. <i>(Esc to cancel)</i>`);
  }
  function calibClick(x, y) {
    // The camera is still during set-up, so screen → photo is a simple mapping.
    calib.pts.push([(x - offsetX) / (cols * cellW), (y - offsetY) / (rows * cellH)]);
    const n = calib.pts.length;
    if (n < 3) { showToast(`Set-up ${n + 1}/3: click ${CALIB_STEPS[n]}.`); return; }
    const [[lx, ly], [rx, ry], [, chinY]] = calib.pts;
    const dx = Math.abs(rx - lx), eyeY = (ly + ry) / 2, aspect = image.width / image.height;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const ew = r3(dx * 0.45), eh = r3(dx * 0.45 * aspect * 0.42);
    const eyesSet = [{ x: r3(lx), y: r3(ly), w: ew, h: eh }, { x: r3(rx), y: r3(ry), w: ew, h: eh }];
    const faceSet = { x: r3((lx + rx) / 2), y: r3(eyeY + (chinY - eyeY) * 0.25), w: r3(dx), h: r3((chinY - eyeY) * 0.83) };
    settings = Object.assign({}, settings, { eyes: eyesSet, face: faceSet });
    if (playlist[currentIndex]) playlist[currentIndex].settings = settings;
    calib = null;
    build();
    const code = `eyes: [\n    ${JSON.stringify(eyesSet[0])},\n    ${JSON.stringify(eyesSet[1])}\n  ],\n  face: ${JSON.stringify(faceSet)},`
      .replace(/"(\w+)":/g, "$1: ").replace(/,(?=\w)/g, ", ");
    if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
    showToast(`Done! Blinking and eye-tracking are on. To keep these, paste into the settings in
      <b>my-portrait.js</b> (or portrait.js), replacing the eyes/face lines:<pre>${code}</pre>
      <i>Press D to check the green shapes. Click anywhere to close.</i>`);
    calib = { done: true };
  }

  // ---------- Interaction ----------
  const setMouse = (x, y) => {
    if (!mouse.active && mouse.presence < 0.05) { mouse.sx = x; mouse.sy = y; }  // no swoop in from far away
    mouse.x = x; mouse.y = y; mouse.active = true;
  };
  window.addEventListener("pointermove", (e) => setMouse(e.clientX, e.clientY));
  document.addEventListener("pointerleave", () => { mouse.active = false; });
  window.addEventListener("blur", () => { mouse.active = false; });
  window.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest("#welcome, #hud, #wish-modal, #toast pre")) return;
    if (calib && calib.done) { calib = null; showToast(""); return; }
    if (calib) { calibClick(e.clientX, e.clientY); return; }
    setMouse(e.clientX, e.clientY);
    ripples.push({ x: e.clientX, y: e.clientY, t: (performance.now() - startTime) / 1000 });
    if (confettiOn) spawnBurst(e.clientX, e.clientY, 18);
  });
  window.addEventListener("keydown", (e) => {
    if (wishModal && !wishModal.hidden) return;
    const k = e.key.toLowerCase();
    if (k === "t") { theme = theme === "dark" ? "paper" : "dark"; localStorage.setItem("ascii-theme", theme); applyTheme(); }
    if (k === "s") {   // save the current frame
      const dpr = canvas.width / window.innerWidth;
      const out = document.createElement("canvas");
      out.width = Math.round(stage.w * dpr); out.height = Math.round(stage.h * dpr);
      out.getContext("2d").drawImage(canvas, stage.x * dpr, stage.y * dpr, out.width, out.height, 0, 0, out.width, out.height);
      const a = document.createElement("a");
      a.download = "animated-ascii-portrait.png"; a.href = out.toDataURL("image/png"); a.click();
    }
    if (k === "r") startTime = performance.now();
    if (k === "d") debug = !debug;
    if (k === "v") { clearLayer = !clearLayer; updateHud(); }
    if (k === "b") { confettiOn = !confettiOn; updateHud(); }
    if (k === " " && playlist.length) { e.preventDefault(); isPlaying = !isPlaying; updateHud(); }
    if (e.key === "ArrowRight" && playlist.length) nextSlide(1);
    if (e.key === "ArrowLeft" && playlist.length) nextSlide(-1);
    if (k === "c") startCalib();
    if (k === "escape" && calib) { calib = null; showToast(""); }
  });
  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); });

  renderWishBanner();
  build();   // size the canvas right away, even before a photo is chosen
  if (Array.isArray(window.PORTRAIT_PLAYLIST) && window.PORTRAIT_PLAYLIST.length) {
    playlist = window.PORTRAIT_PLAYLIST.map((item) =>
      typeof item === "string" ? { src: item, settings: window.PORTRAIT_SETTINGS || {} } : item
    );
    showSlide(0);
  } else if (window.PORTRAIT_SRC) {
    playlist = [{ src: window.PORTRAIT_SRC, settings: window.PORTRAIT_SETTINGS || {} }];
    showSlide(0);
  } else if (welcome) {
    welcome.hidden = false;
  }
  requestAnimationFrame(frame);
})();
