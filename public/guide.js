// Buku panduan Owner: halaman berupa gambar (dibuat tools/panduan/build.js), dibaca di sini
// dan diunduh sebagai PDF. Sampulnya diberi logo dan nama toko yang sedang masuk.
const Guide = (() => {
  const $ = (id) => document.getElementById(id);
  let shownFor = null; // token + logo + nama toko yang sedang ditampilkan
  let sheets = []; // { blob, width, height, url }
  let fileUrl = null; // PDF yang sedang ditampilkan

  const load = (src) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });

  async function page(token, name) {
    const response = await fetch('/api/v1/guide/' + name, { headers: { Authorization: 'Bearer ' + token } });
    if (!response.ok) throw new Error('Panduan tidak bisa dimuat');
    return response;
  }

  // Sampul memakai tata letak di build.js (lebar 794), digambar 1,5 kali.
  async function cover(blob, merchant) {
    const image = await load(URL.createObjectURL(blob));
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    const ink = canvas.getContext('2d');
    ink.drawImage(image, 0, 0);
    const scale = image.width / 794;
    ink.scale(scale, scale);
    const logo = storeLogo(merchant) && (await load(storeLogo(merchant)).catch(() => null));
    if (logo) {
      // Menutup ikon Cerdik Pos dengan logo toko.
      ink.fillStyle = '#fff';
      ink.beginPath();
      ink.roundRect(46, 90, 72, 72, 14);
      ink.fill();
      const fit = Math.min(64 / logo.width, 64 / logo.height);
      ink.drawImage(logo, 82 - (logo.width * fit) / 2, 126 - (logo.height * fit) / 2, logo.width * fit, logo.height * fit);
    }
    ink.fillStyle = '#fff';
    ink.font = '700 22px system-ui, sans-serif';
    ink.textBaseline = 'middle';
    ink.fillText(merchant.name || '', 134, 126, 600);
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  }

  // PDF A4 sederhana: satu gambar JPEG penuh per halaman.
  async function pdf() {
    const text = new TextEncoder();
    const parts = [];
    const offsets = [];
    let length = 0;
    const add = (data) => {
      const bytes = typeof data === 'string' ? text.encode(data) : data;
      parts.push(bytes);
      length += bytes.length;
    };
    const object = (id, body, stream) => {
      offsets[id] = length;
      add(`${id} 0 obj\n${body}\n`);
      if (stream) {
        add('stream\n');
        add(stream);
        add('\nendstream\n');
      }
      add('endobj\n');
    };
    add('%PDF-1.4\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
    for (const [i, sheet] of sheets.entries()) {
      const id = 3 + i * 3;
      const image = new Uint8Array(await sheet.blob.arrayBuffer());
      const draw = text.encode('q 595 0 0 842 0 0 cm /P Do Q');
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
      object(id + 1, `<< /Length ${draw.length} >>`, draw);
      object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${sheet.width} /Height ${sheet.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>`, image);
    }
    // Judul yang tampil di bilah pembaca PDF.
    const info = 3 + sheets.length * 3;
    object(info, '<< /Title (Panduan Cerdik Pos) >>');
    const table = length;
    const total = info + 1;
    add(`xref\n0 ${total}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
    add(`trailer\n<< /Size ${total} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${table}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  // PDF ditampilkan di pembaca bawaan browser; tombolnya memakai berkas yang sama.
  function show(blob) {
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = URL.createObjectURL(blob);
    $('guide-open').href = $('guide-download').href = fileUrl;
    // Banyak browser HP tidak bisa menampilkan PDF di dalam halaman.
    if (navigator.pdfViewerEnabled) {
      $('guide-body').replaceChildren(Object.assign(document.createElement('iframe'), { src: fileUrl + '#view=FitH', title: 'Buku panduan', className: 'guide-frame' }));
      return true;
    }
    return false;
  }

  let checking = false;
  async function render(token, merchant) {
    if (checking) return;
    checking = true;
    const info = await page(token, 'info').then((r) => r.json()).then((r) => r.data).catch(() => null);
    checking = false;
    const key = [token, merchant.receipt_logo, merchant.name, info?.custom?.updated].join('|');
    if (key === shownFor) return;
    shownFor = key;
    for (const sheet of sheets) URL.revokeObjectURL(sheet.url);
    sheets = [];
    for (const link of ['guide-open', 'guide-download']) $(link).removeAttribute('href');
    $('guide-body').textContent = 'Memuat panduan…';
    try {
      if (info?.custom) {
        const blob = await (await page(token, 'custom.pdf')).blob();
        if (shownFor === key && !show(blob)) $('guide-body').textContent = 'Tekan "Buka layar penuh" atau "Unduh PDF" untuk membaca panduan.';
        return;
      }
      const { pages } = await (await page(token, 'index.json')).json();
      const loaded = await Promise.all(pages.map(async (title, i) => {
        let blob = await (await page(token, `hal-${i + 1}.jpg`)).blob();
        if (i === 0) blob = await cover(blob, merchant);
        const url = URL.createObjectURL(blob);
        const image = await load(url);
        return { title, blob, url, width: image.width, height: image.height };
      }));
      if (shownFor !== key) return; // toko atau logo berganti saat memuat
      sheets = loaded;
      const file = await pdf();
      if (shownFor !== key || show(file)) return;
      // Di HP: halaman panduan ditampilkan berurutan, tinggal digulir.
      $('guide-body').replaceChildren(...sheets.map((s, i) => Object.assign(document.createElement('img'), { src: s.url, alt: `Halaman ${i + 1}: ${s.title}`, className: 'guide-sheet' })));
    } catch (error) {
      shownFor = null;
      $('guide-body').textContent = error.message;
    }
  }

  return { render };
})();
