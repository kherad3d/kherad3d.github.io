#!/usr/bin/env python3
"""Build static project pages from content/projects/*.yml into projects/<slug>/index.html.

Run:  python3 tools/build_projects.py
Every project uses the same template (tools/templates). Fields left empty are simply not shown.
Slugs that start with "_" are templates/tests: Jekyll does not publish them.
"""
import hashlib, html, json, sys
from pathlib import Path
import yaml
from jinja2 import Environment, FileSystemLoader, select_autoescape
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content" / "projects"
OUT = ROOT / "projects"
site = yaml.safe_load((ROOT / "content" / "site.yml").read_text(encoding="utf-8"))
esc = lambda s: html.escape(str(s if s is not None else ""), quote=True)

def md5(path):
    return hashlib.md5(Path(path).read_bytes()).hexdigest()[:8]

def local(url):
    return ROOT / url.lstrip("/")

def image_info(src):
    """Return (src, srcset, (w,h)) using -640/-960/-1440 variants when they exist."""
    p = local(src)
    stem, ext = src.rsplit(".", 1)
    sizes = []
    for w in (640, 960, 1440):
        v = f"{stem}-{w}.{ext}"
        if local(v).exists():
            sizes.append((w, v))
    srcset = ", ".join(f"{v} {w}w" for w, v in sizes) or None
    wh = None
    if p.exists():
        with Image.open(p) as im:
            wh = im.size
    return src, srcset, wh

def img_tag(src, alt, sizes="(max-width:700px) 92vw, 1180px", extra=""):
    s, srcset, wh = image_info(src)
    a = f'<img src="{esc(s)}"'
    if srcset: a += f' srcset="{esc(srcset)}" sizes="{sizes}"'
    a += f' alt="{esc(alt)}" loading="lazy" decoding="async"'
    if wh: a += f' width="{wh[0]}" height="{wh[1]}"'
    return a + (" " + extra if extra else "") + ">"

def video_poster(src):
    """Make a poster frame next to the video (needs ffmpeg) so the box has its size and a picture before it plays."""
    import subprocess
    v = local(src); poster = v.with_suffix(".poster.webp")
    if v.exists() and (not poster.exists() or poster.stat().st_mtime < v.stat().st_mtime):
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(v), "-vframes", "1", "-vf", "scale='min(1440,iw)':-2", "-q:v", "70", str(poster)], check=True)
    if not poster.exists(): return None, None
    with Image.open(poster) as im: wh = im.size
    return "/" + str(poster.relative_to(ROOT)), wh

def caption(b):
    return f"<figcaption>{esc(b['caption'])}</figcaption>" if b.get("caption") else ""

def tag_html(i):
    return f'<span class="tag">{esc(i["tag"])}</span>' if i.get("tag") else ""

def wm_for(src):
    return "https://" not in src

def zoom_img(i, sizes):
    """Picture inside the frame; the lightbox opens the biggest file."""
    s, srcset, wh = image_info(i["src"])
    return img_tag(i["src"], i.get("alt", i.get("tag", "")), sizes, extra=f'data-zoom data-full="{esc(s)}" data-tag="{esc(i.get("tag", ""))}"')

def frame(inner, i, extra_cls="", style=""):
    st = f' style="{style}"' if style else ""
    return f'<figure class="frm{extra_cls}"{st}><div class="frm-in">{inner}</div>{tag_html(i)}{caption(i)}</figure>'

def video_el(i, controls=False):
    pu, wh = (i.get("poster"), None) if i.get("poster") else video_poster(i["src"])
    poster = f' poster="{esc(pu)}"' if pu else ""
    size = f' width="{wh[0]}" height="{wh[1]}"' if wh else ""
    ar = f"{wh[0]/wh[1]:.4f}" if wh else "1"
    if controls:
        v = f'<video controls playsinline preload="none"{poster}{size} aria-label="{esc(i.get("alt", ""))}"><source src="{esc(i["src"])}" type="video/mp4"></video>'
    else:
        v = f'<video muted loop playsinline preload="none" data-loop{poster}{size} aria-label="{esc(i.get("alt", ""))}"><source src="{esc(i["src"])}" type="video/mp4"></video>'
    return v, ar

