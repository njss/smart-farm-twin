// Smart Farm Digital Twin: a Three.js scene driven by live MQTT telemetry.
// Students: every visual rule (soil colour, plant stress, rain, irrigation) is in updateTwin().
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createXRNav, addControlsHint } from "./xrnav.js";

const cfg = window.SMARTFARM;
const params = new URLSearchParams(location.search);
const $ = (s) => document.querySelector(s);

// ---------- renderer, camera, controls ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.xr.enabled = true;
$("#scene").appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 500);
camera.position.set(15, 13, 23);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-3, 0.8, 0);
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 4;
controls.maxDistance = 60;
controls.enableDamping = true;

// The player (camera) sits on a rig that the VR controls move; in VR it starts at the edge of the plot.
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
// Everything on the farm goes into "world", so AR can place it on a table and the controllers can grab and scale it.
const world = new THREE.Group();

// ---------- lights and sky ----------
const hemi = new THREE.HemisphereLight(0xdfefff, 0x5b4a2e, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
scene.add(sun, sun.target);
const sunBall = new THREE.Mesh(new THREE.SphereGeometry(2, 16, 16), new THREE.MeshBasicMaterial({ color: 0xffe082 }));
scene.add(sunBall);
const DAY = new THREE.Color(0x8fd3ff), NIGHT = new THREE.Color(0x0b1a33), DUSK = new THREE.Color(0xf4a261);
scene.background = DAY.clone();
scene.fog = new THREE.Fog(scene.background, 60, 160);

// ---------- ground, plot, crops ----------
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...extra });
// Realistic low-poly agricultural assets; all dimensions in metres.
function detail(parent, geo, material, x=0,y=0,z=0) {
  const mesh = new THREE.Mesh(geo,material); mesh.position.set(x,y,z);
  mesh.castShadow=true; mesh.receiveShadow=true; parent.add(mesh); return mesh;
}
function boxDetail(parent,w,h,d,m,x,y,z) { return detail(parent,new THREE.BoxGeometry(w,h,d),m,x,y,z); }
function pipeBetween(parent,a,b,r,m) {
  const start=new THREE.Vector3(...a), end=new THREE.Vector3(...b), delta=end.clone().sub(start);
  const p=detail(parent,new THREE.CylinderGeometry(r,r,delta.length(),10),m);
  p.position.copy(start.clone().add(end).multiplyScalar(.5));
  p.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize()); return p;
}
function makeRainTank() {
  const g=new THREE.Group(), green=mat(0x267d35,{roughness:.48}), dark=mat(0x155628), lid=mat(0x244b2c);
  const profile=[[0,0],[.85,0],[.99,.09],[1,.18],[1,1.76],[.97,1.85],[.78,1.94],[.26,1.98],[0,1.98]].map(p=>new THREE.Vector2(...p));
  detail(g,new THREE.LatheGeometry(profile,40),green);
  for(let i=0;i<6;i++) {const ring=detail(g,new THREE.TorusGeometry(.992,.031,6,40),green,0,.24+i*.27,0);ring.rotation.x=Math.PI/2;}
  detail(g,new THREE.CylinderGeometry(.28,.28,.07,24),lid,0,1.995,0);
  detail(g,new THREE.CylinderGeometry(.99,1.02,.08,40),dark,0,.06,0);
  const brass=mat(0x9c936c,{metalness:.65,roughness:.32}), red=mat(0xb72d24);
  pipeBetween(g,[0,.25,.96],[0,.25,1.18],.055,brass);
  pipeBetween(g,[0,.25,1.18],[0,.12,1.18],.05,brass);
  boxDetail(g,.19,.035,.06,red,0,.33,1.12);
  return g;
}
function makeFarmhouse() {
  const g=new THREE.Group(), plaster=mat(0xd8bc90), base=mat(0x866047), wood=mat(0x694129), glass=mat(0x568b9b,{roughness:.28}), zinc=mat(0x9a9fa0,{metalness:.5,roughness:.65}), gutter=mat(0xd0d5d1);
  boxDetail(g,4,.22,3.8,base,0,.11,0);
  boxDetail(g,3.8,2.4,3.6,plaster,0,1.42,0);
  boxDetail(g,3.86,.34,3.66,base,0,.39,0);
  boxDetail(g,.88,1.95,.07,wood,-.85,1.19,1.84);
  boxDetail(g,.12,.045,.08,zinc,-.53,1.17,1.89);
  boxDetail(g,1.15,.12,.6,base,-.85,.06,2.05);
  function windowAt(x,z,rot) {
    const w=new THREE.Group(); w.position.set(x,1.6,z);w.rotation.y=rot;g.add(w);
    boxDetail(w,.96,.93,.1,wood,0,0,0);boxDetail(w,.78,.75,.115,glass,0,0,.015);
    boxDetail(w,.045,.76,.14,wood,0,0,.025);boxDetail(w,.78,.045,.14,wood,0,0,.025);
    boxDetail(w,1.08,.08,.23,wood,0,-.48,.06);
  }
  windowAt(.92,1.84,0);windowAt(1.94,0,Math.PI/2);
  // Hip-free gable roof, with triangular end infill and corrugated metal panels.
  const sh=new THREE.Shape(); sh.moveTo(-1.9,0);sh.lineTo(1.9,0);sh.lineTo(0,.95);sh.closePath();
  const ends=detail(g,new THREE.ExtrudeGeometry(sh,{depth:3.6,bevelEnabled:false}),plaster,0,2.62,-1.8);
  const slope=Math.atan(.95/1.9), roofLen=2.35;
  for(const sign of [-1,1]) {
    const roof=new THREE.Group();roof.position.set(sign*1.04,3.1,0);roof.rotation.z=-sign*slope;g.add(roof);
    boxDetail(roof,roofLen,.09,4.12,zinc,0,0,0);
    for(let i=0;i<25;i++)boxDetail(roof,roofLen,.045,.035,zinc,0,.065,-2.02+i*.168);
  }
  boxDetail(g,.16,.13,4.2,zinc,0,3.63,0);
  // Gutter on the tank-facing (positive x) eave.
  boxDetail(g,.16,.09,4.2,gutter,2.15,2.58,0);
  boxDetail(g,.035,.11,4.2,gutter,2.23,2.62,0);
  return g;
}
function maizeLeafGeometry() {
  // A tapered, curved blade with central fold rather than a cone.
  const v=[],idx=[]; const n=8;
  for(let j=0;j<=n;j++){const t=j/n,w=.105*Math.sin(Math.PI*t)+.002,y=(t-.5)*.8,z=.13*Math.sin(Math.PI*t)-.19*t*t;
    v.push(-w,y,z,0,y,z+.035*Math.sin(Math.PI*t),w,y,z);}
  for(let j=0;j<n;j++){const a=j*3;idx.push(a,a+3,a+1,a+1,a+3,a+4,a+1,a+4,a+2,a+2,a+4,a+5);}
  const geo=new THREE.BufferGeometry();geo.setAttribute("position",new THREE.Float32BufferAttribute(v,3));geo.setIndex(idx);geo.computeVertexNormals();return geo;
}

