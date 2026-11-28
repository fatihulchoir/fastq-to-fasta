/*CORE_START*/
async function convertFastq(file, opts, onProgress) {
  const t0 = performance.now();
  let loaded = 0;
  const counter = new TransformStream({
    transform(chunk, ctrl) { loaded += chunk.byteLength; ctrl.enqueue(chunk); }
  });
  let source = file.stream().pipeThrough(counter);
  if (/\.gz$/i.test(file.name)) source = source.pipeThrough(new DecompressionStream("gzip"));
  const reader = source.getReader();
  const decoder = new TextDecoder();

  const parts = [];
  let buf = "";
  let reads = 0, bases = 0, gc = 0, nn = 0, q20 = 0, q30 = 0, qsum = 0;
  let minLen = Infinity, maxLen = 0;
  let state = 0, lineNo = 0, hdr = "", seq = "", first = null;
  let lastYield = performance.now();

  function handle(raw) {
    lineNo++;
    const line = raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;
    if (state === 0) {
      if (line.length === 0) return;
      if (line.charCodeAt(0) !== 64) {
        throw new Error('Baris ' + lineNo + ': nama read FASTQ harus diawali "@", tetapi ditemukan "' + line.slice(0, 20) + '". Pastikan ini file FASTQ.');
      }
      hdr = line; state = 1;
    } else if (state === 1) {
      seq = line; state = 2;
    } else if (state === 2) {
      if (line.charCodeAt(0) !== 43) throw new Error('Baris ' + lineNo + ': baris pemisah "+" tidak ditemukan pada read ke-' + (reads + 1) + '.');
      state = 3;
    } else {
      const len = seq.length;
      if (line.length !== len) {
        throw new Error('Baris ' + lineNo + ': panjang skor kualitas (' + line.length + ') berbeda dari panjang urutan (' + len + ') pada read ke-' + (reads + 1) + '.');
      }
      for (let i = 0; i < len; i++) {
        const c = seq.charCodeAt(i);
        if (c === 71 || c === 67 || c === 103 || c === 99) gc++;
        else if (c === 78 || c === 110) nn++;
        const q = line.charCodeAt(i) - 33;
        qsum += q;
        if (q >= 20) { q20++; if (q >= 30) q30++; }
      }
      reads++; bases += len;
      if (len < minLen) minLen = len;
      if (len > maxLen) maxLen = len;
      let id = hdr.slice(1);
      if (opts.idOnly) { const e = id.search(/\s/); if (e >= 0) id = id.slice(0, e); }
      if (first === null) first = { header: hdr, seq: seq, qual: line, id: id };
      buf += ">" + id + "\n" + seq + "\n";
      if (buf.length > 4000000) { parts.push(buf); buf = ""; }
      state = 0;
    }
  }

  let carry = "";
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      const lines = (carry + decoder.decode(r.value, { stream: true })).split("\n");
      carry = lines.pop();
      for (let k = 0; k < lines.length; k++) handle(lines[k]);
      if (performance.now() - lastYield > 80) {
        if (onProgress) onProgress(file.size ? Math.min(loaded / file.size, 1) : 0, reads);
        await new Promise(function (res) { setTimeout(res, 0); });
        lastYield = performance.now();
      }
    }
  } catch (e) {
    if (e instanceof TypeError) throw new Error("File .gz tidak bisa dibaca. Kemungkinan rusak atau terpotong saat diunduh.");
    throw e;
  }
  const tail = carry + decoder.decode();
  if (tail.length) handle(tail);
  if (state !== 0) throw new Error("File berakhir di tengah read ke-" + (reads + 1) + ". Kemungkinan terpotong.");
  if (reads === 0) throw new Error("Tidak ada read yang ditemukan di file ini.");
  if (buf.length) parts.push(buf);
  if (onProgress) onProgress(1, reads);

  const blob = new Blob(parts, { type: "text/plain" });
  return {
    reads: reads, bases: bases, minLen: minLen, maxLen: maxLen,
    meanLen: bases / reads,
    gcPct: gc / bases * 100, nPct: nn / bases * 100,
    q20Pct: q20 / bases * 100, q30Pct: q30 / bases * 100, meanQ: qsum / bases,
    first: first, blob: blob, ms: performance.now() - t0
  };
}
/*CORE_END*/

