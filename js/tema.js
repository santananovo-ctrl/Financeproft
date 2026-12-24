// Fora do módulo para aplicar o tema antes da primeira pintura.
(() => { try { const t = localStorage.getItem('tema'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch { /* sem armazenamento: segue o sistema */ } })();
