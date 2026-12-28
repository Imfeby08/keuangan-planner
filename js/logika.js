/* ============================================================================
 * Logika bersama (js/logika.js = Logika.gs, isinya HARUS sama persis).
 * Semua aturan uang & planner ada di sini. Dipakai tiga pihak:
 *   1) peramban  : layar langsung berubah tanpa menunggu server
 *   2) server GAS: memeriksa ulang dan menyimpan ke Google Sheets
 *   3) uji Node  : skenario uji di PRD
 * Berkas ini tidak boleh memakai layanan GAS maupun DOM.
 * ========================================================================== */
var LK = (function () {
  'use strict';

  /* ---------------------------------------------------------------- skema */
  var SKEMA = {
    Akun: ['id', 'nama', 'jenis', 'saldo_awal', 'tanggal_saldo_awal', 'warna', 'aktif', 'dihapus'],
    Kategori: ['id', 'nama', 'grup', 'ikon', 'warna', 'ambang', 'aktif', 'dihapus'],
    Budget_Bulanan: ['id', 'periode', 'bagian', 'urutan', 'nama', 'persentase', 'nominal', 'sumber', 'dikunci', 'dihapus'],
    Budget_Kategori: ['id', 'periode', 'id_kategori', 'nominal', 'dihapus'],
    Transaksi: ['id', 'tanggal', 'tipe', 'sifat', 'jumlah', 'biaya_admin', 'id_akun_asal', 'id_akun_tujuan', 'id_kategori', 'id_referensi', 'periode_ref', 'pihak', 'catatan', 'bukti', 'dibuat_pada', 'diubah_pada', 'dihapus'],
    Tagihan: ['id', 'nama', 'nominal', 'hari', 'frekuensi', 'bulan', 'mulai', 'id_kategori', 'id_akun', 'aktif', 'kalender', 'dihapus'],
    Pos_Tabungan: ['id', 'nama', 'jenis', 'target_nominal', 'target_tanggal', 'id_akun', 'saldo_awal', 'setoran_rutin', 'aktif', 'dihapus'],
    Cicilan: ['id', 'nama', 'pemberi', 'bentuk', 'total', 'per_bulan', 'tenor', 'tanggal_mulai', 'hari', 'sudah_dibayar', 'id_akun', 'kalender', 'dihapus'],
    Piutang: ['id', 'nama', 'jumlah', 'tanggal', 'jatuh_tempo', 'catatan', 'dihapus'],
    Pinjam_Tabungan: ['id', 'id_pos', 'jumlah', 'tanggal', 'keperluan', 'target_kembali', 'dihapus'],
    Daftar_Belanja: ['id', 'jenis', 'periode', 'budget', 'id_kategori', 'id_akun', 'dihapus'],
    Item_Belanja: ['id', 'id_daftar', 'urutan', 'nama', 'jumlah', 'satuan', 'harga', 'harga_asli', 'dibeli', 'rutin', 'id_transaksi', 'dihapus'],
    Jadwal: ['id', 'tanggal', 'jam_mulai', 'jam_selesai', 'kegiatan', 'tampil', 'pengingat', 'kalender', 'selesai', 'dihapus'],
    Harian: ['id', 'gelas', 'sarapan', 'siang', 'malam', 'camilan', 'mood', 'jurnal', 'dihapus'],
    Prioritas: ['id', 'tingkat', 'periode', 'urutan', 'teks', 'selesai', 'dihapus'],
    Tahunan: ['id', 'refleksi', 'motivasi', 'dihapus'],
    Pengaturan: ['id', 'nilai', 'dihapus']
  };
  /* Kolom angka; sisanya teks (di Sheets diformat teks agar tanggal & angka 0 di depan tidak berubah). */
  var ANGKA = { saldo_awal: 1, ambang: 1, urutan: 1, persentase: 1, nominal: 1, sumber: 1, jumlah: 1, biaya_admin: 1, hari: 1, bulan: 1, target_nominal: 1, setoran_rutin: 1, total: 1, per_bulan: 1, tenor: 1, sudah_dibayar: 1, budget: 1, harga: 1, harga_asli: 1, dibeli: 1, rutin: 1, aktif: 1, dikunci: 1, pengingat: 1, selesai: 1, gelas: 1, mood: 1 };
  function rapikan(t, r) {                                  // samakan jenis data setelah dibaca dari Sheets
    var o = {}; SKEMA[t].forEach(function (k) { var v = r[k]; o[k] = ANGKA[k] ? (v === '' || v === null || v === undefined || v === false ? 0 : v === true ? 1 : Number(v) || 0) : v === null || v === undefined ? '' : String(v); }); return o;
  }

  /* --------------------------------------------------------- tipe transaksi
     Saldo akun = saldo awal + semua jumlah masuk (akun tujuan) - semua jumlah keluar (akun asal) - biaya admin. */
  var TIPE = {
    'Pemasukan': { masuk: 1, akun: 't' },
    'Pengeluaran': { keluar: 1, akun: 'a', ember: 'Spending' },
    'Bayar Tagihan': { keluar: 1, akun: 'a', ember: 'Bills' },
    'Transfer': { akun: 'at' },
    'Transfer ke Orang Lain': { keluar: 1, akun: 'a', ember: 'Spending' },
    'Setor Tabungan': { akun: 'at' },
    'Pakai Tabungan': { keluar: 1, akun: 'a' },
    'Pinjam Tabungan': { akun: 'at' },
    'Kembalikan Tabungan': { akun: 'at' },
    'Cicilan Baru': { akun: 't' },
    'Bayar Cicilan': { keluar: 1, akun: 'a', ember: 'Bills' },
    'Piutang Baru': { akun: 'a' },
    'Pelunasan Piutang': { akun: 't' },
    'Penyesuaian': { akun: '' }
  };
  var TIPE_MANUAL = ['Pengeluaran', 'Pemasukan', 'Transfer', 'Transfer ke Orang Lain', 'Penyesuaian'];
  var KAT_ADMIN = 'kat-admin';
  var MOOD = ['', 'Buruk', 'Kurang baik', 'Biasa', 'Baik', 'Sangat baik'];
  var JENIS_POS = ['Savings / Invest', 'Sinking Fund', 'Financial Goal'];
  var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var HARI = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

  var ATUR_BAWAAN = {
    NAMA_PANGGILAN: '', TARGET_GELAS: '10', UKURAN_GELAS: '200', PENGINGAT_MENIT: '10',
    NOTIF_WA_AKTIF: 'tidak', NOTIF_EMAIL_AKTIF: 'ya', NOTIF_KALENDER_AKTIF: 'ya', NO_WA: '', EMAIL_TUJUAN: '', NOTIF_MATRIKS: '', JUDUL_REKAP: 'Rekap Keuangan & Planner'
  };
  /* Kejadian notifikasi. {kunci} diisi server. Saklar per kejadian disimpan di NOTIF_MATRIKS. */
  var KEJADIAN = {
    BUDGET_80: { label: 'Budget kategori mencapai ambang (80%)', wa: 1, email: 1, subjek: 'Budget {nama} sudah {persen}%', pesan: 'Budget *{nama}* bulan {bulan} sudah terpakai {persen}%.\nTerpakai {terpakai} dari {budget}. Sisa {sisa}.' },
    BUDGET_100: { label: 'Budget kategori habis (100%)', wa: 1, email: 1, subjek: 'Budget {nama} sudah habis', pesan: 'Budget *{nama}* bulan {bulan} sudah habis ({persen}%).\nTerpakai {terpakai} dari {budget}.' },
    TAGIHAN_H3: { label: 'Tagihan & cicilan, 3 hari sebelum jatuh tempo', wa: 1, email: 0, subjek: '{nama} jatuh tempo 3 hari lagi', pesan: '*{nama}* sebesar {jumlah} jatuh tempo {tanggal} (3 hari lagi).' },
    TAGIHAN_H0: { label: 'Tagihan & cicilan, hari jatuh tempo', wa: 1, email: 1, subjek: '{nama} jatuh tempo hari ini', pesan: '*{nama}* sebesar {jumlah} jatuh tempo hari ini.' },
    PIUTANG_H0: { label: 'Piutang jatuh tempo', wa: 1, email: 0, subjek: 'Piutang {nama} jatuh tempo', pesan: 'Piutang *{nama}* sebesar {jumlah} jatuh tempo hari ini.' },
    KEGIATAN: { label: 'Kegiatan berikutnya (sesuai menit pengingat)', wa: 0, email: 0, subjek: '{jam} {nama}', pesan: 'Sebentar lagi: *{nama}* pukul {jam}.' },
    RINGKASAN: { label: 'Ringkasan harian (setiap pagi)', wa: 0, email: 0, subjek: 'Ringkasan {tanggal}', pesan: '*Ringkasan {tanggal}*\nUang tersedia: {tersedia}\nPengeluaran bulan ini: {keluar}\nKegiatan hari ini: {kegiatan}\nTagihan terdekat: {tagihan}' }
  };

  /* ---------------------------------------------------------------- waktu */
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function dUtc(s) { return new Date(s + 'T00:00:00Z'); }
  function tambahHari(s, n) { var d = dUtc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function selisihHari(a, b) { return Math.round((dUtc(b) - dUtc(a)) / 864e5); }
  function hariKe(s) { return (dUtc(s).getUTCDay() + 6) % 7; }                       // 0 = Senin
  function senin(s) { return tambahHari(s, -hariKe(s)); }
  function tambahBulan(per, n) { var y = +per.slice(0, 4), m = +per.slice(5, 7) - 1 + n; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + p2(m + 1); }
  function selisihBulan(a, b) { return (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + (+b.slice(5, 7) - +a.slice(5, 7)); }
  function hariDalam(per) { return new Date(Date.UTC(+per.slice(0, 4), +per.slice(5, 7), 0)).getUTCDate(); }
  function tglDi(per, hari) { return per + '-' + p2(Math.min(Math.max(1, hari || 1), hariDalam(per))); }     // tanggal 31 → hari terakhir
  function tglSah(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(dUtc(s)) && dUtc(s).toISOString().slice(0, 10) === s; }
  function perSah(s) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(s || ''); }
  function namaBulan(per) { return BULAN[+per.slice(5, 7) - 1] + ' ' + per.slice(0, 4); }
  function tglPanjang(s) { return HARI[hariKe(s)] + ', ' + tglPendek(s) + ' ' + s.slice(0, 4); }
  function tglPendek(s) { return +s.slice(8, 10) + ' ' + BULAN[+s.slice(5, 7) - 1]; }
  function rentangMinggu(sen) { var a = sen, b = tambahHari(sen, 6); return +a.slice(8) + (a.slice(0, 7) === b.slice(0, 7) ? '' : ' ' + BULAN[+a.slice(5, 7) - 1]) + ' - ' + tglPendek(b) + ' ' + b.slice(0, 4); }
  function seninDalam(per) { var s = senin(per + '-07'), out = []; if (s.slice(0, 7) !== per) s = tambahHari(s, 7); while (s.slice(0, 7) === per) { out.push(s); s = tambahHari(s, 7); } return out; }   // minggu dihitung ke bulan hari Seninnya
  function rupiah(n) { n = Math.round(+n || 0); return (n < 0 ? '-' : '') + 'Rp' + String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function persenTeks(p) { return String(Math.round(p * 100) / 100).replace('.', ','); }

  /* ---------------------------------------------------------------- bantu */
  function galat(kode, pesan, kolom) { var e = new Error(pesan); e.code = kode; e.fields = kolom || null; return e; }
  function salah(pesan, kolom) { var f = null; if (kolom) { f = {}; f[kolom] = pesan; } return galat('VALIDATION', pesan, f); }
  function jml(a, f) { var s = 0; for (var i = 0; i < a.length; i++) s += f ? +f(a[i]) || 0 : +a[i] || 0; return s; }
  function urutkan(a, f) { return a.slice().sort(function (x, y) { var p = f(x), q = f(y); return p < q ? -1 : p > q ? 1 : 0; }); }
  function peta(a) { var o = {}; a.forEach(function (r) { o[r.id] = r; }); return o; }
  function atur(db, k) { var r = db.get('Pengaturan', k); return r && r.nilai !== '' && !r.dihapus ? r.nilai : ATUR_BAWAAN[k]; }
  function matriks(db) { var m = {}, s = {}; try { s = JSON.parse(atur(db, 'NOTIF_MATRIKS') || '{}'); } catch (e) { s = {}; } Object.keys(KEJADIAN).forEach(function (k) { m[k] = { wa: s[k] ? !!s[k].wa : !!KEJADIAN[k].wa, email: s[k] ? !!s[k].email : !!KEJADIAN[k].email }; }); return m; }

  /* =============================================================== HITUNG */
  function saldoAkun(db) {
    var o = {}; db.all('Akun').forEach(function (a) { o[a.id] = a.saldo_awal; });
    db.all('Transaksi').forEach(function (t) { if (t.id_akun_tujuan && o[t.id_akun_tujuan] !== undefined) o[t.id_akun_tujuan] += t.jumlah; if (t.id_akun_asal && o[t.id_akun_asal] !== undefined) o[t.id_akun_asal] -= t.jumlah + t.biaya_admin; });
    return o;
  }
  function saldoPos(db) {
    var o = {}, pj = peta(db.all('Pinjam_Tabungan')); db.all('Pos_Tabungan').forEach(function (p) { o[p.id] = p.saldo_awal; });
    db.all('Transaksi').forEach(function (t) {
      var id = t.id_referensi;
      if (t.tipe === 'Setor Tabungan' && o[id] !== undefined) o[id] += t.jumlah;
      else if (t.tipe === 'Pakai Tabungan' && o[id] !== undefined) o[id] -= t.jumlah;
      else if (t.tipe === 'Pinjam Tabungan' && pj[id] && o[pj[id].id_pos] !== undefined) o[pj[id].id_pos] -= t.jumlah;
      else if (t.tipe === 'Kembalikan Tabungan' && pj[id] && o[pj[id].id_pos] !== undefined) o[pj[id].id_pos] += t.jumlah;
    });
    return o;
  }
  function sudahBayar(db, tipe) { var o = {}; db.all('Transaksi').forEach(function (t) { if (t.tipe === tipe) o[t.id_referensi] = (o[t.id_referensi] || 0) + t.jumlah; }); return o; }
  function infoCicilan(db) {
    var b = sudahBayar(db, 'Bayar Cicilan'), kali = {}; db.all('Transaksi').forEach(function (t) { if (t.tipe === 'Bayar Cicilan') kali[t.id_referensi] = (kali[t.id_referensi] || 0) + 1; });
    return db.all('Cicilan').map(function (c) { var awal = Math.min(c.total, c.sudah_dibayar * c.per_bulan), dibayar = awal + (b[c.id] || 0), sisa = Math.max(0, c.total - dibayar); return { c: c, dibayar: dibayar, sisa: sisa, kali: Math.min(c.tenor, c.sudah_dibayar + (kali[c.id] || 0)), lunas: sisa === 0 }; });
  }
  function infoPiutang(db) { var b = sudahBayar(db, 'Pelunasan Piutang'); return db.all('Piutang').map(function (p) { var d = b[p.id] || 0; return { p: p, dibayar: d, sisa: Math.max(0, p.jumlah - d), lunas: d >= p.jumlah }; }); }
  function infoPinjam(db) { var b = sudahBayar(db, 'Kembalikan Tabungan'); return db.all('Pinjam_Tabungan').map(function (p) { var d = b[p.id] || 0; return { p: p, kembali: d, sisa: Math.max(0, p.jumlah - d), lunas: d >= p.jumlah }; }); }
  function infoPos(db, hariIni) {
    var s = saldoPos(db);
    return db.all('Pos_Tabungan').map(function (p) {
      var ada = s[p.id] || 0, kurang = Math.max(0, p.target_nominal - ada), bln = p.target_tanggal ? Math.max(1, selisihBulan(hariIni.slice(0, 7), p.target_tanggal.slice(0, 7))) : 0;
      return { p: p, saldo: ada, persen: p.target_nominal ? Math.min(100, Math.floor(ada / p.target_nominal * 100)) : 0, kurang: kurang, saran: kurang && bln ? Math.ceil(kurang / bln) : 0, bulan: bln };
    });
  }
  function ringkasSaldo(db) {
    var a = saldoAkun(db), p = saldoPos(db), total = 0, sisih = 0; Object.keys(a).forEach(function (k) { total += a[k]; }); Object.keys(p).forEach(function (k) { sisih += p[k]; });
    var pi = jml(infoPiutang(db), function (x) { return x.sisa; }), ci = jml(infoCicilan(db), function (x) { return x.sisa; });
    return { akun: a, total: total, disisihkan: sisih, tersedia: total - sisih, piutang: pi, cicilan: ci, bersih: total + pi - ci };
  }

  function dalam(db, dari, sampai) { return db.all('Transaksi').filter(function (t) { return t.tanggal >= dari && t.tanggal <= sampai; }); }
  function namaKategori(db, t) {
    if (t.tipe === 'Bayar Cicilan') return 'Cicilan';
    var k = t.id_kategori && db.get('Kategori', t.id_kategori); if (k) return k.nama;
    return t.tipe === 'Pakai Tabungan' ? 'Dari tabungan' : t.tipe === 'Bayar Tagihan' ? 'Tagihan' : 'Lainnya';
  }
  /* Pemasukan, pengeluaran, tabungan, dan pengeluaran per kategori dalam satu rentang tanggal */
  function ringkas(db, dari, sampai) {
    var o = { masuk: 0, keluar: 0, setor: 0, dariPos: 0, kategori: {}, n: 0 };
    dalam(db, dari, sampai).forEach(function (t) {
      var T = TIPE[t.tipe] || {}; o.n++;
      if (T.masuk) o.masuk += t.jumlah;
      if (T.keluar) { var k = namaKategori(db, t); o.keluar += t.jumlah; o.kategori[k] = (o.kategori[k] || 0) + t.jumlah; if (t.tipe === 'Pakai Tabungan') o.dariPos += t.jumlah; }
      if (t.biaya_admin) { o.keluar += t.biaya_admin; o.kategori['Biaya admin'] = (o.kategori['Biaya admin'] || 0) + t.biaya_admin; }
      if (t.tipe === 'Setor Tabungan') o.setor += t.jumlah;
    });
    o.sisa = o.masuk - o.keluar - o.setor;
    o.daftar = Object.keys(o.kategori).map(function (k) { return { nama: k, jumlah: o.kategori[k] }; }).sort(function (a, b) { return b.jumlah - a.jumlah; });
    return o;
  }
  function ringkasBulan(db, per) { return ringkas(db, per + '-01', per + '-31'); }

  /* ---------- tagihan & cicilan satu bulan */
  function tagihanBulan(db, per, hariIni) {
    var lunas = {}, out = [];
    db.all('Transaksi').forEach(function (t) { if ((t.tipe === 'Bayar Tagihan' || t.tipe === 'Bayar Cicilan') && t.periode_ref === per) lunas[t.id_referensi] = t; });
    function tambah(jenis, r, nominal, tgl) { var b = lunas[r.id]; out.push({ jenis: jenis, id: r.id, nama: r.nama, nominal: b ? b.jumlah : nominal, tanggal: tgl, id_akun: r.id_akun, lunas: !!b, trx: b ? b.id : '', status: b ? 'Lunas' : tgl < hariIni ? 'Terlambat' : 'Menunggu' }); }
    db.all('Tagihan').forEach(function (r) {
      if (!lunas[r.id] && (!r.aktif || (r.mulai && per < r.mulai) || (r.frekuensi === 'Tahunan' && +per.slice(5) !== r.bulan))) return;
      tambah('Tagihan', r, r.nominal, tglDi(per, r.hari));
    });
    infoCicilan(db).forEach(function (x) {
      var c = x.c, ke = selisihBulan(c.tanggal_mulai.slice(0, 7), per) + 1;
      if (!lunas[c.id] && (ke < 1 || ke <= c.sudah_dibayar || ke > c.tenor || x.lunas)) return;
      tambah('Cicilan', c, Math.min(c.per_bulan, x.sisa || c.per_bulan), tglDi(per, c.hari));
    });
    return urutkan(out, function (x) { return x.tanggal + x.nama; });
  }
  function tagihanDekat(db, hariIni, hari) {
    var per = hariIni.slice(0, 7), batas = tambahHari(hariIni, hari);
    return tagihanBulan(db, per, hariIni).concat(tagihanBulan(db, tambahBulan(per, 1), hariIni)).filter(function (t) { return !t.lunas && t.tanggal <= batas; });
  }

  /* ---------- budget bulanan (PRD 5.3) */
  function pakaiEmber(db, per) {
    var o = { Bills: 0, Spending: 0, Potongan: 0, kategori: {} };
    dalam(db, per + '-01', per + '-31').forEach(function (t) {
      var T = TIPE[t.tipe] || {}, k = t.id_kategori && db.get('Kategori', t.id_kategori), e = T.ember;
      if (e) { if (e === 'Spending' && k && (k.grup === 'Bills' || k.grup === 'Potongan')) e = k.grup; o[e] += t.jumlah; if (e === 'Spending') o.kategori[t.id_kategori] = (o.kategori[t.id_kategori] || 0) + t.jumlah; }
      if (t.biaya_admin) { o.Spending += t.biaya_admin; o.kategori[KAT_ADMIN] = (o.kategori[KAT_ADMIN] || 0) + t.biaya_admin; }
    });
    return o;
  }
  function budget(db, per, hariIni) {
    var baris = db.all('Budget_Bulanan').filter(function (r) { return r.periode === per; }), bag = function (b) { return urutkan(baris.filter(function (r) { return r.bagian === b; }), function (r) { return r.urutan; }); };
    var inc = bag('Income')[0], tercatat = ringkasBulan(db, per).masuk, basis = inc && inc.nama === 'Perkiraan' ? 'Perkiraan' : 'Tercatat';
    return hitungBudget({ basis: basis, perkiraan: inc ? inc.nominal : 0, tercatat: tercatat, dikunci: !!(inc && inc.dikunci), ada: baris.length > 0,
      potongan: bag('Potongan').map(function (r) { return { nama: r.nama, persen: r.persentase }; }),
      pembagian: bag('Pembagian').map(function (r) { return { nama: r.nama, persen: r.persentase }; }),
      sumber: { Bills: (bag('Alokasi').filter(function (r) { return r.nama === 'Bills'; })[0] || {}).sumber || 1, Spending: (bag('Alokasi').filter(function (r) { return r.nama === 'Spending'; })[0] || {}).sumber || 2 }
    }, jml(tagihanBulan(db, per, hariIni), function (t) { return t.nominal; }), pakaiEmber(db, per));
  }
  /* Murni: dipakai layar saat angka sedang diketik, sebelum disimpan */
  function hitungBudget(b, totalTagihan, ember) {
    b.income = b.basis === 'Perkiraan' ? b.perkiraan : b.tercatat;
    b.potongan.forEach(function (r) { r.jumlah = Math.round(b.income * r.persen / 100); });
    b.totalPotongan = jml(b.potongan, function (r) { return r.jumlah; }); b.persenPotongan = jml(b.potongan, function (r) { return r.persen; });
    b.net = b.income - b.totalPotongan;
    while (b.pembagian.length < 3) b.pembagian.push({ nama: ['Kebutuhan', 'Keinginan', 'Tabungan'][b.pembagian.length], persen: b.ada ? 0 : [50, 30, 20][b.pembagian.length] });
    b.persenBagi = jml(b.pembagian, function (r) { return r.persen; }); b.pas = Math.abs(b.persenBagi - 100) < 0.001;
    b.pembagian.forEach(function (r) { r.jumlah = Math.round(b.net * r.persen / 100); });
    if (b.pas) b.pembagian[2].jumlah = b.net - b.pembagian[0].jumlah - b.pembagian[1].jumlah;       // selisih pembulatan masuk baris terakhir
    var dana = function (i) { return (b.pembagian[i - 1] || {}).jumlah || 0; }, sama = b.sumber.Bills === b.sumber.Spending;
    var bills = sama ? totalTagihan : dana(b.sumber.Bills), sp = sama ? Math.max(0, dana(b.sumber.Spending) - totalTagihan) : dana(b.sumber.Spending);
    b.alokasi = [['Bills', bills], ['Spending', sp]].map(function (x) { var pakai = ember[x[0]] || 0; return { nama: x[0], sumber: b.sumber[x[0]], jumlah: x[1], terpakai: pakai, sisa: x[1] - pakai, persen: x[1] ? Math.round(pakai / x[1] * 100) : 0 }; });
    b.totalTagihan = totalTagihan; b.kurangTagihan = Math.max(0, totalTagihan - (sama ? dana(b.sumber.Bills) : bills));
    return b;
  }
  function budgetKategori(db, per) {
    var pakai = pakaiEmber(db, per).kategori, bud = {}; db.all('Budget_Kategori').forEach(function (r) { if (r.periode === per) bud[r.id_kategori] = r.nominal; });
    return db.all('Kategori').filter(function (k) { return k.grup === 'Spending' && (k.aktif || pakai[k.id]); }).map(function (k) {
      var b = bud[k.id] || 0, p = pakai[k.id] || 0, persen = b ? Math.round(p / b * 100) : 0, ambang = k.ambang || 80;
      return { k: k, budget: b, terpakai: p, sisa: b - p, persen: persen, tingkat: !b ? '' : p >= b ? 'habis' : p / b * 100 >= ambang ? 'awas' : 'aman' };
    });
  }

  /* ---------- daftar belanja (PRD 5.4) */
  function idDaftar(jenis, periode) { return (jenis === 'Bulanan' ? 'BLJ-B-' : 'BLJ-M-') + periode; }
  function infoBelanja(db, id) {
    var it = urutkan(db.all('Item_Belanja').filter(function (i) { return i.id_daftar === id; }), function (i) { return i.urutan; }), d = db.get('Daftar_Belanja', id), bud = d && !d.dihapus ? d.budget : 0;
    var kira = 0, beli = 0, catat = 0; it.forEach(function (i) { var h = Math.round(i.jumlah * i.harga), a = i.harga_asli || h; kira += h; if (i.dibeli) beli += a; if (i.id_transaksi) catat += a; });
    return { d: d && !d.dihapus ? d : null, item: it, budget: bud, perkiraan: kira, belanja: beli, tercatat: catat, sisa: bud - beli, persen: bud ? Math.round(beli / bud * 100) : 0, lebih: bud ? Math.max(0, kira - bud) : 0, belum: it.filter(function (i) { return !i.dibeli; }).length, siap: it.filter(function (i) { return i.dibeli && !i.id_transaksi; }) };
  }
  function budgetMinggu(db, sen) {                            // budget minggu itu, atau budget minggu terakhir yang pernah diisi
    var r = db.get('Daftar_Belanja', idDaftar('Mingguan', sen)); if (r && !r.dihapus) return r.budget;
    var lama = urutkan(db.all('Daftar_Belanja').filter(function (d) { return d.jenis === 'Mingguan' && d.periode < sen; }), function (d) { return d.periode; }).pop(); return lama ? lama.budget : 0;
  }
  function totalBelanja(db, per) {
    var b = db.get('Daftar_Belanja', idDaftar('Bulanan', per)), sen = seninDalam(per), bl = b && !b.dihapus ? b.budget : 0, mg = jml(sen, function (s) { return budgetMinggu(db, s); });
    var pakai = infoBelanja(db, idDaftar('Bulanan', per)).belanja + jml(sen, function (s) { return infoBelanja(db, idDaftar('Mingguan', s)).belanja; });
    return { bulanan: bl, mingguan: mg, minggu: sen.length, total: bl + mg, terpakai: pakai };
  }

  /* ---------- planner */
  function harian(db, tgl) { var r = db.get('Harian', tgl); return r && !r.dihapus ? r : rapikan('Harian', { id: tgl }); }
  function jadwal(db, dari, sampai) { return urutkan(db.all('Jadwal').filter(function (j) { return j.tanggal >= dari && j.tanggal <= sampai; }), function (j) { return j.tanggal + (j.jam_mulai || '99') + j.kegiatan; }); }
  function prioritas(db, tingkat, periode) { return urutkan(db.all('Prioritas').filter(function (p) { return p.tingkat === tingkat && p.periode === periode; }), function (p) { return p.urutan; }); }
  function moodRentang(db, dari, sampai) {
    var n = [0, 0, 0, 0, 0, 0], tot = 0, jum = 0; db.all('Harian').forEach(function (h) { if (h.id >= dari && h.id <= sampai && h.mood) { n[h.mood]++; tot += h.mood; jum++; } });
    var top = 0; for (var i = 5; i > 0; i--) if (n[i] > (n[top] || 0)) top = i; return { n: n, jumlah: jum, rata: jum ? tot / jum : 0, terbanyak: top };
  }
  function moodTahun(db, th) {
    var bl = BULAN.map(function (x, i) { return moodRentang(db, th + '-' + p2(i + 1) + '-01', th + '-' + p2(i + 1) + '-31'); }), all = moodRentang(db, th + '-01-01', th + '-12-31'), baik = -1, berat = -1;
    bl.forEach(function (m, i) { if (m.jumlah < 3) return; if (baik < 0 || m.rata > bl[baik].rata) baik = i; if (berat < 0 || m.rata < bl[berat].rata) berat = i; });
    return { bulan: bl, semua: all, terbaik: baik, terberat: berat === baik ? -1 : berat };
  }
  function ringkasPlanner(db, dari, sampai) {
    var j = jadwal(db, dari, sampai), target = +atur(db, 'TARGET_GELAS') || 10, isi = db.all('Harian').filter(function (h) { return h.id >= dari && h.id <= sampai; });
    return { kegiatan: j.length, selesai: j.filter(function (x) { return x.selesai; }).length, persen: j.length ? Math.round(j.filter(function (x) { return x.selesai; }).length / j.length * 100) : 0, hariAir: isi.filter(function (h) { return h.gelas >= target; }).length, hariIsi: isi.length, gelas: jml(isi, function (h) { return h.gelas; }), mood: moodRentang(db, dari, sampai), jurnal: isi.filter(function (h) { return h.jurnal; }).length };
  }
  /* Usulan motivasi untuk tahun depan: berdasarkan suasana hati dan prioritas yang tercapai */
  function usulMotivasi(db, th) {
    var m = moodTahun(db, th).semua, p = prioritas(db, 'Tahunan', String(th)), sel = p.filter(function (x) { return x.selesai; }).length, depan = +th + 1, a, b;
    if (!m.jumlah) a = 'Mulai ' + depan + ' dengan mencatat satu hal baik setiap hari.';
    else if (m.rata >= 4) a = 'Tahun ' + th + ' banyak diisi hari yang baik. Bawa kebiasaan yang membuatmu tenang ke ' + depan + '.';
    else if (m.rata >= 3) a = 'Tahun ' + th + ' berjalan cukup seimbang. Di ' + depan + ', sisakan lebih banyak waktu untuk hal yang kamu sukai.';
    else a = 'Tahun ' + th + ' tidak mudah, dan kamu tetap sampai di sini. Di ' + depan + ', mulai dari langkah kecil dan beri dirimu waktu istirahat.';
    if (!p.length) b = 'Tulis tiga prioritas agar arahnya jelas.';
    else if (sel === p.length) b = 'Semua prioritasmu tercapai, jadi berani pasang target yang lebih besar.';
    else if (sel) b = sel + ' dari ' + p.length + ' prioritas sudah tercapai. Lanjutkan sisanya satu per satu.';
    else b = 'Pilih satu prioritas saja dulu dan selesaikan sampai tuntas.';
    return a + ' ' + b;
  }

  /* ---------- pengingat di aplikasi */
  function peringatan(db, hariIni, jam) {
    var out = [], per = hariIni.slice(0, 7);
    budgetKategori(db, per).forEach(function (b) { if (b.tingkat === 'awas' || b.tingkat === 'habis') out.push({ kunci: 'bud|' + per + '|' + b.k.id + '|' + b.tingkat, tingkat: b.tingkat === 'habis' ? 'bahaya' : 'awas', judul: 'Budget ' + b.k.nama + ' ' + b.persen + '%', isi: b.tingkat === 'habis' ? 'Terpakai ' + rupiah(b.terpakai) + ' dari ' + rupiah(b.budget) : 'Sisa ' + rupiah(b.sisa), href: '#/keuangan/budget' }); });
    [['Bulanan', per], ['Mingguan', senin(hariIni)]].forEach(function (x) { var i = infoBelanja(db, idDaftar(x[0], x[1])); if (!i.budget) return;
      if (i.persen >= 80) out.push({ kunci: 'blj|' + x[1] + '|' + (i.persen >= 100 ? 100 : 80), tingkat: i.persen >= 100 ? 'bahaya' : 'awas', judul: 'Belanja ' + x[0].toLowerCase() + ' ' + i.persen + '% dari budget', isi: 'Sisa ' + rupiah(i.sisa), href: '#/keuangan/belanja' });
      else if (i.lebih) out.push({ kunci: 'blk|' + x[1], tingkat: 'awas', judul: 'Rencana belanja ' + x[0].toLowerCase() + ' lebih ' + rupiah(i.lebih), isi: 'Perkiraan ' + rupiah(i.perkiraan) + ' dari budget ' + rupiah(i.budget), href: '#/keuangan/belanja' }); });
    tagihanDekat(db, hariIni, 3).forEach(function (t) { var s = selisihHari(hariIni, t.tanggal); out.push({ kunci: 'tag|' + t.id + '|' + t.tanggal, tingkat: s < 0 ? 'bahaya' : 'awas', judul: t.nama + ' ' + rupiah(t.nominal), isi: s < 0 ? 'Terlambat ' + -s + ' hari' : s === 0 ? 'Jatuh tempo hari ini' : 'Jatuh tempo ' + s + ' hari lagi', href: '#/keuangan/' + (t.jenis === 'Cicilan' ? 'cicilan' : 'tagihan') }); });
    infoPiutang(db).forEach(function (x) { if (!x.lunas && x.p.jatuh_tempo && x.p.jatuh_tempo <= hariIni) out.push({ kunci: 'piu|' + x.p.id, tingkat: 'info', judul: 'Piutang ' + x.p.nama + ' ' + rupiah(x.sisa), isi: 'Jatuh tempo ' + tglPendek(x.p.jatuh_tempo), href: '#/keuangan/piutang' }); });
    infoPinjam(db).forEach(function (x) { if (!x.lunas && x.p.target_kembali && x.p.target_kembali <= hariIni) out.push({ kunci: 'pjm|' + x.p.id, tingkat: 'info', judul: 'Kembalikan ke tabungan ' + rupiah(x.sisa), isi: 'Target ' + tglPendek(x.p.target_kembali), href: '#/keuangan/pinjam' }); });
    if (jam) { var j = jadwal(db, hariIni, hariIni).filter(function (x) { return !x.selesai && x.jam_mulai && x.jam_mulai >= jam; })[0]; if (j) out.push({ kunci: 'jdw|' + j.id, tingkat: 'info', judul: j.jam_mulai.replace(':', '.') + ' ' + j.kegiatan, isi: 'Kegiatan berikutnya hari ini', href: '#/planner/harian' }); }
    return out;
  }

  /* ================================================================ TULIS
     ctx = { db:{all,get,insert,update}, uuid(), now(), hariIni() }. Aturan: periksa semua dulu, baru ubah; sisipan baris baru didahulukan. */
  function teks(v, n) { return String(v === null || v === undefined ? '' : v).replace(/\s+$/, '').slice(0, n || 200); }
  function uang(v, nama, kolom, bolehNol) { var n = Math.round(Number(v)); if (!isFinite(n) || n < 0 || n > 1e12 || (!bolehNol && n === 0)) throw salah(nama + (bolehNol ? ' tidak boleh negatif.' : ' harus lebih dari 0.'), kolom); return n; }
  function bulat(v, a, b, nama, kolom) { var n = Math.round(Number(v)); if (!isFinite(n) || n < a || n > b) throw salah(nama + ' harus ' + a + ' sampai ' + b + '.', kolom); return n; }
  function wajib(v, nama, kolom, n) { v = teks(v, n).trim(); if (!v) throw salah(nama + ' wajib diisi.', kolom); return v; }
  function pilih(v, daftar, nama, kolom) { if (daftar.indexOf(v) < 0) throw salah('Pilih ' + nama + '.', kolom); return v; }
  function tgl(v, nama, kolom, boleh) { if (boleh && !v) return ''; if (!tglSah(v)) throw salah(nama + ' tidak sah.', kolom); return v; }
  function jamSah(v, nama, kolom) { if (!v) return ''; if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw salah(nama + ' tidak sah.', kolom); return v; }
  function ada(ctx, t, id, nama, kolom) { var r = id && ctx.db.get(t, id); if (!r || r.dihapus) throw salah('Pilih ' + nama + '.', kolom); return r; }
  function punya(ctx, t, id) { var r = id && ctx.db.get(t, id); if (!r || r.dihapus) throw galat('NOT_FOUND', 'Data tidak ditemukan. Mungkin sudah dihapus.'); return r; }
  function simpan(ctx, t, id, isi) {                              // tambah atau ubah satu baris
    if (id && ctx.db.get(t, id)) { isi.dihapus = ''; ctx.db.update(t, id, isi); return id; }
    var r = rapikan(t, isi); r.id = id || ctx.uuid(); ctx.db.insert(t, [r]); return r.id;
  }
  function trx(ctx, isi) { var r = rapikan('Transaksi', isi); r.id = ctx.uuid(); r.dibuat_pada = r.diubah_pada = ctx.now(); ctx.db.insert('Transaksi', [r]); return r.id; }
  /* Batas untuk pembayaran bertahap. kecuali = transaksi yang sedang diubah */
  function cekBatas(ctx, tipe, ref, jumlah, kecuali) {
    var lama = kecuali ? kecuali.jumlah : 0, x;
    if (tipe === 'Bayar Cicilan') { x = infoCicilan(ctx.db).filter(function (i) { return i.c.id === ref; })[0]; if (x && jumlah > x.sisa + lama) throw salah('Melebihi sisa cicilan. Sisa yang benar ' + rupiah(x.sisa + lama) + '.', 'jumlah'); }
    if (tipe === 'Pelunasan Piutang') { x = infoPiutang(ctx.db).filter(function (i) { return i.p.id === ref; })[0]; if (x && jumlah > x.sisa + lama) throw salah('Melebihi sisa piutang. Sisa yang benar ' + rupiah(x.sisa + lama) + '.', 'jumlah'); }
    if (tipe === 'Kembalikan Tabungan') { x = infoPinjam(ctx.db).filter(function (i) { return i.p.id === ref; })[0]; if (x && jumlah > x.sisa + lama) throw salah('Melebihi sisa pinjaman. Sisa yang benar ' + rupiah(x.sisa + lama) + '.', 'jumlah'); }
    if (tipe === 'Pakai Tabungan') { var s = saldoPos(ctx.db)[ref] || 0; if (jumlah > s + lama) throw salah('Melebihi saldo pos tabungan (' + rupiah(s + lama) + ').', 'jumlah'); }
  }

  var A = {};
  /* ---------- akun & kategori */
  A['akun.simpan'] = function (ctx, p) {
    var isi = { nama: wajib(p.nama, 'Nama akun', 'nama', 40), jenis: pilih(p.jenis, ['Bank', 'E-wallet', 'Tunai'], 'jenis akun', 'jenis'), saldo_awal: Math.round(Number(p.saldo_awal) || 0), tanggal_saldo_awal: tgl(p.tanggal_saldo_awal || ctx.hariIni(), 'Tanggal saldo awal', 'tanggal_saldo_awal'), warna: teks(p.warna, 20), aktif: 1 };
    return { id: simpan(ctx, 'Akun', p.id, isi) };
  };
  A['kategori.simpan'] = function (ctx, p) {
    return { id: simpan(ctx, 'Kategori', p.id, { nama: wajib(p.nama, 'Nama kategori', 'nama', 40), grup: pilih(p.grup, ['Spending', 'Bills', 'Potongan', 'Pemasukan'], 'grup', 'grup'), ikon: teks(p.ikon, 30), warna: teks(p.warna, 20), ambang: bulat(p.ambang || 80, 1, 100, 'Ambang notifikasi', 'ambang'), aktif: 1 }) };
  };

  /* ---------- transaksi */
  A['transaksi.simpan'] = function (ctx, p) {
    var lama = p.id ? ctx.db.get('Transaksi', p.id) : null; if (p.id && lama && lama.dihapus) lama = null;
    var tipe = lama ? lama.tipe : p.tipe, manual = TIPE_MANUAL.indexOf(tipe) > -1, T = TIPE[tipe];
    if (!T || (!lama && !manual)) throw salah('Pilih tipe transaksi.', 'tipe');
    var isi = { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: tipe, jumlah: uang(p.jumlah, 'Jumlah', 'jumlah'), biaya_admin: uang(p.biaya_admin || 0, 'Biaya admin', 'biaya_admin', true), catatan: teks(p.catatan, 300), pihak: teks(p.pihak, 60) };
    if (tipe === 'Penyesuaian') {
      if (!!p.id_akun_asal === !!p.id_akun_tujuan) throw salah('Pilih akun yang disesuaikan.', 'id_akun_asal');
      isi.id_akun_asal = p.id_akun_asal ? ada(ctx, 'Akun', p.id_akun_asal, 'akun').id : ''; isi.id_akun_tujuan = p.id_akun_tujuan ? ada(ctx, 'Akun', p.id_akun_tujuan, 'akun').id : '';
    } else {
      if (T.akun.indexOf('a') > -1) isi.id_akun_asal = ada(ctx, 'Akun', p.id_akun_asal, T.akun === 'at' ? 'akun asal' : 'akun pembayaran', 'id_akun_asal').id;
      if (T.akun.indexOf('t') > -1) isi.id_akun_tujuan = ada(ctx, 'Akun', p.id_akun_tujuan, T.akun === 'at' ? 'akun tujuan' : 'akun penerima', 'id_akun_tujuan').id;
      if (tipe === 'Transfer' && isi.id_akun_asal === isi.id_akun_tujuan) throw salah('Akun asal dan tujuan tidak boleh sama.', 'id_akun_tujuan');
    }
    if (tipe === 'Pengeluaran' || tipe === 'Transfer ke Orang Lain') { var k = ada(ctx, 'Kategori', p.id_kategori, 'kategori', 'id_kategori'); if (k.grup === 'Pemasukan') throw salah('Pilih kategori pengeluaran.', 'id_kategori'); isi.id_kategori = k.id; }
    if (tipe === 'Pemasukan') { isi.sifat = pilih(p.sifat || 'Tidak Tetap', ['Tetap', 'Tidak Tetap'], 'sifat pemasukan', 'sifat'); isi.id_kategori = p.id_kategori ? ada(ctx, 'Kategori', p.id_kategori, 'sumber pemasukan', 'id_kategori').id : ''; }
    if (tipe !== 'Transfer' && tipe !== 'Transfer ke Orang Lain') isi.biaya_admin = lama && !manual ? lama.biaya_admin : 0;
    if (p.bukti !== undefined) isi.bukti = teks(p.bukti, 100);
    if (lama) {
      if (/^BLJ-/.test(lama.id_referensi) && isi.jumlah !== lama.jumlah) throw salah('Jumlahnya berasal dari Daftar Belanja. Hapus transaksi ini lalu catat ulang dari Daftar Belanja.', 'jumlah');
      if (!manual) { cekBatas(ctx, tipe, lama.id_referensi, isi.jumlah, lama); if ((tipe === 'Cicilan Baru' || tipe === 'Piutang Baru' || tipe === 'Pinjam Tabungan') && isi.jumlah !== lama.jumlah) throw salah('Jumlahnya diubah dari halaman asalnya, bukan dari Riwayat.', 'jumlah'); }
      if (tipe === 'Setor Tabungan' && (saldoPos(ctx.db)[lama.id_referensi] || 0) - lama.jumlah + isi.jumlah < 0) throw salah('Sebagian uang di pos ini sudah dipakai, jadi setorannya tidak bisa sekecil itu.', 'jumlah');
      isi.diubah_pada = ctx.now(); ctx.db.update('Transaksi', lama.id, isi); return { id: lama.id };
    }
    return { id: trx(ctx, isi) };
  };
  A['transaksi.hapus'] = function (ctx, p) {
    var t = punya(ctx, 'Transaksi', p.id);
    if (t.tipe === 'Piutang Baru' || t.tipe === 'Cicilan Baru' || t.tipe === 'Pinjam Tabungan') throw galat('VALIDATION', 'Hapus dari halaman ' + ({ 'Piutang Baru': 'Piutang', 'Cicilan Baru': 'Cicilan', 'Pinjam Tabungan': 'Pinjam Tabungan' })[t.tipe] + ' agar catatannya ikut terhapus.');
    var pos = t.tipe === 'Setor Tabungan' ? t.id_referensi : t.tipe === 'Kembalikan Tabungan' ? (ctx.db.get('Pinjam_Tabungan', t.id_referensi) || {}).id_pos : '';
    if (pos && (saldoPos(ctx.db)[pos] || 0) < t.jumlah) throw galat('VALIDATION', 'Sebagian uang ini sudah dipakai dari pos tabungan, jadi setorannya tidak bisa dihapus.');
    ctx.db.update('Transaksi', t.id, { dihapus: ctx.now() });
    ctx.db.all('Item_Belanja').forEach(function (i) { if (i.id_transaksi === t.id) ctx.db.update('Item_Belanja', i.id, { id_transaksi: '' }); });
    return { id: t.id };
  };
  A['transaksi.pulihkan'] = function (ctx, p) { var t = ctx.db.get('Transaksi', p.id); if (!t) throw galat('NOT_FOUND', 'Data tidak ditemukan.'); if (t.id_referensi && /^BLJ-/.test(t.id_referensi)) throw galat('VALIDATION', 'Transaksi belanja dicatat ulang dari Daftar Belanja.'); cekBatas(ctx, t.tipe, t.id_referensi, t.jumlah); ctx.db.update('Transaksi', t.id, { dihapus: '' }); return { id: t.id }; };
  A['transaksi.bukti'] = function (ctx, p) { ctx.db.update('Transaksi', punya(ctx, 'Transaksi', p.id).id, { bukti: teks(p.bukti, 100) }); return { id: p.id }; };

  /* ---------- tagihan & cicilan */
  A['tagihan.simpan'] = function (ctx, p) {
    var fr = pilih(p.frekuensi || 'Bulanan', ['Bulanan', 'Tahunan'], 'frekuensi', 'frekuensi');
    var isi = { nama: wajib(p.nama, 'Nama tagihan', 'nama', 60), nominal: uang(p.nominal, 'Nominal', 'nominal'), hari: bulat(p.hari, 1, 31, 'Tanggal jatuh tempo', 'hari'), frekuensi: fr, bulan: fr === 'Tahunan' ? bulat(p.bulan, 1, 12, 'Bulan', 'bulan') : 0, id_kategori: p.id_kategori ? ada(ctx, 'Kategori', p.id_kategori, 'kategori', 'id_kategori').id : '', id_akun: p.id_akun ? ada(ctx, 'Akun', p.id_akun, 'akun', 'id_akun').id : '', aktif: p.aktif === 0 ? 0 : 1, kalender: '' };
    if (!p.id || !ctx.db.get('Tagihan', p.id)) isi.mulai = perSah(p.mulai) ? p.mulai : ctx.hariIni().slice(0, 7);
    return { id: simpan(ctx, 'Tagihan', p.id, isi) };
  };
  function sudahLunas(ctx, id, per) { return ctx.db.all('Transaksi').some(function (t) { return t.id_referensi === id && t.periode_ref === per && (t.tipe === 'Bayar Tagihan' || t.tipe === 'Bayar Cicilan'); }); }
  A['tagihan.bayar'] = function (ctx, p) {
    var r = punya(ctx, 'Tagihan', p.id); if (!perSah(p.periode)) throw salah('Periode tidak sah.');
    if (sudahLunas(ctx, r.id, p.periode)) throw galat('VALIDATION', r.nama + ' bulan ' + namaBulan(p.periode) + ' sudah dibayar.');
    return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Bayar Tagihan', jumlah: uang(p.jumlah, 'Jumlah', 'jumlah'), id_akun_asal: ada(ctx, 'Akun', p.id_akun, 'akun pembayaran', 'id_akun').id, id_kategori: r.id_kategori, id_referensi: r.id, periode_ref: p.periode, catatan: teks(p.catatan, 300) || r.nama }) };
  };
  A['cicilan.simpan'] = function (ctx, p) {
    var lama = p.id && ctx.db.get('Cicilan', p.id), bentuk = lama ? lama.bentuk : pilih(p.bentuk, ['Barang', 'Uang tunai'], 'bentuk cicilan', 'bentuk');
    var isi = { nama: wajib(p.nama, 'Nama cicilan', 'nama', 60), pemberi: teks(p.pemberi, 60), bentuk: bentuk, per_bulan: uang(p.per_bulan, 'Cicilan per bulan', 'per_bulan'), tenor: bulat(p.tenor, 1, 600, 'Tenor', 'tenor'), tanggal_mulai: tgl(p.tanggal_mulai || ctx.hariIni(), 'Bulan pertama', 'tanggal_mulai'), sudah_dibayar: bulat(p.sudah_dibayar || 0, 0, 600, 'Sudah dibayar', 'sudah_dibayar'), id_akun: p.id_akun ? ada(ctx, 'Akun', p.id_akun, 'akun', 'id_akun').id : '', kalender: '' };
    isi.hari = bulat(p.hari || +isi.tanggal_mulai.slice(8), 1, 31, 'Tanggal jatuh tempo', 'hari');
    isi.total = uang(p.total || isi.per_bulan * isi.tenor, 'Total', 'total'); if (isi.sudah_dibayar >= isi.tenor) throw salah('Bulan yang sudah dibayar harus kurang dari tenor.', 'sudah_dibayar');
    if (lama) { var b = sudahBayar(ctx.db, 'Bayar Cicilan')[lama.id] || 0; if (isi.total < b + isi.sudah_dibayar * isi.per_bulan) throw salah('Total lebih kecil dari yang sudah dibayar.', 'total'); }
    var terima = !lama && bentuk === 'Uang tunai' ? { akun: ada(ctx, 'Akun', p.id_akun_terima, 'akun penerima uang', 'id_akun_terima').id, jumlah: uang(p.uang_diterima || isi.total, 'Uang diterima', 'uang_diterima') } : null;
    var id = simpan(ctx, 'Cicilan', p.id, isi);
    if (terima) trx(ctx, { tanggal: isi.tanggal_mulai <= ctx.hariIni() ? isi.tanggal_mulai : ctx.hariIni(), tipe: 'Cicilan Baru', jumlah: terima.jumlah, id_akun_tujuan: terima.akun, id_referensi: id, pihak: isi.pemberi, catatan: 'Pinjaman ' + isi.nama });
    return { id: id };
  };
  A['cicilan.bayar'] = function (ctx, p) {
    var c = punya(ctx, 'Cicilan', p.id), j = uang(p.jumlah, 'Jumlah', 'jumlah'); if (!perSah(p.periode)) throw salah('Periode tidak sah.');
    if (sudahLunas(ctx, c.id, p.periode)) throw galat('VALIDATION', 'Cicilan ' + c.nama + ' bulan ' + namaBulan(p.periode) + ' sudah dibayar.');
    cekBatas(ctx, 'Bayar Cicilan', c.id, j);
    return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Bayar Cicilan', jumlah: j, id_akun_asal: ada(ctx, 'Akun', p.id_akun, 'akun pembayaran', 'id_akun').id, id_referensi: c.id, periode_ref: p.periode, pihak: c.pemberi, catatan: teks(p.catatan, 300) || 'Cicilan ' + c.nama }) };
  };

  /* ---------- tabungan */
  A['pos.simpan'] = function (ctx, p) {
    var isi = { nama: wajib(p.nama, 'Nama pos', 'nama', 60), jenis: pilih(p.jenis, JENIS_POS, 'jenis pos', 'jenis'), target_nominal: uang(p.target_nominal || 0, 'Target', 'target_nominal', true), target_tanggal: tgl(p.target_tanggal, 'Tanggal target', 'target_tanggal', true), id_akun: ada(ctx, 'Akun', p.id_akun, 'akun penyimpanan', 'id_akun').id, saldo_awal: uang(p.saldo_awal || 0, 'Saldo awal', 'saldo_awal', true), setoran_rutin: uang(p.setoran_rutin || 0, 'Setoran rutin', 'setoran_rutin', true), aktif: 1 };
    if (isi.jenis !== JENIS_POS[0] && !isi.target_nominal) throw salah('Target wajib diisi untuk ' + isi.jenis + '.', 'target_nominal');
    var lama = p.id && ctx.db.get('Pos_Tabungan', p.id); if (lama && (saldoPos(ctx.db)[lama.id] || 0) - lama.saldo_awal + isi.saldo_awal < 0) throw salah('Saldo awal terlalu kecil karena sebagian sudah dipakai.', 'saldo_awal');
    return { id: simpan(ctx, 'Pos_Tabungan', p.id, isi) };
  };
  A['pos.setor'] = function (ctx, p) { var o = punya(ctx, 'Pos_Tabungan', p.id); return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Setor Tabungan', jumlah: uang(p.jumlah, 'Jumlah', 'jumlah'), id_akun_asal: ada(ctx, 'Akun', p.id_akun, 'akun asal', 'id_akun').id, id_akun_tujuan: o.id_akun, id_referensi: o.id, catatan: teks(p.catatan, 300) || 'Setor ' + o.nama }) }; };
  A['pos.pakai'] = function (ctx, p) { var o = punya(ctx, 'Pos_Tabungan', p.id), j = uang(p.jumlah, 'Jumlah', 'jumlah'); cekBatas(ctx, 'Pakai Tabungan', o.id, j); return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Pakai Tabungan', jumlah: j, id_akun_asal: o.id_akun, id_kategori: p.id_kategori ? ada(ctx, 'Kategori', p.id_kategori, 'kategori', 'id_kategori').id : '', id_referensi: o.id, catatan: teks(p.catatan, 300) || 'Pakai ' + o.nama }) }; };
  A['pinjam.simpan'] = function (ctx, p) {
    var o = ada(ctx, 'Pos_Tabungan', p.id_pos, 'pos tabungan', 'id_pos'), j = uang(p.jumlah, 'Jumlah', 'jumlah'), s = saldoPos(ctx.db)[o.id] || 0; if (j > s) throw salah('Melebihi saldo pos tabungan (' + rupiah(s) + ').', 'jumlah');
    var ak = ada(ctx, 'Akun', p.id_akun || o.id_akun, 'akun tujuan', 'id_akun'), t = tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), kembali = tgl(p.target_kembali, 'Target kembali', 'target_kembali', true), perlu = teks(p.keperluan, 200);
    var id = simpan(ctx, 'Pinjam_Tabungan', '', { id_pos: o.id, jumlah: j, tanggal: t, keperluan: perlu, target_kembali: kembali });
    trx(ctx, { tanggal: t, tipe: 'Pinjam Tabungan', jumlah: j, id_akun_asal: o.id_akun, id_akun_tujuan: ak.id, id_referensi: id, catatan: perlu || 'Pinjam dari ' + o.nama }); return { id: id };
  };
  A['pinjam.kembali'] = function (ctx, p) { var x = punya(ctx, 'Pinjam_Tabungan', p.id), o = ctx.db.get('Pos_Tabungan', x.id_pos), j = uang(p.jumlah, 'Jumlah', 'jumlah'); cekBatas(ctx, 'Kembalikan Tabungan', x.id, j); return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Kembalikan Tabungan', jumlah: j, id_akun_asal: ada(ctx, 'Akun', p.id_akun, 'akun asal', 'id_akun').id, id_akun_tujuan: o.id_akun, id_referensi: x.id, catatan: 'Kembalikan ke ' + o.nama }) }; };

  /* ---------- piutang */
  A['piutang.simpan'] = function (ctx, p) {
    var lama = p.id && ctx.db.get('Piutang', p.id), isi = { nama: wajib(p.nama, 'Nama peminjam', 'nama', 60), jumlah: uang(p.jumlah, 'Jumlah', 'jumlah'), tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), jatuh_tempo: tgl(p.jatuh_tempo, 'Jatuh tempo', 'jatuh_tempo', true), catatan: teks(p.catatan, 300) };
    if (isi.jatuh_tempo && isi.jatuh_tempo < isi.tanggal) throw salah('Jatuh tempo tidak boleh sebelum tanggal pinjam.', 'jatuh_tempo');
    if (lama) {
      var d = sudahBayar(ctx.db, 'Pelunasan Piutang')[lama.id] || 0; if (isi.jumlah < d) throw salah('Jumlah lebih kecil dari yang sudah dilunasi (' + rupiah(d) + ').', 'jumlah');
      var t = ctx.db.all('Transaksi').filter(function (x) { return x.tipe === 'Piutang Baru' && x.id_referensi === lama.id; })[0]; ctx.db.update('Piutang', lama.id, isi); if (t) ctx.db.update('Transaksi', t.id, { jumlah: isi.jumlah, tanggal: isi.tanggal, pihak: isi.nama, diubah_pada: ctx.now() }); return { id: lama.id };
    }
    var ak = ada(ctx, 'Akun', p.id_akun, 'akun asal', 'id_akun'), id = simpan(ctx, 'Piutang', '', isi);
    trx(ctx, { tanggal: isi.tanggal, tipe: 'Piutang Baru', jumlah: isi.jumlah, id_akun_asal: ak.id, id_referensi: id, pihak: isi.nama, catatan: isi.catatan || 'Dipinjam ' + isi.nama }); return { id: id };
  };
  A['piutang.lunasi'] = function (ctx, p) { var x = punya(ctx, 'Piutang', p.id), j = uang(p.jumlah, 'Jumlah', 'jumlah'); cekBatas(ctx, 'Pelunasan Piutang', x.id, j); return { id: trx(ctx, { tanggal: tgl(p.tanggal || ctx.hariIni(), 'Tanggal', 'tanggal'), tipe: 'Pelunasan Piutang', jumlah: j, id_akun_tujuan: ada(ctx, 'Akun', p.id_akun, 'akun penerima', 'id_akun').id, id_referensi: x.id, pihak: x.nama, catatan: 'Pelunasan ' + x.nama }) }; };

  /* ---------- budget */
  A['budget.simpan'] = function (ctx, p) {
    if (!perSah(p.periode)) throw salah('Periode tidak sah.');
    var per = p.periode, pot = (p.potongan || []).filter(function (r) { return teks(r.nama).trim() || +r.persen; }).slice(0, 12), bagi = p.pembagian || [], pc = function (v, n) { v = Math.round(Number(v) * 1000) / 1000; if (!isFinite(v) || v < 0 || v > 100) throw salah('Persentase ' + n + ' harus 0 sampai 100.'); return v; };
    if (bagi.length !== 3) throw salah('Pembagian Net Income harus berisi 3 baris.');
    var baris = [{ k: 'INC', bagian: 'Income', urutan: 0, nama: p.basis === 'Perkiraan' ? 'Perkiraan' : 'Tercatat', nominal: uang(p.perkiraan || 0, 'Perkiraan income', 'perkiraan', true) }];
    pot.forEach(function (r, i) { baris.push({ k: 'POT-' + (i + 1), bagian: 'Potongan', urutan: i + 1, nama: wajib(r.nama, 'Nama potongan', 'potongan', 40), persentase: pc(r.persen, r.nama) }); });
    if (jml(pot, function (r) { return r.persen; }) > 100) throw salah('Total potongan tidak boleh lebih dari 100%.');
    bagi.forEach(function (r, i) { baris.push({ k: 'BAG-' + (i + 1), bagian: 'Pembagian', urutan: i + 1, nama: wajib(r.nama, 'Nama pembagian', 'pembagian', 40), persentase: pc(r.persen, r.nama) }); });
    var tot = jml(bagi, function (r) { return r.persen; }); if (tot > 100.0005) throw salah('Total pembagian ' + persenTeks(tot) + '%, melebihi 100%.');
    if (p.dikunci && Math.abs(tot - 100) >= 0.001) throw salah('Budget belum dapat dikunci: total pembagian ' + persenTeks(tot) + '%, harus 100%.');
    baris[0].dikunci = p.dikunci ? 1 : 0;
    ['Bills', 'Spending'].forEach(function (n, i) { baris.push({ k: 'ALO-' + (i + 1), bagian: 'Alokasi', urutan: i + 1, nama: n, sumber: bulat((p.sumber || {})[n] || i + 1, 1, 3, 'Sumber dana', 'sumber') }); });
    var kat = Object.keys(p.kategori || {}).map(function (id) { return { id: per + '|' + ada(ctx, 'Kategori', id, 'kategori').id, id_kategori: id, nominal: uang(p.kategori[id] || 0, 'Budget kategori', 'kategori', true) }; });
    var pakai = {}; baris.forEach(function (b) { var id = per + '-' + b.k; pakai[id] = 1; delete b.k; b.periode = per; simpan(ctx, 'Budget_Bulanan', id, Object.assign({ persentase: 0, nominal: 0, sumber: 0, dikunci: 0 }, b)); });
    ctx.db.all('Budget_Bulanan').forEach(function (r) { if (r.periode === per && !pakai[r.id]) ctx.db.update('Budget_Bulanan', r.id, { dihapus: ctx.now() }); });
    kat.forEach(function (k) { var l = ctx.db.get('Budget_Kategori', k.id); if (l ? l.nominal !== k.nominal : k.nominal) simpan(ctx, 'Budget_Kategori', k.id, { periode: per, id_kategori: k.id_kategori, nominal: k.nominal }); });
    return { id: per };
  };

  /* ---------- daftar belanja */
  function periodeBelanja(p) { if (p.jenis === 'Bulanan' ? !perSah(p.periode) : !(p.jenis === 'Mingguan' && tglSah(p.periode) && hariKe(p.periode) === 0)) throw salah('Periode belanja tidak sah.'); return idDaftar(p.jenis, p.periode); }
  function sebelumnya(ctx, p) { return urutkan(ctx.db.all('Daftar_Belanja').filter(function (d) { return d.jenis === p.jenis && d.periode < p.periode; }), function (d) { return d.periode; }).pop(); }
  /* Mulai periode baru: budget & barang rutin disalin dari daftar terakhir. Aman dipanggil dua kali. */
  A['belanja.mulai'] = function (ctx, p) {
    var id = periodeBelanja(p), kini = ctx.db.get('Daftar_Belanja', id); if (kini && !kini.dihapus) return { id: id };
    var l = sebelumnya(ctx, p), kat = l ? l.id_kategori : (ctx.db.all('Kategori').filter(function (k) { return k.grup === 'Spending' && k.aktif; })[0] || {}).id || '';
    simpan(ctx, 'Daftar_Belanja', id, { jenis: p.jenis, periode: p.periode, budget: l ? l.budget : 0, id_kategori: kat, id_akun: l ? l.id_akun : '' });
    if (l) salinItem(ctx, l.id, id, function (i) { return i.rutin; }); return { id: id };
  };
  function salinItem(ctx, dari, ke, saring) {
    var n = ctx.db.all('Item_Belanja').filter(function (i) { return i.id_daftar === ke; }).length, baru = [];
    urutkan(ctx.db.all('Item_Belanja').filter(function (i) { return i.id_daftar === dari && saring(i); }), function (i) { return i.urutan; }).forEach(function (i) { var id = ke + '~' + String(i.id).split('~').pop(); if (ctx.db.get('Item_Belanja', id)) return; var r = rapikan('Item_Belanja', i); r.id = id; r.id_daftar = ke; r.urutan = ++n; r.harga = i.harga_asli && i.jumlah ? Math.round(i.harga_asli / i.jumlah) : i.harga; r.harga_asli = 0; r.dibeli = 0; r.id_transaksi = ''; baru.push(r); });
    if (baru.length) ctx.db.insert('Item_Belanja', baru); return baru.length;
  }
  A['belanja.salin'] = function (ctx, p) {                       // pindahkan barang yang belum dibeli dari periode sebelumnya
    var id = periodeBelanja(p), l = sebelumnya(ctx, p); if (!l) throw galat('VALIDATION', 'Belum ada daftar sebelumnya.'); if (!ctx.db.get('Daftar_Belanja', id)) A['belanja.mulai'](ctx, p);
    return { id: id, jumlah: salinItem(ctx, l.id, id, function (i) { return p.semua || !i.dibeli; }) };
  };
  A['belanja.atur'] = function (ctx, p) {
    var id = periodeBelanja(p); return { id: simpan(ctx, 'Daftar_Belanja', id, { jenis: p.jenis, periode: p.periode, budget: uang(p.budget || 0, 'Budget', 'budget', true), id_kategori: ada(ctx, 'Kategori', p.id_kategori, 'kategori', 'id_kategori').id, id_akun: p.id_akun ? ada(ctx, 'Akun', p.id_akun, 'akun', 'id_akun').id : '' }) };
  };
  A['item.simpan'] = function (ctx, p) {
    var lama = p.id && ctx.db.get('Item_Belanja', p.id); if (lama && lama.id_transaksi) throw galat('VALIDATION', 'Barang ini sudah tercatat sebagai pengeluaran.');
    var d = punya(ctx, 'Daftar_Belanja', lama ? lama.id_daftar : p.id_daftar), j = Number(p.jumlah === undefined || p.jumlah === '' ? 1 : p.jumlah); if (!isFinite(j) || j <= 0 || j > 1e6) throw salah('Jumlah barang harus lebih dari 0.', 'jumlah');
    var isi = { id_daftar: d.id, nama: wajib(p.nama, 'Nama barang', 'nama', 80), jumlah: Math.round(j * 1000) / 1000, satuan: teks(p.satuan, 20), harga: uang(p.harga || 0, 'Harga', 'harga', true), rutin: p.rutin ? 1 : 0 };
    if (!lama) isi.urutan = ctx.db.all('Item_Belanja').filter(function (i) { return i.id_daftar === d.id; }).length + 1; return { id: simpan(ctx, 'Item_Belanja', p.id, isi) };
  };
  A['item.centang'] = function (ctx, p) {
    var i = punya(ctx, 'Item_Belanja', p.id); if (i.id_transaksi) throw galat('VALIDATION', 'Barang ini sudah tercatat. Hapus transaksinya di Riwayat bila salah.');
    var u = {}; if (p.dibeli !== undefined) u.dibeli = p.dibeli ? 1 : 0; if (p.harga_asli !== undefined) u.harga_asli = uang(p.harga_asli || 0, 'Harga asli', 'harga_asli', true); ctx.db.update('Item_Belanja', i.id, u); return { id: i.id };
  };
  A['belanja.selesai'] = function (ctx, p) {
    var d = punya(ctx, 'Daftar_Belanja', p.id), x = infoBelanja(ctx.db, d.id); if (!x.siap.length) throw galat('VALIDATION', 'Centang barang yang sudah dibeli.');
    var tot = jml(x.siap, function (i) { return i.harga_asli || Math.round(i.jumlah * i.harga); }); if (!tot) throw galat('VALIDATION', 'Isi harga barang yang dicentang dulu.');
    var ak = ada(ctx, 'Akun', p.id_akun || d.id_akun, 'akun pembayaran', 'id_akun'), k = ada(ctx, 'Kategori', d.id_kategori, 'kategori', 'id_kategori');
    var id = trx(ctx, { tanggal: ctx.hariIni(), tipe: 'Pengeluaran', jumlah: tot, id_akun_asal: ak.id, id_kategori: k.id, id_referensi: d.id, catatan: 'Belanja ' + d.jenis.toLowerCase() + ': ' + x.siap.map(function (i) { return i.nama; }).join(', ').slice(0, 200) });
    x.siap.forEach(function (i) { ctx.db.update('Item_Belanja', i.id, { id_transaksi: id }); }); if (d.id_akun !== ak.id) ctx.db.update('Daftar_Belanja', d.id, { id_akun: ak.id }); return { id: id, jumlah: tot, barang: x.siap.length };
  };

  /* ---------- planner */
  A['jadwal.simpan'] = function (ctx, p) {
    var m = jamSah(p.jam_mulai, 'Jam mulai', 'jam_mulai'), s = jamSah(p.jam_selesai, 'Jam selesai', 'jam_selesai'); if (s && !m) throw salah('Isi jam mulai dulu.', 'jam_mulai'); if (s && s <= m) throw salah('Jam selesai harus setelah jam mulai.', 'jam_selesai');
    return { id: simpan(ctx, 'Jadwal', p.id, { tanggal: tgl(p.tanggal, 'Tanggal', 'tanggal'), jam_mulai: m, jam_selesai: s, kegiatan: wajib(p.kegiatan, 'Kegiatan', 'kegiatan', 120), tampil: pilih(p.tampil || 'Bulanan', ['Mingguan', 'Bulanan', 'Tahunan'], 'tampilan', 'tampil'), pengingat: m ? bulat(p.pengingat || 0, 0, 1440, 'Pengingat', 'pengingat') : 0, selesai: p.selesai ? 1 : 0, kalender: (p.id && (ctx.db.get('Jadwal', p.id) || {}).kalender) || '' }) };
  };
  A['jadwal.selesai'] = function (ctx, p) { ctx.db.update('Jadwal', punya(ctx, 'Jadwal', p.id).id, { selesai: p.selesai ? 1 : 0 }); return { id: p.id }; };
  A['harian.simpan'] = function (ctx, p) {
    var id = tgl(p.id, 'Tanggal'), isi = {}; if (p.gelas !== undefined) isi.gelas = bulat(p.gelas, 0, 40, 'Gelas air', 'gelas'); if (p.mood !== undefined) isi.mood = bulat(p.mood, 0, 5, 'Suasana hati', 'mood');
    ['sarapan', 'siang', 'malam', 'camilan'].forEach(function (k) { if (p[k] !== undefined) isi[k] = teks(p[k], 200); }); if (p.jurnal !== undefined) isi.jurnal = teks(p.jurnal, 8000); return { id: simpan(ctx, 'Harian', id, isi) };
  };
  A['prioritas.simpan'] = function (ctx, p) {
    var lama = p.id && ctx.db.get('Prioritas', p.id); if (lama && !lama.dihapus) { var u = {}; if (p.teks !== undefined) u.teks = wajib(p.teks, 'Prioritas', 'teks', 160); if (p.selesai !== undefined) u.selesai = p.selesai ? 1 : 0; ctx.db.update('Prioritas', lama.id, u); return { id: lama.id }; }
    var t = pilih(p.tingkat, ['Harian', 'Mingguan', 'Bulanan', 'Tahunan'], 'tingkat'), per = teks(p.periode, 10); if (t === 'Tahunan' ? !/^\d{4}$/.test(per) : t === 'Bulanan' ? !perSah(per) : !tglSah(per)) throw salah('Periode tidak sah.');
    return { id: simpan(ctx, 'Prioritas', '', { tingkat: t, periode: per, urutan: prioritas(ctx.db, t, per).length + 1, teks: wajib(p.teks, 'Prioritas', 'teks', 160), selesai: p.selesai ? 1 : 0 }) };
  };
  A['tahunan.simpan'] = function (ctx, p) { if (!/^\d{4}$/.test(p.id || '')) throw salah('Tahun tidak sah.'); var u = {}; ['refleksi', 'motivasi'].forEach(function (k) { if (p[k] !== undefined) u[k] = teks(p[k], 4000); }); return { id: simpan(ctx, 'Tahunan', String(p.id), u) }; };

  /* ---------- pengaturan & hapus */
  A['atur.simpan'] = function (ctx, p) {
    var n = p.nilai || {}; Object.keys(n).forEach(function (k) { if (ATUR_BAWAAN[k] === undefined) throw salah('Pengaturan ' + k + ' tidak dikenal.'); });
    if (n.EMAIL_TUJUAN && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.EMAIL_TUJUAN)) throw salah('Alamat email tidak sah.', 'EMAIL_TUJUAN'); if (n.NO_WA) { n.NO_WA = hp08(n.NO_WA); if (!/^08\d{8,12}$/.test(n.NO_WA)) throw salah('Nomor WhatsApp tidak sah. Contoh: 081234567890.', 'NO_WA'); }
    if (n.TARGET_GELAS !== undefined) bulat(n.TARGET_GELAS, 1, 30, 'Target gelas', 'TARGET_GELAS'); if (n.UKURAN_GELAS !== undefined) bulat(n.UKURAN_GELAS, 50, 1000, 'Ukuran gelas', 'UKURAN_GELAS'); if (n.PENGINGAT_MENIT !== undefined) bulat(n.PENGINGAT_MENIT, 0, 1440, 'Pengingat', 'PENGINGAT_MENIT');
    Object.keys(n).forEach(function (k) { simpan(ctx, 'Pengaturan', k, { nilai: teks(n[k], 4000) }); }); return {};
  };
  function hp08(v) { var s = String(v || '').replace(/\D/g, ''); if (/^62/.test(s)) s = '0' + s.slice(2); else if (/^8/.test(s)) s = '0' + s; return s; }
  var RUJUK = { Akun: ['id_akun_asal', 'id_akun_tujuan'], Kategori: ['id_kategori'], Tagihan: ['id_referensi'], Pos_Tabungan: ['id_referensi'] };
  A['hapus'] = function (ctx, p) {
    var t = p.tabel, r; if (['Akun', 'Kategori', 'Tagihan', 'Pos_Tabungan', 'Cicilan', 'Piutang', 'Pinjam_Tabungan', 'Item_Belanja', 'Jadwal', 'Prioritas'].indexOf(t) < 0) throw salah('Data ini tidak bisa dihapus.');
    r = punya(ctx, t, p.id); var all = ctx.db.all('Transaksi');
    if (t === 'Item_Belanja' && r.id_transaksi) throw galat('VALIDATION', 'Barang ini sudah tercatat sebagai pengeluaran.');
    if (t === 'Kategori' && r.id === KAT_ADMIN) throw galat('VALIDATION', 'Kategori ini dipakai sistem untuk biaya admin transfer.');
    if (t === 'Akun') { if (saldoAkun(ctx.db)[r.id]) throw galat('VALIDATION', 'Saldo akun ini belum 0. Pindahkan dulu saldonya lewat Transfer.'); if (ctx.db.all('Pos_Tabungan').some(function (x) { return x.id_akun === r.id && x.aktif; })) throw galat('VALIDATION', 'Akun ini masih menyimpan pos tabungan.'); }
    if (t === 'Pos_Tabungan' && saldoPos(ctx.db)[r.id]) throw galat('VALIDATION', 'Pos ini masih berisi ' + rupiah(saldoPos(ctx.db)[r.id]) + '. Pakai atau kosongkan dulu.');
    if (t === 'Cicilan' || t === 'Piutang' || t === 'Pinjam_Tabungan') {
      var tb = { Cicilan: ['Bayar Cicilan', 'Cicilan Baru'], Piutang: ['Pelunasan Piutang', 'Piutang Baru'], Pinjam_Tabungan: ['Kembalikan Tabungan', 'Pinjam Tabungan'] }[t];
      if (all.some(function (x) { return x.id_referensi === r.id && x.tipe === tb[0]; })) throw galat('VALIDATION', 'Sudah ada pembayaran. Hapus dulu pembayarannya di Riwayat Transaksi.');
      all.forEach(function (x) { if (x.id_referensi === r.id && x.tipe === tb[1]) ctx.db.update('Transaksi', x.id, { dihapus: ctx.now() }); });
    } else if (RUJUK[t] && (all.some(function (x) { return RUJUK[t].some(function (k) { return x[k] === r.id; }); }) || (t === 'Kategori' && ctx.db.all('Tagihan').concat(ctx.db.all('Daftar_Belanja')).some(function (x) { return x.id_kategori === r.id; })))) { ctx.db.update(t, r.id, { aktif: 0 }); return { id: r.id, nonaktif: true }; }
    ctx.db.update(t, r.id, { dihapus: ctx.now() }); return { id: r.id };
  };
  A['aktifkan'] = function (ctx, p) { if (!RUJUK[p.tabel]) throw salah('Data ini tidak bisa diaktifkan.'); ctx.db.update(p.tabel, punya(ctx, p.tabel, p.id).id, { aktif: 1 }); return { id: p.id }; };

  /* ---------- data awal */
  var AWAL = { Kategori: [
    ['kat-makan', 'Makan', 'Spending', 'makan'], ['kat-transport', 'Transportasi', 'Spending', 'mobil'], ['kat-hiburan', 'Hiburan', 'Spending', 'hiburan'], ['kat-belanja', 'Kebutuhan rumah', 'Spending', 'rumah'], ['kat-sehat', 'Kesehatan', 'Spending', 'hati'], [KAT_ADMIN, 'Biaya admin', 'Spending', 'transfer'], ['kat-lain', 'Lainnya', 'Spending', 'titik'],
    ['kat-kos', 'Tempat tinggal', 'Bills', 'rumah'], ['kat-net', 'Internet & pulsa', 'Bills', 'wifi'], ['kat-langganan', 'Langganan', 'Bills', 'ulang'], ['kat-sekolah', 'Pendidikan', 'Bills', 'buku'],
    ['kat-zakat', 'Zakat & sedekah', 'Potongan', 'hati'], ['kat-gaji', 'Gaji', 'Pemasukan', 'dompet'], ['kat-usaha', 'Usaha / freelance', 'Pemasukan', 'koin'], ['kat-masuk', 'Pemasukan lain', 'Pemasukan', 'bintang']
  ].map(function (k) { return rapikan('Kategori', { id: k[0], nama: k[1], grup: k[2], ikon: k[3], ambang: 80, aktif: 1 }); }) };

  return { SKEMA: SKEMA, ANGKA: ANGKA, TIPE: TIPE, TIPE_MANUAL: TIPE_MANUAL, KAT_ADMIN: KAT_ADMIN, MOOD: MOOD, JENIS_POS: JENIS_POS, BULAN: BULAN, HARI: HARI, ATUR_BAWAAN: ATUR_BAWAAN, KEJADIAN: KEJADIAN, AWAL: AWAL, A: A,
    rapikan: rapikan, p2: p2, tambahHari: tambahHari, selisihHari: selisihHari, hariKe: hariKe, senin: senin, tambahBulan: tambahBulan, selisihBulan: selisihBulan, hariDalam: hariDalam, tglDi: tglDi, tglSah: tglSah, perSah: perSah, namaBulan: namaBulan, tglPanjang: tglPanjang, tglPendek: tglPendek, rentangMinggu: rentangMinggu, seninDalam: seninDalam, rupiah: rupiah, persenTeks: persenTeks, hp08: hp08,
    galat: galat, jml: jml, urutkan: urutkan, atur: atur, matriks: matriks, saldoAkun: saldoAkun, saldoPos: saldoPos, infoCicilan: infoCicilan, infoPiutang: infoPiutang, infoPinjam: infoPinjam, infoPos: infoPos, ringkasSaldo: ringkasSaldo, dalam: dalam, namaKategori: namaKategori, ringkas: ringkas, ringkasBulan: ringkasBulan, tagihanBulan: tagihanBulan, tagihanDekat: tagihanDekat, pakaiEmber: pakaiEmber, budget: budget, hitungBudget: hitungBudget, budgetKategori: budgetKategori,
    idDaftar: idDaftar, infoBelanja: infoBelanja, budgetMinggu: budgetMinggu, totalBelanja: totalBelanja, harian: harian, jadwal: jadwal, prioritas: prioritas, moodRentang: moodRentang, moodTahun: moodTahun, ringkasPlanner: ringkasPlanner, usulMotivasi: usulMotivasi, peringatan: peringatan };
})();