/* ---------- Tampilan ---------- */
var fmtInt = new Intl.NumberFormat("id-ID");
var fmt1 = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
function fmtBytes(n) {
  if (n >= 1e9) return fmt1.format(n / 1e9) + " GB";
  if (n >= 1e6) return fmt1.format(n / 1e6) + " MB";
  if (n >= 1e3) return fmt1.format(n / 1e3) + " KB";
  return n + " B";
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function baseSpans(parent, s, max) {
  var n = Math.min(s.length, max);
  for (var i = 0; i < n; i++) {
    var ch = s[i].toUpperCase();
    var k = "ACGT".indexOf(ch) >= 0 ? ch : "N";
    parent.appendChild(el("span", "b-" + k, s[i]));
  }
  if (s.length > max) parent.appendChild(document.createTextNode(" … (" + s.length + " basa)"));
}
function lineBlock(tagText, cls) {
  var wrap = el("div", "ln" + (cls ? " " + cls : ""));
  wrap.appendChild(el("span", "tag", tagText));
  var m = el("div", "mono");
  wrap.appendChild(m);
  return { wrap: wrap, mono: m };
}

var items = [];
var running = false;
var downloadsApi = null;
var downloadsReady = (async function () {
  try {
    if (window.claude && typeof window.claude.use === "function") downloadsApi = await window.claude.use("downloads");
  } catch (e) { downloadsApi = null; }
  return downloadsApi;
})();

var elFile = document.getElementById("file");
var elDrop = document.getElementById("drop");
var elRun = document.getElementById("btn-run");
var elStatus = document.getElementById("status");
var elResults = document.getElementById("results");
var elIdOnly = document.getElementById("opt-id");

function setStatus(msg, warn) {
  elStatus.textContent = msg;
  elStatus.className = "status" + (warn ? " warn" : "");
}

function makeCard(file, isDemo) {
  var card = el("article", "card");
  var top = el("div", "card-top");
  top.appendChild(el("span", "fname", file.name));
  var pillWrap = el("span");
  var pill = el("span", "pill wait", "Menunggu");
  pillWrap.appendChild(pill);
  if (isDemo) { var d = el("span", "pill demo", "Contoh buatan"); d.style.marginLeft = "6px"; pillWrap.appendChild(d); }
  top.appendChild(pillWrap);
  card.appendChild(top);
  card.appendChild(el("p", "meta", "Ukuran file: " + fmtBytes(file.size)));
  var bar = el("div", "bar");
  bar.setAttribute("role", "progressbar");
  bar.setAttribute("aria-valuemin", "0");
  bar.setAttribute("aria-valuemax", "100");
  bar.setAttribute("aria-valuenow", "0");
  bar.setAttribute("aria-label", "Kemajuan " + file.name);
  var fill = el("div");
  bar.appendChild(fill);
  card.appendChild(bar);
  var body = el("div");
  body.style.display = "flex"; body.style.flexDirection = "column"; body.style.gap = "14px";
  card.appendChild(body);
  return { card: card, pill: pill, bar: bar, fill: fill, body: body };
}

function statItem(dl, label, value, small) {
  var d = el("div");
  d.appendChild(el("dt", null, label));
  var dd = el("dd", null, value);
  if (small) { dd.appendChild(document.createTextNode(" ")); dd.appendChild(el("small", null, small)); }
  d.appendChild(dd);
  dl.appendChild(d);
}

function renderResult(item, res) {
  item.result = res;
  var ui = item.ui;
  ui.pill.className = "pill done"; ui.pill.textContent = "Selesai";
  ui.bar.style.display = "none";
  ui.body.textContent = "";

  var dl = el("dl", "stats");
  statItem(dl, "Jumlah read", fmtInt.format(res.reads));
  statItem(dl, "Total basa", fmtInt.format(res.bases));
  statItem(dl, "Panjang rata-rata", fmt1.format(res.meanLen), "bp");
  statItem(dl, "Rentang panjang", res.minLen === res.maxLen ? fmtInt.format(res.minLen) : fmtInt.format(res.minLen) + " – " + fmtInt.format(res.maxLen), "bp");
  statItem(dl, "GC", fmt1.format(res.gcPct), "%");
  statItem(dl, "Basa N", fmt1.format(res.nPct), "%");
  statItem(dl, "Q20", fmt1.format(res.q20Pct), "%");
  statItem(dl, "Q30", fmt1.format(res.q30Pct), "%");
  statItem(dl, "Kualitas rata-rata", fmt1.format(res.meanQ), "Phred");
  statItem(dl, "Ukuran FASTA", fmtBytes(res.blob.size), "dalam " + fmt1.format(res.ms / 1000) + " dtk");
  ui.body.appendChild(dl);

  var act = el("div", "row");
  var btn = el("button", "primary", "Simpan FASTA");
  btn.type = "button";
  var msg = el("span", "note");
  msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
  btn.addEventListener("click", function () { saveFasta(item, msg); });
  act.appendChild(btn); act.appendChild(msg);
  ui.body.appendChild(act);
  downloadsReady.then(function (api) {
    if (api) msg.textContent = "Di halaman ini file tersimpan berakhiran .fasta.txt. Ubah namanya menjadi .fasta.";
  });

  var det = el("details");
  if (item.openPreview) det.open = true;
  det.appendChild(el("summary", null, "Lihat read pertama sebelum dan sesudah"));
  var cmp = el("div", "compare");
  var f = res.first;

  var pq = el("div", "panel");
  pq.appendChild(el("h3", null, "FASTQ: 4 baris per read"));
  var a = lineBlock("nama read"); a.mono.textContent = f.header; pq.appendChild(a.wrap);
  var b = lineBlock("urutan"); baseSpans(b.mono, f.seq, 90); pq.appendChild(b.wrap);
  var c = lineBlock("pemisah", "dropped"); c.mono.textContent = "+"; pq.appendChild(c.wrap);
  var d2 = lineBlock("skor kualitas (dibuang)", "dropped qual"); d2.mono.textContent = f.qual.length > 90 ? f.qual.slice(0, 90) + " …" : f.qual; pq.appendChild(d2.wrap);

  var pf = el("div", "panel");
  pf.appendChild(el("h3", null, "FASTA: 2 baris per read"));
  var e1 = lineBlock("nama read"); e1.mono.textContent = ">" + f.id; pf.appendChild(e1.wrap);
  var e2 = lineBlock("urutan"); baseSpans(e2.mono, f.seq, 90); pf.appendChild(e2.wrap);

  cmp.appendChild(pq); cmp.appendChild(pf);
  det.appendChild(cmp);
  ui.body.appendChild(det);
}

function renderError(item, err) {
  var ui = item.ui;
  ui.pill.className = "pill err"; ui.pill.textContent = "Gagal";
  ui.bar.style.display = "none";
  ui.body.textContent = "";
  ui.body.appendChild(el("p", "err-msg", err && err.message ? err.message : "Terjadi kesalahan saat membaca file."));
}

async function saveFasta(item, msgEl) {
  var base = item.file.name.replace(/\.(fastq|fq)(\.gz)?$/i, "");
  var api = await downloadsReady;
  if (api) {
    try {
      await api.save({ filename: base + ".fasta.txt", data: item.result.blob });
      msgEl.textContent = "Tersimpan sebagai " + base + ".fasta.txt. Ubah namanya menjadi .fasta.";
    } catch (e) {
      var code = e && e.code;
      if (code === "declined") msgEl.textContent = "Penyimpanan dibatalkan.";
      else if (code === "too_large") msgEl.textContent = "File terlalu besar untuk disimpan dari halaman ini. Pakai perintah seqtk di bawah.";
      else if (code === "rate_limited") msgEl.textContent = "Terlalu cepat. Tunggu sebentar lalu coba lagi.";
      else if (code === "host_unavailable" || code === "unavailable") msgEl.textContent = "Aplikasi ini tidak bisa menyimpan file. Buka halaman di browser komputer.";
      else msgEl.textContent = "Gagal menyimpan file.";
    }
    return;
  }
  var url = URL.createObjectURL(item.result.blob);
  var a = document.createElement("a");
  a.href = url; a.download = base + ".fasta";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  msgEl.textContent = "Mengunduh " + base + ".fasta";
}

function setItems(files, isDemo) {
  var ok = [], skipped = 0;
  for (var i = 0; i < files.length; i++) {
    if (/\.(fastq|fq)(\.gz)?$/i.test(files[i].name)) ok.push(files[i]); else skipped++;
  }
  items = ok.map(function (f, i) { return { file: f, ui: makeCard(f, isDemo), result: null, openPreview: i === 0 }; });
  elResults.textContent = "";
  items.forEach(function (it) { elResults.appendChild(it.ui.card); });
  elRun.disabled = items.length === 0;
  if (items.length === 0) setStatus(skipped ? "Tidak ada file .fastq, .fq, atau .gz yang dikenali." : "", true);
  else setStatus(items.length + " file siap diubah." + (skipped ? " " + skipped + " file dilewati karena bukan FASTQ." : ""), skipped > 0);
}

async function runAll() {
  if (running || items.length === 0) return;
  running = true; elRun.disabled = true;
  var opts = { idOnly: elIdOnly.checked };
  for (var i = 0; i < items.length; i++) {
    var it = items[i];
    it.ui.pill.className = "pill run"; it.ui.pill.textContent = "Memproses";
    it.ui.bar.style.display = "";
    setStatus("Memproses file " + (i + 1) + " dari " + items.length + "…");
    try {
      var res = await convertFastq(it.file, opts, function (p, n) {
        it.ui.fill.style.width = Math.round(p * 100) + "%";
        it.ui.bar.setAttribute("aria-valuenow", String(Math.round(p * 100)));
        setStatus("File " + (i + 1) + " dari " + items.length + ": " + fmtInt.format(n) + " read dibaca…");
      });
      renderResult(it, res);
    } catch (e) {
      renderError(it, e);
    }
  }
  var okCount = items.filter(function (x) { return x.result; }).length;
  setStatus(okCount + " dari " + items.length + " file selesai.", okCount < items.length);
  running = false; elRun.disabled = false;
}

/* ---------- Contoh buatan (bukan data pasien) ---------- */
function makeExampleFastq(nReads, readLen) {
  var seed = 20261126;
  function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  var out = [];
  for (var r = 0; r < nReads; r++) {
    var s = "", q = "";
    for (var i = 0; i < readLen; i++) {
      var x = rnd();
      s += x < 0.215 ? "A" : x < 0.43 ? "T" : x < 0.715 ? "G" : "C";
      var base = 38 - Math.floor((i / readLen) * 12) - (rnd() < 0.06 ? Math.floor(rnd() * 16) : 0);
      q += String.fromCharCode(33 + Math.max(2, base));
    }
    out.push("@EXAMPLE:1:FC0001:1:1101:" + (1000 + r) + ":" + (2000 + r * 3) + " 1:N:0:ATCACG\n" + s + "\n+\n" + q);
  }
  return out.join("\n") + "\n";
}
function loadExample(autoRun) {
  var f = new File([makeExampleFastq(3000, 150)], "contoh_buatan_R1.fastq", { type: "text/plain" });
  setItems([f], true);
  if (autoRun) runAll();
}

/* ---------- Event ---------- */
elFile.addEventListener("change", function () { setItems(Array.from(elFile.files), false); });
["dragenter", "dragover"].forEach(function (ev) {
  elDrop.addEventListener(ev, function (e) { e.preventDefault(); elDrop.classList.add("over"); });
});
["dragleave", "drop"].forEach(function (ev) {
  elDrop.addEventListener(ev, function (e) { e.preventDefault(); elDrop.classList.remove("over"); });
});
elDrop.addEventListener("drop", function (e) {
  if (e.dataTransfer && e.dataTransfer.files) setItems(Array.from(e.dataTransfer.files), false);
});
elRun.addEventListener("click", runAll);
document.getElementById("btn-example").addEventListener("click", function () { loadExample(true); });
document.getElementById("btn-copy").addEventListener("click", async function () {
  var m = document.getElementById("copy-msg");
  try {
    await navigator.clipboard.writeText("seqtk seq -a sampel.fastq.gz > sampel.fasta");
    m.textContent = "Tersalin.";
  } catch (e) {
    m.textContent = "Tidak bisa menyalin otomatis. Salin teks perintah secara manual.";
  }
});

loadExample(true);
