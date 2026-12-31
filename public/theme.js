// Tema terang/gelap. Dimuat di <head> agar halaman tidak berkedip.
(() => {
  const system = matchMedia('(prefers-color-scheme: light)');
  const apply = () => {
    const theme = localStorage.getItem('pos-theme') || (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.textContent = theme === 'light' ? 'Mode gelap' : 'Mode terang';
    }
  };
  apply();
  system.addEventListener('change', apply);
  addEventListener('DOMContentLoaded', () => {
    apply();
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.addEventListener('click', () => {
        localStorage.setItem('pos-theme', document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
        apply();
      });
    }
  });
})();
