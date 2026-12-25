// Settings, synthesised sound, vibration and confetti. Nothing here touches game state.
(function () {
  const KEY = 'ludo-settings';
  const weak = (navigator.deviceMemory || 8) <= 4 || (navigator.hardwareConcurrency || 8) <= 4;
  const defaults = {
    theme: 'dark', volume: 70, sfx: true, music: false, mute: false, animation: 'full',
    graphics: weak ? 'low' : 'medium', reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    vibration: true, history: true,
  };
  let settings = { ...defaults };
  try { settings = { ...defaults, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}

  let ctx = null, master = null, musicTimer = null;
  function audio() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    master.gain.value = settings.mute ? 0 : settings.volume / 100;
    return ctx;
  }
  function tone(freq, start, length, { type = 'sine', gain = 0.2, to } = {}) {
    const t = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }
  const SOUNDS = {
    roll: () => { for (let i = 0; i < 9; i++) tone(180 + Math.random() * 500, i * 0.075, 0.05, { type: 'square', gain: 0.07 }); },
    land: () => tone(150, 0, 0.14, { type: 'triangle', gain: 0.35, to: 70 }),
    hop: () => tone(520, 0, 0.08, { type: 'triangle', gain: 0.18, to: 760 }),
    capture: () => tone(600, 0, 0.4, { type: 'sawtooth', gain: 0.18, to: 90 }),
    turn: () => { tone(660, 0, 0.18); tone(880, 0.12, 0.25); },
    home: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.09, 0.22)),
    win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.14, 0.3, { type: 'triangle', gain: 0.25 })),
    chat: () => tone(990, 0, 0.12, { gain: 0.1 }),
    tap: () => tone(420, 0, 0.05, { gain: 0.08 }),
  };
  function play(name) {
    if (!settings.sfx || settings.mute || !navigator.userActivation?.hasBeenActive) return;
    if (audio()) SOUNDS[name]();
  }
  // A quiet generated pad; only ever starts after the player has interacted.
  function music() {
    clearInterval(musicTimer);
    musicTimer = null;
    if (!settings.music || settings.mute || !navigator.userActivation?.hasBeenActive || !audio()) return;
    const chords = [[220, 277, 330], [175, 220, 262], [196, 247, 294], [165, 208, 247]];
    let n = 0;
    const next = () => chords[n++ % 4].forEach((f) => tone(f, 0, 4, { gain: 0.035 }));
    next();
    musicTimer = setInterval(next, 3800);
  }

  function vibrate(pattern) {
    if (settings.vibration && navigator.vibrate && navigator.userActivation?.hasBeenActive) navigator.vibrate(pattern);
  }

  let confettiFrame = 0;
  function confetti() {
    const canvas = document.getElementById('confetti');
    cancelAnimationFrame(confettiFrame);
    if (settings.reducedMotion) return;
    const g = canvas.getContext('2d');
    canvas.width = innerWidth; canvas.height = innerHeight; canvas.hidden = false;
    const bits = Array.from({ length: settings.graphics === 'low' ? 60 : 160 }, () => ({
      x: Math.random() * canvas.width, y: -Math.random() * canvas.height * 0.6,
      vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3, a: Math.random() * 6,
      c: ['#ff4d5e', '#22c57a', '#ffc21a', '#3b8cff', '#8b5cf6'][Math.floor(Math.random() * 5)],
    }));
    const start = performance.now();
    const frame = (now) => {
      g.clearRect(0, 0, canvas.width, canvas.height);
      bits.forEach((b) => {
        b.x += b.vx; b.y += b.vy; b.a += 0.12;
        g.fillStyle = b.c;
        g.fillRect(b.x, b.y, 8, 4 + 6 * Math.abs(Math.sin(b.a)));
      });
      if (now - start < 4500) confettiFrame = requestAnimationFrame(frame);
      else canvas.hidden = true;
    };
    confettiFrame = requestAnimationFrame(frame);
  }

  function set(key, value) {
    settings[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch {}
    if (master) master.gain.value = settings.mute ? 0 : settings.volume / 100;
  }

  window.FX = { settings, set, play, music, vibrate, confetti };
})();