const grass = new THREE.Mesh(new THREE.CircleGeometry(120, 48), mat(0x6a9c3a));
grass.rotation.x = -Math.PI / 2;
grass.receiveShadow = true;
grass.name = "ground";
scene.add(grass);

const PLOT_W = 12, PLOT_D = 8;
const soilMat = mat(0x8d6e63);
const plot = new THREE.Mesh(new THREE.BoxGeometry(PLOT_W, 0.3, PLOT_D), soilMat);
plot.position.y = 0.15;
plot.receiveShadow = true;
plot.name = "ground";
scene.add(plot);
const SOIL_DRY = new THREE.Color(0xd2b48c), SOIL_WET = new THREE.Color(0x3e2723);

const plants = [];
const leafMat = mat(0x43a047,{side:THREE.DoubleSide});
const maizeBlade=maizeLeafGeometry();
const tasselMat=mat(0xd0b06a), cobMat=mat(0xd7b852);
const stemMat = mat(0x558b2f);
const ROWS = 5, PER_ROW = 11;
for (let r = 0; r < ROWS; r++) {
  for (let i = 0; i < PER_ROW; i++) {
    const p = new THREE.Group();
    const h = 0.9 + Math.random() * 0.4;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.043, h, 7), stemMat);
    stem.position.y = h / 2;
    stem.castShadow = true;
    p.add(stem);
    const leaves = [];
    for (let k = 0; k < 4; k++) {
      const leaf = new THREE.Mesh(maizeBlade, leafMat);
      const pivot = new THREE.Group();
      pivot.position.y = 0.25 + k * h / 5;
      pivot.rotation.y = k * 1.7 + Math.random();
      leaf.position.x = 0.32;
      leaf.rotation.z = -Math.PI / 2.6;
      leaf.castShadow = true;
      pivot.add(leaf);
      p.add(pivot);
      leaves.push(leaf);
    }
    p.position.set(-PLOT_W / 2 + 0.8 + i * ((PLOT_W - 1.6) / (PER_ROW - 1)), 0.3, -PLOT_D / 2 + 1 + r * ((PLOT_D - 2) / (ROWS - 1)));
    const tassel=detail(p,new THREE.ConeGeometry(.055,.18,5),tasselMat,0,h+.075,0);
    const cob=detail(p,new THREE.CapsuleGeometry(.065,.16,3,7),cobMat,.08,h*.61,0);cob.rotation.z=-.35;
    p.userData.leaves = leaves;
    scene.add(p);
    plants.push(p);
  }
}

