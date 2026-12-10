// Motor de mentira para os testes: fala UCI e responde lances legais na hora (avaliação sempre 0).
import readline from 'readline';
import { Chess } from '../lib/chess.js';

let fen = null;
const out = s => process.stdout.write(s + '\n');
readline.createInterface({ input: process.stdin }).on('line', line => {
  if (line === 'uci') out('id name MotorFalso\nuciok');
  else if (line === 'isready') out('readyok');
  else if (line.startsWith('position fen ')) fen = line.slice(13);
  else if (line.startsWith('go')) {
    const moves = new Chess(fen).moves({ verbose: true }).slice(0, 3).map(m => m.lan);
    if (!moves.length) { out('info depth 0 score mate 0'); out('bestmove (none)'); return; }
    moves.forEach((m, i) => out(`info depth 10 multipv ${i + 1} score cp ${-i * 10} pv ${m}`));
    out('bestmove ' + moves[0]);
  } else if (line === 'quit') process.exit(0);
});