def render_block(b):
    t = b["type"]
    if t == "image":
        _, _, wh = image_info(b["src"])
        cap = f"max-width:{wh[0]}px;margin-inline:auto;" if wh and wh[0] < 1180 else ""
        return f'<div class="blk blk-image" style="{cap}">{frame(zoom_img(b, "(max-width:700px) 92vw, 1180px"), b)}</div>'
    if t == "gallery":
        cols = int(b.get("cols", 2)); out = []
        for i in b["images"]:
            _, _, wh = image_info(i["src"])
            ar = f"{wh[0]/wh[1]:.4f}" if wh else "1"
            out.append(frame(zoom_img(i, "(max-width:700px) 92vw, "+str(1180//cols)+"px"), i, style=f"--ar:{ar}"))
        rows = [out[k:k + cols] for k in range(0, len(out), cols)]   # at most `cols` per row; extra images go on the next row
        rows = ["".join(r) + ('<div class="frm-gap" style="flex:1 1 0"></div>' * (cols - len(r)) if len(rows) > 1 else "") for r in rows]
        return "".join(f'<div class="blk blk-gallery">{r}</div>' for r in rows)
    if t in ("loop", "loops"):  # silent looping video, no controls (replaces GIFs)
        items = b["items"] if t == "loops" else [b]; out = []
        for i in items:
            v, ar = video_el(i)
            out.append(frame(v, i, extra_cls=" wm-ctl-off", style=f"--ar:{ar}").replace('class="frm-in"', 'class="frm-in wm"'))
        return f'<div class="blk blk-gallery blk-loops">{"".join(out)}</div>'
    if t == "video":  # normal video with controls
        v, ar = video_el(b, controls=True)
        return f'<div class="blk blk-video">{frame(v, b).replace(chr(34)+"frm-in"+chr(34), chr(34)+"frm-in wm wm-ctl"+chr(34))}</div>'
    if t == "youtube":  # YouTube embed (privacy-friendly domain), loads on click
        yid = esc(b["id"])
        inner = (f'<div class="yt" style="aspect-ratio:16/9;position:relative;background:#000"><iframe src="https://www.youtube-nocookie.com/embed/{yid}" title="{esc(b.get("alt", "Video"))}" loading="lazy" '
                 'style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>')
        return f'<div class="blk blk-video">{frame(inner, b)}</div>'
    if t == "compare":  # before / after slider
        _, _, wh = image_info(b["after"])
        ar = f"{wh[0]}/{wh[1]}" if wh else "16/9"
        bl, al = esc(b.get("before_label", "Before")), esc(b.get("after_label", "After"))
        inner = (f'<div class="cmp" style="--ar:{ar}">'
                f'{img_tag(b["after"], b.get("after_label", "After"))}'
                f'{img_tag(b["before"], b.get("before_label", "Before"), extra="class=\"cmp-top\"")}'
                f'<span class="cmp-tag l">{bl}</span><span class="cmp-tag r">{al}</span>'
                f'<span class="cmp-line"></span><span class="cmp-knob">↔</span>'
                f'<input type="range" min="0" max="100" value="{int(b.get("start", 50))}" aria-label="Compare {bl} and {al}">'
                f'</div>')
        return f'<div class="blk blk-compare">{frame(inner, b)}</div>'
    if t == "viewer":  # interactive 3D character (see assets/js/character-viewer.js); options come from site.yml defaults + this block
        import json
        cfg = dict(site.get("viewer_defaults") or {}); cfg.update({k: v for k, v in b.items() if k not in ("type", "tag", "poster", "caption")})
        poster = f'<img class="cv-poster" src="{esc(b["poster"])}" alt="" loading="lazy" decoding="async">' if b.get("poster") else ""
        inner = (f'<div class="cv{" loading" if cfg.get("autoload") else ""}" data-cv="{esc(json.dumps(cfg))}"><div class="cv-stage">{poster}'
                 + (f'<button class="cv-load" type="button"><span class="cv-ico">▶</span><span>{esc(b.get("load_label", "Load 3D character"))}</span></button>' if not cfg.get("autoload") else "")
                 + f'<div class="cv-msg" role="status">{"Loading 3D character…" if cfg.get("autoload") else ""}</div></div><div class="cv-bar"></div></div>')
        return f'<div class="blk blk-viewer">{frame(inner, b)}</div>'
    if t == "text":
        h = ""
        if b.get("title"):
            d = f"<p>{esc(b['desc'])}</p>" if b.get("desc") else ""
            h = f'<div class="sec-head"><h2>{esc(b["title"])}</h2>{d}</div>'
        paras = "".join(f"<p>{esc(x)}</p>" for x in (b.get("text") or []))
        body = f'<div class="pj-text">{paras}</div>' if paras else ""
        return f'<section class="blk blk-text">{h}{body}</section>'
    raise SystemExit(f"Unknown block type: {t}")

def derive(base, suffixes_widths):
    """Make base-<suffix>.webp (resized to width) from base.webp when missing or older than the source."""
    src = ROOT / base.lstrip("/")
    if not src.exists():
        return
    im = None
    for suf, w in suffixes_widths:
        out = src.with_name(src.stem + suf + ".webp")
        if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
            continue
        im = im or Image.open(src)
        v = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS) if im.width > w else im
        v.save(out, "WEBP", quality=82, method=6)

def card_info(p):
    """The one thumbnail-card description every page uses (see content/projects/*.yml `card:`)."""
    c = p.get("card") or {}
    if not c.get("image"):
        return None
    derive(c["image"], [("-card480", 480), ("-card720", 720)])
    if c.get("title_image"):
        derive(c["title_image"], [("-400", 400), ("-600", 600)])
    base = c["image"]
    return {"slug": p["slug"], "url": f"/projects/{p['slug']}/", "title": c.get("title") or p["title"],
            "titleImage": c.get("title_image") or "", "image": base, "position": c.get("position") or "50% 50%",
            "line": c.get("line") or p.get("summary", ""), "tags": (c.get("tags") or [])[:4],
            "src": base[:-5] + "-card720.webp", "srcset": f"{base[:-5]}-card480.webp 480w, {base[:-5]}-card720.webp 720w",
            "tsrc": (c["title_image"][:-5] + "-400.webp") if c.get("title_image") else "",
            "tsrcset": (f"{c['title_image'][:-5]}-400.webp 400w, {c['title_image'][:-5]}-600.webp 600w") if c.get("title_image") else ""}

def load_all():
    items = []
    for f in sorted(CONTENT.glob("*.yml")):
        d = yaml.safe_load(f.read_text(encoding="utf-8"))
        d["slug"] = f.stem
        items.append(d)
    return items

def main():
    env = Environment(loader=FileSystemLoader(ROOT / "tools" / "templates"), autoescape=select_autoescape(["html"]))
    page_t, art_t = env.get_template("project.html"), env.get_template("article.html")
    projects = load_all()
    listed = sorted([p for p in projects if not p["slug"].startswith("_")], key=lambda p: p.get("order", 99))
    css_v, js_v = md5(ROOT / "assets/css/project.css"), md5(ROOT / "assets/js/project.js")
    cards = [c for c in (card_info(x) for x in listed) if c]
    (ROOT / "assets/js/cards-data.js").write_text("window.PROJECT_CARDS=" + json.dumps(cards, ensure_ascii=False) + ";\n", encoding="utf-8")
    from collections import Counter
    cnt = Counter(t for c in cards for t in c["tags"])
    tags = [t for t, n in cnt.most_common() if n >= 2]
    (OUT / "index.html").write_text(env.get_template("projects.html").render(site=site, cards=cards, tags=tags, css_v=css_v, js_v=js_v), encoding="utf-8")
    print("built projects/index.html")
    for p in projects:
        hero_src = hero_srcset = hero_wh = None
        if p.get("hero", {}).get("image"):
            hero_src, hero_srcset, hero_wh = image_info(p["hero"]["image"])
        elif p.get("hero", {}).get("poster"):
            hero_src = p["hero"]["poster"]
        facts = [{"label": k, "value": v} for k, v in (p.get("facts") or {}).items() if v not in (None, "")]
        i = next((n for n, x in enumerate(listed) if x["slug"] == p["slug"]), None)
        others = [x for x in listed if x["slug"] != p["slug"] and x.get("card")]
        others.sort(key=lambda x: (x.get("category") != p.get("category"), x.get("order", 99)))
        others = [card_info(x) for x in others[:3]]
        blocks = [render_block(b) for b in p.get("blocks", [])]
        article = art_t.render(p=p, facts=facts, blocks=blocks, hero_src=hero_src, hero_srcset=hero_srcset,
                               hero_wh=hero_wh, others=others)
        out = OUT / p["slug"]
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.html").write_text(page_t.render(p=p, site=site, article=article, hero_src=hero_src,
                                                      hero_srcset=hero_srcset, css_v=css_v, js_v=js_v), encoding="utf-8")
        print("built", out.relative_to(ROOT) / "index.html")

if __name__ == "__main__":
    main()
