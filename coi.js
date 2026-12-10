// Registra o sw.js e recarrega a página uma vez, para o Stockfish poder usar várias threads.
// Se o navegador não suportar, a página continua normal com o motor de uma thread.
(function () {
  if (window.crossOriginIsolated || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    if (sessionStorage.getItem('coiReload')) return;   // já tentou nesta aba: não entra em loop
    sessionStorage.setItem('coiReload', '1');
    location.reload();
  }).catch(() => { /* sem service worker: segue com uma thread */ });
})();
