#!/usr/bin/env python3
"""Build static project pages from content/projects/*.yml into projects/<slug>/index.html.

Run:  python3 tools/build_projects.py
Every project uses the same template (tools/templates). Fields left empty are simply not shown.
Slugs that start with "_" are templates/tests: Jekyll does not publish them.
"""
import hashlib, html, sys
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

def render_block(b):
    t = b["type"]
    if t == "image":
        _, _, wh = image_info(b["src"])
        cap = f' style="max-width:{wh[0]}px;margin-inline:auto"' if wh and wh[0] < 1180 else ""
        return f'<figure class="blk blk-image"{cap}>{img_tag(b["src"], b.get("alt", ""))}{caption(b)}</figure>'
    if t == "gallery":
        cols = int(b.get("cols", 2))
        items = "".join(f'<figure class="blk">{img_tag(i["src"], i.get("alt", ""), "(max-width:700px) 92vw, "+str(1180//cols)+"px")}{caption(i)}</figure>' for i in b["images"])
        return f'<div class="blk-gallery" style="--cols:{cols}">{items}</div>'
    if t == "loop":  # silent looping video, no controls (replaces GIFs)
        pu, wh = (b.get("poster"), None) if b.get("poster") else video_poster(b["src"])
        poster = f' poster="{esc(pu)}"' if pu else ""
        size = f' width="{wh[0]}" height="{wh[1]}"' if wh else ""
        return (f'<figure class="blk blk-loop"><video muted loop playsinline preload="none" data-loop{poster}{size} '
                f'aria-label="{esc(b.get("alt", ""))}"><source src="{esc(b["src"])}" type="video/mp4"></video>{caption(b)}</figure>')
    if t == "loops":  # several silent loops side by side
        cols = int(b.get("cols", 2)); items = []
        for i in b["items"]:
            pu, wh = (i.get("poster"), None) if i.get("poster") else video_poster(i["src"])
            poster = f' poster="{esc(pu)}"' if pu else ""
            size = f' width="{wh[0]}" height="{wh[1]}"' if wh else ""
            items.append(f'<figure class="blk blk-loop"><video muted loop playsinline preload="none" data-loop{poster}{size} aria-label="{esc(i.get("alt", ""))}"><source src="{esc(i["src"])}" type="video/mp4"></video>{caption(i)}</figure>')
        return f'<div class="blk-gallery blk-loops" style="--cols:{cols}">{"".join(items)}</div>'
    if t == "video":  # normal video with controls
        pu, wh = (b.get("poster"), None) if b.get("poster") else video_poster(b["src"])
        poster = f' poster="{esc(pu)}"' if pu else ""
        size = f' width="{wh[0]}" height="{wh[1]}"' if wh else ""
        return (f'<figure class="blk blk-video"><video controls playsinline preload="none"{poster}{size}>'
                f'<source src="{esc(b["src"])}" type="video/mp4"></video>{caption(b)}</figure>')
    if t == "compare":  # before / after slider
        _, _, wh = image_info(b["after"])
        ar = f"{wh[0]}/{wh[1]}" if wh else "16/9"
        bl, al = esc(b.get("before_label", "Before")), esc(b.get("after_label", "After"))
        return (f'<figure class="blk blk-compare"><div class="cmp" style="--ar:{ar}">'
                f'{img_tag(b["after"], b.get("after_label", "After"))}'
                f'{img_tag(b["before"], b.get("before_label", "Before"), extra="class=\"cmp-top\"")}'
                f'<span class="cmp-tag l">{bl}</span><span class="cmp-tag r">{al}</span>'
                f'<span class="cmp-line"></span><span class="cmp-knob">↔</span>'
                f'<input type="range" min="0" max="100" value="{int(b.get("start", 50))}" aria-label="Compare {bl} and {al}">'
                f'</div>{caption(b)}</figure>')
    if t == "text":
        h = f"<h2>{esc(b['title'])}</h2>" if b.get("title") else ""
        paras = "".join(f"<p>{esc(x)}</p>" for x in b["text"])
        return f'<section class="blk blk-text">{h}<div class="pj-text">{paras}</div></section>'
    raise SystemExit(f"Unknown block type: {t}")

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
    for p in projects:
        hero_src = hero_srcset = hero_wh = None
        if p.get("hero", {}).get("image"):
            hero_src, hero_srcset, hero_wh = image_info(p["hero"]["image"])
        elif p.get("hero", {}).get("poster"):
            hero_src = p["hero"]["poster"]
        facts = [{"label": k, "value": v} for k, v in (p.get("facts") or {}).items() if v not in (None, "")]
        i = next((n for n, x in enumerate(listed) if x["slug"] == p["slug"]), None)
        prev_p = listed[i - 1] if i not in (None, 0) else None
        next_p = listed[i + 1] if i is not None and i + 1 < len(listed) else None
        blocks = [render_block(b) for b in p.get("blocks", [])]
        article = art_t.render(p=p, facts=facts, blocks=blocks, hero_src=hero_src, hero_srcset=hero_srcset,
                               hero_wh=hero_wh, prev_p=prev_p, next_p=next_p)
        out = OUT / p["slug"]
        out.mkdir(parents=True, exist_ok=True)
        (out / "index.html").write_text(page_t.render(p=p, site=site, article=article, hero_src=hero_src,
                                                      hero_srcset=hero_srcset, css_v=css_v, js_v=js_v), encoding="utf-8")
        print("built", out.relative_to(ROOT) / "index.html")

if __name__ == "__main__":
    main()
