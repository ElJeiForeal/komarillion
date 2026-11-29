/* =====================================================================
   KOMARILLION - game.js
   Subtle TV texture (soft noise + faint light bar), 8-bit font,
   icon audio toggle (bottom right, M key), fixed game-over screen.
   Mobile-compatible: viewport handling, soft-keyboard awareness,
   touch-friendly hover gating.
   ===================================================================== */

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

let width = 0, height = 0;
function resize() {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 150));
// dvh on mobile can lag behind — resize again after the layout settles
window.addEventListener('pageshow', resize);
resize();

// --- SAFE STORAGE ---------------------------------------------------
const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};

// --- SOUND MANAGER ----------------------------------------------------
const SFX = {
    folder: 'Assets/SFX/',
    cache: {},
    active: new Set(),
    enabled: store.get('komar_sound', 'on') !== 'off',

    load(name, file) {
        const audio = new Audio(this.folder + file);
        audio.preload = 'auto';
        audio.addEventListener('error', () => {
            if (audio._warned) return;
            audio._warned = true;
            console.warn(`[SFX] Could not load "${this.folder + file}" (${name}).`);
        });
        this.cache[name] = audio;
        return audio;
    },
    play(name, volume = 1.0, playbackRate = 1.0) {
        if (!this.enabled) return null;
        const src = this.cache[name];
        if (!src) return null;
        const snd = src.cloneNode();
        snd.volume = Math.max(0, Math.min(1, volume));
        snd.playbackRate = playbackRate;
        this.active.add(snd);
        const done = () => this.active.delete(snd);
        snd.addEventListener('ended', done);
        snd.addEventListener('error', done);
        snd.play().catch(done);
        return snd;
    },
    stopAll() {
        this.active.forEach(s => { try { s.pause(); } catch (e) {} });
        this.active.clear();
    },
    setEnabled(on) {
        this.enabled = on;
        store.set('komar_sound', on ? 'on' : 'off');
        if (!on) this.stopAll();
    }
};

[
    ['click', 'click2.ogg'], ['hover', 'hover.wav'], ['correct', 'correct.wav'],
    ['wrong', 'wrong.ogg'], ['tierUp', 'tier_up.wav'], ['ultimate', 'ultimate.wav'],
    ['wind', 'wind.wav'], ['tick', 'tick.wav'], ['tickUrgent', 'tick_urgent.wav'],
    ['timeout', 'timeout.wav'], ['autocorrect', 'autocorrect.ogg'],
    ['gameStart', 'game_start.wav'], ['gameOver', 'game_over.wav'], ['whoosh', 'whoosh.mp3']
].forEach(([n, f]) => SFX.load(n, f));

// --- FONT + STYLES ------------------------------------------------------
(function injectStyles() {
    // Press Start 2P has no Georgian glyphs, so Noto Sans Georgian is the per-glyph fallback.
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Press+Start+2P&family=Noto+Sans+Georgian:wght@700&display=swap';
    document.head.appendChild(link);

    const style = document.createElement('style');
    style.textContent = `
        @font-face {
            font-family: 'PS2P-Local';
            src: local('Press Start 2P'), url('Assets/Fonts/PressStart2P-Regular.ttf') format('truetype');
            font-display: swap;
        }
        @font-face {
            font-family: 'NotoGeorgian-Local';
            src: url('Assets/Fonts/NotoSansGeorgian-Variable.ttf') format('truetype');
            font-weight: 100 900;
            font-display: swap;
        }
        :root { --pixel: 'Press Start 2P', 'PS2P-Local', 'Noto Sans Georgian', 'NotoGeorgian-Local', 'Courier New', monospace; }

        html, body, button, input, textarea, div, span, p, h1, h2, h3, h4, label {
            font-family: var(--pixel) !important;
            -webkit-font-smoothing: none;
            font-smooth: never;
            letter-spacing: 0;
        }
        body, #game-ui, #summary-screen, #main-menu { line-height: 1.55; }
        canvas { image-rendering: pixelated; }

        button { transition: transform 0.08s ease; cursor: pointer; }
        button:active:not(:disabled), button.pressing { transform: scale(0.94); }

        /* ---- SUMMARY / GAME OVER: hidden until .show, then on top ---- */
        #summary-screen:not(.show) { display: none !important; pointer-events: none !important; }
        #summary-screen.show {
            display: flex !important;
            flex-direction: column !important;
            align-items: center !important;
            justify-content: flex-start !important;
            position: fixed !important;
            inset: 0 !important;
            z-index: 9000 !important;
            opacity: 1 !important;
            visibility: visible !important;
            pointer-events: auto !important;
            overflow-y: auto !important;
            overflow-x: hidden !important;
            height: 100vh !important;
            height: 100dvh !important;
            max-height: 100vh !important;
            max-height: 100dvh !important;
            padding: 40px 20px 90px !important;
            box-sizing: border-box !important;
            background: rgba(6, 4, 18, 0.93);
        }
        #summary-screen.show > * {
            flex-shrink: 0 !important;
            height: auto !important;
            min-height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            box-sizing: border-box !important;
        }
        [class*="answer-breakdown"], [id*="answer-breakdown"] { display: contents !important; }
        #history-list { overflow: visible !important; max-height: none !important; height: auto !important; width: 100%; max-width: 760px; }

        .answer-breakdown-label {
            text-align: center; padding: 4px 20px 24px; opacity: 0.5;
            font-size: 12px; letter-spacing: 4px; text-transform: lowercase; color: #fff;
            width: 100% !important; display: block !important; box-sizing: border-box !important;
        }
        #restart-btn, .restart-btn {
            margin: 18px auto 8px; padding: 14px 22px; font-size: 14px; color: #111;
            background: #f1c40f; border: 4px solid #7a6405; box-shadow: 4px 4px 0 #000;
            text-transform: uppercase;
        }
        #restart-btn:hover { background: #ffe066; }

        /* ---- AUDIO TOGGLE ---- */
        #audio-toggle {
            position: fixed; right: 14px; bottom: 14px; z-index: 100000;
            width: 44px; height: 44px; padding: 0; display: flex; align-items: center; justify-content: center;
            color: #fff; background: rgba(10, 8, 30, 0.85); border: 3px solid #fff; box-shadow: 3px 3px 0 #000;
            user-select: none;
        }
        #audio-toggle svg { width: 24px; height: 24px; shape-rendering: crispEdges; display: block; }
        #audio-toggle .waves, #audio-toggle .mute { display: none; }
        #audio-toggle:not(.off) .waves { display: inline; }
        #audio-toggle.off { color: #ff6b6b; border-color: #ff6b6b; }
        #audio-toggle.off .mute { display: inline; }
        #audio-toggle:hover { background: rgba(60, 40, 120, 0.9); }

        /* ---- TV TEXTURE (very low): noise + faint light bar ---- */
        #tv-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 99990; overflow: hidden; }
        #tv-roll {
            position: absolute; left: 0; right: 0; height: 14%; top: -20%;
            background: linear-gradient(to bottom, rgba(255,255,255,0), rgba(255,255,255,0.022), rgba(255,255,255,0));
            animation: tvRoll 9s linear infinite;
        }
        #tv-noise { position: absolute; inset: 0; width: 100%; height: 100%; image-rendering: pixelated; opacity: 0.028; mix-blend-mode: screen; }
        @keyframes tvRoll { 0% { top: -20%; } 100% { top: 110%; } }

        @keyframes komarGlitch {
            0%, 85%, 100% { text-shadow: 8px -8px 0 rgba(120,50,180,.85), -8px 8px 0 rgba(20,30,100,.95), 4px -4px 0 rgba(160,80,220,.45), -4px 4px 0 rgba(10,20,80,.6); }
            88% { text-shadow: 16px -12px 0 rgba(120,50,180,.95), -14px 14px 0 rgba(20,30,100,1), 6px -5px 0 rgba(160,80,220,.6), -8px 7px 0 rgba(10,20,80,.75); }
            91% { text-shadow: 6px -6px 0 rgba(140,60,200,.9), -5px 6px 0 rgba(10,20,80,.95), 12px -9px 0 rgba(120,50,180,.55), -12px 9px 0 rgba(10,20,80,.7); }
            94% { text-shadow: 12px -9px 0 rgba(120,50,180,.9), -12px 12px 0 rgba(20,30,100,.95), 3px -2px 0 rgba(160,80,220,.5), -3px 2px 0 rgba(10,20,80,.65); }
        }
        .komar-glitch { animation: komarGlitch 3.2s infinite; }

        @media (prefers-reduced-motion: reduce) {
            #tv-roll { animation: none; }
            .komar-glitch { animation: none; }
        }
    `;
    document.head.appendChild(style);
})();

