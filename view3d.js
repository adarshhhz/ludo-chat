// 3D board and dice. A pure view: it is handed token progress and dice values
// that the referee already decided, and animates towards them.
import * as T from './vendor/three.bundle.js';

const HEX = { red: '#ef3e52', green: '#12b76a', yellow: '#ffbe0b', blue: '#2f80ff' };
const TOP = 0.02; // playing surface height

const QUALITY = {
  low: { ratio: 1, shadows: 0, env: false, aa: false },
  medium: { ratio: 1.5, shadows: 1024, env: true, aa: true },
  high: { ratio: 2, shadows: 2048, env: true, aa: true },
};

function makeStage(container, quality) {
  const q = QUALITY[quality] || QUALITY.medium;
  const renderer = new T.WebGLRenderer({ antialias: q.aa, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.ratio));
  renderer.shadowMap.enabled = q.shadows > 0;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.prepend(renderer.domElement);
  const scene = new T.Scene();
  let env = null;
  if (q.env) {
    const pmrem = new T.PMREMGenerator(renderer);
    const room = new T.RoomEnvironment();
    env = pmrem.fromScene(room, 0.04);
    scene.environment = env.texture;
    scene.environmentIntensity = 0.3;
    room.dispose();
    pmrem.dispose();
  }
  scene.add(new T.HemisphereLight(0xffffff, 0x334066, q.env ? 0.75 : 1.7));
  const sun = new T.DirectionalLight(0xffffff, 1.35);
  sun.position.set(-6, 14, 5);
  if (q.shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(q.shadows, q.shadows);
    Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11 });
    sun.shadow.bias = -0.0005;
    sun.shadow.radius = 4;
  }
  scene.add(sun);
  function dispose() {
    scene.traverse((o) => {
      o.geometry?.dispose();
      [].concat(o.material || []).forEach((m) => { m.map?.dispose(); m.dispose(); });
    });
    env?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
  return { renderer, scene, q, dispose };
}

function mesh(geometry, material, parent, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geometry, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// The flat artwork (tiles, stars, yards, centre) painted once onto a texture.
function paintBoard({ track, homepaths, yards, safe, starts }, size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const u = size / 15;
  const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x * u, y * u, w * u, h * u, r * u); g.fill(); };
  g.fillStyle = '#aab2d4';
  g.fillRect(0, 0, size, size);
  const tile = (r, c, color) => {
    const grad = g.createLinearGradient(c * u, r * u, (c + 1) * u, (r + 1) * u);
    grad.addColorStop(0, color ? HEX[color] : '#ffffff');
    grad.addColorStop(1, color ? HEX[color] : '#dfe3f3');
    g.fillStyle = grad;
    box(c + 0.05, r + 0.05, 0.9, 0.9, 0.16);
    g.fillStyle = 'rgba(255,255,255,.35)';
    box(c + 0.14, r + 0.11, 0.72, 0.16, 0.08);
  };
  const star = (r, c, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const rad = (i % 2 ? 0.15 : 0.34) * u;
      g.lineTo((c + 0.5) * u + Math.cos(a) * rad, (r + 0.5) * u + Math.sin(a) * rad);
    }
    g.fill();
  };
  track.forEach(([r, c], i) => {
    const owner = Object.keys(starts).find((k) => starts[k] === i);
    tile(r, c, owner);
    if (safe.includes(i)) star(r, c, owner ? '#fff' : '#9aa3c4');
  });
  Object.entries(homepaths).forEach(([color, cells]) => cells.forEach(([r, c]) => tile(r, c, color)));
  Object.entries(yards).forEach(([color, [r, c]]) => {
    g.fillStyle = HEX[color];
    box(c + 0.1, r + 0.1, 5.8, 5.8, 0.8);
    g.fillStyle = 'rgba(255,255,255,.93)';
    box(c + 0.85, r + 0.85, 4.3, 4.3, 0.7);
    for (let i = 0; i < 4; i++) {
      g.beginPath();
      g.arc((c + 2 + (i % 2) * 2) * u, (r + 2 + Math.floor(i / 2) * 2) * u, 0.62 * u, 0, Math.PI * 2);
      g.fillStyle = HEX[color] + '55';
      g.fill();
      g.lineWidth = u * 0.09;
      g.strokeStyle = HEX[color];
      g.stroke();
    }
  });
  const corners = [[6, 6], [9, 6], [9, 9], [6, 9]];
  [['green', 0, 1], ['yellow', 1, 2], ['blue', 2, 3], ['red', 3, 0]].forEach(([color, a, b]) => {
    // corners are [x, z]: top edge, right edge, bottom edge, left edge
    const pts = { green: [[6, 6], [9, 6]], yellow: [[9, 6], [9, 9]], blue: [[9, 9], [6, 9]], red: [[6, 9], [6, 6]] }[color];
    g.fillStyle = HEX[color];
    g.beginPath();
    g.moveTo(pts[0][0] * u, pts[0][1] * u);
    g.lineTo(pts[1][0] * u, pts[1][1] * u);
    g.lineTo(7.5 * u, 7.5 * u);
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = u * 0.05;
    g.stroke();
  });
  return canvas;
}

