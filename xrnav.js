/* xrnav.js: shared VR + AR navigation for the Workshop 2 three.js pages (Meta Quest 3S, Android, desktop).
 *
 *  VR  : left stick = walk, right stick left/right = snap turn 30 deg, right stick forward = teleport arc (release to jump),
 *        grip = grab (a model you point at, otherwise the whole scene), both grips = scale + rotate,
 *        B = cycle size (full size / tabletop / miniature), X = reset position, Y = show or hide this help.
 *  AR  : the scene follows the white ring on the floor or table; trigger (or screen tap) places it.
 *        left stick = slide the scene, right stick = turn (left/right) and resize (forward/back),
 *        grip = grab, both grips = pinch-scale + rotate, B = cycle size, X = place again, Y = help.
 *
 *  Usage:
 *    import { createXRNav } from "./xrnav.js";
 *    const nav = createXRNav({ renderer, scene, camera, world, ...options });
 *    // in the animation loop: nav.update(dt, frame);
 */
import * as THREE from "three";

export const DEFAULT_SCALES = [
  { label: "Full size 1:1", s: 1 },
  { label: "Tabletop 1:10", s: 0.1 },
  { label: "Miniature 1:50", s: 0.02 },
];

export const HINT_HTML = `<b>Meta Quest controllers</b><br>
<b>VR</b>: left stick walk · right stick turn / push forward to teleport · grip grab (both grips = scale) · B size · X reset · Y help<br>
<b>AR</b>: point at floor or table, trigger = place · sticks move, turn, resize · grip grab (both grips = pinch-scale) · B size · X place again<br>
<b>Phone AR</b>: tap = place · buttons at the bottom change size`;

const Y = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const DUMMY = new THREE.Object3D();   // stands in when there is nothing to move yet