// --- SETTINGS -----------------------------------------------------------
let AvailableQuestions = 2;
let TimePerQuestion = 25;
let MaxQuestionAmount = 7;

// --- GAME STATE ---------------------------------------------------------
let currentCameraY = 0, targetCameraY = 0, startCameraY = 0;
let cameraAnimStart = 0, cameraAnimDuration = 1000, isAnimatingCamera = false;
let currentHeight = 0, totalScore = 0, questionsAsked = 0, isGameOver = false;
let heightAtStart = 0, heightAtEnd = 0;
let maxHeight = 35000;

let currentEffect = 'none', effectAlpha = 0, shakeIntensity = 0;
let windLines = [], birds = [], planes = [], stars = [], shootingStars = [], satellites = [];

let timeLeft = 0, timerInterval = null;
let questionHistory = [];
let dailyQuestionQueue = [];
let loadFailures = 0;
let isLoadingQuestion = false;
let currentQuestionText = '';
const RUNNING_FROM_FILE = location.protocol === 'file:';
let currentQuestionAnswers = [[], [], [], [], []];

// --- EASING -------------------------------------------------------------
const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeInOutQuint = t => t < 0.5 ? 16 * Math.pow(t, 5) : 1 - Math.pow(-2 * t + 2, 5) / 2;
const easeOutQuad = t => 1 - (1 - t) * (1 - t);

// --- DAILY SEEDED RANDOM ------------------------------------------------
function daily() {
    const now = new Date();
    let state = ((now.getFullYear() * 10000) + ((now.getMonth() + 1) * 100) + now.getDate()) >>> 0;
    const rand = function () {
        state |= 0;
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const total = Math.max(1, AvailableQuestions | 0);
    const pool = [];
    for (let i = 1; i <= total; i++) pool.push(i);
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool;
}

// --- TITLES -------------------------------------------------------------
function darkenBorder(hex) {
    const num = parseInt(hex.slice(1), 16);
    const r = Math.max(0, ((num >> 16) & 0xff) - 0x77);
    const g = Math.max(0, ((num >> 8) & 0xff) - 0x77);
    const b = Math.max(0, (num & 0xff) - 0x77);
    return '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
}

const TITLES = [
    { title: "საჯარო სკოლელი",      points: 10,  heightMeters: 100,  color: "#8a8d91", duration: 1000, effect: 'none' },
    { title: "ვეკუელი",              points: 30,  heightMeters: 300,  color: "#00f0ff", duration: 1000, effect: 'none' },
    { title: "საშაბათოს მოსწავლე",  points: 60,  heightMeters: 600,  color: "#ff6b6b", duration: 2000, effect: 'wind' },
    { title: "საღამო სკოლელი",      points: 100, heightMeters: 1000, color: "#8e44ad", duration: 2200, effect: 'super_wind' },
    { title: "კომაროველი",          points: 500, heightMeters: 5000, color: "#f1c40f", duration: 4000, effect: 'ultimate' }
];
TITLES.forEach(t => t.border = darkenBorder(t.color));

// --- SCENE DATA ---------------------------------------------------------
const clouds = [
    { x: 0.1, y: 0.2, s: 1,   speed: 0.0001 },
    { x: 0.5, y: 0.1, s: 0.8, speed: 0.00015 },
    { x: 0.8, y: 0.3, s: 1.2, speed: 0.00008 },
    { x: 0.3, y: 0.5, s: 0.9, speed: 0.0002 }
];

function buildStars() {
    stars = [];
    const span = maxHeight + 3000;
    const count = Math.min(6000, Math.round(span / 9));
    for (let i = 0; i < count; i++) {
        const r = Math.random();
        stars.push({
            x: Math.random() * 2400 - 1200,
            y: Math.random() * span,
            size: Math.random() * 2.5 + 0.3,
            brightness: Math.random(),
            twinkleSpeed: 0.01 + Math.random() * 0.04,
            color: r < 0.1 ? '#ffddaa' : (r < 0.2 ? '#aaddff' : '#ffffff')
        });
    }
}
buildStars();

const milkyWayDust = [];
for (let i = 0; i < 200; i++) {
    milkyWayDust.push({ x: (Math.random() - 0.5) * 3, y: (Math.random() - 0.5) * 2, size: Math.random() * 1.5 + 0.4 });
}

const cosmicObjects = [
    { type: 'nebula',    pct: 20, x: 0.20, y: 0.35, radius: 280, color1: 'rgba(180, 50, 255, ',  color2: 'rgba(255, 100, 200, ' },
    { type: 'planet',    pct: 23, x: 0.75, y: 0.35, radius: 32, color: '#ff6b6b', ring: false },
    { type: 'galaxy',    pct: 26, x: 0.15, y: 0.32, size: 100, color: '#ffccff' },
    { type: 'comet',     pct: 29, x: 0.55, y: 0.28, size: 9,   color: '#aaddff' },
    { type: 'planet',    pct: 32, x: 0.80, y: 0.55, radius: 55, color: '#4dabf7', ring: true, ringTilt: 0.3 },
    { type: 'nebula',    pct: 35, x: 0.78, y: 0.62, radius: 320, color1: 'rgba(50, 180, 255, ',  color2: 'rgba(150, 100, 255, ' },
    { type: 'binary',    pct: 38, x: 0.50, y: 0.25, size: 7,   color1: '#ffe066', color2: '#ff8080' },
    { type: 'galaxy',    pct: 41, x: 0.78, y: 0.38, size: 130, color: '#ccffff' },
    { type: 'planet',    pct: 44, x: 0.30, y: 0.62, radius: 42, color: '#22c55e', ring: true, ringTilt: 0.2 },
    { type: 'nebula',    pct: 47, x: 0.22, y: 0.32, radius: 300, color1: 'rgba(255, 80, 200, ',  color2: 'rgba(255, 150, 100, ' },
    { type: 'pulsar',    pct: 50, x: 0.20, y: 0.55, size: 7,   color: '#ffffff' },
    { type: 'comet',     pct: 53, x: 0.70, y: 0.20, size: 8,   color: '#ffeecc' },
    { type: 'planet',    pct: 55, x: 0.82, y: 0.55, radius: 70, color: '#fcc419', ring: false },
    { type: 'galaxy',    pct: 58, x: 0.40, y: 0.62, size: 90,  color: '#ffddaa' },
    { type: 'nebula',    pct: 61, x: 0.55, y: 0.48, radius: 320, color1: 'rgba(120, 80, 255, ',  color2: 'rgba(255, 100, 180, ' },
    { type: 'ark',       pct: 63, x: 0.18, y: 0.35, size: 90,  color: '#a0a0b0' },
    { type: 'planet',    pct: 65, x: 0.78, y: 0.30, radius: 50, color: '#ff9f43', ring: true, ringTilt: 0.15 },
    { type: 'binary',    pct: 68, x: 0.50, y: 0.70, size: 8,   color1: '#ffaa66', color2: '#66aaff' },
    { type: 'blackhole', pct: 72, x: 0.78, y: 0.32, size: 50 },
    { type: 'galaxy',    pct: 75, x: 0.20, y: 0.62, size: 110, color: '#ffccff' },
    { type: 'nebula',    pct: 78, x: 0.35, y: 0.55, radius: 340, color1: 'rgba(100, 200, 255, ', color2: 'rgba(255, 200, 255, ' },
    { type: 'supernova', pct: 80, x: 0.65, y: 0.30, size: 30,  color: '#ffe066' },
    { type: 'blackhole', pct: 83, x: 0.22, y: 0.28, size: 40 },
    { type: 'ark',       pct: 85, x: 0.55, y: 0.45, size: 110, color: '#707080' },
    { type: 'comet',     pct: 87, x: 0.15, y: 0.70, size: 10,  color: '#ffddaa' },
    { type: 'galaxy',    pct: 89, x: 0.70, y: 0.60, size: 130, color: '#ccddff' },
    { type: 'planet',    pct: 91, x: 0.85, y: 0.35, radius: 45, color: '#e599f7', ring: true, ringTilt: 0.4 },
    { type: 'ark',       pct: 93, x: 0.10, y: 0.20, size: 100, color: '#808090' }
];

// --- HELPERS ------------------------------------------------------------
function smoothstep(min, max, value) {
    const x = Math.max(0, Math.min(1, (value - min) / (max - min)));
    return x * x * (3 - 2 * x);
}
function pctFade(startPct, endPct) {
    return smoothstep((maxHeight * startPct) / 100, (maxHeight * endPct) / 100, currentHeight);
}
function objectFade(obj) {
    const p = obj.pct;
    const fin  = smoothstep((maxHeight * p) / 100, (maxHeight * (p + 3)) / 100, currentHeight);
    const fout = 1 - smoothstep((maxHeight * (p + 7)) / 100, (maxHeight * (p + 10)) / 100, currentHeight);
    return fin * fout;
}
function disc(x, y, r, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}
function radial(x, y, r0, r1, stops) {
    const g = ctx.createRadialGradient(x, y, r0, x, y, r1);
    stops.forEach(([o, c]) => g.addColorStop(o, c));
    return g;
}
function glowDisc(x, y, r, stops) {
    ctx.fillStyle = radial(x, y, 0, r, stops);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --- UI ELEMENTS (declared before the render loop starts) ---------------
const $ = id => document.getElementById(id);
const mainMenu = $('main-menu'), gameUI = $('game-ui'), startBtn = $('start-btn');
const questionBox = $('question-box'), questionText = $('question-text');
const feedbackText = $('feedback-text'), feedbackTitle = $('feedback-title');
const feedbackAnswer = $('feedback-answer'), feedbackPoints = $('feedback-points');
const nextBtn = $('next-btn'), invalidPopup = $('invalid-popup');
const autocorrectPopup = $('autocorrect-popup');
const autocorrectOriginal = $('autocorrect-original'), autocorrectPredicted = $('autocorrect-predicted');
const inputArea = $('input-area'), answerInput = $('answer-input'), submitBtn = $('submit-btn');
const heightDisplay = $('height-display'), scoreDisplay = $('score-display');
const questionsDisplay = $('questions-display'), topHud = $('top-hud'), timerDisplay = $('timer-display');
const summaryScreen = $('summary-screen'), finalScore = $('final-score');
const finalHeight = $('final-height'), historyList = $('history-list');
const nextBtnDefaultLabel = nextBtn ? nextBtn.innerText : 'NEXT';

// --- MOBILE SOFT KEYBOARD HANDLING --------------------------------------
function handleViewportChange() {
    const vv = window.visualViewport;
    if (!vv || !inputArea) return;

    // Distance the soft keyboard covers at the bottom of the layout viewport
    const keyboardHeight = Math.max(
        0,
        window.innerHeight - vv.height - vv.offsetTop
    );

    if (keyboardHeight > 80 && inputArea.classList.contains('show')) {
        inputArea.style.bottom = (keyboardHeight + 12) + 'px';
    } else {
        inputArea.style.bottom = '';  // falls back to the CSS safe-area value
    }
}

if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', handleViewportChange);
    window.visualViewport.addEventListener('scroll', handleViewportChange);
}

if (answerInput) {
    answerInput.addEventListener('focus', () => setTimeout(handleViewportChange, 300));
    answerInput.addEventListener('blur',  () => setTimeout(handleViewportChange, 150));
}

// --- RULER --------------------------------------------------------------
function drawRuler() {
    if (gameUI.style.display !== 'flex' || isGameOver) return;

    const rulerX = width - 30;
    const baselineY = height * 0.8;
    const tickStep = 200;
    const bottomWorldY = baselineY + currentCameraY - height;
    const topWorldY = baselineY + currentCameraY;
    const startTick = Math.floor(bottomWorldY / tickStep) * tickStep;
    const endTick = Math.ceil(topWorldY / tickStep) * tickStep;

    ctx.save();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rulerX, 0);
    ctx.lineTo(rulerX, height);
    ctx.stroke();

    for (let h = startTick; h <= endTick; h += tickStep) {
        if (h < 0) continue;
        const screenY = baselineY - h + currentCameraY;
        if (screenY < 8 || screenY > height - 8) continue;
        const major = h % 1000 === 0;
        const tickLen = major ? 14 : 8;

        ctx.strokeStyle = `rgba(255,255,255,${major ? 0.6 : 0.35})`;
        ctx.lineWidth = major ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(rulerX - tickLen, screenY);
        ctx.lineTo(rulerX, screenY);
        ctx.stroke();

        ctx.fillStyle = `rgba(255,255,255,${major ? 0.9 : 0.55})`;
        ctx.font = `${major ? 9 : 8}px "Press Start 2P", "Noto Sans Georgian", monospace`;
        ctx.fillText(`${h}m`, rulerX - tickLen - 4, screenY);
    }

    ctx.fillStyle = 'rgba(255,220,100,0.95)';
    ctx.beginPath();
    ctx.moveTo(rulerX, baselineY);
    ctx.lineTo(rulerX - 12, baselineY - 6);
    ctx.lineTo(rulerX - 12, baselineY + 6);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,220,100,0.3)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(rulerX - 12, baselineY);
    ctx.lineTo(rulerX - 60, baselineY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
}

