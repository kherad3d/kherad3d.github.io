/* Character viewer: one shared template for every 3D character on the site.
   Each viewer is configured by a JSON object (data-cv) built from content/projects/*.yml + content/site.yml.
   Every feature below can be switched on or off per character:
     idle / clip        play the body animation (by clip name)
     look               "camera" | "talk" | "off"    head+eyes follow the camera (always / only while talking / never)
     blink, eyes        blinking and small eye movements
     headMotion         gentle head sway, bigger while talking
     lipsync            { audio, cues?, button }    audio-driven mouth shapes; "cues" is an optional Rhubarb-style JSON (no live analysis)
     emotion            neutral | happy | sad | angry | surprised | thinking   (fixed expression)
     emotionPicker      show expression buttons to visitors
     animationPicker    show buttons for every animation clip in the file
     framing            "full" | "upper" | "face"
     orbit              drag to turn the camera: full turn around the character (yawLimit 180 = unlimited), pitch limited by pitchUp/pitchDown (degrees), zoomMin/zoomMax (x the framed distance)
     env                true = image-based lighting + key lights for PBR (metal/roughness) models; false = flat hemisphere light (unlit-style models)
     seamless           true = remove the duplicated last frame of looping clips (fixes a small tick at the loop point)
     variants           [{id,label,required,items:[{label,mesh}]}]  pick-one groups of meshes (e.g. body / outfit); "mesh" is part of the mesh name. required:false adds a "None" button
   A character with only an idle clip just needs { glb, idle:true }. */
import * as THREE from "./three.js?v=954c1c22";
import {MeshoptDecoder} from "./meshopt_decoder.js?v=3cf7dd4c";
import {GLTFLoader} from "./loader.js?v=c6adf90e";

const DEFAULT_VISEMES = {
  A:{mouthPressLeft:.5,mouthPressRight:.5,mouthRollLower:.3,mouthRollUpper:.2},
  B:{jawOpen:.15,mouthStretchLeft:.3,mouthStretchRight:.3,mouthSmileLeft:.15,mouthSmileRight:.15},
  C:{jawOpen:.35,mouthStretchLeft:.4,mouthStretchRight:.4,mouthSmileLeft:.2,mouthSmileRight:.2},
  D:{jawOpen:.7,mouthLowerDownLeft:.3,mouthLowerDownRight:.3},
  E:{jawOpen:.4,mouthFunnel:.5},
  F:{jawOpen:.15,mouthPucker:.8,mouthFunnel:.3},
  G:{jawOpen:.1,mouthRollLower:.6,mouthUpperUpLeft:.3,mouthUpperUpRight:.3},
  H:{jawOpen:.35,tongueOut:.15},
  X:{}};
const MOUTH_KEYS = ['jawOpen','jawForward','jawLeft','jawRight','mouthClose','mouthFunnel','mouthPucker','mouthLeft','mouthRight','mouthSmileLeft','mouthSmileRight','mouthFrownLeft','mouthFrownRight','mouthDimpleLeft','mouthDimpleRight','mouthStretchLeft','mouthStretchRight','mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper','mouthPressLeft','mouthPressRight','mouthLowerDownLeft','mouthLowerDownRight','mouthUpperUpLeft','mouthUpperUpRight','cheekPuff','tongueOut'];
const EXPR = {
  neutral:{n:'Neutral',k:{},pose:[0,0,0]},
  happy:{n:'Happy',k:{mouthSmileLeft:.45,mouthSmileRight:.45,cheekSquintLeft:.35,cheekSquintRight:.35,eyeSquintLeft:.2,eyeSquintRight:.2,browInnerUp:.1},pose:[-.02,0,-.03]},
  sad:{n:'Sad',k:{browInnerUp:.6,mouthFrownLeft:.35,mouthFrownRight:.35,eyeLookDownLeft:.15,eyeLookDownRight:.15,mouthShrugLower:.2},pose:[.07,0,.02]},
  angry:{n:'Angry',k:{browDownLeft:.7,browDownRight:.7,eyeSquintLeft:.3,eyeSquintRight:.3,noseSneerLeft:.3,noseSneerRight:.3,mouthPressLeft:.15,mouthPressRight:.15},pose:[.04,0,0]},
  surprised:{n:'Surprised',k:{browInnerUp:.7,browOuterUpLeft:.7,browOuterUpRight:.7,eyeWideLeft:.5,eyeWideRight:.5,jawOpen:.08},pose:[-.04,0,0]},
  thinking:{n:'Thinking',k:{browDownLeft:.3,browOuterUpRight:.45,mouthPressLeft:.2,mouthLeft:.15,eyeLookUpLeft:.15,eyeLookUpRight:.15},pose:[-.02,.05,.06]}};
