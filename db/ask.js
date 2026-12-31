// Membaca password dari terminal tanpa menampilkannya.
const readline = require('readline');
const { Writable } = require('stream');

module.exports = (question) => {
  process.stdout.write(question);
  const muted = new Writable({ write: (chunk, encoding, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: muted, terminal: true });
  return new Promise((resolve) => rl.question('', (answer) => {
    rl.close();
    process.stdout.write('\n');
    resolve(answer);
  }));
};
