'use strict';
/* 第一次使用的導覽：指著真正的按鈕一步步說明。金鑰、餘額、資料夾可以邊看邊設定，設好會打勾。 */
const TOUR = [
  { title: '歡迎使用外包小幫手', text: ['把範圍清楚的小事寫下來交給它。它用你自己的 Claude API 額度做，做完把成果放進資料夾。', '先花一兩分鐘設定好，就能派第一件工作。'], next: '開始設定' },
  { when: () => !S.d.claude, title: '先安裝 Claude Code', text: ['實際做事的是 Claude Code，這台電腦還找不到它。打開 PowerShell，貼上這行執行：'], code: 'irm https://claude.ai/install.ps1 | iex',
    done: () => S.d.claude, ok: '找到 Claude Code 了', go: ['裝好了，再檢查一次', async () => { await poll1(); if (!S.d.claude) throw new Error('還是找不到。確認裝完沒有錯誤，再把小幫手關掉重開'); }] },
  { at: '#key', side: true, title: '填 API 金鑰', text: ['在 Claude Console 建一把金鑰貼進來。它只存在這台電腦的 .env 檔。', 'API 和 Claude 訂閱分開計費，帳號裡要有 API 額度才能用。'], link: ['打開 Console 建立金鑰', 'https://platform.claude.com/keys/api-keys'],
    done: () => S.d.key.set, ok: '金鑰已經填好', go: ['填入金鑰', () => keyDialog()] },
  { at: '#quota', info: true, title: '填餘額', text: ['填 Console 現在的餘額和到期日，之後它會自己扣掉花掉的錢。沒填之前不能派工作，免得花超過。'],
    done: () => !S.d.quota.unset, ok: '餘額已經填好', go: ['填入餘額', () => quotaDialog()] },
  { at: '#cwd', title: '選資料夾', text: ['選你要它看的資料夾，例如某個專案。它會先讀裡面的 CLAUDE.md 或 AGENTS.md，照你的規則做。'],
    done: () => S.d.projects.length > 0, ok: '已經有可以用的資料夾', go: ['選資料夾', () => pickFolder()] },
  { at: '#setup', title: '決定它能做多少', text: ['「只交成果」：只能讀你的資料夾，做好的檔案放到另一個地方。第一次用建議選這個。', '「改檔、跑指令先問」：可以改你的檔案，但每次動手前都會問你。', '「上限」是這件工作最多花多少錢，花到就停，中途可以調。'] },
  { at: '#inputrow', title: '寫下需求', text: ['寫清楚三件事：要什麼、看哪些檔案、做完長什麼樣子。送出才會開始花錢。'],
    go: ['放入一個範例', () => { $('text').value = '看一遍這個資料夾，寫一份一頁的說明：這是做什麼的、主要檔案各負責什麼、怎麼開始用。存成「資料夾說明.md」。只看檔名和重點檔案，不用每個檔都讀。'; tourDraw(); }], optional: true },
  { at: '#tree', side: true, title: '工作都在這裡', text: ['在工作上按右鍵，可以分支、封存或刪除。分支是從同一段對話另外開一條，試別的做法，原本那條不受影響。', '資料夾右邊的「＋」，是直接在那個資料夾開新工作。'] },
  { at: '#info', info: true, title: '花費和成果', text: ['工作開始後，這一欄會顯示花了多少錢、對話用掉多少空間，還有做好的檔案。', '「記憶」是它每次開工都會先讀的筆記，你常講的要求可以寫在那裡。'] },
];
/* 導覽進行到哪裡。key 是上次畫的內容，沒變就只挪位置，不搶走游標 */
const T = { list: null, n: 0, key: '' };