const EXKEYS = [...new Set(Object.values(EXPR).flatMap(e => Object.keys(e.k)))];
const DEFAULTS = {idle:true, clip:"idle", look:"camera", blink:true, eyes:true, headMotion:true, emotion:"neutral", emotionPicker:true, animationPicker:false,
  framing:"upper", orbit:true, yawLimit:180, pitchUp:70, pitchDown:50, zoomMin:.7, zoomMax:1.25, intensity:.85, smooth:.3, silence:.08, minShape:5, emotionAmount:1, headAmount:1, headSpeed:.6, accent:true, facesBack:false};

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let j = 0; j < h; j++) { const k = i + j + h, vr = re[k] * cr - im[k] * ci, vi = re[k] * ci + im[k] * cr;
      re[k] = re[i + j] - vr; im[k] = im[i + j] - vi; re[i + j] += vr; im[i + j] += vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
function features(pcm, sr) {
  const N = 1024, hop = Math.max(1, Math.round(sr * 0.01)), FDT = hop / sr;
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
  const re = new Float32Array(N), im = new Float32Array(N), bin = sr / N, F = [];
  for (let s = -N / 2; s < pcm.length - N / 2; s += hop) {
    let e = 0, z = 0, prev = 0;
    for (let i = 0; i < N; i++) { const p = s + i, x = p >= 0 && p < pcm.length ? pcm[p] : 0; e += x * x; if (i && (x >= 0) !== (prev >= 0)) z++; prev = x; re[i] = x * win[i]; im[i] = 0; }
    fft(re, im); const b = [0, 0, 0, 0, 0]; let tot = 0, cw = 0;
    for (let k = 1; k < N / 2; k++) { const f = k * bin; if (f < 80) continue; if (f > 8000) break; const m = re[k] * re[k] + im[k] * im[k]; tot += m; cw += m * f; b[f < 400 ? 0 : f < 1000 ? 1 : f < 2500 ? 2 : f < 5000 ? 3 : 4] += m; }
    F.push({e: Math.sqrt(e / N), z: z / N, c: tot ? cw / tot : 0, b: b.map(x => tot ? x / tot : 0)});
  }
  return {F, FDT};
}
function buildCues(F, FDT, th, minN) {
  const es = F.map(f => f.e).sort((a, b) => a - b), ref = es[Math.floor(es.length * 0.95)] || 1;
  const lab = F.map(f => { const e = f.e / ref; if (e < th) return 'X'; const hf = f.b[3] + f.b[4], lo = f.b[0];
    if (hf > 0.45 || f.z > 0.22) return e < 0.3 ? 'G' : 'B';
    if (lo > 0.8 && f.c < 350) return 'A';
    if (f.c < 450) return 'F';
    if (f.c < 750) return 'E';
    if (f.c > 1600) return 'C';
    return e > 0.5 ? 'D' : 'C'; });
  const sm = lab.map((_, i) => { const cnt = {}; for (let j = i - 3; j <= i + 3; j++) { const v = lab[j]; if (v) cnt[v] = (cnt[v] || 0) + 1; } let best = lab[i], bn = 0; for (const v in cnt) if (cnt[v] > bn) { bn = cnt[v]; best = v; } return best; });
  const runs = []; for (const v of sm) { const l = runs[runs.length - 1]; if (l && l.v === v) l.n++; else runs.push({v, n: 1}); }
  runs.forEach((r, i) => { if (r.v === 'X' && r.n <= 9 && i > 0 && i < runs.length - 1) r.v = 'A'; });
  const m = []; for (const r of runs) { const l = m[m.length - 1]; if (l && (l.v === r.v || r.n < minN)) l.n += r.n; else m.push({...r}); }
  let i = 0; return {cues: m.map(r => { const c = {start: +(i * FDT).toFixed(3), end: +((i + r.n) * FDT).toFixed(3), value: r.v}; i += r.n; return c; }), ref};
}

class Viewer {
  constructor(root) {
    this.root = root; this.C = Object.assign({}, DEFAULTS, JSON.parse(root.dataset.cv || "{}"));
    this.V = Object.assign({}, DEFAULT_VISEMES, this.C.visemes || {});
    this.stage = root.querySelector(".cv-stage"); this.state = "idle"; this.visible = false; this.ready = false;
    this.loadBtn = root.querySelector(".cv-load"); this.bar = root.querySelector(".cv-bar");
    if (this.loadBtn) this.loadBtn.addEventListener("click", () => this.start());
    if (this.C.autoload) new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); this.start(); } }, {rootMargin: "1200px"}).observe(root);
  }
  set(msg) { const m = this.root.querySelector(".cv-msg"); if (m) m.textContent = msg || ""; }
  async start() {
    if (this.state !== "idle") return; this.state = "loading"; this.root.classList.add("loading"); this.set("Loading 3D character…");
    try { await this.build(); this.root.classList.remove("loading"); this.root.classList.add("ready"); this.state = "ready"; this.set(""); }
    catch (e) { console.error(e); this.state = "idle"; this.root.classList.remove("loading"); this.set("Could not load the 3D view."); }
  }
  async build() {
    const C = this.C;
    const renderer = this.renderer = new THREE.WebGLRenderer({antialias: true, alpha: true});
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
    this.stage.prepend(renderer.domElement);
    this.scene = new THREE.Scene(); this.cam = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
    if (C.env) this.setupLight(renderer); else this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.2));
    const L = new GLTFLoader(); L.setMeshoptDecoder(MeshoptDecoder);
    const g = await new Promise((res, rej) => L.load(C.glb, res, undefined, rej));
    const model = this.model = g.scene; this.scene.add(model);
    this.meshes = []; this.lookups = [];
    model.traverse(o => { if (o.isMesh && o.morphTargetDictionary) { const lk = {}; for (const [n, i] of Object.entries(o.morphTargetDictionary)) lk[n.toLowerCase()] = i; this.meshes.push(o); this.lookups.push(lk); } });
    const pick = re => { let best = null; model.traverse(o => { if (o.isBone && re.test(o.name) && !/end|top|nub|tip/i.test(o.name) && (!best || o.name.length < best.name.length)) best = o; }); return best; };
    this.headB = pick(/head/i); this.neckB = pick(/neck/i);
    this.headBase = new THREE.Quaternion(); this.neckBase = new THREE.Quaternion();
    if (this.headB) this.headBase.copy(this.headB.quaternion); if (this.neckB) this.neckBase.copy(this.neckB.quaternion);
    this.headAnim = this.headBase.clone(); this.neckAnim = this.neckBase.clone();
    this.clips = g.animations || []; if (C.seamless) this.clips.forEach(c => this.makeSeamless(c)); this.mixer = this.clips.length ? new THREE.AnimationMixer(model) : null; this.action = null;
    if (this.mixer && C.idle) { let i = this.clips.findIndex(c => c.name === C.clip); if (i < 0) i = this.clips.findIndex(c => /idle/i.test(c.name)); this.playClip(i >= 0 ? i : 0); }
    this.initVariants();
    this.frame(); this.setupState(); this.buildBar();
    new ResizeObserver(() => this.resize()).observe(this.stage); this.resize();
    new IntersectionObserver(e => { this.visible = e[0].isIntersecting; this.kick(); }, {rootMargin: "100px"}).observe(this.root);
    document.addEventListener("visibilitychange", () => this.kick());
    if (C.lipsync && C.lipsync.audio) this.prepareAudio();
    this.clock = new THREE.Clock(); this.ready = true; this.kick();
  }
  /* Exported loops often end on a copy of their first frame, so the loop shows that pose twice and "ticks".
     Drop that last frame, start the clip at time 0 and make the loop one frame step longer. */
  makeSeamless(clip) {
    const t0 = clip.tracks.map(t => t.times[0]).reduce((a, b) => Math.min(a, b), Infinity), step = clip.tracks[0].times[1] - clip.tracks[0].times[0];
    for (const tr of clip.tracks) {
      const n = tr.times.length, k = tr.values.length / n; if (n < 3) continue;
      let same = true; for (let i = 0; i < k; i++) if (Math.abs(tr.values[i] - tr.values[(n - 1) * k + i]) > 1e-3) same = false;
      if (same) { tr.times = tr.times.slice(0, n - 1); tr.values = tr.values.slice(0, (n - 1) * k); }
      tr.times = tr.times.map(x => x - t0);
    }
    clip.resetDuration(); clip.duration += step;
  }
  setupLight(renderer) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = this.C.exposure || 1;
    const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene();
    es.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), new THREE.MeshBasicMaterial({color: 0x27303f, side: THREE.BackSide})));
    const panel = (c, k, w, h, x, y, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide})); m.position.set(x, y, z); m.lookAt(0, 0, 0); es.add(m); };
    panel(0xfff1e0, 14, 26, 18, -22, 20, 26); panel(0x9fc4ff, 9, 22, 30, 30, 8, -22); panel(0xff7a96, 6, 18, 18, 26, -8, 24); panel(0xffffff, 4, 40, 8, 0, 40, 0);
    this.scene.environment = pm.fromScene(es, 0.03).texture; pm.dispose();
    const k = new THREE.DirectionalLight(0xfff1e0, 1.6); k.position.set(-2, 3, 4); this.scene.add(k);
  }
  initVariants() {
    const V = this.C.variants || []; this.vars = {}; if (!V.length) return;
    const all = []; this.model.traverse(o => { if (o.isMesh) all.push(o); });
    for (const g of V) { g.items.forEach(it => { it._m = all.filter(m => m.name.toLowerCase().includes(String(it.mesh).toLowerCase())); });
      const d = g.items.findIndex(it => it.default); this.vars[g.id] = d >= 0 ? d : (g.required === false ? -1 : 0); }
    this.applyVariants();
  }
  applyVariants() {
    for (const g of this.C.variants || []) g.items.forEach((it, i) => it._m.forEach(m => m.visible = this.vars[g.id] === i));
    this.bar && this.bar.querySelectorAll("[data-var]").forEach(b => b.classList.toggle("on", this.vars[b.dataset.var] === +b.dataset.item));
  }
  playClip(i) {
    if (!this.mixer) return; if (this.action) this.action.fadeOut(0.4);
    const c = this.clips[i]; if (!c) { this.action = null; return; }
    this.action = this.mixer.clipAction(c).reset().setLoop(THREE.LoopRepeat, Infinity).fadeIn(0.4).play(); this.clipIndex = i;
    this.bar && this.bar.querySelectorAll("[data-clip]").forEach(b => b.classList.toggle("on", +b.dataset.clip === i));
  }
  frame() {
    const model = this.model, b = new THREE.Box3().setFromObject(model), s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
    let head = null; model.traverse(o => { if (!head && o.isBone && /head/i.test(o.name) && !/end|top|nub/i.test(o.name)) head = o; });
    const hp = head ? head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(c.x, b.max.y - s.y * 0.09, c.z);
    let t, d; const f = this.C.framing;
    if (f === "face") { t = hp; d = s.y * 0.45; }
    else if (f === "full") { t = c; d = Math.max(s.y, s.x) * 2.1; }
    else { t = new THREE.Vector3(hp.x, hp.y - s.y * 0.1, hp.z); d = s.y * 1.2; }
    this.target = t; this.dist = d; this.yaw = 0; this.pitch = 0; this.zoom = 1; this.cam.near = d / 200; this.cam.far = d * 200; this.placeCam();
    if (this.C.orbit) this.initOrbit();
  }
  placeCam() {
    const C = this.C, D = Math.PI / 180;
    if (C.yawLimit < 180) this.yaw = THREE.MathUtils.clamp(this.yaw, -C.yawLimit * D, C.yawLimit * D); this.pitch = THREE.MathUtils.clamp(this.pitch, -C.pitchDown * D, C.pitchUp * D); this.zoom = THREE.MathUtils.clamp(this.zoom, C.zoomMin, C.zoomMax);
    const r = this.dist * this.zoom, t = this.target;
    this.cam.position.set(t.x + r * Math.sin(this.yaw) * Math.cos(this.pitch), t.y + r * Math.sin(this.pitch), t.z + r * Math.cos(this.yaw) * Math.cos(this.pitch));
    this.cam.lookAt(t); this.cam.updateProjectionMatrix();
  }
  initOrbit() {
    const el = this.stage, pts = new Map(); let pinch = 0; el.classList.add("orbit");
    el.addEventListener("pointerdown", e => { if (e.target.closest("button")) return; pts.set(e.pointerId, e); try { el.setPointerCapture(e.pointerId); } catch (x) {} if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); } });
    el.addEventListener("pointermove", e => {
      const p = pts.get(e.pointerId); if (!p) return;
      if (pts.size === 1) { const k = 0.006 * (e.pointerType === "touch" ? 1.2 : 1); this.yaw -= (e.clientX - p.clientX) * k; this.pitch += (e.clientY - p.clientY) * k; this.placeCam(); }
      pts.set(e.pointerId, e);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); if (pinch) { this.zoom *= pinch / d; this.placeCam(); } pinch = d; }
    });
    const up = e => { pts.delete(e.pointerId); pinch = 0; }; el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", e => { if (!e.ctrlKey) return; e.preventDefault(); this.zoom *= Math.exp(e.deltaY * 0.0015); this.placeCam(); }, {passive: false});
    el.addEventListener("dblclick", () => { this.yaw = this.pitch = 0; this.zoom = 1; this.placeCam(); });
  }
  resize() {
    const w = this.stage.clientWidth, h = this.stage.clientHeight; if (!w || !h) return;
    this.renderer.setSize(w, h, false); this.cam.aspect = w / h;
    // keep the framed height visible on narrow (portrait) screens
    const base = 30, wide = w / h; this.cam.fov = wide < 0.9 ? Math.min(60, base * (0.9 / wide) ** 0.9) : base; this.cam.updateProjectionMatrix(); this.cam.lookAt(this.target);
  }
  kick() {
    const run = this.ready && this.visible && !document.hidden;
    if (run && !this.looping) { this.looping = true; this.clock.getDelta(); this.renderer.setAnimationLoop(() => this.tick()); }
    else if (!run && this.looping) { this.looping = false; this.renderer.setAnimationLoop(null); }
  }
  /* ---- state for face / head motion ---- */
  setupState() {
    this.cur = {}; [...MOUTH_KEYS, 'eyeBlinkLeft', 'eyeBlinkRight'].forEach(k => this.cur[k] = 0);
    this.emo = EXPR[this.C.emotion] ? this.C.emotion : "neutral"; this.expCur = {}; this.pose = [0, 0, 0];
    Object.assign(this, {sp: 0, spSlow: 0, accent: 0, lastAccent: -9, eyeT: 0, nod: 0, nodT: 0, hT: Math.random() * 20, browT: 0, b1: 0, b2: 0, blinkT: 2, bp: -1, lookW: 0});
    this.hp = [0, 0, 0]; this.hv = [0, 0, 0]; this.eyeTgt = {x: 0, y: 0}; this.eyeCur = {x: 0, y: 0};
    this.lk1 = [0, 0]; this.lk2 = [0, 0]; this.le = [0, 0];
    Object.assign(this, {vH: new THREE.Vector3(), vD: new THREE.Vector3(), qM: new THREE.Quaternion(), qMi: new THREE.Quaternion(), qR: new THREE.Quaternion(), qP: new THREE.Quaternion(), eL: new THREE.Euler(0, 0, 0, 'YXZ'), eul: new THREE.Euler(), qo: new THREE.Quaternion()});
    this.audio = new Audio(); this.audio.preload = "none"; this.cues = []; this.feats = null; this.FDT = .01; this.REF = 1;
    this.audio.addEventListener("play", () => this.updatePlay()); this.audio.addEventListener("pause", () => this.updatePlay()); this.audio.addEventListener("ended", () => this.updatePlay());
  }
  async prepareAudio() {
    const C = this.C, ls = C.lipsync; this.audio.src = ls.audio;
    this.audioReady = (async () => {
      if (ls.cues) { const d = await (await fetch(ls.cues)).json(); const arr = d.mouthCues || d; this.cues = arr.map(c => ({start: +c.start, end: +c.end, value: String(c.value).toUpperCase()})); return; }
      const ab = await (await fetch(ls.audio)).arrayBuffer(); const oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100);
      const buf = await new Promise((res, rej) => oc.decodeAudioData(ab, res, rej)); const pcm = new Float32Array(buf.length);
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / buf.numberOfChannels; }
      const {F, FDT} = features(pcm, buf.sampleRate); this.feats = F; this.FDT = FDT;
      const r = buildCues(F, FDT, C.silence, C.minShape); this.cues = r.cues; this.REF = r.ref;
    })();
    this.audioReady.catch(e => console.warn("lipsync analysis failed", e));
  }
  buildBar() {
    const C = this.C, bar = this.bar; if (!bar) return; let h = "";
    if (C.lipsync && C.lipsync.audio) h += `<button class="cv-btn cv-play" type="button"><span class="cv-ico">▶</span><span class="cv-lbl">${(C.lipsync.button || "Play voice").replace(/</g, "&lt;")}</span></button>`;
    if (C.emotionPicker) h += `<div class="cv-chips" data-kind="emo">${Object.entries(EXPR).map(([id, e]) => `<button type="button" data-emo="${id}" class="${id === this.emo ? "on" : ""}">${e.n}</button>`).join("")}</div>`;
    if (C.animationPicker && this.clips.length > 1) h += `<div class="cv-chips" data-kind="clip">${this.clips.map((c, i) => `<button type="button" data-clip="${i}" class="${i === this.clipIndex ? "on" : ""}">${(c.name || "Clip " + (i + 1)).replace(/</g, "&lt;")}</button>`).join("")}</div>`;
    for (const g of C.variants || []) h += `<div class="cv-chips cv-var"><span class="cv-grp">${String(g.label || g.id).replace(/</g, "&lt;")}</span>${(g.required === false ? [{label: "None", _n: 1}] : []).concat(g.items).map(it => `<button type="button" data-var="${g.id}" data-item="${it._n ? -1 : g.items.indexOf(it)}" class="${this.vars[g.id] === (it._n ? -1 : g.items.indexOf(it)) ? "on" : ""}">${String(it.label).replace(/</g, "&lt;")}</button>`).join("")}</div>`;
    bar.innerHTML = h;
    const play = bar.querySelector(".cv-play"); if (play) play.onclick = () => this.togglePlay();
    bar.onclick = e => { const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.emo) { this.emo = b.dataset.emo; bar.querySelectorAll("[data-emo]").forEach(x => x.classList.toggle("on", x === b)); }
      if (b.dataset.var) { this.vars[b.dataset.var] = +b.dataset.item; this.applyVariants(); }
      if (b.dataset.clip) this.playClip(+b.dataset.clip); };
  }
  async togglePlay() {
    if (!this.audio.paused) { this.audio.pause(); return; }
    this.set(""); try { await this.audioReady; } catch (e) {}
    try { if (this.audio.ended) this.audio.currentTime = 0; await this.audio.play(); } catch (e) { this.set("Tap again to play sound."); }
  }
  updatePlay() { const p = this.bar && this.bar.querySelector(".cv-play"); if (!p) return; const on = !this.audio.paused; p.classList.toggle("on", on); p.querySelector(".cv-ico").textContent = on ? "❚❚" : "▶"; }
  turnBone(b, yaw, pitch, flip) {
    if (!b || !b.parent) return; const {eL, qR, qM, qMi, qP} = this;
    eL.set(flip ? pitch : -pitch, yaw, 0, 'YXZ'); qR.setFromEuler(eL).premultiply(qM).multiply(qMi);
    b.parent.getWorldQuaternion(qP); const d = qP.clone().invert().multiply(qR).multiply(qP); b.quaternion.premultiply(d); b.updateMatrixWorld(true);
  }
  tick() {
    const C = this.C, dt = Math.min(this.clock.getDelta(), 0.1), T = this.clock.elapsedTime, audio = this.audio, playing = !audio.paused, HF = 0.75;
    /* Undo last frame's look / sway on the head, then let the animation write the bone. Restoring the last *animated* pose (not the
       bind pose) matters: on the one frame where the loop wraps the mixer writes nothing, and the head used to flash to the bind pose. */
    if (this.headB) this.headB.quaternion.copy(this.headAnim); if (this.neckB) this.neckB.quaternion.copy(this.neckAnim);
    if (this.mixer) this.mixer.update(dt);
    if (this.headB) this.headAnim.copy(this.headB.quaternion); if (this.neckB) this.neckAnim.copy(this.neckB.quaternion);
    const tgt = {};
    if (playing) { const t = audio.currentTime, c = this.cues.find(c => t >= c.start && t < c.end); Object.assign(tgt, this.V[c ? c.value : 'X'] || {}); }
    const k = 1 - Math.pow(1 - C.smooth, dt * 60), cur = this.cur;
    for (const key of MOUTH_KEYS) cur[key] += ((tgt[key] || 0) * C.intensity - cur[key]) * k;
    if (C.blink) { this.blinkT -= dt; if (this.blinkT <= 0 && this.bp < 0) this.bp = 0; if (this.bp >= 0) { this.bp += dt / 0.16; const b = this.bp < 1 ? Math.sin(this.bp * Math.PI) : 0; cur.eyeBlinkLeft = cur.eyeBlinkRight = b; if (this.bp >= 1) { this.bp = -1; this.blinkT = 2 + Math.random() * 3; } } } else cur.eyeBlinkLeft = cur.eyeBlinkRight = 0;
    const feats = this.feats, FDT = this.FDT, REF = this.REF;
    const enAt = t => feats && t >= 0 ? Math.min(1, ((feats[Math.floor(t / FDT)] || {}).e || 0) / REF) : 0;
    const en = playing ? enAt(audio.currentTime) : 0; this.sp += (en - this.sp) * Math.min(1, dt * 6);
    if (C.accent && playing && en > 0.6 && en - enAt(audio.currentTime - 0.2) > 0.35 && T - this.lastAccent > 1.4) { this.lastAccent = T; this.accent = 1; this.browT = 0.6 + Math.random() * 0.4; }
    this.accent = Math.max(0, this.accent - dt * 2.5);
    this.browT = Math.max(0, this.browT - dt * 0.8); const kb = Math.min(1, dt * 4); this.b1 += (this.browT - this.b1) * kb; this.b2 += (this.b1 - this.b2) * kb;
    const E = EXPR[this.emo], EI = C.emotionAmount;
    for (const key of EXKEYS) this.expCur[key] = (this.expCur[key] || 0) + ((E.k[key] || 0) * EI - (this.expCur[key] || 0)) * Math.min(1, dt * 4);
    for (let a = 0; a < 3; a++) this.pose[a] += (E.pose[a] * EI - this.pose[a]) * Math.min(1, dt * 3);
    if (C.eyes) { this.eyeT -= dt; if (this.eyeT <= 0) { this.eyeT = 0.8 + Math.random() * 1.8; this.eyeTgt.x = (Math.random() - .5) * 0.5; this.eyeTgt.y = (Math.random() - .5) * 0.3; } } else this.eyeTgt.x = this.eyeTgt.y = 0;
    this.eyeCur.x += (this.eyeTgt.x - this.eyeCur.x) * Math.min(1, dt * 18); this.eyeCur.y += (this.eyeTgt.y - this.eyeCur.y) * Math.min(1, dt * 18);
    // look at the camera
    const lm = C.look, flipF = C.facesBack, {vH, vD, qM, qMi, lk1, lk2, le} = this;
    this.lookW += (((lm === "camera" || (lm === "talk" && playing)) ? 1 : 0) - this.lookW) * Math.min(1, dt * 2);
    let ly = 0, lp = 0;
    if (this.headB && lm !== "off") { this.model.updateMatrixWorld(true); this.headB.getWorldPosition(vH); this.model.getWorldQuaternion(qM); qMi.copy(qM).invert();
      vD.copy(this.cam.position).sub(vH).applyQuaternion(qMi); if (flipF) { vD.x = -vD.x; vD.z = -vD.z; }
      ly = THREE.MathUtils.clamp(Math.atan2(vD.x, vD.z), -1.1, 1.1); lp = THREE.MathUtils.clamp(Math.atan2(vD.y, Math.hypot(vD.x, vD.z)), -0.6, 0.6); }
    const kl = Math.min(1, dt * 2.5), ke = Math.min(1, dt * 12);
    for (const [a, v] of [[0, ly * this.lookW], [1, lp * this.lookW]]) { lk1[a] += (v - lk1[a]) * kl; lk2[a] += (lk1[a] - lk2[a]) * kl; le[a] += (v - le[a]) * ke; }
    const eyeYaw = le[0] - lk2[0] * HF, eyePitch = le[1] - lk2[1] * HF;
    const eyeLX = THREE.MathUtils.clamp(eyeYaw / 0.6, -1, 1), eyeLY = THREE.MathUtils.clamp(eyePitch / 0.45, -1, 1);
    const out = {...cur}, add = (key, v) => out[key] = (out[key] || 0) + v;
    for (const key of EXKEYS) add(key, this.expCur[key]);
    const ab = this.b2 * 0.3; add('browInnerUp', ab); add('browOuterUpLeft', ab * .8); add('browOuterUpRight', ab * .8);
    const ex = this.eyeCur.x * (1 - 0.6 * this.lookW) + eyeLX, ey = this.eyeCur.y * (1 - 0.6 * this.lookW) + eyeLY;
    add('eyeLookOutLeft', Math.max(0, ex)); add('eyeLookInRight', Math.max(0, ex)); add('eyeLookInLeft', Math.max(0, -ex)); add('eyeLookOutRight', Math.max(0, -ex));
    add('eyeLookUpLeft', Math.max(0, ey)); add('eyeLookUpRight', Math.max(0, ey)); add('eyeLookDownLeft', Math.max(0, -ey)); add('eyeLookDownRight', Math.max(0, -ey));
    for (let j = 0; j < this.meshes.length; j++) { const m = this.meshes[j], lk = this.lookups[j]; for (const key in out) { const i = lk[key.toLowerCase()]; if (i !== undefined) m.morphTargetInfluences[i] = Math.min(1, Math.max(0, out[key])); } }
    // head motion
    this.spSlow += (this.sp - this.spSlow) * Math.min(1, dt * 0.7);
    this.nodT = Math.max(0, this.nodT - dt * 0.9); if (this.accent > 0.98) this.nodT = 1; this.nod += (this.nodT - this.nod) * Math.min(1, dt * 3);
    this.hT += dt * C.headSpeed;
    const headB = this.headB, neckB = this.neckB;
    if (headB && lm !== "off" && (Math.abs(lk2[0]) + Math.abs(lk2[1]) > 1e-4)) { this.model.getWorldQuaternion(qM); qMi.copy(qM).invert();
      this.turnBone(neckB, lk2[0] * HF * 0.35, lk2[1] * HF * 0.35, flipF); this.turnBone(headB, lk2[0] * HF * (neckB ? 0.65 : 1), lk2[1] * HF * (neckB ? 0.65 : 1), flipF); }
    if (headB && C.headMotion) { const H = C.headAmount, A = H * (0.5 + 0.8 * this.spSlow) * (1 - 0.4 * this.lookW), hT = this.hT, spSlow = this.spSlow;
      const yaw = (0.04 * Math.sin(hT * 0.31) + 0.02 * Math.sin(hT * 0.67 + 1) + 0.012 * Math.sin(hT * 1.13 + 2) * spSlow) * A + this.pose[1];
      const pitch = ((0.018 * Math.sin(hT * 0.43 + 2) + 0.01 * Math.sin(hT * 0.89) + 0.012 * Math.sin(hT * 1.37 + 1) * spSlow) * A + this.nod * 0.035 * H + this.pose[0]);
      const roll = (0.02 * Math.sin(hT * 0.23 + 4) + 0.008 * Math.sin(hT * 0.71)) * A + this.pose[2];
      const g = [pitch, yaw, roll], k1 = Math.min(1, dt * 3), {hp, hv, eul, qo} = this;
      for (let a = 0; a < 3; a++) { hv[a] += (g[a] - hv[a]) * k1; hp[a] += (hv[a] - hp[a]) * k1; }
      const s = neckB ? 0.6 : 1; eul.set(hp[0] * s, hp[1] * s, hp[2] * s); qo.setFromEuler(eul); headB.quaternion.multiply(qo);
      if (neckB) { eul.set(hp[0] * .4, hp[1] * .4, hp[2] * .4); qo.setFromEuler(eul); neckB.quaternion.multiply(qo); } }
    this.renderer.render(this.scene, this.cam);
  }
}

export function initCharacterViewers(root = document) {
  root.querySelectorAll(".cv:not([data-ready])").forEach(el => { el.dataset.ready = "1"; el._viewer = new Viewer(el); });
}
initCharacterViewers();