export function createBoard(container, { geometry, position, quality, onFrame, onStep }) {
  const stage = makeStage(container, quality);
  const { renderer, scene, q } = stage;
  const camera = new T.PerspectiveCamera(32, 1, 1, 100);
  const world = (rc) => new T.Vector3(rc[1] - 7.5, TOP, rc[0] - 7.5);

  // Board body with rounded edges and real thickness.
  const body = mesh(new T.RoundedBoxGeometry(15.9, 0.9, 15.9, 4, 0.35),
    new T.MeshPhysicalMaterial({ color: '#2a2f55', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.2 }), scene, 0, -0.47, 0);
  body.receiveShadow = true;
  const art = new T.CanvasTexture(paintBoard(geometry, quality === 'low' ? 900 : 1800));
  art.colorSpace = T.SRGBColorSpace;
  art.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const surface = mesh(new T.PlaneGeometry(15, 15),
    new T.MeshStandardMaterial({ map: art, roughness: 0.42, metalness: 0.02 }), scene, 0, TOP - 0.005, 0);
  surface.rotation.x = -Math.PI / 2;
  surface.receiveShadow = true;

  // Raised rims around the four home areas.
  Object.entries(geometry.yards).forEach(([color, [r, c]]) => {
    const mat = new T.MeshPhysicalMaterial({ color: HEX[color], roughness: 0.25, clearcoat: 1 });
    const x = c + 3 - 7.5, z = r + 3 - 7.5;
    [[0, -2.82, 5.9, 0.26], [0, 2.82, 5.9, 0.26], [-2.82, 0, 0.26, 5.4], [2.82, 0, 0.26, 5.4]].forEach(([dx, dz, w, d]) => {
      const rim = mesh(new T.RoundedBoxGeometry(w, 0.24, d, 2, 0.11), mat, scene, x + dx, 0.1, z + dz);
      rim.castShadow = rim.receiveShadow = true;
    });
  });
  const gem = mesh(new T.CylinderGeometry(0, 0.55, 0.45, 4), new T.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.08, clearcoat: 1, metalness: 0.3 }), scene, 0, 0.24, 0);
  gem.castShadow = true;

  // Shared token shapes.
  const profile = [[0, 0], [0.34, 0], [0.36, 0.07], [0.27, 0.14], [0.17, 0.3], [0.13, 0.46], [0.2, 0.52], [0, 0.55]].map(([x, y]) => new T.Vector2(x, y));
  const pawnGeo = new T.LatheGeometry(profile, quality === 'low' ? 16 : 32);
  const headGeo = new T.SphereGeometry(0.23, quality === 'low' ? 16 : 32, 16);
  const haloGeo = new T.TorusGeometry(0.43, 0.06, 8, 32);
  const haloMat = new T.MeshBasicMaterial({ color: '#ffffff' });
  const markGeo = new T.RingGeometry(0.28, 0.44, 32);
  const markMat = new T.MeshBasicMaterial({ color: '#7c3aed', transparent: true, side: T.DoubleSide, depthWrite: false });

  const tokens = {};
  Object.keys(geometry.yards).forEach((color) => {
    const mat = new T.MeshPhysicalMaterial({ color: HEX[color], roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 });
    tokens[color] = [0, 1, 2, 3].map((i) => {
      const group = new T.Group();
      const pawn = mesh(pawnGeo, mat, group);
      const head = mesh(headGeo, mat, group, 0, 0.7, 0);
      pawn.castShadow = head.castShadow = q.shadows > 0;
      const halo = mesh(haloGeo, haloMat, group, 0, 0.06, 0);
      halo.rotation.x = Math.PI / 2;
      halo.visible = group.visible = false;
      scene.add(group);
      return { color, i, group, halo, progress: null, path: null, target: new T.Vector3(), scale: 1 };
    });
  });
  const marks = [0, 1, 2, 3].map(() => {
    const m = mesh(markGeo, markMat, scene);
    m.rotation.x = -Math.PI / 2;
    m.visible = false;
    return m;
  });
  const safeGlow = quality === 'high' ? geometry.safe.map((i) => {
    const m = mesh(markGeo, new T.MeshBasicMaterial({ color: '#8b5cf6', transparent: true, opacity: 0.28, depthWrite: false }), scene);
    m.position.copy(world([geometry.track[i][0] + 0.5, geometry.track[i][1] + 0.5])).y += 0.004;
    m.rotation.x = -Math.PI / 2;
    return m;
  }) : [];

  let frame = 0, settings = { reducedMotion: false, speed: 1 }, disposed = false;
  const all = () => Object.values(tokens).flat();
  const request = () => { if (!frame && !disposed) frame = requestAnimationFrame(tick); };

  function tick(now) {
    frame = 0;
    let busy = false;
    all().forEach((t) => {
      if (!t.group.visible) return;
      if (t.path) {
        busy = true;
        const step = t.path[0];
        if (now < step.at) return;
        const k = Math.min(1, (now - step.at) / step.ms);
        t.group.position.lerpVectors(step.from, step.to, k);
        t.group.position.y += Math.sin(Math.PI * k) * step.lift;
        const squash = k > 0.8 ? Math.sin((k - 0.8) * 5 * Math.PI) * 0.14 : 0;
        t.group.scale.set(t.scale * (1 + squash), t.scale * (1 - squash), t.scale * (1 + squash));
        if (k === 1) {
          onStep?.(step.sound);
          t.path.shift();
          if (t.path.length) t.path[0].at = now;
          else t.path = null;
        }
      }
      if (t.halo.visible && !settings.reducedMotion) {
        busy = true;
        const pulse = 1 + Math.sin(now / 160) * 0.1;
        t.halo.scale.set(pulse, pulse, 1);
        if (!t.path) t.group.position.y = TOP + Math.abs(Math.sin(now / 260)) * 0.14;
      }
    });
    if (marks[0].visible && !settings.reducedMotion) markMat.opacity = 0.65 + Math.sin(now / 180) * 0.35;
    if (safeGlow.length && !settings.reducedMotion) safeGlow.forEach((m) => (m.material.opacity = 0.22 + Math.sin(now / 500) * 0.12));
    renderer.render(scene, camera);
    onFrame?.();
    // Idle boards redraw only when something changes.
    if (busy) request();
  }

  // path: cells to hop through; capture: one long arc home after the attacker lands.
  function travel(t, from, to, end) {
    const speed = settings.speed;
    if (!speed || settings.reducedMotion) { t.path = null; t.group.position.copy(end); return; }
    const now = performance.now();
    const steps = [];
    let at = t.group.position.clone();
    const add = (next, ms, lift, sound) => { steps.push({ from: at, to: next, ms: ms / speed, lift, sound, at: 0 }); at = next; };
    if (from >= 0 && to > from && to - from <= 6) {
      for (let p = from + 1; p <= to; p++) add(p === to ? end : world(position(t.color, p, t.i)), 150, 0.6, p === 56 ? 'home' : 'hop');
    } else if (to === -1) add(end, 550, 3, 'capture');
    else add(end, 280, 0.9, 'hop');
    steps[0].at = now + (to === -1 ? 800 / speed : 0);
    t.path = steps;
  }

  function update({ list, targets }) {
    const groups = new Map();
    const shown = new Set(list.map((t) => t.color + t.i));
    all().forEach((t) => { if (!shown.has(t.color + t.i)) { t.group.visible = false; t.progress = null; t.path = null; } });
    list.forEach((item) => {
      const rc = position(item.color, item.progress, item.i);
      const key = rc.join();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ item, rc });
    });
    groups.forEach((members) => members.forEach(({ item, rc }, k) => {
      const t = tokens[item.color][item.i];
      const n = members.length;
      // Tokens sharing a square stand side by side, slightly smaller.
      const angle = (k / n) * Math.PI * 2;
      const spread = n > 1 ? 0.26 : 0;
      const end = world(rc);
      end.x += Math.cos(angle) * spread;
      end.z += Math.sin(angle) * spread;
      t.scale = n > 1 ? 0.95 : 1.3;
      t.halo.visible = item.can;
      if (t.progress === null) t.group.position.copy(end);
      else if (t.progress !== item.progress) travel(t, t.progress, item.progress, end);
      else if (!t.path) t.group.position.copy(end);
      else t.path[t.path.length - 1].to = end;
      t.progress = item.progress;
      t.target.copy(end);
      t.group.visible = true;
      t.group.scale.setScalar(t.scale);
    }));
    marks.forEach((m, k) => {
      m.visible = k < targets.length;
      if (m.visible) m.position.copy(world(targets[k])).y += 0.012;
    });
    request();
  }

  // Where a token's button should sit, as percentages of the container.
  function screen(color, i) {
    const v = tokens[color][i].target.clone();
    v.y += 0.55;
    v.project(camera);
    return { x: (v.x + 1) * 50, y: (1 - v.y) * 50 };
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Fixed gentle tilt; pull back until all four corners fit.
    const elevation = (64 * Math.PI) / 180;
    const dir = new T.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    const corners = [[-8, 0.3, -8], [8, 0.3, -8], [-8, -0.9, 8], [8, 0.3, 8]].map((c) => new T.Vector3(...c));
    for (let d = 20; d < 90; d += 0.5) {
      camera.position.copy(dir).multiplyScalar(d);
      camera.lookAt(0, -0.3, 0.45);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      if (corners.every((c) => { const p = c.clone().project(camera); return Math.abs(p.x) <= 0.99 && Math.abs(p.y) <= 0.99; })) break;
    }
    request();
  }
  const observer = new ResizeObserver(() => { resize(); onFrame?.(); });
  observer.observe(container);
  resize();

  return {
    update, screen,
    configure(next) { settings = next; request(); },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      stage.dispose();
    },
  };
}

