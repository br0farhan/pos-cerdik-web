// Pembuat QR tanpa dependency: mode byte, koreksi galat M, versi 1-10 (maks. 213 byte).
const Qr = (() => {
  // Per versi: [codeword koreksi per blok, jumlah blok].
  const BLOCKS = [[10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5]];

  // Aritmetika GF(256) untuk Reed-Solomon.
  const multiply = (x, y) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) z = ((z << 1) ^ ((z >>> 7) * 0x11d)) ^ (((y >>> i) & 1) * x);
    return z;
  };
  function remainder(data, degree) {
    const divisor = new Array(degree).fill(0);
    divisor[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < degree; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] || 0);
      root = multiply(root, 2);
    }
    const result = new Array(degree).fill(0);
    for (const byte of data) {
      const factor = byte ^ result.shift();
      result.push(0);
      divisor.forEach((d, i) => (result[i] ^= multiply(d, factor)));
    }
    return result;
  }

  function totalCodewords(version) {
    let modules = (16 * version + 128) * version + 64;
    if (version >= 2) {
      const n = Math.floor(version / 7) + 2;
      modules -= (25 * n - 10) * n - 55;
      if (version >= 7) modules -= 36;
    }
    return modules >> 3;
  }

  function codewords(bytes) {
    let version = 0;
    let capacity;
    let countBits;
    do {
      if (++version > BLOCKS.length) throw new Error('Teks terlalu panjang untuk QR');
      capacity = totalCodewords(version) - BLOCKS[version - 1][0] * BLOCKS[version - 1][1];
      countBits = version < 10 ? 8 : 16;
    } while (4 + countBits + bytes.length * 8 > capacity * 8);

    const bits = [];
    const push = (value, length) => {
      for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    };
    push(4, 4);
    push(bytes.length, countBits);
    bytes.forEach((b) => push(b, 8));
    push(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let padByte = 0xec; data.length < capacity; padByte ^= 0xec ^ 0x11) data.push(padByte);

    // Bagi per blok, hitung koreksi, lalu selang-seling.
    const [ecLength, blockCount] = BLOCKS[version - 1];
    const total = totalCodewords(version);
    const shortCount = blockCount - (total % blockCount);
    const shortData = Math.floor(total / blockCount) - ecLength;
    const blocks = [];
    for (let i = 0, at = 0; i < blockCount; i++) {
      const part = data.slice(at, (at += shortData + (i < shortCount ? 0 : 1)));
      blocks.push({ data: part, ec: remainder(part, ecLength) });
    }
    const result = [];
    for (let i = 0; i <= shortData; i++) for (const b of blocks) if (i < b.data.length) result.push(b.data[i]);
    for (let i = 0; i < ecLength; i++) for (const b of blocks) result.push(b.ec[i]);
    return { version, result };
  }

  const MASKS = [
    (x, y) => (x + y) % 2,
    (x, y) => y % 2,
    (x) => x % 3,
    (x, y) => (x + y) % 3,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
    (x, y) => ((x * y) % 2) + ((x * y) % 3),
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2,
  ];

  function build(version, data, mask) {
    const size = version * 4 + 17;
    const grid = Array.from({ length: size }, () => new Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => {
      if (x < 0 || y < 0 || x >= size || y >= size) return;
      grid[y][x] = Boolean(dark);
      reserved[y][x] = true;
    };

    // Garis waktu, pola pencari, dan pola penyelaras.
    for (let i = 0; i < size; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const ring = Math.max(Math.abs(dx), Math.abs(dy));
          set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
        }
      }
    }
    if (version >= 2) {
      const n = Math.floor(version / 7) + 2;
      const step = Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
      const at = [6];
      for (let p = size - 7; at.length < n; p -= step) at.splice(1, 0, p);
      at.forEach((cx, i) =>
        at.forEach((cy, j) => {
          if ((!i && !j) || (!i && j === n - 1) || (i === n - 1 && !j)) return;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }),
      );
    }

    // Informasi format (level M = 00) dan, mulai versi 7, informasi versi.
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const format = ((mask << 10) | rem) ^ 0x5412;
    const bit = (value, i) => (value >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(format, i));
    set(8, 7, bit(format, 6));
    set(8, 8, bit(format, 7));
    set(7, 8, bit(format, 8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(format, i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(format, i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(format, i));
    set(8, size - 8, true);
    if (version >= 7) {
      let v = version;
      for (let i = 0; i < 12; i++) v = (v << 1) ^ ((v >>> 11) * 0x1f25);
      const info = (version << 12) | v;
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        set(a, b, bit(info, i));
        set(b, a, bit(info, i));
      }
    }

    // Data diisi zig-zag dari kanan bawah.
    let index = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const y = (right + 1) & 2 ? step : size - 1 - step;
        for (const x of [right, right - 1]) {
          if (reserved[y][x]) continue;
          const dark = index < data.length * 8 && (data[index >>> 3] >>> (7 - (index & 7))) & 1;
          index++;
          grid[y][x] = Boolean(dark) !== (MASKS[mask](x, y) === 0);
        }
      }
    }
    return grid;
  }

  // Makin kecil makin mudah dipindai: hukum deretan sewarna dan blok 2x2.
  function penalty(grid) {
    let score = 0;
    const columns = grid.map((_, x) => grid.map((row) => row[x]));
    for (const line of [...grid, ...columns]) {
      let run = 1;
      for (let i = 1; i <= line.length; i++) {
        if (i < line.length && line[i] === line[i - 1]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
    }
    for (let y = 1; y < grid.length; y++) {
      for (let x = 1; x < grid.length; x++) {
        const c = grid[y][x];
        if (c === grid[y - 1][x] && c === grid[y][x - 1] && c === grid[y - 1][x - 1]) score += 3;
      }
    }
    return score;
  }

  function matrix(text) {
    const { version, result } = codewords([...new TextEncoder().encode(text)]);
    return MASKS.map((_, mask) => build(version, result, mask))
      .map((grid) => ({ grid, score: penalty(grid) }))
      .sort((a, b) => a.score - b.score)[0].grid;
  }

  // SVG hitam di atas putih (juga pada tema gelap) dengan zona tenang 4 modul.
  function svg(text) {
    const grid = matrix(text);
    const size = grid.length + 8;
    const ns = 'http://www.w3.org/2000/svg';
    const root = document.createElementNS(ns, 'svg');
    root.setAttribute('viewBox', `0 0 ${size} ${size}`);
    root.setAttribute('class', 'qr');
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', 'Kode QR');
    root.setAttribute('shape-rendering', 'crispEdges');
    const background = document.createElementNS(ns, 'rect');
    background.setAttribute('width', size);
    background.setAttribute('height', size);
    background.style.fill = '#fff';
    const dots = document.createElementNS(ns, 'path');
    dots.setAttribute('d', grid.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join(''));
    dots.style.fill = '#000';
    root.append(background, dots);
    return root;
  }

  return { matrix, svg };
})();

if (typeof module !== 'undefined') module.exports = Qr;