// ---------- irrigation: tank, pump, pipes and drips ----------
const tank = makeRainTank();
tank.position.set(-PLOT_W / 2 - 2.5,.18,-PLOT_D / 2 + 1);
const stand = new THREE.Mesh(new THREE.CylinderGeometry(1.18,1.23,.18,32),mat(0xa59b8c));
stand.position.set(tank.position.x,.09,tank.position.z);stand.receiveShadow=true;stand.castShadow=true;
const farmhouse=makeFarmhouse();farmhouse.position.set(tank.position.x-3.85,0,tank.position.z);
const rainPipe=mat(0xcfd4d0,{roughness:.6});
pipeBetween(farmhouse,[2.15,2.6,0],[2.28,2.6,0],.065,rainPipe);
pipeBetween(farmhouse,[2.28,2.6,0],[2.28,2.31,0],.065,rainPipe);
pipeBetween(farmhouse,[2.28,2.31,0],[3.85,2.24,0],.065,rainPipe);
pipeBetween(farmhouse,[3.85,2.24,0],[3.85,2.17,0],.065,rainPipe);
scene.add(farmhouse);
const pumpBox = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.5), mat(0x9e9e9e, { metalness: 0.4 }));
pumpBox.position.set(-PLOT_W / 2 - 1.1, 0.25, -PLOT_D / 2 + 1);
pumpBox.name = "sensor:pump";
const pumpLight = new THREE.Mesh(new THREE.SphereGeometry(0.08), new THREE.MeshBasicMaterial({ color: 0x777777 }));
pumpLight.position.set(0, 0.32, 0);
pumpBox.add(pumpLight);
scene.add(tank, stand, pumpBox);
const pumpMotor=detail(pumpBox,new THREE.CylinderGeometry(.17,.17,.48,16),mat(0x345f6a,{metalness:.35}),0,.18,0);pumpMotor.rotation.z=Math.PI/2;
for(let i=0;i<5;i++){const fin=detail(pumpBox,new THREE.CylinderGeometry(.19,.19,.025,16),mat(0x345f6a),-.19+i*.09,.18,0);fin.rotation.z=Math.PI/2;}
const fittings=mat(0x323d40,{roughness:.7});
pipeBetween(scene,[tank.position.x,.4,tank.position.z],[pumpBox.position.x-.35,.4,tank.position.z],.045,fittings);
pipeBetween(scene,[pumpBox.position.x+.35,.4,pumpBox.position.z],[-PLOT_W/2+.2,.35,pumpBox.position.z],.045,fittings);
const pipeMat = mat(0x263238);
const header = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, PLOT_D, 8), pipeMat);
header.rotation.x = Math.PI / 2;
header.position.set(-PLOT_W / 2 + 0.2, 0.35, 0);
scene.add(header);
const dripPoints = [];
plants.forEach((p) => {
  const line = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, PLOT_W - 0.4, 6), pipeMat);
  if (p.position.x < -PLOT_W / 2 + 1) {
    line.rotation.z = Math.PI / 2;
    line.position.set(0, 0.33, p.position.z + 0.25);
    scene.add(line);
  }
  dripPoints.push(new THREE.Vector3(p.position.x, 0.33, p.position.z + 0.25));
});
const dripGeo = new THREE.BufferGeometry();
const dripPos = new Float32Array(dripPoints.length * 3);
dripGeo.setAttribute("position", new THREE.BufferAttribute(dripPos, 3));
const drips = new THREE.Points(dripGeo, new THREE.PointsMaterial({ color: 0x4fc3f7, size: 0.12 }));
drips.visible = false;
scene.add(drips);

