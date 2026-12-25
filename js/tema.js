// Fora do módulo para aplicar o tema antes da primeira pintura.
if (top !== self) document.documentElement.hidden = true; // dentro de um quadro de outro site o app some: ninguém induz um toque no pedido do robô
(() => { try { const t = localStorage.getItem('tema'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch { /* sem armazenamento: segue o sistema */ } })();
