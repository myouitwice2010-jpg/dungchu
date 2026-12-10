// =====================================================================
// XUẤT EXCEL NHẬN XÉT HỌC SINH (dùng thư viện ExcelJS)
// Hàm buildCommentWorkbook(ExcelJS, opts) trả về Workbook đã định dạng.
// =====================================================================
(function (global) {
  const FONT = 'Arial';
  const argb = (h) => 'FF' + String(h || '#000000').replace('#', '').toUpperCase();
  const fill = (h) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(h) } });
  const thin = (h) => ({ style: 'thin', color: { argb: argb(h) } });
  const boxBorder = (h) => ({ top: thin(h), left: thin(h), bottom: thin(h), right: thin(h) });

  const GROUPS = {
    info:  { label: 'THÔNG TIN HỌC SINH', dark: '#1E3A8A', light: '#DBEAFE', ink: '#1E3A8A' },
    score: { label: 'KẾT QUẢ HỌC TẬP',    dark: '#6D28D9', light: '#EDE9FE', ink: '#5B21B6' },
    eval:  { label: 'ĐÁNH GIÁ & NHẬN XÉT', dark: '#047857', light: '#D1FAE5', ink: '#065F46' }
  };

  // Màu & nhãn theo đơn vị xuất phiếu (trung tâm / trường)
  let B = { dark: '#1E3A8A', main: '#2563EB', light: '#38BDF8', bg: '#EFF6FF', sign: 'XÁC NHẬN CỦA TRUNG TÂM' };
  function setBrand(o) {
    B = { dark: o.brandDark || '#1E3A8A', main: o.brandMain || '#2563EB', light: o.brandLight || '#38BDF8', bg: o.brandBg || '#EFF6FF', sign: o.signLabel || 'XÁC NHẬN CỦA TRUNG TÂM' };
    GROUPS.info.dark = B.dark; GROUPS.info.ink = B.dark; GROUPS.info.light = o.brandSoft || '#DBEAFE';
  }
  function logoExt(o, h) { const r = Number(o.logoRatio) || 1; return { width: Math.round(h * r), height: h }; }

  function fmtDate(iso) {
    const p = String(iso || '').split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso || '');
  }

  // ---- Đo độ rộng chữ bằng canvas (Arial) → đổi ra đơn vị cột Excel (1 đơn vị ≈ 7px, cộng 5px lề) ----
  let _ctx = null;
  function measurePx(text, size, bold) {
    try {
      if (!_ctx) { const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(10, 10) : document.createElement('canvas'); _ctx = cv.getContext('2d'); }
      _ctx.font = (bold ? 'bold ' : '') + (size * 96 / 72).toFixed(2) + 'px Arial, "Liberation Sans", Helvetica, sans-serif';
      return _ctx.measureText(String(text)).width;
    } catch (e) { return String(text).length * size * 0.62 * (bold ? 1.08 : 1); }
  }
  function tw(text, size, bold) { const t = String(text == null ? '' : text); return t ? (measurePx(t, size, bold) + 5) / 7 : 0; }
  // số dòng khi xuống dòng theo từ trong cột rộng `width` (đơn vị cột), có trừ lề trong ô
  function wrapLines(text, size, bold, width) {
    if (!text) return 1;
    const avail = Math.max(10, width * 7 - 18);
    return String(text).split('\n').reduce((n, para) => {
      const words = para.split(/\s+/).filter(Boolean); if (!words.length) return n + 1;
      let lines = 1, cur = 0; const sp = measurePx(' ', size, bold);
      words.forEach(w => {
        const ww = measurePx(w, size, bold);
        if (cur === 0) { cur = ww; lines += Math.floor(ww / avail); cur = ww % avail || ww; }
        else if (cur + sp + ww <= avail) cur += sp + ww;
        else { lines++; cur = ww; }
      });
      return n + lines;
    }, 0);
  }
  // độ rộng nhỏ nhất để tiêu đề cột không quá `maxLines` dòng
  function fitHeaderWidth(text, size, bold, lo, hi, maxLines) {
    const words = String(text).split(/\s+/).filter(Boolean), longest = Math.max(lo, ...words.map(w => tw(w, size, bold) + 1));
    for (let w = longest; w <= hi; w += 0.5) if (wrapLines(text, size, bold, w) <= maxLines) return w;
    return hi;
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function fitSize(text, maxSize, minSize, width, bold) { let sz = maxSize; while (sz > minSize && tw(text, sz, bold) > width) sz -= 1; return sz; }

  function estimateLines(text, widthChars) {
    if (!text) return 1;
    return String(text).split('\n').reduce(
      (n, line) => n + Math.max(1, Math.ceil((line.length * 1.08) / Math.max(10, widthChars))), 0
    );
  }

  async function buildCommentWorkbook(ExcelJS, o) {
    setBrand(o);
    const wb = new ExcelJS.Workbook();
    wb.creator = o.centerName || 'Blue Whale Education';
    wb.created = new Date();

    const ws = wb.addWorksheet(o.content === 'scores' ? 'Bảng điểm' : 'Nhận xét', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 10, showGridLines: false }],
      properties: { defaultRowHeight: 20 }
    });

    // ---- Cột (tự tính độ rộng theo nội dung) ----
    const content = o.content || 'both', withEval = content !== 'scores', rows0 = o.rows || [];
    const headW = (h, lo, hi) => { // tiêu đề cột xuống dòng theo từ, gọn trong 2 dòng (tên dài thì 3)
      const main = String(h).split('\n')[0], extra = String(h).split('\n').slice(1);
      let w = fitHeaderWidth(main, 10, true, lo, hi, tw(main, 10, true) > 2.2 * hi ? 3 : 2);
      extra.forEach(x => { w = Math.max(w, tw(x, 10, true) + 1); });
      return clamp(w + 2, lo, hi);
    };
    const cols = [
      { key: 'stt',  header: 'STT', group: 'info', width: clamp(Math.max(tw(String(rows0.length), 11, true), tw('STT', 10, true)) + 2.5, 5, 7) },
      { key: 'name', header: 'Họ và tên', group: 'info', width: clamp(Math.max(tw('Họ và tên', 10, true), ...rows0.map(r => tw(r.name, 11, true))) + 2.5, 16, 36) }
    ];
    (o.exams || []).forEach((ex, i) => {
      const header = ex.name + (ex.date ? `\n(${fmtDate(ex.date).slice(0, 5)})` : '');
      cols.push({ key: 'ex' + i, header, group: 'score', width: Math.max(headW(header, 8, 18), tw('10.00', 11, true) + 2) });
      if (o.withSubs && ex.hasSubs !== false) {
        const sh = 'Nộp bài' + (ex.deadline ? `\n(hạn ${ex.deadline.slice(0, 11)})` : '');
        const longest = Math.max(tw('Chưa nộp', 10, true), ...rows0.map(r => { const x = r.subs && r.subs[i]; return x ? Math.max(tw(x.label, 10, true), tw(x.at, 9, false), x.dur ? tw('Làm ' + x.dur, 9, false) : 0) : 0; }));
        cols.push({ key: 'sb' + i, header: sh, group: 'score', width: clamp(Math.max(longest + 2, headW(sh, 10, 18)), 11, 20) });
      }
    });
    if (o.includeAvg) {
      cols.push({ key: 'avg',  header: 'Điểm TB', group: 'score', width: headW('Điểm TB', 9, 12) });
      cols.push({ key: 'rank', header: 'Xếp loại', group: 'score', width: clamp(Math.max(tw('Xếp loại', 10, true), ...rows0.map(r => r.rank ? tw(r.rank.label, 10, true) : 0)) + 3, 10, 16) });
    }
    if (withEval) {
      cols.push({ key: 'level', header: 'Mức tiến độ', group: 'eval', width: clamp(Math.max(tw('Mức tiến độ', 10, true), ...rows0.map(r => r.level ? tw(r.level.label, 10, true) : 0)) + 3, 12, 18) });
      const longest = Math.max(tw('(Chưa có nhận xét)', 10, false), ...rows0.map(r => Math.max(0, ...String(r.note || '').split('\n').map(l => tw(l, 11, false)))));
      cols.push({ key: 'note', header: 'Nhận xét của giáo viên', group: 'eval', width: clamp(longest + 3, 34, 72) });
    }
    const N = cols.length;
    // Bảo đảm phần tiêu đề (tên đơn vị, tiêu đề, dòng thông tin) không bị cắt và không đè lên logo
    const logoU = (58 * (Number(o.logoRatio) || 1)) / 7 + 2;
    const info6 = `Lớp: ${o.className || ''}${o.schedule ? '     •     Lịch học: ' + o.schedule : ''}     •     Sĩ số: ${rows0.length} học sinh`;
    const info7 = `Ngày nhận xét: ${fmtDate(o.dateISO)}${o.teacher ? '     •     Giáo viên phụ trách: ' + o.teacher : ''}`;
    const needTop = Math.max(tw(String(o.centerName || '').toUpperCase(), 20, true), tw(o.centerSub || '', 12, true), tw(String(o.title || '').toUpperCase(), 16, true)) + 2 * logoU;
    const need = Math.max(needTop + 4, tw(info6, 11, true) + 6, tw(info7, 11, true) + 6, 70);
    const total = cols.reduce((a, c) => a + c.width, 0);
    if (total < need) {
      const grow = withEval ? cols.filter(c => c.key === 'note') : cols.filter(c => c.key === 'name' || c.key.startsWith('ex') || c.key === 'rank');
      const add = (need - total) / grow.length; grow.forEach(c => { c.width += add; });
    }
    cols.forEach(c => { c.width = Math.round(c.width * 10) / 10; });
    ws.columns = cols.map(c => ({ key: c.key, width: c.width }));
    const colW = (k) => (cols.find(c => c.key === k) || {}).width || 0;

    const mergeAll = (r) => { if (N > 1) ws.mergeCells(r, 1, r, N); return ws.getCell(r, 1); };

    // ---- Phần đầu: tên trung tâm ----
    ws.getRow(1).height = 34;
    let c = mergeAll(1);
    c.value = (o.centerName || 'BLUE WHALE EDUCATION').toUpperCase();
    c.font = { name: FONT, size: 20, bold: true, color: { argb: argb(B.dark) } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getRow(2).height = 20;
    c = mergeAll(2);
    c.value = o.centerSub || 'Trung tâm luyện thi Nam Anh';
    c.font = { name: FONT, size: 12, italic: true, bold: true, color: { argb: argb(B.main) } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };

    // Dải màu trang trí
    ws.getRow(3).height = 5;
    for (let i = 1; i <= N; i++) ws.getCell(3, i).fill = fill(i % 2 ? B.main : B.light);

    ws.getRow(4).height = 8;

    // ---- Tiêu đề nhận xét ----
    ws.getRow(5).height = 32;
    c = mergeAll(5);
    c.value = String(o.title || 'NHẬN XÉT HỌC SINH').toUpperCase();
    c.font = { name: FONT, size: 16, bold: true, color: { argb: argb('#0F172A') } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    c.fill = fill(B.bg);

    ws.getRow(6).height = 20;
    c = mergeAll(6);
    c.value = {
      richText: [
        { text: 'Lớp: ', font: { name: FONT, size: 11, color: { argb: argb('#64748B') } } },
        { text: o.className || '', font: { name: FONT, size: 11, bold: true, color: { argb: argb('#1E293B') } } },
        ...(o.schedule ? [
          { text: '     •     Lịch học: ', font: { name: FONT, size: 11, color: { argb: argb('#64748B') } } },
          { text: o.schedule, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#1E293B') } } }
        ] : []),
        { text: '     •     Sĩ số: ', font: { name: FONT, size: 11, color: { argb: argb('#64748B') } } },
        { text: `${(o.rows || []).length} học sinh`, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#1E293B') } } }
      ]
    };
    c.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getRow(7).height = 20;
    c = mergeAll(7);
    c.value = {
      richText: [
        { text: 'Ngày nhận xét: ', font: { name: FONT, size: 11, color: { argb: argb('#64748B') } } },
        { text: fmtDate(o.dateISO), font: { name: FONT, size: 11, bold: true, color: { argb: argb('#DB2777') } } },
        ...(o.teacher ? [
          { text: '     •     Giáo viên phụ trách: ', font: { name: FONT, size: 11, color: { argb: argb('#64748B') } } },
          { text: o.teacher, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#1E293B') } } }
        ] : [])
      ]
    };
    c.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getRow(8).height = 10;

    // ---- Hàng nhóm cột (row 9) & tiêu đề cột (row 10) ----
    const GR = 9, HR = 10;
    ws.getRow(GR).height = 22;
    ws.getRow(HR).height = Math.max(26, Math.max(...cols.map(c => wrapLines(c.header, 10, true, c.width))) * 14.5 + 12);
    let start = 1;
    for (let i = 1; i <= N + 1; i++) {
      if (i === N + 1 || cols[i - 1].group !== cols[start - 1].group) {
        const g = GROUPS[cols[start - 1].group];
        if (i - 1 > start) ws.mergeCells(GR, start, GR, i - 1);
        const gc = ws.getCell(GR, start);
        gc.value = g.label;
        for (let k = start; k <= i - 1; k++) {
          const cell = ws.getCell(GR, k);
          cell.fill = fill(g.dark);
          cell.border = boxBorder('#FFFFFF');
        }
        gc.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        gc.alignment = { horizontal: 'center', vertical: 'middle' };
        start = i;
      }
    }
    cols.forEach((col, idx) => {
      const g = GROUPS[col.group];
      const hc = ws.getCell(HR, idx + 1);
      hc.value = col.header;
      hc.fill = fill(g.light);
      hc.font = { name: FONT, size: 10, bold: true, color: { argb: argb(g.ink) } };
      hc.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      hc.border = { top: thin(g.dark), left: thin('#FFFFFF'), right: thin('#FFFFFF'), bottom: { style: 'medium', color: { argb: argb(g.dark) } } };
    });

    // ---- Dữ liệu ----
    const BORDER = '#CBD5E1';
    (o.rows || []).forEach((r, i) => {
      const rowIdx = HR + 1 + i;
      const row = ws.getRow(rowIdx);
      const zebra = i % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
      const subLines = o.withSubs ? Math.max(1, ...(r.subs || []).map(x => x ? 1 + (x.at ? 1 : 0) + (x.dur ? 1 : 0) : 1)) : 1;
      const lines = Math.max(wrapLines(r.name, 11, true, colW('name') - 1), withEval ? wrapLines(r.note || '(Chưa có nhận xét)', 11, false, colW('note') - 1.5) : 1, subLines * 0.85);
      row.height = Math.max(24, lines * 15 + 9);

      cols.forEach((col, idx) => {
        const cell = row.getCell(idx + 1);
        cell.border = boxBorder(BORDER);
        cell.fill = fill(zebra);
        cell.font = { name: FONT, size: 11, color: { argb: argb('#334155') } };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

        if (col.key === 'stt') {
          cell.value = i + 1;
          cell.font = { name: FONT, size: 11, bold: true, color: { argb: argb('#64748B') } };
        } else if (col.key === 'name') {
          cell.value = r.name;
          cell.font = { name: FONT, size: 11, bold: true, color: { argb: argb('#0F172A') } };
          cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
        } else if (col.key.startsWith('ex')) {
          const v = r.scores[Number(col.key.slice(2))];
          if (v === null || v === undefined || v === '' || isNaN(Number(v))) {
            cell.value = '–';
            cell.font = { name: FONT, size: 11, color: { argb: argb('#94A3B8') } };
          } else {
            const n = Number(v);
            cell.value = n;
            cell.numFmt = '0.0#';
            const color = n >= 8 ? '#059669' : n < 5 ? '#DB2777' : '#1E293B';
            cell.font = { name: FONT, size: 11, bold: n >= 8 || n < 5, color: { argb: argb(color) } };
          }
        } else if (col.key.startsWith('sb')) {
          const x = r.subs && r.subs[Number(col.key.slice(2))];
          const SC = { late: ['#DB2777', '#FDF2F8'], ontime: ['#059669', null], done: ['#0369A1', null], missing: ['#94A3B8', null] };
          if (!x) { cell.value = '–'; cell.font = { name: FONT, size: 11, color: { argb: argb('#94A3B8') } }; }
          else {
            const [ink, bg] = SC[x.status] || SC.done;
            const rich = [{ text: x.label, font: { name: FONT, size: 10, bold: true, color: { argb: argb(ink) } } }];
            if (x.at) rich.push({ text: '\n' + x.at, font: { name: FONT, size: 9, color: { argb: argb('#475569') } } });
            if (x.dur) rich.push({ text: '\nLàm ' + x.dur, font: { name: FONT, size: 9, color: { argb: argb('#64748B') } } });
            cell.value = { richText: rich };
            if (bg) cell.fill = fill(bg);
          }
        } else if (col.key === 'avg') {
          if (r.avg === null || r.avg === undefined) {
            cell.value = '–';
            cell.font = { name: FONT, size: 11, color: { argb: argb('#94A3B8') } };
          } else {
            cell.value = Number(r.avg);
            cell.numFmt = '0.00';
            cell.font = { name: FONT, size: 11, bold: true, color: { argb: argb('#5B21B6') } };
          }
        } else if (col.key === 'rank') {
          cell.value = r.rank ? r.rank.label : '';
          if (r.rank) {
            cell.fill = fill(r.rank.bg);
            cell.font = { name: FONT, size: 10, bold: true, color: { argb: argb(r.rank.text) } };
          }
        } else if (col.key === 'level') {
          cell.value = r.level ? r.level.label : '';
          if (r.level) {
            cell.fill = fill(r.level.bg);
            cell.font = { name: FONT, size: 10, bold: true, color: { argb: argb(r.level.text) } };
          }
        } else if (col.key === 'note') {
          cell.value = r.note || '';
          cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
          if (!r.note) {
            cell.value = '(Chưa có nhận xét)';
            cell.font = { name: FONT, size: 10, italic: true, color: { argb: argb('#94A3B8') } };
          }
        }
      });
    });

    // ---- Tổng hợp ----
    let r = HR + 1 + (o.rows || []).length;
    ws.getRow(r).height = 10;
    r++;
    ws.getRow(r).height = 26;
    c = mergeAll(r);
    const runs = [{ text: 'TỔNG HỢP:   ', font: { name: FONT, size: 11, bold: true, color: { argb: argb('#0F172A') } } }];
    if (!withEval) {
      const cnt = {}; rows0.forEach(x => { if (x.rank) { cnt[x.rank.label] = cnt[x.rank.label] || { n: 0, text: x.rank.text }; cnt[x.rank.label].n++; } });
      Object.keys(cnt).forEach(k => runs.push({ text: `●  ${k}: ${cnt[k].n}      `, font: { name: FONT, size: 11, bold: true, color: { argb: argb(cnt[k].text) } } }));
    }
    (withEval ? (o.levelSummary || []) : []).forEach(ls => {
      runs.push({ text: `●  ${ls.label}: ${ls.count}      `, font: { name: FONT, size: 11, bold: true, color: { argb: argb(ls.text) } } });
    });
    if (o.withSubs) {
      let late = 0, miss = 0; rows0.forEach(x => (x.subs || []).forEach(y => { if (y && y.status === 'late') late++; if (y && y.status === 'missing') miss++; }));
      runs.push({ text: `●  Nộp muộn: ${late} lượt      `, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#DB2777') } } });
      if (miss) runs.push({ text: `●  Chưa nộp: ${miss} lượt      `, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#64748B') } } });
    }
    if (o.includeAvg && o.classAvg !== null && o.classAvg !== undefined) {
      runs.push({ text: `|   Điểm TB cả lớp: ${Number(o.classAvg).toFixed(2)}`, font: { name: FONT, size: 11, bold: true, color: { argb: argb('#5B21B6') } } });
    }
    c.value = { richText: runs };
    c.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
    for (let i = 1; i <= N; i++) {
      ws.getCell(r, i).fill = fill('#F1F5F9');
      ws.getCell(r, i).border = { top: thin(BORDER), bottom: thin(BORDER) };
    }

    // ---- Chữ ký ----
    r += 2;
    const d = String(o.dateISO || '').split('-');
    // khối ký tên trái/phải đủ rộng cho chữ (gộp nhiều cột nếu cột cuối hẹp)
    const needR = Math.max(tw('Ngày 00 tháng 00 năm 0000', 11, false), tw('GIÁO VIÊN NHẬN XÉT', 11, true), tw(o.teacher || '', 12, true)) + 3;
    const needL = tw(B.sign, 11, true) + 3;
    let rStart = N, accR = cols[N - 1].width; while (rStart > 2 && accR < needR) { rStart--; accR += cols[rStart - 1].width; }
    let lEnd = 1, accL = cols[0].width; while (lEnd < rStart - 1 && accL < needL) { lEnd++; accL += cols[lEnd - 1].width; }
    const sign = (row, text, font) => {
      const leftEnd = lEnd;
      if (text.left !== undefined) {
        if (leftEnd > 1) ws.mergeCells(row, 1, row, leftEnd);
        const lc = ws.getCell(row, 1);
        lc.value = text.left;
        lc.font = font;
        lc.alignment = { horizontal: 'center', vertical: 'middle' };
      }
      if (text.right !== undefined) {
        if (rStart < N) ws.mergeCells(row, rStart, row, N);
        const rc = ws.getCell(row, rStart);
        rc.value = text.right;
        rc.font = font;
        rc.alignment = { horizontal: 'center', vertical: 'middle' };
      }
    };
    sign(r, { right: d.length === 3 ? `Ngày ${d[2]} tháng ${d[1]} năm ${d[0]}` : '' }, { name: FONT, size: 11, italic: true, color: { argb: argb('#475569') } });
    r++;
    sign(r, { left: B.sign, right: withEval ? 'GIÁO VIÊN NHẬN XÉT' : 'GIÁO VIÊN PHỤ TRÁCH' }, { name: FONT, size: 11, bold: true, color: { argb: argb(B.dark) } });
    r++;
    sign(r, { left: '(Ký, đóng dấu)', right: '(Ký và ghi rõ họ tên)' }, { name: FONT, size: 9, italic: true, color: { argb: argb('#94A3B8') } });
    r += 4;
    if (o.teacher) sign(r, { right: o.teacher }, { name: FONT, size: 12, bold: true, color: { argb: argb('#0F172A') } });

    // ---- Logo ----
    if (o.logoBase64) {
      try {
        const imgId = wb.addImage({ base64: o.logoBase64, extension: 'png' });
        ws.addImage(imgId, { tl: { col: 0.2, row: 0.15 }, ext: logoExt(o, 58), editAs: 'oneCell' });
      } catch (e) { /* bỏ qua logo nếu lỗi */ }
    }

    // ---- In ấn ----
    ws.pageSetup = {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.25 },
      printTitlesRow: `${GR}:${HR}`
    };
    ws.headerFooter.oddFooter = `&L&8${(o.centerName || 'Blue Whale Education')} – ${o.centerSub || ''}&R&8Trang &P/&N`;

    return wb;
  }

  // =====================================================================
  // PHIẾU NHẬN XÉT TỪNG HỌC SINH (mỗi học sinh 1 trang tính, khổ A4 dọc)
  // =====================================================================
  function safeSheetName(name, used) {
    let base = String(name || 'Hoc sinh').replace(/[\[\]\*\?\/\\:]/g, ' ').trim().slice(0, 28) || 'Hoc sinh';
    let n = base, k = 2;
    while (used.has(n.toLowerCase())) { n = `${base.slice(0, 26)} ${k++}`; }
    used.add(n.toLowerCase());
    return n;
  }

  function addStudentSheet(wb, o, st, sheetName, imgId) {
    const ws = wb.addWorksheet(sheetName, { views: [{ showGridLines: false }], properties: { defaultRowHeight: 20 } });
    ws.columns = o.withSubs ? [{ width: 2 }, { width: 28 }, { width: 20 }, { width: 15 }, { width: 17 }, { width: 2 }] : [{ width: 2 }, { width: 22 }, { width: 20 }, { width: 16 }, { width: 22 }, { width: 2 }];
    const L = 2, R = 5;
    const merge = (r, a = L, b = R) => { if (b > a) ws.mergeCells(r, a, r, b); return ws.getCell(r, a); };
    const BORDER = '#CBD5E1';
    let r = 1;

    ws.getRow(r).height = 32;
    let c = merge(r);
    c.value = (o.centerName || 'BLUE WHALE EDUCATION').toUpperCase();
    c.font = { name: FONT, size: fitSize(c.value, 18, 12, 80 - 2 * ((52 * (Number(o.logoRatio) || 1)) / 7 + 1), true), bold: true, color: { argb: argb(B.dark) } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    r++;
    ws.getRow(r).height = 18;
    c = merge(r);
    c.value = o.centerSub || '';
    c.font = { name: FONT, size: 11, italic: true, bold: true, color: { argb: argb(B.main) } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    r++;
    ws.getRow(r).height = 5;
    for (let i = L; i <= R; i++) ws.getCell(r, i).fill = fill(i % 2 ? B.light : B.main);
    r += 2;

    ws.getRow(r).height = 18;
    c = merge(r);
    const withEval = (o.content || 'both') !== 'scores';
    c.value = withEval ? 'PHIẾU NHẬN XÉT HỌC SINH' : 'PHIẾU KẾT QUẢ HỌC TẬP';
    c.font = { name: FONT, size: 10, bold: true, color: { argb: argb('#64748B') } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    r++;
    ws.getRow(r).height = Math.max(30, wrapLines(String(o.title || '').toUpperCase(), 15, true, 78) * 22 + 8);
    c = merge(r);
    c.value = String(o.title || '').toUpperCase();
    c.font = { name: FONT, size: 15, bold: true, color: { argb: argb('#0F172A') } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.fill = fill(B.bg);
    r += 2;

    // Thông tin
    const info = [
      ['Họ và tên', st.name, true],
      ['Lớp', o.className || ''],
      ...(o.schedule ? [['Lịch học', o.schedule]] : []),
      ['Ngày nhận xét', fmtDate(o.dateISO)],
      ...(o.teacher ? [['Giáo viên phụ trách', o.teacher]] : [])
    ];
    info.forEach(([label, value, big]) => {
      ws.getRow(r).height = Math.max(big ? 26 : 21, wrapLines(value, big ? 14 : 11, true, 58) * (big ? 20 : 16) + 6);
      const lc = ws.getCell(r, L);
      lc.value = label;
      lc.fill = fill(GROUPS.info.light);
      lc.font = { name: FONT, size: 10, bold: true, color: { argb: argb(B.dark) } };
      lc.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      lc.border = boxBorder(BORDER);
      ws.mergeCells(r, L + 1, r, R);
      const vc = ws.getCell(r, L + 1);
      vc.value = value;
      vc.font = { name: FONT, size: big ? 14 : 11, bold: true, color: { argb: argb(big ? '#0F172A' : '#334155') } };
      vc.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
      for (let i = L + 1; i <= R; i++) ws.getCell(r, i).border = boxBorder(BORDER);
      r++;
    });
    r++;

    const section = (label, dark) => {
      ws.getRow(r).height = 22;
      const sc = merge(r);
      sc.value = label;
      sc.font = { name: FONT, size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      sc.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      for (let i = L; i <= R; i++) ws.getCell(r, i).fill = fill(dark);
      r++;
    };

    // Điểm số
    if ((o.exams || []).length) {
      section('KẾT QUẢ HỌC TẬP', GROUPS.score.dark);
      const WS = !!o.withSubs;
      const hdr = WS ? [['Bài kiểm tra', L, L], ['Nộp bài', L + 1, L + 1], ['Thời gian làm', L + 2, L + 2], ['Điểm', R, R]] : [['Bài kiểm tra', L, L + 1], ['Ngày', L + 2, L + 2], ['Điểm', R, R]];
      ws.getRow(r).height = 20;
      hdr.forEach(([t, a, b]) => {
        if (b > a) ws.mergeCells(r, a, r, b);
        const hc = ws.getCell(r, a);
        hc.value = t;
        for (let i = a; i <= b; i++) { ws.getCell(r, i).fill = fill(GROUPS.score.light); ws.getCell(r, i).border = boxBorder(BORDER); }
        hc.font = { name: FONT, size: 10, bold: true, color: { argb: argb(GROUPS.score.ink) } };
        hc.alignment = { horizontal: 'center', vertical: 'middle' };
      });
      r++;
      o.exams.forEach((ex, i) => {
        const x = WS && st.subs ? st.subs[i] : null;
        ws.getRow(r).height = Math.max(WS ? 34 : 21, wrapLines(ex.name, 11, false, WS ? 20 : 41) * 15 + (WS ? 20 : 7));
        if (!WS) ws.mergeCells(r, L, r, L + 1);
        const nc = ws.getCell(r, L);
        if (WS) nc.value = { richText: [{ text: ex.name, font: { name: FONT, size: 11, color: { argb: argb('#334155') } } }, { text: '\n' + fmtDate(ex.date) + (ex.deadline ? ' · hạn ' + ex.deadline : ''), font: { name: FONT, size: 9, color: { argb: argb('#64748B') } } }] };
        else { nc.value = ex.name; nc.font = { name: FONT, size: 11, color: { argb: argb('#334155') } }; }
        nc.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, wrapText: true };
        if (WS) {
          const sc = ws.getCell(r, L + 1), dc2 = ws.getCell(r, L + 2);
          const ink = !x ? '#94A3B8' : x.status === 'late' ? '#DB2777' : x.status === 'ontime' ? '#059669' : x.status === 'missing' ? '#94A3B8' : '#0369A1';
          sc.value = !x ? '–' : { richText: [{ text: x.label, font: { name: FONT, size: 10, bold: true, color: { argb: argb(ink) } } }].concat(x.at ? [{ text: '\n' + x.at, font: { name: FONT, size: 9, color: { argb: argb('#475569') } } }] : []) };
          if (!x) sc.font = { name: FONT, size: 11, color: { argb: argb(ink) } };
          sc.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
          dc2.value = x && x.dur ? x.dur : '–';
          dc2.font = { name: FONT, size: 10, color: { argb: argb(x && x.dur ? '#334155' : '#94A3B8') } };
          dc2.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          const dc = ws.getCell(r, L + 2);
          dc.value = fmtDate(ex.date);
          dc.font = { name: FONT, size: 10, color: { argb: argb('#64748B') } };
          dc.alignment = { horizontal: 'center', vertical: 'middle' };
        }
        const vc = ws.getCell(r, R);
        const v = st.scores[i];
        if (v === null || v === undefined || isNaN(Number(v))) {
          vc.value = '–';
          vc.font = { name: FONT, size: 11, color: { argb: argb('#94A3B8') } };
        } else {
          const n = Number(v);
          vc.value = n;
          vc.numFmt = '0.0#';
          vc.font = { name: FONT, size: 12, bold: true, color: { argb: argb(n >= 8 ? '#059669' : n < 5 ? '#DB2777' : '#1E293B') } };
        }
        vc.alignment = { horizontal: 'center', vertical: 'middle' };
        for (let k = L; k <= R; k++) {
          ws.getCell(r, k).border = boxBorder(BORDER);
          if (x && x.status === 'late' && k === L + 1) ws.getCell(r, k).fill = fill('#FDF2F8');
          else if (i % 2) ws.getCell(r, k).fill = fill('#F8FAFC');
        }
        r++;
      });
      if (o.includeAvg) {
        ws.getRow(r).height = 24;
        ws.mergeCells(r, L, r, L + 1);
        const a = ws.getCell(r, L);
        a.value = 'Điểm trung bình';
        a.font = { name: FONT, size: 11, bold: true, color: { argb: argb('#5B21B6') } };
        a.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
        const rk = ws.getCell(r, L + 2);
        rk.value = st.rank ? st.rank.label : '';
        if (st.rank) { rk.fill = fill(st.rank.bg); rk.font = { name: FONT, size: 10, bold: true, color: { argb: argb(st.rank.text) } }; }
        rk.alignment = { horizontal: 'center', vertical: 'middle' };
        const av = ws.getCell(r, R);
        av.value = st.avg === null || st.avg === undefined ? '–' : Number(st.avg);
        if (typeof av.value === 'number') av.numFmt = '0.00';
        av.font = { name: FONT, size: 13, bold: true, color: { argb: argb('#5B21B6') } };
        av.alignment = { horizontal: 'center', vertical: 'middle' };
        for (let k = L; k <= R; k++) {
          ws.getCell(r, k).border = { top: { style: 'medium', color: { argb: argb(GROUPS.score.dark) } }, bottom: thin(BORDER), left: thin(BORDER), right: thin(BORDER) };
          if (k !== L + 2) ws.getCell(r, k).fill = fill('#FAF7FF');
        }
        r++;
      }
      r++;
    }

    if (withEval) {
    // Mức tiến độ
    section('MỨC TIẾN ĐỘ', '#D97706');
    ws.getRow(r).height = 28;
    c = merge(r);
    c.value = st.level ? st.level.label : '';
    c.font = { name: FONT, size: 13, bold: true, color: { argb: argb(st.level ? st.level.text : '#334155') } };
    c.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let i = L; i <= R; i++) { ws.getCell(r, i).fill = fill(st.level ? st.level.bg : '#FFFFFF'); ws.getCell(r, i).border = boxBorder(BORDER); }
    r += 2;

    // Nhận xét
    section('NHẬN XÉT CỦA GIÁO VIÊN', GROUPS.eval.dark);
    const lines = wrapLines(st.note || '(Chưa có nhận xét)', 11, false, 78);
    ws.getRow(r).height = Math.max(90, lines * 16 + 24);
    c = merge(r);
    c.value = st.note || '(Chưa có nhận xét)';
    c.font = st.note
      ? { name: FONT, size: 11, color: { argb: argb('#1E293B') } }
      : { name: FONT, size: 10, italic: true, color: { argb: argb('#94A3B8') } };
    c.alignment = { horizontal: 'left', vertical: 'top', wrapText: true, indent: 1 };
    for (let i = L; i <= R; i++) { ws.getCell(r, i).fill = fill('#F0FDF4'); ws.getCell(r, i).border = boxBorder('#A7F3D0'); }
    r += 2;
    }

    // Ký tên
    const d = String(o.dateISO || '').split('-');
    const put = (row, a, b, text, font) => {
      if (b > a) ws.mergeCells(row, a, row, b);
      const x = ws.getCell(row, a);
      x.value = text;
      x.font = font;
      x.alignment = { horizontal: 'center', vertical: 'middle' };
    };
    put(r, L + 2, R, d.length === 3 ? `Ngày ${d[2]} tháng ${d[1]} năm ${d[0]}` : '', { name: FONT, size: 10, italic: true, color: { argb: argb('#475569') } });
    r++;
    put(r, L, L + 1, 'PHỤ HUYNH HỌC SINH', { name: FONT, size: 11, bold: true, color: { argb: argb(B.dark) } });
    put(r, L + 2, R, withEval ? 'GIÁO VIÊN NHẬN XÉT' : 'GIÁO VIÊN PHỤ TRÁCH', { name: FONT, size: 11, bold: true, color: { argb: argb(B.dark) } });
    r++;
    put(r, L, L + 1, '(Ký và ghi rõ họ tên)', { name: FONT, size: 9, italic: true, color: { argb: argb('#94A3B8') } });
    put(r, L + 2, R, '(Ký và ghi rõ họ tên)', { name: FONT, size: 9, italic: true, color: { argb: argb('#94A3B8') } });
    r += 4;
    if (o.teacher) put(r, L + 2, R, o.teacher, { name: FONT, size: 12, bold: true, color: { argb: argb('#0F172A') } });

    if (imgId !== null && imgId !== undefined) {
      ws.addImage(imgId, { tl: { col: 1.05, row: 0.1 }, ext: logoExt(o, 52), editAs: 'oneCell' });
    }

    ws.pageSetup = {
      paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1,
      horizontalCentered: true,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.25 }
    };
    ws.headerFooter.oddFooter = `&C&8${(o.centerName || 'Blue Whale Education')} – ${o.centerSub || ''}`;
    return ws;
  }

  async function buildStudentWorkbook(ExcelJS, o, students) {
    setBrand(o);
    const wb = new ExcelJS.Workbook();
    wb.creator = o.centerName || 'Blue Whale Education';
    wb.created = new Date();
    let imgId = null;
    if (o.logoBase64) {
      try { imgId = wb.addImage({ base64: o.logoBase64, extension: 'png' }); } catch (e) { imgId = null; }
    }
    const used = new Set();
    students.forEach((st) => addStudentSheet(wb, o, st, safeSheetName(st.name, used), imgId));
    return wb;
  }

  global.buildCommentWorkbook = buildCommentWorkbook;
  global.buildStudentWorkbook = buildStudentWorkbook;
})(typeof window !== 'undefined' ? window : globalThis);
