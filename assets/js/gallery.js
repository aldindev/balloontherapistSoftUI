// Opens album photos full screen. Without JavaScript the links open the original photo.
(function () {
  var photos = Array.prototype.slice.call(document.querySelectorAll(".photo"));
  if (!photos.length || !window.HTMLDialogElement) return;

  var viewer = document.createElement("dialog");
  viewer.className = "viewer";
  viewer.setAttribute("aria-label", "Photo viewer");
  viewer.innerHTML =
    '<button class="close" aria-label="Close">&times;</button>' +
    '<button class="prev" aria-label="Previous photo">&lsaquo;</button>' +
    '<img alt="" />' +
    '<button class="next" aria-label="Next photo">&rsaquo;</button>' +
    '<p aria-live="polite"></p>';
  document.body.appendChild(viewer);
  var img = viewer.querySelector("img");
  var count = viewer.querySelector("p");
  var current = 0;

  function show(i) {
    current = (i + photos.length) % photos.length;
    var link = photos[current];
    img.onerror = function () { img.onerror = null; img.src = link.href; };
    img.src = link.dataset.large;
    img.alt = link.querySelector("img").alt;
    count.textContent = current + 1 + " / " + photos.length;
  }

  photos.forEach(function (link, i) {
    link.addEventListener("click", function (e) {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      show(i);
      viewer.showModal();
    });
  });
  viewer.querySelector(".prev").onclick = function () { show(current - 1); };
  viewer.querySelector(".next").onclick = function () { show(current + 1); };
  viewer.querySelector(".close").onclick = function () { viewer.close(); };
  viewer.addEventListener("click", function (e) { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener("close", function () { img.removeAttribute("src"); photos[current].focus(); });
  viewer.addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft") show(current - 1);
    if (e.key === "ArrowRight") show(current + 1);
  });
  var startX = null;
  viewer.addEventListener("touchstart", function (e) { startX = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  viewer.addEventListener("touchend", function (e) {
    if (startX === null) return;
    var dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 50) show(current + (dx < 0 ? 1 : -1));
    startX = null;
  });
})();
