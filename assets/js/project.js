/* Project page behaviour: looping videos and the before/after slider. Safe to call again after the page is inserted into the popup. */
(function () {
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var conn = navigator.connection || {};
  var saveData = !!conn.saveData || /(^|-)2g$/.test(conn.effectiveType || "");

  function initLoops(root) {
    var vids = root.querySelectorAll("video[data-loop]");
    if (!vids.length) return;
    if (reduce || saveData || !("IntersectionObserver" in window)) return; /* poster frame stays */
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var v = e.target;
        if (e.isIntersecting) { v.preload = "auto"; var p = v.play(); if (p && p.catch) p.catch(function () {}); }
        else v.pause();
      });
    }, { rootMargin: "120px 0px" });
    vids.forEach(function (v) { io.observe(v); });
  }

  function initCompare(root) {
    root.querySelectorAll(".cmp").forEach(function (box) {
      var input = box.querySelector("input");
      if (!input || box.dataset.ready) return;
      box.dataset.ready = "1";
      var set = function () { box.style.setProperty("--pos", input.value + "%"); };
      input.addEventListener("input", set); set();
    });
  }


  /* Nav: same behaviour as the home page */
  function initNav() {
    var nav = document.getElementById("nav"), btn = document.querySelector(".menu-toggle"), menu = document.getElementById("main-menu");
    if (!nav || nav.dataset.ready) return; nav.dataset.ready = "1";
    var mobile = matchMedia("(max-width:700px)");
    function setOpen(o) { btn.setAttribute("aria-expanded", String(o)); }
    btn.addEventListener("click", function () { setOpen(btn.getAttribute("aria-expanded") === "false"); });
    menu.addEventListener("click", function (e) { if (mobile.matches && e.target.closest("a")) setOpen(false); });
    document.addEventListener("click", function (e) { if (!nav.contains(e.target)) setOpen(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });
    mobile.addEventListener("change", function () { setOpen(false); });
    function onScroll() { nav.classList.toggle("solid", scrollY > 40); }
    addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }

  /* Lightbox for pictures */
  function initLightbox(root) {
    var imgs = Array.prototype.slice.call(root.querySelectorAll("img[data-zoom]"));
    if (!imgs.length) return;
    var dlg = document.querySelector("dialog.lb");
    if (!dlg) {
      dlg = document.createElement("dialog"); dlg.className = "lb"; dlg.setAttribute("aria-label", "Image viewer");
      dlg.innerHTML = '<div class="lb-stage"><div class="lb-fig"><img alt=""><span class="tag" hidden></span></div></div>' +
        '<button class="lb-btn lb-close" type="button" aria-label="Close">\u2715</button>' +
        '<button class="lb-btn lb-prev" type="button" aria-label="Previous">\u2039</button>' +
        '<button class="lb-btn lb-next" type="button" aria-label="Next">\u203A</button><div class="lb-count"></div>';
      document.body.appendChild(dlg);
    }
    var img = dlg.querySelector(".lb-fig img"), tag = dlg.querySelector(".lb-fig .tag"), count = dlg.querySelector(".lb-count"), cur = 0;
    function show(n) {
      cur = (n + imgs.length) % imgs.length; var s = imgs[cur];
      img.src = s.dataset.full || s.currentSrc || s.src; img.alt = s.alt;
      tag.textContent = s.dataset.tag || ""; tag.hidden = !s.dataset.tag;
      count.textContent = (cur + 1) + " / " + imgs.length;
    }
    function tell(v) { if (parent !== window) try { parent.postMessage({cvLightbox: v}, location.origin); } catch (e) {} }
    function open(n) { show(n); if (!dlg.open) { dlg.showModal(); tell(true); } }
    dlg.addEventListener("close", function () { tell(false); });
    imgs.forEach(function (im, n) { im.addEventListener("click", function () { open(n); }); });
    dlg.onclick = function (e) {
      if (e.target.closest(".lb-close") || e.target === dlg || e.target.classList.contains("lb-stage")) dlg.close();
      else if (e.target.closest(".lb-prev")) show(cur - 1);
      else if (e.target.closest(".lb-next")) show(cur + 1);
    };
    dlg.onkeydown = function (e) { if (e.key === "ArrowLeft") show(cur - 1); else if (e.key === "ArrowRight") show(cur + 1); };
  }

  window.initProjectPage = function (root) { root = root || document; initLoops(root); initCompare(root); initLightbox(root); initNav(); };
  window.initProjectPage(document);
  if (document.querySelector(".cv")) import("/assets/js/character-viewer.js").then(function (m) { m.initCharacterViewers(document); });
})();