// --- COSMIC OBJECT PAINTERS --------------------------------------------
const COSMIC = {
    nebula(o, x, y, f, now) {
        glowDisc(x, y, o.radius, [[0, o.color1 + '0.65)'], [0.4, o.color2 + '0.35)'], [1, 'rgba(0,0,0,0)']]);
        for (let j = 0; j < 4; j++) {
            const ang = j * 1.57 + now * 0.0002;
            const dist = o.radius * (0.2 + 0.15 * Math.sin(j * 3.7));
            disc(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist, 15 + 10 * Math.sin(j * 2.3), o.color1 + '0.6)');
        }
    },
    planet(o, x, y) {
        disc(x, y, o.radius, o.color);
        ctx.fillStyle = radial(x - o.radius * 0.3, y - o.radius * 0.3, 0, o.radius, [[0, 'rgba(255,255,255,0.45)'], [1, 'rgba(0,0,0,0)']]);
        ctx.beginPath();
        ctx.arc(x, y, o.radius, 0, Math.PI * 2);
        ctx.fill();
        if (o.ring) {
            ctx.strokeStyle = o.color;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.ellipse(x, y, o.radius * 1.8, o.radius * 0.4, o.ringTilt || 0, 0, Math.PI * 2);
            ctx.stroke();
        }
    },
    galaxy(o, x, y, f, now) {
        const rot = now * 0.00008;
        for (let arm = 0; arm < 3; arm++) {
            const a0 = (arm * Math.PI * 2) / 3 + rot;
            for (let k = 0; k < 30; k++) {
                const t = k / 30, ang = a0 + t * 3.5, dist = t * o.size;
                ctx.globalAlpha = f * (1 - t * 0.8);
                disc(x + Math.cos(ang) * dist, y + Math.sin(ang) * dist * 0.4, 3.5 * (1 - t * 0.7), o.color);
            }
        }
        ctx.globalAlpha = f;
        glowDisc(x, y, o.size * 0.35, [[0, 'rgba(255,255,220,0.95)'], [1, 'rgba(255,255,220,0)']]);
    },
    comet(o, x, y, f) {
        const g = ctx.createLinearGradient(x + 10, y, x + 60, y + 20);
        g.addColorStop(0, `rgba(170,220,255,${f * 0.7})`);
        g.addColorStop(1, 'rgba(170,220,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x + 5, y - 4); ctx.lineTo(x + 80, y + 25); ctx.lineTo(x + 80, y + 35); ctx.lineTo(x + 5, y + 4);
        ctx.fill();
        disc(x, y, o.size, o.color);
        glowDisc(x, y, 25, [[0, `rgba(255,255,255,${f * 0.6})`], [1, 'rgba(255,255,255,0)']]);
    },
    binary(o, x, y, f, now) {
        const dx = Math.cos(now * 0.0008) * 15, dy = Math.sin(now * 0.0008) * 15;
        disc(x - dx, y - dy, o.size, o.color1);
        disc(x + dx, y + dy, o.size, o.color2);
        glowDisc(x, y, 40, [[0, `rgba(255,255,200,${f * 0.35})`], [1, 'rgba(255,255,200,0)']]);
    },
    pulsar(o, x, y, f, now) {
        const pulse = (Math.sin(now * 0.008) + 1) / 2;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(now * 0.0006);
        ctx.fillStyle = `rgba(200,220,255,${f * pulse * 0.5})`;
        ctx.fillRect(-1, -100, 2, 200);
        ctx.fillRect(-100, -1, 200, 2);
        ctx.restore();
        disc(x, y, o.size, o.color);
        const r = Math.max(1, 30 * pulse);
        glowDisc(x, y, r, [[0, `rgba(200,220,255,${f * pulse})`], [1, 'rgba(200,220,255,0)']]);
    },
    ark(o, x, y, f) {
        ctx.fillStyle = o.color;
        ctx.fillRect(x - o.size / 2, y - 6, o.size, 12);
        disc(x - o.size / 2 - 5, y, 8, `rgba(100,200,255,${f})`);
        ctx.fillStyle = `rgba(255,255,200,${f})`;
        for (let k = 0; k < 8; k++) ctx.fillRect(x - o.size / 2 + 10 + k * 8, y - 2, 2, 2);
    },
    blackhole(o, x, y, f, now) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(now * 0.0004);
        glowDisc(0, 0, o.size * 2, [[0, `rgba(255,100,200,${f * 0.85})`], [0.4, `rgba(150,50,255,${f * 0.55})`], [1, 'rgba(0,0,0,0)']]);
        ctx.restore();
        disc(x, y, o.size, `rgba(0,0,0,${f})`);
        ctx.strokeStyle = `rgba(255,200,255,${f})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, o.size * 1.05, 0, Math.PI * 2);
        ctx.stroke();
    },
    supernova(o, x, y, f, now) {
        const pulse = (Math.sin(now * 0.003) + 1) / 2;
        glowDisc(x, y, o.size * (0.6 + pulse * 0.4), [[0, `rgba(255,255,255,${f})`], [0.3, `rgba(255,230,150,${f * 0.9})`], [1, 'rgba(255,100,50,0)']]);
        const ph = (now % 3000) / 3000;
        ctx.strokeStyle = `rgba(255,200,100,${f * (1 - ph) * 0.7})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, o.size * (1 + ph * 2.5), 0, Math.PI * 2);
        ctx.stroke();
    }
};

