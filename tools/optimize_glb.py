#!/usr/bin/env python3
"""Rebuild a GLB smaller, and optionally graft an animation from another GLB.

usage: optimize_glb.py MODEL.glb OUT.glb [--anim ANIM.glb] [--clip NAME_PART] [--rename idle] [--tex 2048] [--q 84]

 - morph targets are stored sparse (only vertices that move), NORMAL deltas are dropped
 - base-colour textures are resized to --tex px (default 2048) and re-encoded as JPEG
 - with --anim, the clip whose name contains --clip is copied over, matched to bones by NAME (the mesh in ANIM.glb is ignored)
Pure Python (numpy + Pillow), no extra tools needed.
"""
import argparse, io, json, struct
import numpy as np
from PIL import Image

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}

def load(path):
    d = open(path, "rb").read()
    jl = struct.unpack("<I", d[12:16])[0]
    j = json.loads(d[20:20 + jl])
    bl = struct.unpack("<I", d[20 + jl:24 + jl])[0]
    return j, d[28 + jl:28 + jl + bl]

def read_acc(j, b, ai):
    a = j["accessors"][ai]; n = NC[a["type"]]; dt = np.dtype(CT[a["componentType"]])
    if "bufferView" in a:
        bv = j["bufferViews"][a["bufferView"]]; off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = bv.get("byteStride") or n * dt.itemsize
        if stride == n * dt.itemsize:
            arr = np.frombuffer(b, dt, a["count"] * n, off).reshape(-1, n).copy()
        else:
            raw = np.frombuffer(b, np.uint8, stride * a["count"], off).reshape(a["count"], stride)
            arr = np.frombuffer(raw[:, :n * dt.itemsize].tobytes(), dt).reshape(-1, n).copy()
    else:
        arr = np.zeros((a["count"], n), dt)
    if "sparse" in a:
        sp = a["sparse"]; idx = read_raw(j, b, sp["indices"]["bufferView"], sp["indices"].get("byteOffset", 0), CT[sp["indices"]["componentType"]], sp["count"], 1).ravel()
        val = read_raw(j, b, sp["values"]["bufferView"], sp["values"].get("byteOffset", 0), dt, sp["count"], n)
        arr[idx] = val
    return arr

def read_raw(j, b, bvi, extra, dt, count, n):
    bv = j["bufferViews"][bvi]; dt = np.dtype(dt)
    return np.frombuffer(b, dt, count * n, bv.get("byteOffset", 0) + extra).reshape(-1, n)

