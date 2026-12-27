/* Synchronously applies saved Draftwork theme before first paint (CSP-safe external script). */
(function () {
  var LIGHT_BG = '#f6efe0';
  var DARK_BG = '#171a29';
  var theme = 'light';
  try {
    var saved = window.localStorage.getItem('draftwork_theme');
    if (saved === 'dark' || saved === 'light') {
      theme = saved;
    }
  } catch (_err) {
    // Ignore restricted storage contexts
  }
  var root = document.documentElement;
  var bg = theme === 'dark' ? DARK_BG : LIGHT_BG;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;
  root.style.backgroundColor = bg;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', bg);
  }
})();
