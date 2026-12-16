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

  window.initProjectPage = function (root) { root = root || document; initLoops(root); initCompare(root); };
  window.initProjectPage(document);
})();
