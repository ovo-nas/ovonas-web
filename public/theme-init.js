// 在首帧之前决定主题，避免加载完成后再切换导致闪白。
(function () {
  try {
    var stored = localStorage.getItem("ovonas-theme");
    var theme =
      stored === "dark" || stored === "light"
        ? stored
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    document.documentElement.dataset.theme = theme;
  } catch (error) {
    document.documentElement.dataset.theme = "light";
  }
})();
