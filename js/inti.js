/* ============================================================================
 * inti.js · mesin aplikasi: salinan data di layar, antrean simpan, sesi, dialog, notifikasi.
 * Prinsip: layar membaca dari salinan data lokal (0 panggilan server), jadi pindah menu dan
 * mengubah data langsung tampil. Server memeriksa ulang dan menyimpan di belakang layar.
 * ========================================================================== */
(function (W) {
  'use strict';
  var D = document, CFG = W.CONFIG || {}, VERSI = '1.0.0';

  /* ---------------------------------------------------------------- bantu */
  var U = {
    esc: function (s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); },
    qs: function (s, r) { return (r || D).querySelector(s); }, qsa: function (s, r) { return Array.prototype.slice.call((r || D).querySelectorAll(s)); },
    uuid: function () { if (W.crypto && crypto.randomUUID) return crypto.randomUUID(); var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; var h = Array.prototype.map.call(b, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-'); },
    wib: function () { return new Date(Date.now() + 7 * 3600e3).toISOString(); },
    hariIni: function () { return U.wib().slice(0, 10); }, jam: function () { return U.wib().slice(11, 16); },
    angka: function (s) { var n = parseInt(String(s).replace(/[^\d]/g, ''), 10); return isNaN(n) ? 0 : n; },
    desimal: function (s) { var n = parseFloat(String(s).replace(',', '.')); return isNaN(n) ? 0 : n; },
    ribuan: function (n) { return n || n === 0 ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''; },
    tunda: function (f, ms) { var t; return function () { var a = arguments; clearTimeout(t); t = setTimeout(function () { f.apply(null, a); }, ms); }; },
    gambar: function (u) { return String(u || ''); },
    salin: function (o) { return JSON.parse(JSON.stringify(o)); }
  };

  /* ---------------------------------------------------------------- simpanan perangkat
     "Ingat perangkat ini" → IndexedDB (langsung terbuka & bisa dipakai tanpa internet).
     Tidak dicentang → sessionStorage saja, hilang saat tab ditutup. */
  var Gudang = {
    db: null,
    buka: function () { var s = this; return s.db ? Promise.resolve(s.db) : new Promise(function (ok, no) { var r = indexedDB.open('kp_data', 1); r.onupgradeneeded = function () { r.result.createObjectStore('kv'); }; r.onsuccess = function () { s.db = r.result; ok(s.db); }; r.onerror = function () { no(r.error); }; }); },
    idb: function (mode, f) { return this.buka().then(function (db) { return new Promise(function (ok, no) { var t = db.transaction('kv', mode), q = f(t.objectStore('kv')); t.oncomplete = function () { ok(q && q.result); }; t.onerror = function () { no(t.error); }; }); }); },
    ambil: function () { try { var s = sessionStorage.getItem('kp_data'); if (s) return Promise.resolve(JSON.parse(s)); } catch (e) { /* mode privat */ } return Sesi.ingat ? this.idb('readonly', function (o) { return o.get('data'); }).catch(function () { return null; }) : Promise.resolve(null); },
    taruh: function (v) { if (API.demo) return; if (Sesi.ingat) return this.idb('readwrite', function (o) { return o.put(v, 'data'); }).catch(function () { }); try { sessionStorage.setItem('kp_data', JSON.stringify(v)); } catch (e) { /* penuh: tetap jalan tanpa simpanan */ } },
    hapus: function () { try { sessionStorage.removeItem('kp_data'); } catch (e) { /* abaikan */ } return W.indexedDB ? this.idb('readwrite', function (o) { return o.clear(); }).catch(function () { }) : Promise.resolve(); }
  };

  var Sesi = {
    token: '', ingat: false,
    muat: function () { try { var s = JSON.parse(localStorage.getItem('kp_sesi') || sessionStorage.getItem('kp_sesi') || 'null'); if (s) { this.token = s.t; this.ingat = !!s.i; } } catch (e) { this.token = ''; } return !!this.token; },
    simpan: function (t, ingat) { this.token = t; if (ingat !== undefined) this.ingat = !!ingat; try { localStorage.removeItem('kp_sesi'); sessionStorage.removeItem('kp_sesi'); (this.ingat ? localStorage : sessionStorage).setItem('kp_sesi', JSON.stringify({ t: t, i: this.ingat ? 1 : 0 })); } catch (e) { /* abaikan */ } },
    hapus: function () { this.token = ''; try { localStorage.removeItem('kp_sesi'); sessionStorage.removeItem('kp_sesi'); } catch (e) { /* abaikan */ } }
  };

  /* ---------------------------------------------------------------- API */
  function Galat(kode, pesan, kolom) { this.code = kode || 'SERVER'; this.message = pesan || 'Terjadi kesalahan.'; this.fields = kolom || null; } Galat.prototype = Object.create(Error.prototype);
  function urlSiap() { return !!CFG.GAS_API_URL && !/GANTI|XXXX/.test(CFG.GAS_API_URL); }
  function modeDemo() { return /[?&]demo=1/.test(location.search) || CFG.MODE_DEMO === true || (CFG.MODE_DEMO !== false && !urlSiap()); }
  function muatSkrip(src) { return new Promise(function (ok, no) { var s = D.createElement('script'); s.src = src + '?v=' + VERSI; s.onload = ok; s.onerror = function () { no(new Error('Gagal memuat ' + src)); }; D.head.appendChild(s); }); }
  function siapDemo() { if (!modeDemo()) return Promise.resolve(false); CC.API.demo = true; return muatSkrip('demo/gas-sim.js').then(function () { return muatSkrip('demo/backend.js'); }).then(function () { return muatSkrip('js/demo.js'); }).then(function () { return W.DemoServer.siap(); }).then(function () { return true; }); }

  var API = {
    demo: false, ms: 0,
    /* o.ulang: boleh diulang otomatis saat jaringan putus (hanya untuk aksi yang aman diulang) */
    panggil: function (aksi, payload, o) {
      o = o || {}; var s = this, req = { action: aksi, token: Sesi.token, payload: Object.assign({}, payload) }; if (o.sesudah) req.payload._sesudah = o.sesudah;
      return s._kirim(req, o, 0).then(function (r) {
        s.ms = r.ms; if (r.tokenBaru) Sesi.simpan(r.tokenBaru); if (r.nq) kuras();
        if (!r.ok) { var e = r.error || {}; if (e.code === 'AUTH_REQUIRED') CC.sesiBerakhir(); throw new Galat(e.code, e.message, e.fields); }
        return o.lengkap ? r : r.data;
      });
    },
    _kirim: function (req, o, n) {
      var s = this; if (s.demo) return W.DemoServer.kirim(req);
      var c = W.AbortController ? new AbortController() : null, t = setTimeout(function () { if (c) c.abort(); }, o.batas || 60000);
      return fetch(CFG.GAS_API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(req), redirect: 'follow', signal: c ? c.signal : undefined })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }).then(function (x) { clearTimeout(t); try { return JSON.parse(x); } catch (e) { throw new Galat('RESPONS', 'Server membalas tidak sah. Periksa alamat /exec dan akses "Siapa saja".'); } })
        .then(function (r) { if (!r.ok && r.error && r.error.code === 'SERVER_BUSY' && n < 3) return jeda(800 * (n + 1)).then(function () { return s._kirim(req, o, n + 1); }); return r; },
          function (e) { clearTimeout(t); if (e instanceof Galat) throw e; if (o.ulang && n < 2) return jeda(700 * (n + 1)).then(function () { return s._kirim(req, o, n + 1); }); throw new Galat('JARINGAN', 'Tidak dapat terhubung ke server.'); });
    }
  };
  function jeda(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  var kuras = U.tunda(function () { if (Sesi.token) API.panggil('notif.kuras', {}).then(function (r) { if (r.terkirim) Data.tarik(); }).catch(function () { }); }, 700);

  /* ---------------------------------------------------------------- salinan data + antrean simpan */
  var Data = {
    rows: {}, rev: {}, antre: [], tunda: [], jalan: 0, ke: 0, siap: false, status: 'ok', gagalKe: 0, _t: null, _aktif: {}, _idx: {},
    db: {
      all: function (t) { return Data._aktif[t] || (Data._aktif[t] = (Data.rows[t] || []).filter(function (r) { return !r.dihapus; })); },
      get: function (t, id) { var x = Data._idx[t]; if (!x) { x = Data._idx[t] = {}; (Data.rows[t] || []).forEach(function (r) { x[r.id] = r; }); } return x[id] || null; },
      insert: function (t, a) { a.forEach(function (r) { if (Data.db.get(t, r.id)) throw LK.galat('SUDAH', 'Data sudah tersimpan.'); }); a.forEach(function (r) { (Data.rows[t] = Data.rows[t] || []).push(r); }); Data.basi(t); },
      update: function (t, id, p) { var r = Data.db.get(t, id); if (!r) throw LK.galat('NOT_FOUND', 'Data tidak ditemukan.'); Object.assign(r, p); Data._aktif[t] = null; }
    },
    basi: function (t) { this._aktif[t] = null; this._idx[t] = null; },
    kosongkan: function () { this.rows = {}; this.rev = {}; this.antre = []; this.tunda = []; this._aktif = {}; this._idx = {}; this.siap = false; this.ke++; },
    pasang: function (tab) { var n = 0; Object.keys(tab).forEach(function (t) { if (!LK.SKEMA[t]) return; var k = LK.SKEMA[t]; Data.rows[t] = tab[t].baris.map(function (b) { var o = {}; k.forEach(function (c, i) { o[c] = b[i]; }); return o; }); Data.rev[t] = tab[t].rev; Data.basi(t); n++; }); this.siap = true; return n; },
    simpan: U.tunda(function () { var tab = {}; Object.keys(Data.rows).forEach(function (t) { var k = LK.SKEMA[t]; tab[t] = { rev: Data.rev[t], baris: Data.rows[t].map(function (r) { return k.map(function (c) { return r[c]; }); }) }; }); Gudang.taruh({ v: VERSI, tab: tab, antre: Data.antre }); }, 400),
    pulih: function () { return Gudang.ambil().then(function (s) { if (!s || !s.tab || s.v !== VERSI || !Object.keys(s.tab).length) { if (s && s.antre) Data.antre = s.antre; return false; } Data.pasang(s.tab); Data.antre = s.antre || []; if (Data.antre.length) Data.kirimNanti(50); return true; }); },

    /* Ubah data: aturan dijalankan di sini dulu (layar langsung berubah), lalu dikirim ke server. */
    tulis: function (a, p) {
      var ids = [], bersih = U.salin(p || {}), hasil = LK.A[a]({ db: Data.db, uuid: function () { var u = U.uuid(); ids.push(u); return u; }, now: function () { return U.wib().slice(0, 19).replace('T', ' '); }, hariIni: U.hariIni }, U.salin(bersih));
      if (ids.length) bersih._ids = ids; this.antre.push({ a: a, p: bersih, rid: U.uuid() }); this.ke++; this.kirimNanti(120); this.simpan(); CC.segarkan(); return hasil;
    },
    kirimNanti: function (ms) { clearTimeout(this._t); this._t = setTimeout(function () { Data.kirim(); }, ms); CC.statusSimpan(); },
    kirim: function () {
      var s = this; if (s.jalan || !s.antre.length || !Sesi.token) return; var paket = s.antre.slice(0, 40); s.jalan = 1; s.status = 'simpan'; CC.statusSimpan();
      API.panggil('data.tulis', { aksi: paket }).then(function (r) {
        s.jalan = 0; s.gagalKe = 0; s.status = 'ok'; s.antre.splice(0, paket.length); s.tunda.push(r.delta || {}); var tolak = r.hasil.filter(function (h) { return !h.ok; });
        if (tolak.length) { s.rev = {}; CC.toast(tolak[0].error.message, 'galat'); }
        if (s.antre.length) s.kirimNanti(0); else { s.tunda.forEach(function (d) { s.gabung(d); }); s.tunda = []; if (tolak.length) s.tarik(); }
        s.simpan(); CC.statusSimpan();
      }, function (e) {
        s.jalan = 0; if (e.code === 'AUTH_REQUIRED') return; s.status = 'putus'; s.gagalKe++; s.kirimNanti([3000, 8000, 20000, 60000][Math.min(3, s.gagalKe - 1)]); if (s.gagalKe === 1) CC.toast(e.code === 'JARINGAN' ? 'Belum tersambung. Data aman di perangkat ini dan dikirim otomatis.' : e.message, 'info'); CC.statusSimpan();
      });
    },
    gabung: function (d) { Object.keys(d).forEach(function (t) { var k = LK.SKEMA[t]; if (Data.rev[t] === d[t].rev - 1) Data.rev[t] = d[t].rev; d[t].baris.forEach(function (b) { var o = {}; k.forEach(function (c, i) { o[c] = b[i]; }); var ada = Data.db.get(t, o.id); if (ada) Object.assign(ada, o); else { (Data.rows[t] = Data.rows[t] || []).push(o); Data._idx[t] = null; } }); Data._aktif[t] = null; }); },
    /* Ambil hanya tabel yang berubah di server (mis. dari HP lain atau diedit di Sheets) */
    tarik: function () {
      var s = this, ke = s.ke; if (s.menarik || !Sesi.token) return s.menarik || Promise.resolve(); s.menarik = API.panggil('data.tarik', { rev: s.rev }, { ulang: true }).then(function (r) { s.menarik = null; if (s.antre.length || s.jalan || ke !== s.ke) return; if (s.status === 'putus') s.status = 'ok'; if (s.pasang(r.tab)) { s.simpan(); CC.segarkan(); } CC.statusSimpan(); }, function (e) { s.menarik = null; throw e; }); return s.menarik;
    }
  };

  /* ---------------------------------------------------------------- toast & konfirmasi */
  function toast(pesan, jenis, aksi) {
    var w = U.qs('#toast'), el = D.createElement('div'), ik = { ok: 'cek', galat: 'awas', info: 'info', awas: 'awas' }[jenis || 'ok']; el.className = 'toast t-' + (jenis || 'ok'); el.innerHTML = IK(ik) + '<span></span>'; el.children[1].textContent = pesan;
    if (aksi) { var b = D.createElement('button'); b.type = 'button'; b.textContent = aksi.label; b.onclick = function () { el.remove(); aksi.fn(); }; el.appendChild(b); }
    w.appendChild(el); while (w.children.length > 3) w.firstChild.remove(); if (w.showPopover) { try { w.hidePopover(); } catch (e) { /* belum terbuka */ } w.showPopover(); } setTimeout(function () { el.classList.add('hilang'); setTimeout(function () { el.remove(); if (!w.children.length && w.hidePopover) try { w.hidePopover(); } catch (e) { /* sudah tertutup */ } }, 250); }, aksi ? 6000 : 3600);
  }
  function dialog(html, kls) {
    var d = D.createElement('dialog'); d.className = 'dlg ' + (kls || ''); d.innerHTML = html; D.body.appendChild(d); d.showModal(); d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('mousedown', function (e) { if (e.target === d) d.close(); }); d.addEventListener('click', function (e) { if (e.target.closest('[data-tutup]')) d.close(); }); return d;
  }
  function tanya(judul, isi, tombol, bahaya) {
    return new Promise(function (ok) { var ya = false, d = dialog('<div class="dlg-isi"><h2>' + U.esc(judul) + '</h2><p>' + U.esc(isi) + '</p><div class="dlg-kaki"><button type="button" class="tbl" data-tutup>Batal</button><button type="button" class="tbl ' + (bahaya ? 'bahaya' : 'utama') + '" data-ya>' + U.esc(tombol) + '</button></div></div>', 'kecil'); U.qs('[data-ya]', d).onclick = function () { ya = true; d.close(); }; d.addEventListener('close', function () { ok(ya); }); });
  }

  /* ---------------------------------------------------------------- pembuat formulir
     kolom: { k, label, jenis: teks|uang|angka|persen|tanggal|jam|bulan|pilih|segmen|chip|area|cek|foto, opsi:[[nilai,label,ikon]], jika(n), bantuan, wajib, ph } */
  function kolomHtml(f, v) {
    var id = 'f-' + f.k, a = ' id="' + id + '" name="' + f.k + '"' + (f.ph ? ' placeholder="' + U.esc(f.ph) + '"' : '') + ' aria-describedby="' + id + '-e"', x;
    if (f.jenis === 'uang') x = '<div class="uang' + (f.besar ? ' besar' : '') + '"><i>Rp</i><input inputmode="numeric" autocomplete="off" data-uang' + a + ' value="' + (v ? U.ribuan(Math.round(v)) : '') + '"></div>';
    else if (f.jenis === 'pilih') x = '<select' + a + '>' + (f.kosong !== undefined ? '<option value="">' + U.esc(f.kosong) + '</option>' : '') + f.opsi.map(function (o) { return '<option value="' + U.esc(o[0]) + '"' + (String(o[0]) === String(v) ? ' selected' : '') + '>' + U.esc(o[1]) + '</option>'; }).join('') + '</select>';
    else if (f.jenis === 'segmen' || f.jenis === 'chip') x = '<div class="' + (f.jenis === 'chip' ? 'chips' : 'segmen') + '" role="radiogroup" aria-label="' + U.esc(f.label) + '">' + f.opsi.map(function (o) { return '<label><input type="radio" name="' + f.k + '" value="' + U.esc(o[0]) + '"' + (String(o[0]) === String(v) ? ' checked' : '') + '><span>' + (o[2] ? IK(o[2]) : '') + U.esc(o[1]) + '</span></label>'; }).join('') + '</div>';
    else if (f.jenis === 'area') x = '<textarea rows="' + (f.baris || 3) + '"' + a + '>' + U.esc(v) + '</textarea>';
    else if (f.jenis === 'cek') return '<div class="kol" data-kol="' + f.k + '"><label class="cek"><input type="checkbox" name="' + f.k + '"' + (v ? ' checked' : '') + '><i></i><span>' + U.esc(f.label) + '</span></label></div>';
    else if (f.jenis === 'foto') x = '<label class="foto">' + IK('kamera') + '<span>' + (v ? 'Ganti foto struk' : 'Tambah foto struk') + '</span><input type="file" accept="image/*" name="' + f.k + '"></label>';
    else x = '<input type="' + ({ tanggal: 'date', jam: 'time', bulan: 'month', angka: 'text', persen: 'text', sandi: 'password' }[f.jenis] || 'text') + '"' + (f.jenis === 'angka' || f.jenis === 'persen' ? ' inputmode="decimal"' : '') + (f.jenis === 'sandi' ? ' autocomplete="' + (f.auto || 'current-password') + '"' : ' autocomplete="off"') + a + ' value="' + U.esc(v) + '">';
    return '<div class="kol' + (f.separuh ? ' sp' : '') + '" data-kol="' + f.k + '">' + (f.jenis === 'foto' || f.tanpaLabel ? '' : '<label' + (f.jenis === 'segmen' || f.jenis === 'chip' ? '' : ' for="' + id + '"') + '>' + U.esc(f.label) + '</label>') + x + (f.bantuan ? '<small>' + U.esc(f.bantuan) + '</small>' : '') + '<em id="' + id + '-e" class="salah" role="alert"></em></div>';
  }
  function bacaForm(d, kolom) { var o = {}; kolom.forEach(function (f) { var e; if (f.jenis === 'segmen' || f.jenis === 'chip') { e = U.qs('[name="' + f.k + '"]:checked', d); o[f.k] = e ? e.value : ''; return; } e = U.qs('[name="' + f.k + '"]', d); if (!e) return; o[f.k] = f.jenis === 'uang' ? U.angka(e.value) : f.jenis === 'angka' || f.jenis === 'persen' ? (e.value === '' ? '' : U.desimal(e.value)) : f.jenis === 'cek' ? (e.checked ? 1 : 0) : f.jenis === 'foto' ? (e.files && e.files[0]) || null : e.value; }); return o; }
  function form(o) {
    var kolom = o.kolom, d = dialog('<form class="dlg-isi" novalidate><div class="dlg-kepala"><h2>' + U.esc(o.judul) + '</h2><button type="button" class="ikon" data-tutup aria-label="Tutup">' + IK('tutup') + '</button></div><div class="dlg-badan">' + kolom.map(function (f) { return kolomHtml(f, (o.nilai || {})[f.k] === undefined ? (f.awal === undefined ? '' : f.awal) : o.nilai[f.k]); }).join('') + '<div class="info-form" hidden></div></div><p class="salah umum" role="alert"></p><div class="dlg-kaki">' + (o.hapus ? '<button type="button" class="tbl hantu merah" data-hapus>Hapus</button>' : '') + '<button type="button" class="tbl" data-tutup>Batal</button><button type="submit" class="tbl utama">' + U.esc(o.tombol || 'Simpan') + '</button></div></form>', o.kls), fm = U.qs('form', d), inf = U.qs('.info-form', d);
    function segar(e) { var n = bacaForm(d, kolom); kolom.forEach(function (f) { if (f.jika) U.qs('[data-kol="' + f.k + '"]', d).hidden = !f.jika(n); }); if (o.info) { var t = o.info(n, e && e.target && e.target.name, d); inf.hidden = !t; inf.innerHTML = t || ''; } if (e && e.target) { var s = U.qs('#f-' + e.target.name + '-e', d); if (s) s.textContent = ''; } }
    fm.addEventListener('input', segar); fm.addEventListener('change', segar); segar();
    if (o.hapus) U.qs('[data-hapus]', d).onclick = function () { Promise.resolve(o.hapus()).then(function (r) { if (r !== false) d.close(); }); };
    fm.addEventListener('submit', function (e) {
      e.preventDefault(); U.qsa('.salah', d).forEach(function (x) { x.textContent = ''; }); var n = bacaForm(d, kolom), b = U.qs('[type=submit]', d); kolom.forEach(function (f) { if (f.jika && !f.jika(n)) delete n[f.k]; });
      var gagal = function (x) { b.disabled = false; if (!x.code) { console.error(x); } var f = x.fields || {}, p = false; Object.keys(f).forEach(function (k) { var s = U.qs('#f-' + k + '-e', d); if (s) { s.textContent = f[k]; if (!p) { var q = U.qs('[name="' + k + '"]', d); if (q) q.focus(); } p = true; } }); if (!p) U.qs('.umum', d).textContent = x.message; };
      try { var r = o.simpan(n); if (r && r.then) { b.disabled = true; r.then(function (y) { b.disabled = false; if (y !== false) d.close(); }, gagal); } else if (r !== false) d.close(); } catch (x) { gagal(x); }
    });
    var p = U.qs('[data-uang], input:not([type=radio]):not([type=checkbox]):not([type=file])', d); if (p && matchMedia('(hover: hover)').matches) p.focus(); return d;
  }
  /* titik ribuan saat mengetik, posisi kursor tetap */
  D.addEventListener('input', function (e) { var t = e.target; if (!t.matches || !t.matches('[data-uang]')) return; var kanan = t.value.slice(t.selectionStart).replace(/\D/g, '').length, v = U.ribuan(U.angka(t.value) || ''); t.value = v; var i = v.length; while (kanan > 0 && i > 0) { i--; if (/\d/.test(v[i])) kanan--; } t.setSelectionRange(i, i); }, true);
  D.addEventListener('change', function (e) { var t = e.target; if (t.type === 'file' && t.closest('.foto') && t.files[0]) t.closest('.foto').querySelector('span').textContent = t.files[0].name; });
  /* foto diperkecil di perangkat sebelum dikirim */
  function kecilkan(file) { return new Promise(function (ok, no) { var u = URL.createObjectURL(file), im = new Image(); im.onload = function () { var s = Math.min(1, 1400 / Math.max(im.width, im.height)), c = D.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.78)); }; im.onerror = function () { no(new Galat('FOTO', 'Foto tidak dapat dibaca.')); }; im.src = u; }); }
  function unduh(nama, blob) { var a = D.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nama; D.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); }

  var CC = W.CC = { VERSI: VERSI, CFG: CFG, U: U, API: API, Data: Data, Sesi: Sesi, Gudang: Gudang, Galat: Galat, toast: toast, dialog: dialog, tanya: tanya, form: form, kecilkan: kecilkan, unduh: unduh, modeDemo: modeDemo, siapDemo: siapDemo, urlSiap: urlSiap, jeda: jeda, H: {}, Do: {}, segarkan: function () { }, statusSimpan: function () { }, sesiBerakhir: function () { } };
})(window);