// ---------- rain ----------
const RAIN_N = 4000;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(RAIN_N * 3);
for (let i = 0; i < RAIN_N; i++) {
  rainPos[i * 3] = (Math.random() - 0.5) * 50;
  rainPos[i * 3 + 1] = Math.random() * 25;
  rainPos[i * 3 + 2] = (Math.random() - 0.5) * 50;
}
rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0xaed6f1, size: 0.08, transparent: true, opacity: 0.8 }));
rain.visible = false;
scene.add(rain);

// ---------- sensors with floating labels ----------
function labelSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 160;
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(2.6, 0.8, 1);
  sprite.userData = { canvas, tex };
  return sprite;
}
function drawLabel(sprite, title, value, alert = false) {
  const { canvas, tex } = sprite.userData;
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = alert ? "rgba(198,40,40,.92)" : "rgba(27,94,32,.9)";
  g.beginPath(); g.roundRect(4, 4, canvas.width - 8, canvas.height - 8, 28); g.fill();
  g.fillStyle = "#fff";
  g.font = "600 40px system-ui, sans-serif"; g.fillText(title, 28, 60);
  g.font = "700 56px system-ui, sans-serif"; g.fillText(value, 28, 128);
  tex.needsUpdate = true;
}
const sensors = {};
function addSensor(id, title, pos, height, color, keys) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, height, 8), mat(0xeceff1, { metalness: 0.6, roughness: 0.3 }));
  post.position.y = height / 2;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.25, 0.25), mat(color));
  head.position.y = height;
  post.castShadow = head.castShadow = true;
  post.name = head.name = "sensor:" + id;
  const label = labelSprite();
  label.position.y = height + 0.9;
  g.add(post, head, label);
  g.position.copy(pos);
  scene.add(g);
  sensors[id] = { title, label, keys };
  drawLabel(label, title, "–");
}
addSensor("soil", "Soil", new THREE.Vector3(1.2, 0.3, 0.6), 0.9, 0x6d4c41, ["soil_moisture", "soil_temperature"]);
addSensor("air", "Weather", new THREE.Vector3(PLOT_W / 2 + 1.5, 0, -PLOT_D / 2 + 1), 2.8, 0xffffff, ["air_temperature", "air_humidity", "light"]);
addSensor("rain", "Rain gauge", new THREE.Vector3(PLOT_W / 2 + 1.5, 0, PLOT_D / 2 - 1), 1.4, 0x0277bd, ["rainfall"]);

// ---------- decoration: a few trees ----------
for (let i = 0; i < 14; i++) {
  const a = (i / 14) * Math.PI * 2, d = 22 + Math.random() * 12;
  const tr = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 2, 6), mat(0x5d4037));
  trunk.position.y = 1;
  const crown = new THREE.Mesh(new THREE.SphereGeometry(1.6 + Math.random(), 8, 6), mat(0x2e7d32));
  crown.position.y = 3;
  crown.scale.y = 0.6;
  trunk.castShadow = crown.castShadow = true;
  tr.add(trunk, crown);
  tr.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
  scene.add(tr);
}

// ---------- the twin logic ----------
let reading = null;
const fmt = { soil_moisture: (v) => `${v}%`, soil_temperature: (v) => `${v} °C`, air_temperature: (v) => `${v} °C`,
  air_humidity: (v) => `${v}%`, light: (v) => `${Math.round(v / 1000)}k lux`, rainfall: (v) => `${v} mm/h` };

