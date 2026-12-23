// Runs before the first paint, so a saved theme never flashes the other one. Everything else is in ui.js.
try { const t = localStorage.getItem('overprint.theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch {}