class Out:
    def __init__(self): self.buf = bytearray(); self.views = []; self.accs = []
    def view(self, data, target=None):
        while len(self.buf) % 4: self.buf.append(0)
        v = {"buffer": 0, "byteOffset": len(self.buf), "byteLength": len(data)}
        if target: v["target"] = target
        self.buf += data; self.views.append(v); return len(self.views) - 1
    def acc(self, arr, ctype, typ, target=None, minmax=False):
        arr = np.ascontiguousarray(arr.astype(CT[ctype]))
        a = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype, "count": int(arr.shape[0]), "type": typ}
        if minmax: a["min"] = arr.min(0).astype(float).tolist(); a["max"] = arr.max(0).astype(float).tolist()
        self.accs.append(a); return len(self.accs) - 1
    def sparse(self, arr, count):
        nz = np.where(np.abs(arr).max(1) > 1e-5)[0]
        mm = {"min": arr.min(0).astype(float).tolist(), "max": arr.max(0).astype(float).tolist()}  # three.js wants bounds on morph targets
        if len(nz) == 0:
            self.accs.append({"componentType": 5126, "count": count, "type": "VEC3", **mm}); return len(self.accs) - 1
        it = 5125 if count > 65535 else 5123
        a = {"componentType": 5126, "count": count, "type": "VEC3", "sparse": {"count": int(len(nz)),
             "indices": {"bufferView": self.view(nz.astype(CT[it]).tobytes()), "componentType": it},
             "values": {"bufferView": self.view(np.ascontiguousarray(arr[nz].astype(np.float32)).tobytes())}}, **mm}
        self.accs.append(a); return len(self.accs) - 1

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("src"); ap.add_argument("out")
    ap.add_argument("--anim"); ap.add_argument("--clip", default="")
    ap.add_argument("--rename"); ap.add_argument("--tex", type=int, default=2048); ap.add_argument("--q", type=int, default=84)
    o = ap.parse_args()
    j, b = load(o.src); out = Out(); amap = {}
    def mapped(ai, ctype=None, target=None, minmax=False):
        if ai in amap: return amap[ai]
        a = j["accessors"][ai]; amap[ai] = out.acc(read_acc(j, b, ai), a["componentType"], a["type"], target, minmax or "min" in a)
        return amap[ai]
    for m in j["meshes"]:
        for p in m["primitives"]:
            nv = j["accessors"][p["attributes"]["POSITION"]]["count"]
            p["attributes"] = {k: mapped(v, target=34962) for k, v in p["attributes"].items()}
            if "indices" in p: p["indices"] = mapped(p["indices"], target=34963)
            if "targets" in p:
                new = []
                for t in p["targets"]:
                    new.append({"POSITION": out.sparse(read_acc(j, b, t["POSITION"]), nv)})
                p["targets"] = new
    for s in j.get("skins", []):
        if "inverseBindMatrices" in s: s["inverseBindMatrices"] = mapped(s["inverseBindMatrices"])
    # animations
    j["animations"] = []
    names = {n.get("name"): i for i, n in enumerate(j["nodes"])}
    if o.anim:
        ja, ba = load(o.anim); aout = {}
        for an in ja.get("animations", []):
            if o.clip not in an.get("name", "") or not an["channels"]: continue
            samplers, chans, used = [], [], {}
            for ch in an["channels"]:
                nn = ja["nodes"][ch["target"]["node"]].get("name")
                if nn not in names: continue
                if ch["target"]["path"] == "scale": continue
                si = ch["sampler"]
                if si not in used:
                    s = an["samplers"][si]
                    def cp(ai):
                        if ai not in aout:
                            arr = read_acc(ja, ba, ai); a = ja["accessors"][ai]
                            aout[ai] = out.acc(arr, a["componentType"], a["type"], minmax=("min" in a))
                        return aout[ai]
                    samplers.append({"input": cp(s["input"]), "output": cp(s["output"]), "interpolation": s.get("interpolation", "LINEAR")}); used[si] = len(samplers) - 1
                chans.append({"sampler": used[si], "target": {"node": names[nn], "path": ch["target"]["path"]}})
            if chans: j["animations"].append({"name": o.rename or an["name"], "samplers": samplers, "channels": chans}); print("animation:", an["name"], len(chans), "channels")
            break
    if not j["animations"]: del j["animations"]
    # images
    for im in j.get("images", []):
        bv = j["bufferViews"][im["bufferView"]]; raw = b[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
        img = Image.open(io.BytesIO(raw)); before = img.size
        if max(img.size) > o.tex: img.thumbnail((o.tex, o.tex), Image.LANCZOS)
        buf = io.BytesIO(); img.convert("RGB").save(buf, "JPEG", quality=o.q, optimize=True, progressive=True)
        im["bufferView"] = out.view(buf.getvalue()); im["mimeType"] = "image/jpeg"; print("image", before, "->", img.size, len(raw), "->", len(buf.getvalue()))
    j["accessors"] = out.accs; j["bufferViews"] = out.views
    while len(out.buf) % 4: out.buf.append(0)
    j["buffers"] = [{"byteLength": len(out.buf)}]
    js = json.dumps(j, separators=(",", ":")).encode()
    while len(js) % 4: js += b" "
    total = 12 + 8 + len(js) + 8 + len(out.buf)
    open(o.out, "wb").write(struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(out.buf), 0x004E4942) + bytes(out.buf))
    print("wrote", o.out, round(total / 1e6, 2), "MB")
main()