function hourOf(r) {
  if (r.sim_time) { const [h, m] = r.sim_time.split(":").map(Number); return h + m / 60; }
  const d = r.ts ? new Date(r.ts) : new Date();
  return d.getHours() + d.getMinutes() / 60;
}

function updateTwin(r) {
  reading = r;
  // HUD
  document.querySelectorAll("#values tr").forEach((tr) => {
    const v = r[tr.dataset.key];
    tr.cells[1].textContent = v ?? "–";
  });
  const dry = r.soil_moisture < 25, wet = r.soil_moisture > 48, hot = r.air_temperature >= 33;
  $("#values tr[data-key=soil_moisture]").classList.toggle("alert", dry || wet);
  $("#values tr[data-key=air_temperature]").classList.toggle("alert", hot);
  $("#clock").textContent = r.sim_time ? `farm time ${r.sim_time}` : new Date(r.ts || Date.now()).toLocaleTimeString();
  $("#pumpBtn").disabled = false;

  // Soil colour: dry sand to dark wet earth.
  const m = THREE.MathUtils.clamp((r.soil_moisture - 10) / 40, 0, 1);
  soilMat.color.copy(SOIL_DRY).lerp(SOIL_WET, m);

  // Plant stress: yellow and drooping when dry or hot, healthy green otherwise.
  const stress = THREE.MathUtils.clamp((dry ? (25 - r.soil_moisture) / 12 : 0) + (hot ? (r.air_temperature - 33) / 6 : 0), 0, 1);
  leafMat.color.setHSL(0.33 - 0.2 * stress, 0.55, 0.38 + 0.1 * stress);
  plants.forEach((p) => p.userData.leaves.forEach((leaf) => { leaf.rotation.z = -Math.PI / 2.6 - stress * 0.8; }));

  // Sun position and sky colour follow the time of day.
  const h = hourOf(r);
  const ang = ((h - 6) / 12) * Math.PI;
  const elev = Math.sin(ang);
  sun.position.set(Math.cos(ang) * 40, Math.max(elev, -0.2) * 40, -10);
  sunBall.position.copy(sun.position);
  sunBall.visible = elev > 0;
  const lightK = THREE.MathUtils.clamp((r.light ?? elev * 100000) / 100000, 0, 1);
  sun.intensity = 0.2 + 2.6 * lightK;
  hemi.intensity = 0.25 + 0.8 * Math.max(elev, 0);
  const sky = NIGHT.clone().lerp(DAY, THREE.MathUtils.clamp(elev * 1.6, 0, 1));
  if (elev > -0.1 && elev < 0.25) sky.lerp(DUSK, 0.35);
  if (r.rainfall > 0) sky.lerp(new THREE.Color(0x78909c), 0.6);
  if (scene.background) scene.background.copy(sky);   // no sky in AR passthrough
  if (scene.fog) scene.fog.color.copy(sky);

  rain.visible = r.rainfall > 0;
  rain.geometry.setDrawRange(0, Math.min(RAIN_N, Math.round(200 + r.rainfall * 250)));
  const pumpOn = r.pump === "on";
  drips.visible = pumpOn;
  pumpLight.material.color.set(pumpOn ? 0x00e676 : 0x777777);

  for (const s of Object.values(sensors)) {
    const text = s.keys.filter((k) => r[k] !== undefined).map((k) => fmt[k](r[k])).slice(0, 2).join("  ");
    drawLabel(s.label, s.title, text || "–", (s.keys.includes("soil_moisture") && (dry || wet)) || (s.keys.includes("air_temperature") && hot));
  }
}

// ---------- MQTT ----------
const farmInput = $("#farm");
farmInput.value = params.get("farm") || cfg.defaultFarm;
const topic = (s) => `${cfg.root}/${farmInput.value.trim() || cfg.defaultFarm}/${s}`;
let client = null, lastMsg = 0, demo = params.get("demo") === "1", demoState = { m: 30, pump: false, scenario: "normal", t0: Date.now() };

function setConn(on, text) { $("#conn").className = "dot " + (on ? "on" : "off"); $("#connText").textContent = text; }
function updateChatLink() {
  $("#chatLink").href = `${cfg.chatbotUrl}/?farm=${encodeURIComponent(farmInput.value.trim())}`;
}