const shown = (q) => { const e = q && document.querySelector(q); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
async function poll1() { S.d = await (await fetch(`/api/state?ver=0&sid=${S.sid || ''}&after=${S.events.length}`, { headers: { 'X-Box': TOKEN } })).json(); draw(); }

function tourStart() {
  if (S.sid || S.parent) compose(null);
  T.list = TOUR.filter((s) => !s.when || s.when());
  tourGo(0);
}
function tourEnd() {
  localStorage.toured = '1';
  T.list = null;
  for (const id of ['tourcard', 'tourring']) $(id)?.remove();
  if (narrow()) $('app').classList.add('noside', 'noinfo');
  $('text').focus();
  toast('想再看一次，按左下角的「使用導覽」');
}
function tourGo(n) {
  if (n >= T.list.length) { tourEnd(); return; }
  T.n = n;
  T.key = '';
  const s = T.list[n];
  if (narrow()) { $('app').classList.toggle('noside', !s.side); $('app').classList.toggle('noinfo', !s.info); } else if (s.side || s.info) $('app').classList.remove(s.side ? 'noside' : 'noinfo');
  tourDraw();
  $('tourcard').querySelector('.main').focus();
}
function tourDraw() {
  if (!T.list) {
    if (!localStorage.toured && !S.d.sessions.length) tourStart();
    return;
  }
  const s = T.list[T.n];
  const done = Boolean(s.done && s.done());
  const key = `${T.n}${done}`;
  if (T.key !== key) {
    const had = T.key;
    T.key = key;
    if (!$('tourcard')) {
      document.body.append(el('div', { id: 'tourring' }), el('div', { id: 'tourcard', role: 'dialog', 'aria-label': '使用導覽', onkeydown: (e) => { if (e.key === 'Escape') tourEnd(); } }));
    }
    const todo = s.go && !done;
    const last = T.n === T.list.length - 1;
    const next = el('button', { class: todo && !s.optional ? 'plain' : 'main', onclick: () => tourGo(T.n + 1) }, last ? '完成' : todo && !s.optional ? '先跳過' : s.next || '下一步');
    const go = todo && el('button', { class: s.optional ? '' : 'main', onclick: run(s.go[1]) }, s.go[0]);
    $('tourcard').replaceChildren(...[
      el('div', { class: 'top' }, el('span', {}, `${T.n + 1}／${T.list.length}`), el('button', { class: 'plain', onclick: tourEnd }, '結束導覽')),
      el('h2', {}, s.title), ...s.text.map((t) => el('p', {}, t)),
      s.code && el('pre', {}, el('code', {}, s.code)),
      s.code && el('button', { class: 'plain', onclick: run(async () => { await navigator.clipboard.writeText(s.code); toast('已複製'); }) }, '複製這行'),
      s.link && el('p', {}, el('a', { href: s.link[1], target: '_blank', rel: 'noopener noreferrer' }, s.link[0])),
      done && el('p', { class: 'ok' }, `✓ ${s.ok}`),
      el('div', { class: 'btns' }, ...(s.optional ? [next, go] : [go, next]).filter(Boolean), T.n > 0 && el('button', { class: 'plain', onclick: () => tourGo(T.n - 1) }, '上一步'))].filter(Boolean));
    if (had && done && !$('dlg').open) $('tourcard').querySelector('.main').focus();
  }
  tourPlace(shown(s.at));
}
/* 框住目標，說明放在旁邊放得下的地方 */
function tourPlace(r) {
  const card = $('tourcard');
  const [w, h, W, H, gap] = [card.offsetWidth, card.offsetHeight, innerWidth, innerHeight, 16];
  const clamp = (v, size, room) => Math.max(12, Math.min(v, room - size - 12));
  const box = r ? { left: r.left - 5, top: r.top - 5, width: r.width + 10, height: r.height + 10 } : { left: W / 2, top: H / 2, width: 0, height: 0 };
  for (const [k, v] of Object.entries(box)) $('tourring').style[k] = `${v}px`;
  $('tourring').classList.toggle('none', !r);
  const spots = r ? [[r.right + gap, r.top], [r.left - w - gap, r.top], [r.left, r.bottom + gap], [r.left, r.top - h - gap]] : [];
  const fit = [0, 1, 2, 3].find((i) => r && (i < 2 ? spots[i][0] >= 12 && spots[i][0] + w <= W - 12 : spots[i][1] >= 12 && spots[i][1] + h <= H - 12));
  const [x, y] = fit === undefined ? [(W - w) / 2, r ? H : (H - h) / 2] : spots[fit];
  card.style.left = `${clamp(x, w, W)}px`;
  card.style.top = `${clamp(y, h, H)}px`;
}