// --- RENDERER -----------------------------------------------------------
function drawBackground() {
    const now = Date.now();
    ctx.save();
    if (shakeIntensity > 0) ctx.translate((Math.random() - 0.5) * shakeIntensity, (Math.random() - 0.5) * shakeIntensity);

    const spaceFade = pctFade(18, 30);
    const starFade  = pctFade(20, 32);
    const earthFade = pctFade(30, 45) * (1 - pctFade(92, 100));
    const cloudFade = 1 - pctFade(10, 22);
    const planeFade = pctFade(5, 12) * (1 - pctFade(18, 24));
    const birdFade  = 1 - pctFade(5, 12);
    const satFade   = pctFade(28, 35) * (1 - pctFade(45, 55));

    // sky
    const lerp = (a, t) => Math.round(a + (0 - a) * t);
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, `rgb(${lerp(74, spaceFade)},${lerp(144, spaceFade)},${lerp(226, spaceFade)})`);
    sky.addColorStop(1, `rgb(${lerp(160, spaceFade)},${lerp(216, spaceFade)},${lerp(241, spaceFade)})`);
    ctx.fillStyle = sky;
    ctx.fillRect(-20, -20, width + 40, height + 40);

    // milky way
    const mw = pctFade(28, 42);
    if (mw > 0) {
        ctx.save();
        ctx.translate(width / 2, height / 2);
        ctx.rotate(-0.4);
        const bandH = height * 0.35;
        const bg = ctx.createLinearGradient(0, -bandH, 0, bandH);
        bg.addColorStop(0, 'rgba(210,190,255,0)');
        bg.addColorStop(0.4, `rgba(210,190,255,${mw * 0.14})`);
        bg.addColorStop(0.6, `rgba(210,190,255,${mw * 0.14})`);
        bg.addColorStop(1, 'rgba(210,190,255,0)');
        ctx.fillStyle = bg;
        ctx.fillRect(-width * 1.5, -bandH, width * 3, bandH * 2);
        milkyWayDust.forEach(d => {
            disc(d.x * width, d.y * bandH, d.size, `rgba(255,240,220,${mw * 0.35 * (1 - Math.abs(d.y))})`);
        });
        ctx.restore();
    }

    // stars
    if (starFade > 0) {
        for (let i = 0; i < stars.length; i++) {
            const s = stars[i];
            const sy = s.y - currentCameraY;
            if (sy < 0 || sy > height) continue;
            ctx.globalAlpha = starFade * s.brightness * (0.5 + 0.5 * Math.sin(now * s.twinkleSpeed + s.x));
            ctx.fillStyle = s.color;
            // square pixels for the 8-bit look
            const sz = Math.max(1, Math.round(s.size));
            ctx.fillRect(Math.round(width / 2 + s.x), Math.round(sy), sz, sz);
        }
        ctx.globalAlpha = 1;
    }

    // shooting stars
    if (starFade > 0.5 && Math.random() < (currentHeight / maxHeight > 0.3 ? 0.025 : 0.003)) {
        shootingStars.push({ x: Math.random() * width * 1.5, y: Math.random() * height * 0.7, vx: -8 - Math.random() * 8, vy: 3 + Math.random() * 3, life: 1, speed: 1 + Math.random() * 2 });
    }
    for (let i = shootingStars.length - 1; i >= 0; i--) {
        const s = shootingStars[i];
        s.x += s.vx * s.speed; s.y += s.vy * s.speed; s.life -= 0.015;
        if (s.life <= 0) { shootingStars.splice(i, 1); continue; }
        ctx.strokeStyle = `rgba(255,255,255,${s.life * starFade})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x - s.vx * 6, s.y - s.vy * 6);
        ctx.stroke();
        disc(s.x, s.y, 3, `rgba(255,255,255,${s.life * starFade})`);
    }

    // cosmic objects
    for (const obj of cosmicObjects) {
        const f = objectFade(obj);
        if (f < 0.01) continue;
        ctx.globalAlpha = f;
        COSMIC[obj.type](obj, obj.x * width, obj.y * height, f, now);
        ctx.globalAlpha = 1;
    }

    // sun
    const sunFade = pctFade(45, 55);
    if (sunFade > 0) {
        const sx = width * 0.85, sy = height * 0.15;
        const sp = Math.min(1, (currentHeight / maxHeight - 0.45) / 0.55);
        const sr = 40 + 80 * sp;
        glowDisc(sx, sy, sr * 3, [[0, `rgba(255,200,50,${sunFade * 0.5})`], [1, 'rgba(255,100,0,0)']]);
        glowDisc(sx, sy, sr, [[0, `rgba(255,255,220,${sunFade})`], [0.7, `rgba(255,220,100,${sunFade})`], [1, `rgba(255,150,50,${sunFade})`]]);
    }

    // earth
    if (earthFade > 0) {
        const ep = Math.max(0, Math.min(1, (currentHeight / maxHeight - 0.30) / 0.70));
        const er = (width * 0.4) * (1 - ep * 0.92);
        const ex = width / 2, ey = height * 0.85 + ep * height * 0.08;
        if (er > 3) {
            glowDisc(ex, ey, er * 1.25, [[0.76, `rgba(80,160,255,${earthFade * 0.35})`], [1, 'rgba(80,160,255,0)']]);
            ctx.fillStyle = radial(ex - er * 0.35, ey - er * 0.35, 0, er * 1.4, [
                [0, `rgba(80,150,220,${earthFade})`], [0.55, `rgba(35,95,165,${earthFade})`], [1, `rgba(12,40,85,${earthFade})`]
            ]);
            ctx.beginPath();
            ctx.arc(ex, ey, er, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = earthFade * 0.45;
            ctx.fillStyle = '#4a9d5c';
            ctx.beginPath();
            ctx.ellipse(ex - er * 0.25, ey - er * 0.25, er * 0.35, er * 0.22, 0.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.ellipse(ex + er * 0.3, ey + er * 0.1, er * 0.28, er * 0.18, -0.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 1;
        }
    }

    // satellites
    if (satFade > 0.2 && Math.random() < 0.01 && satellites.length < 8) {
        const dir = Math.random() < 0.5 ? 1 : -1;
        satellites.push({ x: dir === 1 ? -50 : width + 50, y: Math.random() * height, vx: dir * (1 + Math.random() * 1.5), vy: (Math.random() - 0.5) * 0.5, size: 5 + Math.random() * 6, opacity: 0.7 + Math.random() * 0.3, rotation: 0, rotSpeed: (Math.random() - 0.5) * 0.05 });
    }
    for (let i = satellites.length - 1; i >= 0; i--) {
        const s = satellites[i];
        s.x += s.vx; s.y += s.vy; s.rotation += s.rotSpeed;
        if (s.x > -100 && s.x < width + 100) {
            ctx.save();
            ctx.translate(s.x, s.y);
            ctx.rotate(s.rotation);
            ctx.fillStyle = `rgba(55,55,60,${s.opacity * satFade})`;
            ctx.fillRect(-s.size / 2, -s.size / 2, s.size, s.size);
            ctx.fillStyle = `rgba(20,20,30,${s.opacity * satFade})`;
            ctx.fillRect(-s.size * 2, -s.size / 4, s.size, s.size / 2);
            ctx.fillRect(s.size, -s.size / 4, s.size, s.size / 2);
            if (Math.sin(now * 0.005) > 0.5) disc(0, -s.size, 2, `rgba(255,60,60,${s.opacity * satFade})`);
            ctx.restore();
        }
        if (s.x < -150 || s.x > width + 150) satellites.splice(i, 1);
    }

    // clouds
    if (cloudFade > 0) {
        clouds.forEach(c => {
            c.x += c.speed;
            if (c.x > 1.2) c.x = -0.2;
            const cx = c.x * width;
            let cy = (c.y * height) + currentCameraY * 0.2;
            cy = cy % (height + 300);
            if (cy < -150) cy += height + 300;
            ctx.fillStyle = `rgba(255,255,255,${0.8 * cloudFade})`;
            ctx.beginPath();
            ctx.arc(cx, cy, 40 * c.s, 0, Math.PI * 2);
            ctx.arc(cx + 30 * c.s, cy - 20 * c.s, 50 * c.s, 0, Math.PI * 2);
            ctx.arc(cx + 70 * c.s, cy, 40 * c.s, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    // birds
    if (birdFade > 0) {
        ctx.lineWidth = 2;
        birds.forEach(b => {
            ctx.strokeStyle = `rgba(50,50,50,${b.opacity * birdFade})`;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.quadraticCurveTo(b.x + b.size / 2, b.y - b.size, b.x + b.size, b.y);
            ctx.stroke();
        });
    }

    // planes
    if (planeFade > 0) {
        planes.forEach(p => {
            ctx.fillStyle = `rgba(200,200,200,${p.opacity * planeFade})`;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + 40, p.y + 5); ctx.lineTo(p.x + 40, p.y + 10); ctx.lineTo(p.x, p.y + 15);
            ctx.closePath();
            ctx.fill();
            ctx.fillRect(p.x + 15, p.y + 5, 10, 20);
        });
    }

    // school
    const schoolWidth = 400, schoolX = width / 2 - schoolWidth / 2, floorHeight = 150, baselineY = height * 0.8;
    const startFloor = Math.floor((currentCameraY - 300) / floorHeight);
    const endFloor = Math.ceil((currentCameraY + height + 300) / floorHeight);

    for (let i = startFloor; i <= endFloor; i++) {
        if (i < 0) continue;
        const yBottom = baselineY - i * floorHeight + currentCameraY;
        const yTop = baselineY - (i + 1) * floorHeight + currentCameraY;

        ctx.fillStyle = '#dbc96b';
        ctx.fillRect(schoolX, yTop, schoolWidth, floorHeight);
        ctx.fillStyle = '#c7b55e';
        ctx.fillRect(schoolX, yTop, 10, floorHeight);
        ctx.fillRect(schoolX + schoolWidth - 10, yTop, 10, floorHeight);

        const ww = 50, wh = 70, wy = yTop + 40;
        for (let w = 0; w < 4; w++) {
            const wx = schoolX + 40 + w * 90;
            ctx.fillStyle = '#9eb2c0';
            ctx.fillRect(wx, wy, ww, wh);
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 4;
            ctx.strokeRect(wx, wy, ww, wh);
            ctx.beginPath();
            ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh);
            ctx.moveTo(wx, wy + wh / 2); ctx.lineTo(wx + ww, wy + wh / 2);
            ctx.stroke();
        }

        if (i === 0) {
            ctx.fillStyle = '#6ec6ff';
            ctx.fillRect(schoolX + 150, yTop + 80, 100, 70);
            ctx.strokeStyle = '#333';
            ctx.lineWidth = 3;
            ctx.strokeRect(schoolX + 150, yTop + 80, 100, 70);
            ctx.fillStyle = '#f0f0f0';
            ctx.fillRect(schoolX + 250, yTop + 110, 80, 30);
            ctx.strokeRect(schoolX + 250, yTop + 110, 80, 30);
            ctx.fillStyle = 'red';
            ctx.fillRect(schoolX + 270, yTop + 120, 40, 10);
        }
        ctx.fillStyle = '#b3a14d';
        ctx.fillRect(schoolX, yBottom - 5, schoolWidth, 5);
    }

    // ground
    const groundY = baselineY + currentCameraY;
    if (groundY < height) {
        ctx.fillStyle = '#69d369';
        ctx.fillRect(0, groundY, width, height - groundY + 100);
    }

    // wind & vignettes
    if (currentEffect === 'wind' || currentEffect === 'super_wind' || currentEffect === 'ultimate') {
        let wa = effectAlpha;
        if (currentEffect === 'ultimate' && shakeIntensity <= 0.1) wa = 0;
        if (wa > 0) {
            ctx.strokeStyle = `rgba(255,255,255,${wa})`;
            ctx.lineWidth = currentEffect === 'wind' ? 2 : (currentEffect === 'super_wind' ? 3 : 4);
            windLines.forEach(l => {
                ctx.beginPath();
                ctx.moveTo(l.x, l.y);
                ctx.lineTo(l.x, l.y + l.length);
                ctx.stroke();
            });
        }
        if (currentEffect === 'super_wind' && effectAlpha > 0) {
            ctx.fillStyle = radial(width / 2, height / 2, height * 0.2, height * 0.85, [[0, 'rgba(0,0,0,0)'], [1, `rgba(0,0,0,${effectAlpha * 0.65})`]]);
            ctx.fillRect(0, 0, width, height);
        }
        if (currentEffect === 'ultimate' && effectAlpha > 0 && shakeIntensity > 0.1) {
            ctx.fillStyle = radial(width / 2, height / 2, height * 0.15, height * 0.9, [[0, 'rgba(255,220,100,0)'], [1, `rgba(255,220,100,${effectAlpha * 0.55})`]]);
            ctx.fillRect(0, 0, width, height);
        }
    }
    ctx.restore();
}

// --- TV TEXTURE (noise only; no glitches) --------------------------------
const TV = {
    frame: 0,
    noiseCtx: null,

    init() {
        const overlay = document.createElement('div');
        overlay.id = 'tv-overlay';
        overlay.innerHTML = '<canvas id="tv-noise" width="96" height="64"></canvas><div id="tv-roll"></div>';
        document.body.appendChild(overlay);
        this.noiseCtx = overlay.querySelector('#tv-noise').getContext('2d');
    },

    update() {
        this.frame++;
        if (!this.noiseCtx || this.frame % 3 !== 0) return;
        const img = this.noiseCtx.createImageData(96, 64);
        for (let i = 0; i < img.data.length; i += 4) {
            const v = Math.random() * 255;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
            img.data[i + 3] = 255;
        }
        this.noiseCtx.putImageData(img, 0, 0);
    }
};

// --- MAIN LOOP ------------------------------------------------------------
function updateCamera() {
    if (!isAnimatingCamera) return;
    const elapsed = Date.now() - cameraAnimStart;

    const finish = () => {
        currentCameraY = targetCameraY;
        currentHeight = heightAtEnd;
        shakeIntensity = 0;
        effectAlpha = 0;
        windLines = [];
        isAnimatingCamera = false;
        currentEffect = 'none';
        if (feedbackText.classList.contains('show') && !nextBtn.classList.contains('show')) nextBtn.classList.add('show');
    };

    if (currentEffect === 'ultimate') {
        if (elapsed < 900) {
            currentCameraY = startCameraY - 150 * easeOutQuad(elapsed / 900);
            currentHeight = heightAtStart;
            shakeIntensity = 0;
            effectAlpha = 0;
            windLines = [];
        } else if (elapsed < 4000) {
            const p = (elapsed - 900) / 3100;
            const e = easeInOutQuint(p);
            const shotStart = startCameraY - 150;
            currentCameraY = shotStart + (targetCameraY - shotStart) * e;
            currentHeight = heightAtStart + (heightAtEnd - heightAtStart) * e;
            shakeIntensity = 25 * Math.sin(p * Math.PI);
            effectAlpha = Math.sin(p * Math.PI);
            if (p > 0.08 && p < 0.92) {
                for (let i = 0; i < 8; i++) {
                    if (Math.random() < 0.75) windLines.push({ x: Math.random() * width, y: -100, length: 120 + Math.random() * 200, speed: 60 + Math.random() * 40 });
                }
            }
        } else finish();
    } else {
        const progress = elapsed / cameraAnimDuration;
        if (progress >= 1) finish();
        else {
            const e = easeInOutCubic(progress);
            currentCameraY = startCameraY + (targetCameraY - startCameraY) * e;
            currentHeight = heightAtStart + (heightAtEnd - heightAtStart) * e;
            if (currentEffect === 'wind' || currentEffect === 'super_wind') {
                effectAlpha = Math.sin(progress * Math.PI);
                const isWind = currentEffect === 'wind';
                for (let i = 0; i < (isWind ? 2 : 5); i++) {
                    if (Math.random() < (isWind ? 0.4 : 0.5)) {
                        windLines.push({
                            x: Math.random() * width, y: -80,
                            length: isWind ? 60 + Math.random() * 60 : 100 + Math.random() * 150,
                            speed: isWind ? 15 + Math.random() * 15 : 30 + Math.random() * 25
                        });
                    }
                }
            }
        }
    }

    const pct = Math.min(100, Math.round((currentHeight / maxHeight) * 100));
    heightDisplay.innerText = `${Math.round(currentHeight)}m (${pct}%)`;
}

function animate() {
    updateCamera();

    for (let i = windLines.length - 1; i >= 0; i--) {
        windLines[i].y += windLines[i].speed || 20;
        if (windLines[i].y >= height + 150) windLines.splice(i, 1);
    }

    if (currentHeight < maxHeight * 0.12 && Math.random() < 0.01 && birds.length < 15) {
        birds.push({ x: -50, y: Math.random() * height * 0.6, speed: 1 + Math.random() * 2, size: 10 + Math.random() * 15, opacity: 0.4 + Math.random() * 0.6 });
    }
    for (let i = birds.length - 1; i >= 0; i--) {
        birds[i].x += birds[i].speed;
        if (birds[i].x >= width + 50) birds.splice(i, 1);
    }

    if (currentHeight >= maxHeight * 0.05 && currentHeight < maxHeight * 0.20 && Math.random() < 0.008 && planes.length < 6) {
        planes.push({ x: -100, y: Math.random() * height * 0.5, speed: 3 + Math.random() * 4, opacity: 0.5 + Math.random() * 0.5 });
    }
    for (let i = planes.length - 1; i >= 0; i--) {
        planes[i].x += planes[i].speed;
        if (planes[i].x >= width + 100) planes.splice(i, 1);
    }

    drawBackground();
    drawRuler();
    TV.update();
    requestAnimationFrame(animate);
}

// --- TITLE GLITCH ON MAIN MENU -------------------------------------------
(function applyMainMenuGlitch() {
    if (!mainMenu) return;
    let title = mainMenu.querySelector('h1') || mainMenu.querySelector('[id*="title" i]') || mainMenu.querySelector('[class*="title" i]');
    if (!title) {
        mainMenu.querySelectorAll('*').forEach(el => {
            if (title || el.children.length > 0) return;
            const txt = (el.textContent || '').trim().toLowerCase();
            if (txt.includes('komarillion') || txt.includes('komar') || txt.includes('კომარ')) title = el;
        });
    }
    if (title) title.classList.add('komar-glitch');
})();

// --- AUDIO TOGGLE BUTTON ----------------------------------------------------
const audioBtn = (function createAudioToggle() {
    const b = document.createElement('button');
    b.id = 'audio-toggle';
    b.type = 'button';
    b.setAttribute('aria-label', 'Toggle sound');
    b.title = 'Sound (M)';
    b.innerHTML = `
        <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
            <path d="M1 4h2l3-3v10L3 8H1z"/>
            <g class="waves"><path d="M7.5 4h1v4h-1zM9 2.5h1v7H9z"/></g>
            <g class="mute"><path d="M7.5 4h1v1h-1zM8.5 5h1v1h-1zM9.5 4h1v1h-1zM7.5 7h1v1h-1zM9.5 7h1v1h-1zM8.5 6h1v1h-1z"/></g>
        </svg>`;
    document.body.appendChild(b);
    return b;
})();

function refreshAudioBtn() {
    audioBtn.classList.toggle('off', !SFX.enabled);
    audioBtn.setAttribute('aria-pressed', String(SFX.enabled));
    audioBtn.title = SFX.enabled ? 'Sound on (M)' : 'Sound off (M)';
}
function toggleAudio() {
    SFX.setEnabled(!SFX.enabled);
    refreshAudioBtn();
    if (SFX.enabled) SFX.play('click', 0.5);
}
refreshAudioBtn();
audioBtn.addEventListener('click', e => { e.stopPropagation(); toggleAudio(); audioBtn.blur(); });

// --- SETTINGS PARSER ----------------------------------------------------------
async function loadSettings() {
    try {
        const response = await fetch('Assets/settings.conf');
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const text = await response.text();
        for (let line of text.split('\n')) {
            line = line.trim();
            if (!line || line.startsWith('#')) continue;
            const idx = line.indexOf('=');
            if (idx < 1) continue;
            const k = line.slice(0, idx).trim();
            const v = parseInt(line.slice(idx + 1).trim(), 10);
            if (!Number.isFinite(v) || v <= 0) continue;
            if (k === 'AvailableQuestions') AvailableQuestions = v;
            if (k === 'TimePerQuestion') TimePerQuestion = v;
            if (k === 'MaxQuestionAmount') MaxQuestionAmount = v;
        }
    } catch (error) {
        console.error('Could not load settings.conf, using defaults.', error);
        if (RUNNING_FROM_FILE) {
            console.error('file:// blocks fetch(). Serve the folder over HTTP, e.g. "python3 serve.py".');
        }
    }
    maxHeight = MaxQuestionAmount * 5000;
    buildStars();
}

// --- RUN LIFECYCLE ---------------------------------------------------------------
function resetRun() {
    clearTimeout(window._autocorrectTimeout);
    stopTimer();
    questionsAsked = 0;
    totalScore = 0;
    currentHeight = heightAtStart = heightAtEnd = 0;
    currentCameraY = startCameraY = targetCameraY = 0;
    isAnimatingCamera = false;
    isGameOver = false;
    loadFailures = 0;
    isLoadingQuestion = false;
    questionHistory = [];
    birds = []; planes = []; shootingStars = []; satellites = []; windLines = [];
    shakeIntensity = 0;
    effectAlpha = 0;
    currentEffect = 'none';
    feedbackText.classList.remove('show');
    nextBtn.classList.remove('show');
    nextBtn.innerText = nextBtnDefaultLabel;
    scoreDisplay.innerText = 'SCORE: 0';
    questionsDisplay.innerText = `Q: 0 / ${MaxQuestionAmount}`;
    heightDisplay.innerText = '0m (0%)';
    dailyQuestionQueue = daily();
}

async function startGame() {
    SFX.play('click', 0.6);
    startBtn.disabled = true;
    await loadSettings();

    mainMenu.style.opacity = '0';
    setTimeout(() => {
        mainMenu.style.display = 'none';
        gameUI.style.display = 'flex';
        topHud.classList.add('show');
        timerDisplay.classList.add('show');
        SFX.play('gameStart', 0.8);
        resetRun();
        loadRandomQuestion();
    }, 500);
}

function restartGame() {
    SFX.play('click', 0.6);
    summaryScreen.classList.remove('show');
    gameUI.style.display = 'flex';
    topHud.classList.add('show');
    timerDisplay.classList.add('show');
    SFX.play('gameStart', 0.8);
    resetRun();
    loadRandomQuestion();
}

// --- QUESTION LOADING --------------------------------------------------------------
async function loadRandomQuestion() {
    if (isGameOver || isLoadingQuestion) return;

    inputArea.classList.remove('show');
    questionBox.classList.remove('show');
    autocorrectPopup.classList.remove('show');
    submitBtn.disabled = true;
    questionText.innerText = 'Loading...';

    currentEffect = 'none';
    effectAlpha = 0;
    windLines = [];
    shakeIntensity = 0;

    if (questionsAsked >= MaxQuestionAmount) { endGame(); return; }
    if (dailyQuestionQueue.length === 0) dailyQuestionQueue = daily();

    const questionNumber = dailyQuestionQueue.shift();
    isLoadingQuestion = true;
    try {
        const response = await fetch(`questions/q${questionNumber}.txt`);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const parsed = parseQuestionText(await response.text());
        if (!parsed.question) throw new Error('Empty question file');

        loadFailures = 0;
        currentQuestionText = parsed.question;
        currentQuestionAnswers = parsed.answers;
        questionText.innerText = currentQuestionText;

        questionsAsked++;
        questionsDisplay.innerText = `Q: ${questionsAsked} / ${MaxQuestionAmount}`;

        setTimeout(() => {
            if (isGameOver) return;
            questionBox.classList.add('show');
            inputArea.classList.add('show');
            answerInput.value = '';
            // Don't force-focus on touch devices — iOS blocks programmatic focus
            if (window.matchMedia('(hover: hover)').matches) answerInput.focus();
            submitBtn.disabled = false;
            startTimer();
            handleViewportChange();
        }, 400);
    } catch (error) {
        console.error('Failed to load question:', error);
        loadFailures++;
        if (loadFailures < 6) {
            setTimeout(loadRandomQuestion, 150);
        } else if (questionsAsked > 0) {
            endGame();
        } else {
            questionText.innerText = RUNNING_FROM_FILE
                ? 'Cannot load questions from file:// — run "python3 serve.py" and open http://localhost:8000'
                : 'Error loading question files.';
            questionBox.classList.add('show');
        }
    } finally {
        isLoadingQuestion = false;
    }
}

// --- TIMER ------------------------------------------------------------------------------
function startTimer() {
    clearInterval(timerInterval);
    timeLeft = TimePerQuestion;
    timerDisplay.innerText = `${timeLeft}s`;
    timerDisplay.classList.remove('warning');

    timerInterval = setInterval(() => {
        timeLeft--;
        timerDisplay.innerText = `${Math.max(0, timeLeft)}s`;

        if (timeLeft <= 5 && timeLeft > 0) {
            timerDisplay.classList.add('warning');
            SFX.play('tickUrgent', 0.7);
        } else if (timeLeft > 0) {
            SFX.play('tick', 0.3);
        }

        if (timeLeft <= 0) {
            clearInterval(timerInterval);
            timerDisplay.classList.remove('warning');
            handleTimeOut();
        }
    }, 1000);
}

function stopTimer() {
    clearInterval(timerInterval);
    timerDisplay.classList.remove('warning');
}

// --- PARSER --------------------------------------------------------------------------------
function parseQuestionText(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let question = '';
    const answers = [[], [], [], [], []];
    let tier = -1;

    for (const line of lines) {
        if (line.startsWith('!?!"')) question = line.substring(4).replace(/"$/, '');
        else if (/^\d\[/.test(line)) tier = parseInt(line[0], 10);
        else if (line === ']') tier = -1;
        else if (tier >= 0 && tier <= 4) answers[tier].push(line);
    }
    return { question, answers };
}

// --- FUZZY MATCHING (uses window.findClosestAnswer if present, else built-in) ---
function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return prev[n];
}
function localClosest(input, list) {
    const norm = s => s.toLowerCase().trim().replace(/\s+/g, ' ');
    const q = norm(input);
    let best = null, bestSim = 0;
    for (const a of list) {
        const na = norm(a);
        if (na === q) return { match: true, answer: a, similarity: 1, exact: true };
        const sim = 1 - lev(q, na) / Math.max(q.length, na.length, 1);
        if (sim > bestSim) { bestSim = sim; best = a; }
    }
    return bestSim >= 0.72 ? { match: true, answer: best, similarity: bestSim, exact: false } : { match: false };
}

function findAnswerWithFuzzy(userAnswer) {
    // If the same answer appears in several tiers, the highest tier wins
    // (otherwise an easy duplicate would shadow the better reward).
    const flat = [];
    const indexByText = new Map();
    for (let tier = 0; tier < 5; tier++) {
        for (const ans of currentQuestionAnswers[tier]) {
            const key = ans.trim().toLowerCase();
            if (indexByText.has(key)) {
                flat[indexByText.get(key)].tier = tier;
                continue;
            }
            indexByText.set(key, flat.length);
            flat.push({ text: ans, tier });
        }
    }
    if (!flat.length) return null;

    const finder = typeof window.findClosestAnswer === 'function' ? window.findClosestAnswer : localClosest;
    const result = finder(userAnswer, flat.map(a => a.text));
    if (!result || !result.match) return null;

    const entry = flat.find(a => a.text === result.answer);
    return { answer: result.answer, tier: entry ? entry.tier : -1, similarity: result.similarity, exact: result.exact };
}

// --- TITLE STYLING ---------------------------------------------------------------------------
function applyTitleStyle(tierIndex) {
    const t = TITLES[tierIndex];
    feedbackTitle.style.color = t.color;
    feedbackTitle.style.textShadow = `2px 2px 0 ${t.border}, -2px -2px 0 ${t.border}`;
}

// --- ANSWER SUBMISSION ------------------------------------------------------------------------
function submitAnswer() {
    if (isGameOver || timeLeft <= 0 || isAnimatingCamera) return;
    if (feedbackText.classList.contains('show')) return;

    autocorrectPopup.classList.remove('show');
    const rawInput = answerInput.value.trim();
    if (!rawInput) return;

    const match = findAnswerWithFuzzy(rawInput);

    if (!match) {
        showInvalidPopup();
        questionBox.classList.add('show');
        inputArea.classList.add('show');
        answerInput.focus();
        return;
    }

    if (!match.exact) {
        autocorrectOriginal.innerText = `"${rawInput}"`;
        autocorrectPredicted.innerText = `"${match.answer}"`;
        autocorrectPopup.classList.add('show');
        SFX.play('autocorrect', 0.7);
        answerInput.value = match.answer;
        clearTimeout(window._autocorrectTimeout);
        window._autocorrectTimeout = setTimeout(() => autocorrectPopup.classList.remove('show'), 2500);
        return;
    }

    const tierIndex = match.tier;
    const tierData = TITLES[tierIndex];
    if (!tierData) {
        // Matched text is not tied to a valid tier (corrupt question file).
        showInvalidPopup();
        questionBox.classList.add('show');
        inputArea.classList.add('show');
        return;
    }

    if (tierIndex === 4) {
        SFX.play('ultimate', 1.0);
    } else {
        SFX.play('correct', 0.8);
        if (tierIndex >= 2) setTimeout(() => SFX.play('tierUp', 0.8), 120);
    }

    stopTimer();
    inputArea.classList.remove('show');
    questionBox.classList.remove('show');
    answerInput.blur();

    feedbackTitle.innerText = tierData.title;
    feedbackAnswer.innerText = `"${match.answer}"`;
    feedbackPoints.innerText = `+${tierData.points} PTS`;
    applyTitleStyle(tierIndex);
    nextBtn.innerText = questionsAsked >= MaxQuestionAmount ? 'FINISH' : nextBtnDefaultLabel;
    feedbackText.classList.add('show');
    nextBtn.classList.remove('show');

    totalScore += tierData.points;
    scoreDisplay.innerText = `SCORE: ${totalScore}`;

    heightAtStart = currentHeight;
    heightAtEnd = currentHeight + tierData.heightMeters;
    startCameraY = currentCameraY;
    targetCameraY = currentCameraY + tierData.heightMeters;
    cameraAnimStart = Date.now();
    cameraAnimDuration = tierData.duration;
    currentEffect = tierData.effect;

    if (currentEffect === 'wind' || currentEffect === 'super_wind') {
        windLines = [];
        effectAlpha = 1;
        SFX.play('wind', 0.7);
    } else if (currentEffect === 'ultimate') {
        windLines = [];
        effectAlpha = 0;
        shakeIntensity = 0;
    }
    isAnimatingCamera = true;

    if (tierIndex === 2 || tierIndex === 3) SFX.play('whoosh', 0.6);
    else if (tierIndex === 4) setTimeout(() => SFX.play('whoosh', 0.6), 900);

    questionHistory.push({
        question: currentQuestionText,
        userAnswer: match.answer,
        userTierIndex: tierIndex,
        allAnswers: JSON.parse(JSON.stringify(currentQuestionAnswers))
    });
}

// --- TIME OUT -------------------------------------------------------------------------------------
function handleTimeOut() {
    if (isGameOver) return;
    SFX.play('timeout', 0.9);

    inputArea.classList.remove('show');
    questionBox.classList.remove('show');
    autocorrectPopup.classList.remove('show');
    answerInput.blur();

    feedbackTitle.innerText = 'NOTHING LANDED';
    feedbackAnswer.innerText = '_';
    feedbackPoints.innerText = '+0 PTS';
    feedbackTitle.style.color = '#ff4d4d';
    feedbackTitle.style.textShadow = 'none';

    questionHistory.push({
        question: currentQuestionText,
        userAnswer: '_',
        userTierIndex: -1,
        allAnswers: JSON.parse(JSON.stringify(currentQuestionAnswers))
    });

    nextBtn.innerText = questionsAsked >= MaxQuestionAmount ? 'FINISH' : nextBtnDefaultLabel;
    feedbackText.classList.add('show');
    nextBtn.classList.add('show');
}

function showInvalidPopup() {
    SFX.play('wrong', 0.6);
    invalidPopup.classList.add('show');
    setTimeout(() => invalidPopup.classList.remove('show'), 1500);
}

// --- GAME OVER & SUMMARY -----------------------------------------------------------------------------
function hideQuestionBreakdownLabels() {
    summaryScreen.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,div,label').forEach(el => {
        if (el.children.length !== 0) return;
        const txt = (el.textContent || '').trim().toLowerCase().replace(/:$/, '');
        if (['question breakdown', 'questions breakdown', 'question breakdowns'].includes(txt)) el.style.display = 'none';
    });
}

function ensureRestartButton() {
    let btn = $('restart-btn');
    if (!btn) {
        btn = document.createElement('button');
        btn.id = 'restart-btn';
        btn.type = 'button';
        btn.innerText = 'PLAY AGAIN';
        btn.addEventListener('click', restartGame);
        if (historyList && historyList.parentNode === summaryScreen) summaryScreen.insertBefore(btn, historyList);
        else summaryScreen.appendChild(btn);
    }
    return btn;
}

function endGame() {
    isGameOver = true;
    stopTimer();
    SFX.play('gameOver', 0.9);

    inputArea.classList.remove('show');
    questionBox.classList.remove('show');
    feedbackText.classList.remove('show');
    nextBtn.classList.remove('show');
    topHud.classList.remove('show');
    timerDisplay.classList.remove('show');
    gameUI.style.display = 'none';

    finalScore.innerText = totalScore;
    finalHeight.innerText = Math.round(currentHeight);

    renderSummaryList();
    ensureRestartButton();
    summaryScreen.scrollTop = 0;
    summaryScreen.classList.add('show');
    hideQuestionBreakdownLabels();
}

function renderSummaryList() {
    historyList.innerHTML = '';

    const label = document.createElement('div');
    label.className = 'answer-breakdown-label';
    label.innerText = '— answer breakdown —';
    historyList.appendChild(label);

    questionHistory.forEach((item, qIndex) => {
        const itemDiv = document.createElement('div');
        itemDiv.className = 'history-item';

        let tierName = 'Not valid / Timeout', color = '#555';
        if (item.userTierIndex >= 0) {
            tierName = TITLES[item.userTierIndex].title;
            color = TITLES[item.userTierIndex].color;
        }
        const total = item.allAnswers.reduce((n, t) => n + t.length, 0);

        itemDiv.innerHTML = `
            <div class="q-title">${qIndex + 1}. "${esc(item.question)}"</div>
            <div class="user-ans">Your answer: <span style="color:${color}">"${esc(item.userAnswer)}"</span> (${esc(tierName)})</div>
            <button class="see-answers-btn" type="button">See all ${total} valid answers ▼</button>
            <div class="answers-dropdown">
                <div class="filter-buttons"></div>
                <div class="answer-tags"></div>
            </div>`;
        historyList.appendChild(itemDiv);

        const toggleBtn = itemDiv.querySelector('.see-answers-btn');
        const dropdown = itemDiv.querySelector('.answers-dropdown');

        toggleBtn.addEventListener('click', () => {
            SFX.play('click', 0.4);
            const wasShowing = dropdown.classList.contains('show');

            historyList.querySelectorAll('.answers-dropdown').forEach(d => d.classList.remove('show'));
            historyList.querySelectorAll('.see-answers-btn').forEach(b => {
                if (b.dataset.total) b.innerText = `See all ${b.dataset.total} valid answers ▼`;
            });

            if (!wasShowing) {
                dropdown.classList.add('show');
                toggleBtn.dataset.total = total;
                toggleBtn.innerText = `Hide all ${total} valid answers ▲`;
                if (!dropdown.dataset.initialized) {
                    setupQuestionFilters(item.allAnswers, itemDiv);
                    dropdown.dataset.initialized = 'true';
                }
            }
        });
        toggleBtn.dataset.total = total;
    });
}

function setupQuestionFilters(allAnswers, containerDiv) {
    const filters = containerDiv.querySelector('.filter-buttons');
    const tags = containerDiv.querySelector('.answer-tags');

    const select = (btn, tier) => {
        SFX.play('click', 0.35);
        filters.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        renderTags(tags, allAnswers, tier);
    };

    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'filter-btn active';
    allBtn.innerText = 'ALL';
    allBtn.addEventListener('click', () => select(allBtn, -1));
    filters.appendChild(allBtn);

    TITLES.forEach((t, i) => {
        const count = allAnswers[i].length;
        if (!count) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'filter-btn';
        btn.innerText = `${t.title} (${count})`;
        btn.style.border = `2px solid ${t.border}`;
        btn.addEventListener('click', () => select(btn, i));
        filters.appendChild(btn);
    });

    renderTags(tags, allAnswers, -1);
}

function renderTags(container, allAnswers, filterTier) {
    container.innerHTML = '';
    TITLES.forEach((t, i) => {
        if (filterTier !== -1 && filterTier !== i) return;
        allAnswers[i].forEach(answer => {
            const tag = document.createElement('div');
            tag.className = 'answer-tag';
            tag.innerText = answer;
            tag.style.borderLeftColor = t.border;
            tag.style.backgroundColor = `${t.color}20`;
            tag.style.color = '#fff';
            container.appendChild(tag);
        });
    });
}

// --- EVENTS -------------------------------------------------------------------------------------------------
function handleSubmitAction() {
    SFX.play('click', 0.4);
    submitAnswer();
}
function flashButton(btn) {
    if (!btn) return;
    btn.classList.add('pressing');
    setTimeout(() => btn.classList.remove('pressing'), 180);
}

startBtn.addEventListener('click', startGame);
submitBtn.addEventListener('click', handleSubmitAction);
nextBtn.addEventListener('click', () => {
    SFX.play('click', 0.5);
    feedbackText.classList.remove('show');
    nextBtn.classList.remove('show');
    loadRandomQuestion();
});

// Global hover sound — only on devices that actually hover
if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.addEventListener('mouseover', e => {
        const btn = e.target.closest && e.target.closest('button');
        if (!btn || btn._lastHover === true || btn.disabled) return;
        btn._lastHover = true;
        SFX.play('hover', 0.25);
    });
    document.addEventListener('mouseout', e => {
        const btn = e.target.closest && e.target.closest('button');
        if (btn) btn._lastHover = false;
    });
}

// Global keys: Enter = primary action, M = mute
let enterKeyLock = false;
document.addEventListener('keydown', e => {
    const typing = document.activeElement && document.activeElement.tagName === 'INPUT';
    if ((e.key === 'm' || e.key === 'M') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        toggleAudio();
        return;
    }
    if (e.key !== 'Enter' || e.repeat) return;
    if (document.activeElement === audioBtn) return;
    if (enterKeyLock) { e.preventDefault(); return; }

    let target = null;
    if (summaryScreen.classList.contains('show')) target = $('restart-btn');
    else if (gameUI.style.display !== 'flex') target = startBtn.disabled ? null : startBtn;
    else if (nextBtn.classList.contains('show')) target = nextBtn;
    else if (inputArea.classList.contains('show') && !submitBtn.disabled) target = submitBtn;
    if (!target) return;

    e.preventDefault();
    enterKeyLock = true;
    flashButton(target);
    setTimeout(() => { target.click(); enterKeyLock = false; }, 80);
});

// --- BOOT ------------------------------------------------------------------------------------------------------
summaryScreen.classList.remove('show');
TV.init();
requestAnimationFrame(animate);

if (RUNNING_FROM_FILE) {
    const warning = $('file-warning');
    if (warning) warning.hidden = false;
}
