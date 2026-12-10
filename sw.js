// O isolamento (que libera as threads do Stockfish) agora vem dos cabeçalhos do servidor/servidor.js.
// Este arquivo só existe para desinstalar o service worker antigo de quem já tinha aberto a página.
// Pode ser apagado daqui a algum tempo.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.registration.unregister()));