// Face normals of the die. Opposite faces add up to seven.
const FACES = { 1: [0, 1, 0], 6: [0, -1, 0], 2: [0, 0, 1], 5: [0, 0, -1], 3: [1, 0, 0], 4: [-1, 0, 0] };
const PIPS = {
  1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]], 4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], 6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

export function createDice(container, { quality }) {
  const stage = makeStage(container, quality);
  const { renderer, scene } = stage;
  const camera = new T.PerspectiveCamera(30, 1, 1, 50);
  camera.position.set(0, 7, 4.4);
  camera.lookAt(0, 0.7, 0);

  const die = new T.Group();
  const cube = mesh(new T.RoundedBoxGeometry(1.6, 1.6, 1.6, 6, 0.3),
    new T.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.22, clearcoat: 1 }), die);
  cube.castShadow = true;
  const pipGeo = new T.CircleGeometry(0.135, 24);
  const pipMat = new T.MeshStandardMaterial({ color: '#10121f', roughness: 0.5 });
  const up = new T.Vector3(0, 1, 0);
  Object.entries(FACES).forEach(([value, n]) => {
    const normal = new T.Vector3(...n);
    const turn = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
    PIPS[value].forEach(([x, y]) => {
      const pip = mesh(pipGeo, pipMat, die);
      pip.position.set(x * 0.4, y * 0.4, 0.802).applyQuaternion(turn);
      pip.quaternion.copy(turn);
    });
  });
  scene.add(die);
  const floor = mesh(new T.PlaneGeometry(12, 12), new T.ShadowMaterial({ opacity: 0.3 }), scene);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;

  const rest = (value) => {
    const q = new T.Quaternion().setFromUnitVectors(new T.Vector3(...FACES[value]), up);
    return new T.Quaternion().setFromAxisAngle(up, 0.32).multiply(q);
  };
  let frame = 0, done = null;
  const draw = () => renderer.render(scene, camera);

  function show(value) {
    cancel();
    die.quaternion.copy(rest(value));
    die.position.set(0, 0.8, 0);
    draw();
  }
  function cancel() {
    cancelAnimationFrame(frame);
    frame = 0;
    done?.();
    done = null;
  }
  // Tumble and land on the value the referee already chose.
  function roll(value, ms) {
    cancel();
    const final = rest(value);
    const axis = new T.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    const spin = new T.Quaternion();
    const start = performance.now();
    return new Promise((resolve) => {
      done = resolve;
      const tick = (now) => {
        const k = Math.min(1, (now - start) / ms);
        const left = Math.pow(1 - k, 2.2);
        die.quaternion.copy(spin.setFromAxisAngle(axis, left * Math.PI * 9)).multiply(final);
        const lift = k < 0.7 ? Math.sin((k / 0.7) * Math.PI) * 1.5 : Math.sin(((k - 0.7) / 0.3) * Math.PI) * 0.4;
        die.position.set(left * 0.5, 0.8 + lift, 0);
        draw();
        if (k < 1) frame = requestAnimationFrame(tick);
        else { frame = 0; done = null; resolve(); }
      };
      frame = requestAnimationFrame(tick);
    });
  }
  // The face currently pointing up (used by tests).
  function topValue() {
    return +Object.keys(FACES).reduce((best, v) => {
      const y = (k) => new T.Vector3(...FACES[k]).applyQuaternion(die.quaternion).y;
      return y(v) > y(best) ? v : best;
    }, 1);
  }
  renderer.setSize(container.clientWidth || 112, container.clientHeight || 112, false);
  show(1);
  return { show, roll, topValue, dispose() { cancel(); stage.dispose(); } };
}