function connect() {
  if (client) client.end(true);
  updateChatLink();
  if (demo) return setConn(true, "demo data (offline)");
  setConn(false, "connecting…");
  client = mqtt.connect(cfg.brokerUrl, { clientId: "twin-" + Math.random().toString(16).slice(2, 10), reconnectPeriod: 4000, connectTimeout: 8000 });
  client.on("connect", () => { setConn(true, "live"); client.subscribe([topic("telemetry"), topic("status")]); });
  client.on("close", () => setConn(false, "offline"));
  client.on("message", (t, buf) => {
    if (t.endsWith("/status")) { if (buf.toString() === "offline") setConn(false, "sensor kit offline"); return; }
    try { lastMsg = Date.now(); demo = false; updateTwin(JSON.parse(buf.toString())); setConn(true, "live"); } catch { /* ignore bad payloads */ }
  });
}

// Offline fallback so the twin can still be shown with no internet or no simulator.
// It understands the same scenarios as simulator.py, so the buttons also work in demo mode.
const DEMO = {   // base temp, temp swing, humidity change, rain mm/h, typical soil moisture (same as simulator.py)
  normal: [17, 10, 0, 0, 32], drought: [24, 12, -30, 0, 11], heatwave: [30, 10, -35, 0, 15], heavy_rain: [16, 4, 15, 15, 52] };
function demoTick() {
  const hours = ((Date.now() - demoState.t0) / 1000) / 12 + 9;   // 12 real seconds = 1 farm hour
  const h = hours % 24, s = Math.max(0, Math.sin(Math.PI * (h - 6) / 12));
  const [bt, sw, hum, rainMm, soil] = DEMO[demoState.scenario] || DEMO.normal;
  const k = 0.25;   // reacts within a few seconds
  demoState.m += demoState.pump ? 2 : (soil - demoState.m) * k;
  demoState.m = THREE.MathUtils.clamp(demoState.m, 8, 55);
  demoState.t = (demoState.t ?? 20) + (bt + sw * s - (demoState.t ?? 20)) * k;
  demoState.h = (demoState.h ?? 70) + ((rainMm ? 95 : THREE.MathUtils.clamp(88 - 45 * s + hum, 12, 98)) - (demoState.h ?? 70)) * k;
  updateTwin({ ts: new Date().toISOString(), sim_time: `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.floor((h % 1) * 60)).padStart(2, "0")}`,
    soil_moisture: +demoState.m.toFixed(1), soil_temperature: +(demoState.t - 2).toFixed(1), air_temperature: +demoState.t.toFixed(1),
    air_humidity: +demoState.h.toFixed(1), light: Math.round((rainMm ? 20000 : 95000) * s),
    rainfall: rainMm, pump: demoState.pump ? "on" : "off", scenario: demoState.scenario, source: "demo" });
}
setInterval(() => {
  if (!demo && Date.now() - lastMsg > 15000) { demo = true; setConn(true, "demo data (no simulator running for this farm)"); }
  if (demo) demoTick();
}, 1000);

$("#pumpBtn").addEventListener("click", () => {
  const next = reading?.pump === "on" ? "off" : "on";
  if (demo) { demoState.pump = next === "on"; return demoTick(); }
  client?.publish(topic("cmd/pump"), JSON.stringify({ state: next }));
});
document.querySelectorAll("#scenarios button").forEach((b) => b.addEventListener("click", () => {
  const s = b.dataset.s;
  if (demo) { demoState.scenario = s; demoTick(); }
  else client?.publish(topic("cmd/scenario"), JSON.stringify({ scenario: s }));
  $("#scenarioHint").textContent = demo
    ? `Demo data switched to "${s}". Start simulator.py for live data.`
    : `Sent "${s}" to the simulator for farm ${farmInput.value.trim()}. Watch the scenario row change.`;
}));
farmInput.addEventListener("change", () => { demo = false; reading = null; lastMsg = 0; connect(); });
connect();