function panel(w, h, px = 512) {
  const cv = document.createElement("canvas");
  cv.width = px; cv.height = Math.round(px * h / w);
  const tex = new THREE.CanvasTexture(cv);
  if ("colorSpace" in tex) tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }));
  mesh.renderOrder = 999;
  mesh.userData.cv = cv;
  mesh.userData.draw = (lines, opts = {}) => {
    const g = cv.getContext("2d");
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = opts.bg || "rgba(20,50,30,.88)";
    g.beginPath(); (g.roundRect ? g.roundRect(4, 4, cv.width - 8, cv.height - 8, 22) : g.rect(4, 4, cv.width - 8, cv.height - 8)); g.fill();
    g.fillStyle = "#fff";
    const fs = opts.size || 26;
    lines.forEach((l, i) => {
      g.font = (l.startsWith("#") ? "bold " : "") + fs + "px Segoe UI, Arial, sans-serif";
      g.fillText(l.replace(/^#/, ""), 18, 14 + fs * 1.25 * (i + 1));
    });
    tex.needsUpdate = true;
  };
  return mesh;
}

export function createXRNav(o) {
  const { renderer, scene, camera, world } = o;
  const scales = o.scales || DEFAULT_SCALES;
  const vrStart = o.vrStart || { x: 0, z: 3, yaw: 0 };
  const hideInAR = o.hideInAR || [];
  const grabbables = o.grabbables || (() => []);
  const arPlacement = o.arPlacement !== false;      // false = the page places things itself (onSelect)
  const arTarget = () => (o.arTarget ? o.arTarget() : world) || DUMMY;   // what the AR sticks and +/- move
  let scaleIndex = 0;

  // ---------- rig (player) ----------
  let rig = camera.parent && camera.parent !== scene && camera.parent.isGroup ? camera.parent : null;
  if (!rig) { rig = new THREE.Group(); rig.name = "xr-rig"; scene.add(rig); rig.add(camera); }

  // ---------- reticle, teleport arc, help + toast panels ----------
  const reticle = new THREE.Mesh(new THREE.RingGeometry(0.08, 0.1, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff }));
  reticle.matrixAutoUpdate = false; reticle.visible = false; scene.add(reticle);

  const ARC_N = 40;
  const arcGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array(ARC_N * 3), 3));
  const arc = new THREE.Line(arcGeo, new THREE.LineBasicMaterial({ color: 0x7cffb2 }));
  arc.frustumCulled = false; arc.visible = false; scene.add(arc);
  const target = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.28, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x7cffb2 }));
  target.visible = false; scene.add(target);

  const help = panel(0.34, 0.27);
  help.position.set(0, 0.1, -0.05); help.rotation.x = -0.6; help.scale.setScalar(0.75);
  const toast = panel(0.6, 0.1, 640);
  toast.position.set(0, -0.22, -1.0); toast.visible = false; camera.add(toast);
  let toastUntil = 0;
  function say(text) {
    toast.userData.draw([text], { size: 40, bg: "rgba(10,40,25,.9)" });
    toast.visible = !!renderer.xr.isPresenting; toastUntil = performance.now() + 2500;
    if (o.onMessage) o.onMessage(text);
  }
  function drawHelp() {
    const ar = mode === "ar";
    help.userData.draw(ar ? [
      "#AR controls", "Trigger: place " + (arPlacement ? "the scene" : "the model"),
      "Left stick: slide · Right stick: turn/size", "Grip: grab · both grips: pinch-scale",
      "B: size (" + scales[scaleIndex].label + ")", "X: place again · Y: hide help",
    ] : [
      "#VR controls", "Left stick: walk", "Right stick: turn · forward = teleport",
      "Grip: grab · both grips: scale", "B: size (" + scales[scaleIndex].label + ")",
      "X: reset · Y: hide help",
    ], { size: 25 });
  }

  // ---------- controllers ----------
  const hands = { left: null, right: null };
  const ctrls = [0, 1].map((i) => {
    const c = renderer.xr.getController(i);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }));
    line.scale.z = 4; line.name = "ray"; c.add(line);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    c.add(dot);
    rig.add(c);
    c.userData.prev = {};
    c.addEventListener("connected", (e) => {
      c.userData.src = e.data; c.userData.hand = e.data.handedness;
      line.visible = e.data.targetRayMode === "tracked-pointer"; dot.visible = line.visible;
      if (e.data.handedness === "left" || e.data.handedness === "right") hands[e.data.handedness] = c;
      if (e.data.handedness === "left") { c.add(help); drawHelp(); }
    });
    c.addEventListener("disconnected", () => {
      if (hands[c.userData.hand] === c) hands[c.userData.hand] = null;
      endGrab(c); c.userData.src = null; if (help.parent === c) c.remove(help);
    });
    c.addEventListener("select", () => onSelect(c));
    c.addEventListener("squeezestart", () => startGrab(c));
    c.addEventListener("squeezeend", () => endGrab(c));
    return c;
  });

  // ---------- session handling ----------
  let mode = null, hitSource = null, placed = false, saved = null;
  renderer.xr.addEventListener("sessionstart", async () => {
    const session = renderer.xr.getSession();
    mode = pendingMode || (session.environmentBlendMode && session.environmentBlendMode !== "opaque" ? "ar" : "vr");
    pendingMode = null;
    saved = {
      cam: camera.position.clone(), camQ: camera.quaternion.clone(),
      world: [world.position.clone(), world.quaternion.clone(), world.scale.clone()],
      rig: [rig.position.clone(), rig.quaternion.clone()],
      bg: scene.background, fog: scene.fog, vis: hideInAR.map((x) => x.visible),
    };
    camera.position.set(0, 0, 0); camera.quaternion.identity();
    rig.position.set(0, 0, 0); rig.quaternion.identity();
    if (mode === "ar") {
      scene.background = null; scene.fog = null;
      hideInAR.forEach((x) => (x.visible = false));
      scaleIndex = typeof o.arScaleIndex === "function" ? o.arScaleIndex() : (o.arScaleIndex ?? Math.min(1, scales.length - 1));
      placed = !arPlacement;
      if (arPlacement) { world.scale.setScalar(scales[scaleIndex].s); world.visible = false; }
      try {
        const viewer = await session.requestReferenceSpace("viewer");
        hitSource = await session.requestHitTestSource({ space: viewer });
      } catch { hitSource = null; }
      say(arPlacement ? "Point at the floor or a table, then pull the trigger to place" : "Point at the floor or a table, trigger = place");
    } else {
      scaleIndex = 0;
      resetVR();
      say("VR: left stick walk, right stick turn/teleport, Y = help");
    }
    drawHelp();
    if (o.onModeChange) o.onModeChange(mode);
  });
  renderer.xr.addEventListener("sessionend", () => {
    hitSource = null; reticle.visible = false; arc.visible = false; target.visible = false; toast.visible = false;
    grabs.clear();
    if (saved) {
      camera.position.copy(saved.cam); camera.quaternion.copy(saved.camQ);
      world.position.copy(saved.world[0]); world.quaternion.copy(saved.world[1]); world.scale.copy(saved.world[2]);
      rig.position.copy(saved.rig[0]); rig.quaternion.copy(saved.rig[1]);
      scene.background = saved.bg; scene.fog = saved.fog;
      hideInAR.forEach((x, i) => (x.visible = saved.vis[i]));
    }
    world.visible = true; mode = null;
    if (o.onModeChange) o.onModeChange(null);
  });

  function resetVR() {
    world.position.set(0, 0, 0); world.quaternion.identity(); world.scale.setScalar(1);
    rig.position.set(vrStart.x, 0, vrStart.z); rig.quaternion.setFromAxisAngle(Y, vrStart.yaw || 0);
  }

  // ---------- size presets ----------
  function applyScale(i) {
    scaleIndex = (i + scales.length) % scales.length;
    const s = scales[scaleIndex].s;
    if (o.onScalePreset && o.onScalePreset(scaleIndex, mode)) { /* page handled it */ }
    else if (mode === "vr") {
      if (s === 1) resetVR();
      else {   // tabletop model 1.3 m in front of the player at table height
        const head = camera.getWorldPosition(_v1), dir = camera.getWorldDirection(_v2).setY(0).normalize();
        world.scale.setScalar(s);
        world.position.copy(head).addScaledVector(dir, 1.3).setY(rig.position.y + 0.75);
      }
    } else if (mode === "ar") {
      world.scale.setScalar(s);
    }
    drawHelp();
    say("Size: " + scales[scaleIndex].label);
  }

  // ---------- trigger ----------
  function hitMatrix() { return reticle.visible ? reticle.matrix : null; }
  function onSelect(c) {
    if (mode === "ar" && arPlacement && !placed) { placeWorld(c); return; }
    if (o.onSelect) o.onSelect(c, hitMatrix());
  }
  function placeWorld(c) {
    if (reticle.visible) reticle.matrix.decompose(_v1, _q1, _v3);
    else {
      const p = c.getWorldPosition(_v2), d = _v3.set(0, 0, -1).applyQuaternion(c.getWorldQuaternion(_q1));
      _v1.copy(p).addScaledVector(d, 1.2); _v1.y = Math.min(_v1.y, 0);
    }
    world.position.copy(_v1);
    const head = camera.getWorldPosition(_v2);
    world.rotation.set(0, Math.atan2(head.x - _v1.x, head.z - _v1.z) + (o.arFacing || 0), 0);
    world.scale.setScalar(scales[scaleIndex].s);
    world.visible = true; placed = true;
    say("Placed. Grip = grab, both grips = scale, X = place again");
  }

  // ---------- grab, move, rotate, scale ----------
  const grabs = new Map();       // controller -> { obj }
  let hold = null;               // shared state for the grabbed object
  const ray = new THREE.Raycaster();
  function pickGrabbable(c) {
    const list = grabbables().filter((x) => x && x.visible !== false);
    if (!list.length) return null;
    c.getWorldPosition(_v1);
    for (const g of list) {   // touching it?
      const b = new THREE.Box3().setFromObject(g);
      if (b.expandByScalar(0.05).containsPoint(_v1)) return g;
    }
    ray.ray.origin.copy(_v1);
    ray.ray.direction.set(0, 0, -1).applyQuaternion(c.getWorldQuaternion(_q1));
    ray.far = 30; ray.camera = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
    const hits = ray.intersectObjects(list, true);
    if (!hits.length) return null;
    let obj = hits[0].object;
    while (obj && !list.includes(obj)) obj = obj.parent;
    return obj;
  }
  function startGrab(c) {
    if (!mode) return;
    if (mode === "ar" && arPlacement && !placed) return;
    const other = [...grabs.keys()].find((k) => k !== c);
    const obj = other ? grabs.get(other).obj : (pickGrabbable(c) || world);
    if (obj !== world && !other) {   // move object into scene space while held
      obj.userData._parent = obj.parent; scene.attach(obj);
    }
    grabs.set(c, { obj });
    beginHold(obj);
  }
  function endGrab(c) {
    const g = grabs.get(c);
    if (!g) return;
    grabs.delete(c);
    if (grabs.size === 0) {
      if (g.obj !== world && g.obj.userData._parent) { g.obj.userData._parent.attach(g.obj); delete g.obj.userData._parent; }
      hold = null;
    } else beginHold(g.obj);
  }
  function pose() {   // pivot point, yaw, distance of the current hold
    const cs = [...grabs.keys()];
    const a = cs[0].getWorldPosition(new THREE.Vector3());
    if (cs.length === 1) {
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(cs[0].getWorldQuaternion(_q1));
      return { p: a, yaw: Math.atan2(-d.x, -d.z), dist: 1 };
    }
    const b = cs[1].getWorldPosition(new THREE.Vector3());
    return { p: a.clone().add(b).multiplyScalar(0.5), yaw: Math.atan2(b.x - a.x, b.z - a.z), dist: Math.max(a.distanceTo(b), 0.01) };
  }
  function beginHold(obj) {
    hold = { obj, start: pose(), p: obj.position.clone(), q: obj.quaternion.clone(), s: obj.scale.clone(), two: grabs.size > 1 };
  }
  function updateHold() {
    if (!hold || !grabs.size) return;
    const now = pose(), st = hold.start;
    let k = hold.two ? now.dist / st.dist : 1;
    const base = hold.s.x;
    k = THREE.MathUtils.clamp(base * k, 0.002, 50) / base;
    const dyaw = now.yaw - st.yaw;
    _q1.setFromAxisAngle(Y, dyaw);
    hold.obj.position.copy(hold.p).sub(st.p).multiplyScalar(k).applyQuaternion(_q1).add(now.p);
    hold.obj.position.y = hold.p.y + (now.p.y - st.p.y);   // scale around its own base, so it never sinks into the floor
    hold.obj.quaternion.copy(_q1).multiply(hold.q);
    hold.obj.scale.copy(hold.s).multiplyScalar(k);
  }

  // ---------- sticks and buttons ----------
  let snapReady = true, aiming = false, tpPoint = null;
  function axes(src) {
    const a = src.gamepad?.axes || [];
    return a.length >= 4 ? [a[2], a[3]] : [a[0] || 0, a[1] || 0];
  }
  function pressed(c, i) {
    const b = c.userData.src?.gamepad?.buttons?.[i];
    const now = !!(b && b.pressed);
    const was = !!c.userData.prev[i];
    c.userData.prev[i] = now;
    return now && !was;
  }
  function snapTurn(a) {
    const head = camera.getWorldPosition(_v1);
    rig.position.sub(head).applyAxisAngle(Y, a).add(head);
    rig.quaternion.premultiply(_q1.setFromAxisAngle(Y, a));
  }
  function aimArc(c) {
    const p0 = c.getWorldPosition(_v1).clone();
    const v = new THREE.Vector3(0, 0, -1).applyQuaternion(c.getWorldQuaternion(_q1)).multiplyScalar(8);
    const floor = rig.position.y;   // local-floor: the floor the player stands on
    const pos = arcGeo.attributes.position.array;
    let hit = null, n = 0;
    for (let i = 0; i < ARC_N; i++) {
      const t = i * 0.05;
      const x = p0.x + v.x * t, y = p0.y + v.y * t - 4.9 * t * t, z = p0.z + v.z * t;
      pos[i * 3] = x; pos[i * 3 + 1] = Math.max(y, floor); pos[i * 3 + 2] = z; n = i + 1;
      if (y <= floor) { hit = new THREE.Vector3(x, floor, z); break; }
    }
    arcGeo.setDrawRange(0, n); arcGeo.attributes.position.needsUpdate = true;
    arc.visible = true; target.visible = !!hit;
    if (hit) target.position.copy(hit);
    return hit;
  }
  function teleport(p) {
    const head = camera.getWorldPosition(_v1);
    rig.position.x += p.x - head.x; rig.position.z += p.z - head.z; rig.position.y = p.y;
  }

  function handleInput(dt) {
    const L = hands.left, R = hands.right;
    const fwd = camera.getWorldDirection(_v2).setY(0);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = _v3.crossVectors(fwd, Y).normalize();
    // left stick: walk (VR) / slide scene (AR)
    if (L?.userData.src) {
      const [x, y] = axes(L.userData.src);
      if (Math.abs(x) > 0.15 || Math.abs(y) > 0.15) {
        const move = new THREE.Vector3().addScaledVector(fwd, -y).addScaledVector(right, x);
        if (mode === "vr") rig.position.addScaledVector(move, 2.5 * dt);
        else if (placed) arTarget().position.addScaledVector(move, 0.8 * dt);
      }
      if (pressed(L, 4)) {   // X
        if (mode === "vr") { scaleIndex = 0; resetVR(); say("Position reset"); }
        else if (arPlacement) { placed = false; say("Point at the floor or a table, trigger = place"); }
      }
      if (pressed(L, 5)) { help.visible = !help.visible; }   // Y
    }
    if (R?.userData.src) {
      const [x, y] = axes(R.userData.src);
      if (mode === "vr") {
        if (Math.abs(x) > 0.7 && snapReady && !aiming) { snapTurn(x > 0 ? -Math.PI / 6 : Math.PI / 6); snapReady = false; }
        if (Math.abs(x) < 0.3) snapReady = true;
        if (y < -0.6) { aiming = true; tpPoint = aimArc(R); }
        else if (aiming && y > -0.3) {
          aiming = false; arc.visible = false; target.visible = false;
          if (tpPoint) teleport(tpPoint);
          tpPoint = null;
        }
      } else if (placed) {   // AR: turn and resize the placed scene
        const t = arTarget();
        if (Math.abs(x) > 0.2) t.rotateY(-x * 1.5 * dt);
        if (Math.abs(y) > 0.2) t.scale.multiplyScalar(Math.exp(-y * 0.9 * dt));
      }
      if (pressed(R, 5)) {   // B
        if (!(o.onButton && o.onButton("B", R))) applyScale(scaleIndex + 1);
      }
      if (pressed(R, 4) && o.onButton) o.onButton("A", R);
    }
  }

  // ---------- per-frame update ----------
  function update(dt, frame) {
    if (!renderer.xr.isPresenting) return;
    dt = Math.min(dt || 0.016, 0.1);
    if (frame && hitSource) {
      const r = frame.getHitTestResults(hitSource);
      if (r.length) {
        const p = r[0].getPose(renderer.xr.getReferenceSpace());
        reticle.visible = !(mode === "ar" && arPlacement && placed);
        reticle.matrix.fromArray(p.transform.matrix);
        if (mode === "ar" && arPlacement && !placed) {   // live preview on the ring
          reticle.matrix.decompose(world.position, _q1, _v3);
          const head = camera.getWorldPosition(_v2);
          world.rotation.set(0, Math.atan2(head.x - world.position.x, head.z - world.position.z) + (o.arFacing || 0), 0);
          world.visible = true;
        }
      } else reticle.visible = false;
    }
    handleInput(dt);
    updateHold();
    if (toast.visible && performance.now() > toastUntil) toast.visible = false;
  }

  // ---------- entering XR ----------
  let pendingMode = null;
  async function enter(kind) {
    const label = kind === "immersive-ar" ? "AR (passthrough)" : "VR";
    if (!navigator.xr) return fail("WebXR is not available here. Open this page over HTTPS in the Meta Quest Browser or Chrome on Android.");
    if (!(await navigator.xr.isSessionSupported(kind).catch(() => false))) return fail(`This device does not support ${label}.`);
    const overlay = o.overlay || null;
    const opts = kind === "immersive-ar"
      ? { requiredFeatures: ["local-floor"], optionalFeatures: ["hit-test", "hand-tracking", ...(overlay ? ["dom-overlay"] : [])], ...(overlay ? { domOverlay: { root: overlay } } : {}) }
      : { optionalFeatures: ["local-floor", "bounded-floor", "hand-tracking"] };
    try {
      pendingMode = kind === "immersive-ar" ? "ar" : "vr";
      renderer.xr.setReferenceSpaceType("local-floor");
      await renderer.xr.setSession(await navigator.xr.requestSession(kind, opts));
    } catch (e) { pendingMode = null; fail("Could not start " + label + ": " + e.message); }
  }
  function fail(t) { if (o.onMessage) o.onMessage(t); else alert(t); }
  async function supported(kind) { return !!(navigator.xr && (await navigator.xr.isSessionSupported(kind).catch(() => false))); }

  // ---------- phone AR overlay buttons ----------
  if (o.overlay) {
    const ov = o.overlay;
    ov.addEventListener("beforexrselect", (e) => e.preventDefault());
    const bar = document.createElement("div");
    bar.className = "xrnav-ov";
    bar.innerHTML = (arPlacement ? '<button data-a="place">Place again</button>' : "") +
      scales.map((s, i) => `<button data-s="${i}">${s.label.split(" ")[0]}</button>`).join("") +
      '<button data-a="minus">−</button><button data-a="plus">+</button><button data-a="exit">Exit</button>';
    bar.querySelectorAll("button").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const a = b.dataset.a;
      if (b.dataset.s) applyScale(+b.dataset.s);
      else if (a === "place") { placed = false; }
      else if (a === "plus") arTarget().scale.multiplyScalar(1.25);
      else if (a === "minus") arTarget().scale.multiplyScalar(0.8);
      else if (a === "exit") renderer.xr.getSession()?.end();
    }));
    ov.appendChild(bar);
  }

  return {
    rig, reticle, enter, supported, update, say,
    get mode() { return mode; }, get placed() { return placed; },
    get scale() { return scales[scaleIndex]; },
    setScaleIndex: applyScale, controllers: ctrls,
    hitMatrix,
  };
}

/* A small "VR/AR controls" box for the normal (non-XR) page. */
export function addControlsHint(parent = document.body, extra = "") {
  const d = document.createElement("details");
  d.className = "xrnav-hint";
  d.innerHTML = `<summary>🥽 VR / AR controls</summary><div>${HINT_HTML}${extra ? "<br>" + extra : ""}</div>`;
  parent.appendChild(d);
  if (!document.getElementById("xrnav-css")) {
    const st = document.createElement("style");
    st.id = "xrnav-css";
    st.textContent = `.xrnav-hint{font:13px/1.4 Segoe UI,Arial,sans-serif;background:rgba(255,255,255,.93);color:#1f2a1f;border-radius:6px;padding:6px 10px;max-width:420px;box-shadow:0 1px 4px rgba(0,0,0,.2)}
.xrnav-hint summary{cursor:pointer;font-weight:600;color:#2e6b3a}
.xrnav-ov{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;margin-top:8px}
.xrnav-ov button{background:#2e6b3a;color:#fff;border:0;border-radius:6px;padding:10px 12px;font-size:15px}`;
    document.head.appendChild(st);
  }
  return d;
}
