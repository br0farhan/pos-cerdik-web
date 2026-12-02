// Bunyi saat ada transaksi masuk. Dibuat dengan Web Audio, tanpa file suara.
const Sound = (() => {
  const button = () => document.getElementById('sound');
  let context;
  let on = localStorage.getItem('pos-sound') !== 'off';

  // Browser baru mengizinkan suara setelah halaman diklik.
  const ready = () => context?.state === 'running';

  function label() {
    button().textContent = !on ? '🔕 Suara mati' : ready() ? '🔔 Suara aktif' : '🔔 Klik untuk suara';
  }

  async function unlock() {
    context = context || new AudioContext();
    if (context.state !== 'running') await context.resume();
    label();
  }

  // Dua nada "ting-tong", diulang dua kali.
  function play() {
    if (!on || !ready()) return;
    [880, 660, 880, 660].forEach((frequency, i) => {
      const start = context.currentTime + i * 0.22 + (i > 1 ? 0.2 : 0);
      const tone = context.createOscillator();
      const volume = context.createGain();
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0.5, start);
      volume.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      tone.connect(volume).connect(context.destination);
      tone.start(start);
      tone.stop(start + 0.2);
    });
  }

  addEventListener('DOMContentLoaded', () => {
    label();
    addEventListener('pointerdown', (event) => event.target !== button() && on && unlock());
    button().addEventListener('click', async () => {
      // Klik pertama hanya mengaktifkan; klik berikutnya mematikan atau menyalakan.
      if (on && !ready()) await unlock();
      else {
        on = !on;
        localStorage.setItem('pos-sound', on ? 'on' : 'off');
        if (on) await unlock();
        label();
      }
      play();
    });
  });

  return { play };
})();