// ---------- picking: inspect sensors, place models ----------
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let lastModel = null;
const userModels = [];
renderer.domElement.addEventListener("pointerup", (e) => {
  if (e.button !== 0) return;
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(scene.children, true).find((h) => h.object.name);
  if (!hit) return;
  if (hit.object.name.startsWith("sensor:")) {
    const id = hit.object.name.slice(7);
    const s = sensors[id];
    const keys = s ? s.keys : ["pump"];
    $("#pick").innerHTML = `<b>${s ? s.title : "Pump"}</b>: ` + keys.map((k) => `${k.replace("_", " ")} = ${reading?.[k] ?? "–"}`).join(", ");
  } else if (hit.object.name === "ground" && lastModel) {
    lastModel.position.set(hit.point.x, 0, hit.point.z);
  }
});

// ---------- drag and drop glTF models (for example from Beestoon) ----------
const loader = new GLTFLoader();
function addModel(file) {
  const url = URL.createObjectURL(file);
  loader.load(url, (gltf) => {
    const obj = gltf.scene;
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const k = 2.5 / Math.max(size.x, size.y, size.z || 1);
    obj.scale.setScalar(k);
    const b2 = new THREE.Box3().setFromObject(obj);
    obj.position.set(PLOT_W / 2 + 4, -b2.min.y, 0);
    obj.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    world.add(obj);
    lastModel = obj;
    userModels.push(obj);
    const li = document.createElement("li");
    li.textContent = file.name;
    $("#models").appendChild(li);
    URL.revokeObjectURL(url);
  }, undefined, (err) => alert("Could not load model: " + err.message));
}
const drop = $("#drop");
addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("show"); });
addEventListener("dragleave", (e) => { if (e.target === drop) drop.classList.remove("show"); });
addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("show");
  [...e.dataTransfer.files].filter((f) => /\.(glb|gltf)$/i.test(f.name)).forEach(addModel);
});
$("#modelFile").addEventListener("change", (e) => [...e.target.files].forEach(addModel));

// ---------- VR and AR (Meta Quest controllers, Android AR) ----------
// Move every farm object into "world" (the rig with the camera stays outside).
for (const o of [...scene.children]) if (o !== rig) world.add(o);
scene.add(world);
const nav = createXRNav({
  renderer, scene, camera, world,
  vrStart: { x: 0, z: 9 },
  hideInAR: [grass, sunBall],
  scales: [
    { label: "Full size 1:1", s: 1 },
    { label: "Tabletop 1:25", s: 0.04 },
    { label: "Miniature 1:60", s: 1 / 60 },
  ],
  grabbables: () => userModels,
  overlay: $("#xrOverlay"),
  onModeChange: (mode) => { $("#xrOverlay").style.display = mode === "ar" ? "block" : "none"; },
  onMessage: (t) => { $("#xrMsg").textContent = t; },
});
$("#xrVR").addEventListener("click", () => nav.enter("immersive-vr"));
$("#xrAR").addEventListener("click", () => nav.enter("immersive-ar"));
addControlsHint($("#xrHint"));
(async () => {
  $("#xrVR").disabled = !(await nav.supported("immersive-vr"));
  $("#xrAR").disabled = !(await nav.supported("immersive-ar"));
  if (!navigator.xr || !isSecureContext) $("#xrMsg").textContent = "VR/AR needs HTTPS and a WebXR browser (Meta Quest Browser, Chrome on Android).";
})();

// ---------- animation loop ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop((time, frame) => {
  const dt = Math.min(clock.getDelta(), 0.05);
  nav.update(dt, frame);
  if (rain.visible) {
    const p = rain.geometry.attributes.position;
    for (let i = 0; i < RAIN_N; i++) {
      let y = p.array[i * 3 + 1] - 18 * dt;
      p.array[i * 3 + 1] = y < 0 ? 25 : y;
    }
    p.needsUpdate = true;
  }
  if (drips.visible) {
    const t = performance.now() / 1000;
    dripPoints.forEach((v, i) => {
      const f = (t * 1.5 + i * 0.37) % 1;
      dripPos[i * 3] = v.x; dripPos[i * 3 + 1] = v.y - f * 0.3; dripPos[i * 3 + 2] = v.z;
    });
    dripGeo.attributes.position.needsUpdate = true;
  }
  if (!renderer.xr.isPresenting) controls.update();
  renderer.render(scene, camera);
});

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

window.__twin = { updateTwin, scene, world, nav, renderer, camera };   // handy for debugging in the browser console
