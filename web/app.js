'use strict';
const $ = (id) => document.getElementById(id);
const TOKEN = document.querySelector('meta[name=box-token]').content;
const BUSY = ['working', 'asking'];
const S = { d: null, sid: null, events: [], open: null, parent: null, ctl: null, drawn: 0 };

/* ---------- 小工具 ---------- */
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', `#i-${name}`);
  s.append(u);
  return s;
}
const usd = (x) => x.toFixed(2);
const tok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}K` : String(n));
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}
async function api(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'X-Box': TOKEN }, body: JSON.stringify(body || {}) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
/* 按了會動的按鈕：做完前不能重按，失敗就說原因 */
const run = (fn) => async (ev) => {
  const b = ev && ev.currentTarget;
  if (b && 'disabled' in b) b.disabled = true;
  try { await fn(ev); } catch (e) { toast(e.message); } finally { if (b && 'disabled' in b) b.disabled = false; }
};
const norm = (p) => p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const now = () => S.d && S.d.sessions.find((s) => s.id === S.sid);

/* ---------- 文字排版（只用文字節點，不吃 HTML） ---------- */
function inline(box, text) {
  const re = /(`[^`\n]+`)|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    box.append(text.slice(at, m.index));
    if (m[1]) box.append(el('code', {}, m[1].slice(1, -1)));
    else if (m[2]) { const b = el('strong'); inline(b, m[2]); box.append(b); } else box.append(el('a', { href: m[4], target: '_blank', rel: 'noopener noreferrer' }, m[3]));
    at = m.index + m[0].length;
  }
  box.append(text.slice(at));
  return box;
}
function md(text) {
  const out = el('div', { class: 'say' });
  const L = text.replace(/\r/g, '').split('\n');
  const cells = (s) => s.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
  const ITEM = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
  for (let i = 0; i < L.length;) {
    let m;
    if (!L[i].trim()) { i += 1; continue; }
    if (/^\s*```/.test(L[i])) {
      const code = [];
      for (i += 1; i < L.length && !/^\s*```/.test(L[i]); i += 1) code.push(L[i]);
      i += 1;
      out.append(el('pre', {}, el('code', {}, code.join('\n'))));
    } else if ((m = L[i].match(/^(#{1,6})\s+(.*)$/))) {
      out.append(inline(el(m[1].length < 3 ? 'h2' : 'h3'), m[2]));
      i += 1;
    } else if (L[i].includes('|') && /^[\s|:-]+$/.test(L[i + 1] || '') && (L[i + 1] || '').includes('-')) {
      const t = el('table', {}, el('tr', {}, ...cells(L[i]).map((c) => inline(el('th'), c))));
      for (i += 2; i < L.length && L[i].includes('|'); i += 1) t.append(el('tr', {}, ...cells(L[i]).map((c) => inline(el('td'), c))));
      out.append(el('div', { class: 'tw' }, t));
    } else if (ITEM.test(L[i])) {
      const stack = [];
      for (; i < L.length && (m = L[i].match(ITEM)); i += 1) {
        const depth = m[1].length;
        while (stack.length && stack[stack.length - 1].depth > depth) stack.pop();
        if (!stack.length || stack[stack.length - 1].depth < depth) {
          const num = /\d/.test(m[2]);
          const list = el(num ? 'ol' : 'ul', num ? { start: parseInt(m[2], 10) } : {});
          const up = stack[stack.length - 1];
          (up ? up.list.lastChild : out).append(list);
          stack.push({ depth, list });
        }
        stack[stack.length - 1].list.append(inline(el('li'), m[3]));
      }
    } else {
      const para = [L[i]];
      for (i += 1; i < L.length && L[i].trim() && !ITEM.test(L[i]) && !/^\s*(```|#{1,6}\s)/.test(L[i]) && !L[i].includes('|'); i += 1) para.push(L[i]);
      const p = el('p');
      para.forEach((x, n) => { if (n) p.append(el('br')); inline(p, x); });
      out.append(p);
    }
  }
  return out;
}

/* ---------- 左邊：工作樹 ---------- */
function drawTree() {
  const old = $('showold').checked;
  const all = S.d.sessions.filter((s) => old || !s.archived || s.id === S.sid);
  const ids = new Set(all.map((s) => s.id));
  const kids = (id) => all.filter((s) => s.parent === id).sort((a, b) => a.created.localeCompare(b.created));
  const mark = (s) => {
    if (s.status === 'asking') return el('span', { class: 'tag' }, '等你');
    const c = s.status === 'working' || s.status === 'queued' ? s.status : s.unread && s.id !== S.sid ? (s.status === 'error' ? 'error' : 'unread') : '';
    const word = { working: '進行中', queued: '排隊中', error: '沒做完', unread: '有新結果' }[c];
    return c ? el('span', { class: `dot ${c}`, title: word, role: 'img', 'aria-label': word }) : null;
  };
  const row = (s) => el('li', {},
    el('div', { class: `rowbox${s.id === S.sid ? ' on' : ''}`, oncontextmenu: (ev) => { ev.preventDefault(); jobMenu(s.id, ev.clientX, ev.clientY); } },
      el('button', { class: `row${s.archived ? ' old' : ''}`, title: s.title, onclick: () => open(s.id) },
        s.parent && icon(s.title.startsWith('分支：') ? 'fork' : 'sub'), el('span', { class: 't' }, s.title), mark(s)),
      el('button', { class: 'more', 'aria-label': `《${s.title}》的選單`, 'aria-haspopup': 'menu', onclick: (ev) => { const r = ev.currentTarget.getBoundingClientRect(); jobMenu(s.id, r.left, r.bottom + 4); } }, icon('more'))),
    kids(s.id).length ? el('ul', {}, ...kids(s.id).map(row)) : null);
  const groups = new Map();
  for (const s of all.filter((x) => !x.parent || !ids.has(x.parent)).sort((a, b) => b.created.localeCompare(a.created))) {
    if (!groups.has(s.cwd)) groups.set(s.cwd, []);
    groups.get(s.cwd).push(s);
  }
  for (const p of S.d.projects) if (![...groups.keys()].some((c) => norm(c) === norm(p.path))) groups.set(p.path, []);
  const top = $('tree').scrollTop;
  $('tree').replaceChildren(...[...groups].flatMap(([cwd, list]) => [
    el('h2', { title: cwd }, icon('folder'), el('span', {}, folderName(cwd)),
      project(cwd) && el('button', { title: `在「${folderName(cwd)}」開新工作`, 'aria-label': `在「${folderName(cwd)}」開新工作`, onclick: () => compose(null, cwd) }, icon('plus'))),
    el('ul', {}, ...list.map(row))]));
  $('tree').scrollTop = top;
  $('keytext').textContent = S.d.key.set ? `金鑰（…${S.d.key.tail}）` : '填入金鑰';
}
const project = (cwd) => S.d.projects.find((x) => norm(x.path) === norm(cwd));
function folderName(cwd) {
  const p = project(cwd);
  return p ? p.name : cwd.split(/[\\/]/).filter(Boolean).pop();
}

/* ---------- 右鍵選單 ---------- */
let menuBack;
function closeMenu(back) {
  if ($('menu').hidden) return;
  $('menu').hidden = true;
  if (back && menuBack && menuBack.isConnected) menuBack.focus();
}
function jobMenu(id, x, y) {
  const s = S.d.sessions.find((k) => k.id === id);
  if (!s) return;
  const busy = [...BUSY, 'queued'].includes(s.status);
  const item = (text, key, fn, props = {}) => el('button', { role: 'menuitem', 'data-key': key.toLowerCase(), onclick: run(async () => { closeMenu(); await fn(); }), ...props }, text, el('kbd', {}, key));
  const m = $('menu');
  m.replaceChildren(item('分支', 'F', () => fork(null, id)), item('子工作', 'S', () => compose(id)), item('改名', 'R', () => rename(s)),
    item('開成果資料夾', 'O', () => api(`/api/sessions/${id}/open`)), el('hr'),
    ...(busy ? [item('停止', 'T', () => api(`/api/sessions/${id}/stop`))] : []),
    item(s.archived ? '取消封存' : '封存', 'A', () => archive(s)),
    item(busy ? '刪除（要先停止）' : '刪除', 'Backspace', () => removeDialog(s), { class: 'danger', disabled: busy }));
  m.hidden = false;
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
  menuBack = document.activeElement;
  m.firstChild.focus();
}
$('menu').addEventListener('contextmenu', (e) => e.preventDefault());
$('menu').addEventListener('keydown', (e) => {
  const list = [...$('menu').querySelectorAll('button:not(:disabled)')];
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const hit = list.find((b) => b.dataset.key === e.key.toLowerCase());
  if (step) list[(list.indexOf(document.activeElement) + step + list.length) % list.length].focus();
  else if (e.key === 'Escape' || e.key === 'Tab') closeMenu(true);
  else if (hit && !e.ctrlKey && !e.metaKey && !e.altKey) hit.click();
  else return;
  e.preventDefault();
});
document.addEventListener('pointerdown', (e) => { if (!$('menu').contains(e.target)) closeMenu(); }, true);
addEventListener('blur', () => closeMenu());
addEventListener('resize', () => closeMenu());
$('tree').addEventListener('scroll', () => closeMenu());

async function archive(s) {
  await api(`/api/sessions/${s.id}/edit`, { archived: !s.archived });
  toast(s.archived ? '已放回清單' : '已封存。勾左下角「顯示已封存」可以找回來');
}
function removeDialog(s) {
  const kids = S.d.sessions.filter((k) => k.parent === s.id).length;
  const box = el('input', { type: 'checkbox', id: 'rmfiles' });
  dialog('刪除這件工作？', el('p', {}, `《${s.title}》的對話會刪掉，救不回來。只是想收起來的話，用「封存」就好。`),
    kids ? el('p', {}, `底下的 ${kids} 件不會刪，會往上移一層。`) : null,
    el('div', { class: 'item' }, box, el('label', { htmlFor: 'rmfiles' }, '成果檔案也一起刪掉', el('small', {}, `沒勾就留在 ${s.out}`))),
    el('div', { class: 'btns' }, el('button', { class: 'danger', onclick: run(async () => {
      await api(`/api/sessions/${s.id}/delete`, { files: box.checked });
      $('dlg').close();
      if (S.sid === s.id) compose(null);
      toast('已刪除');
    }) }, '刪除'), el('button', { onclick: () => $('dlg').close() }, '取消')));
}

/* ---------- 中間：對話 ---------- */
function drawLog(full) {
  const flow = $('flow');
  const log = $('log');
  const stick = full || log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  if (full) { flow.replaceChildren(); S.drawn = 0; }
  flow.querySelectorAll('.tail').forEach((x) => x.remove());
  if (!S.sid) {
    flow.replaceChildren(el('div', { class: 'start' },
      el('h2', {}, S.parent ? '開一件子工作' : '要外包什麼？'),
      el('p', {}, S.parent ? '它會放在原本那件的下面，用同一個資料夾，但看不到原本的對話，所以要把需求寫完整。'
        : '把目標、要看哪些檔案、做完要長什麼樣子寫清楚，做出來會準很多。送出後它會先讀專案規則。')));
    return;
  }
  for (; S.drawn < S.events.length; S.drawn += 1) {
    const e = S.events[S.drawn];
    if (e.k === 'user') {
      const who = { child: '子工作回報', parent: '上一層交代' }[e.who];
      flow.append(el('div', { class: `me${who ? ' child' : ''}` }, who && el('span', { class: 'who' }, who), e.text));
    } else if (e.k === 'text') {
      flow.append(el('div', { class: 'turn' }, md(e.text), el('div', { class: 'acts' },
        el('button', { class: 'plain', onclick: run(async () => { await navigator.clipboard.writeText(e.text); toast('已複製'); }) }, '複製'),
        e.at && el('button', { class: 'plain', onclick: run(() => fork(e.n)) }, icon('fork'), '從這裡分支'))));
    } else if (e.k === 'tool') {
      let box = flow.lastElementChild;
      if (!box || !box.matches('details.steps')) {
        box = el('details', { class: 'steps' }, el('summary'), el('ul'));
        flow.append(box);
      }
      box.lastChild.append(el('li', { class: e.sub ? 'sub' : '', 'data-id': e.id }, el('b', {}, toolName(e.name)), shortPath(e.text)));
      box.firstChild.textContent = `做了 ${box.lastChild.children.length} 步`;
    } else if (e.k === 'result') {
      const li = !e.ok && flow.querySelector(`li[data-id="${CSS.escape(e.id || '')}"]`);
      if (li) li.append(el('div', { class: 'no' }, /denied by your permission|permission.*denied/i.test(e.text) ? '沒放行：這裡不在這件工作的權限內' : `沒成功：${e.text.replace(/<\/?tool_use_error>/g, '').slice(0, 220)}`));
    } else if (e.k === 'note' || e.k === 'error') {
      flow.append(el('p', { class: e.k === 'note' ? 'note' : 'err' }, e.text));
    }
  }
  const s = now();
  const o = S.open;
  if (o && o.live) { const t = md(o.live); t.classList.add('tail'); flow.append(t); }
  for (const a of (o && o.asks) || []) {
    const go = (ok, always) => run(() => api(`/api/sessions/${S.sid}/answer`, { id: a.id, ok, always }));
    flow.append(el('div', { class: 'ask tail' }, el('strong', {}, `要用「${toolName(a.name)}」，可以嗎？`), el('pre', {}, el('code', {}, a.text)),
      el('div', { class: 'btns' }, el('button', { class: 'main', onclick: go(true) }, '允許這次'),
        el('button', { onclick: go(true, true) }, '這件工作都允許'), el('button', { onclick: go(false) }, '不要'))));
  }
  if (s && s.status === 'working') { S.got = Date.now(); flow.append(el('p', { class: 'note tail', id: 'doing' }, doingText())); }
  if (s && s.status === 'queued') flow.append(el('p', { class: 'note tail' }, '排隊中，前面的做完就開始'));
  if (stick) log.scrollTop = log.scrollHeight;
}
/* 現在在做什麼、做了多久：想很久或寫長檔時，看得出來還在動 */
function doingText() {
  const d = S.open && S.open.doing;
  if (!d) return '準備中…';
  const past = Math.round((Date.now() - S.got) / 1000);
  const sec = d.sec + past;
  const what = { think: '正在想', text: '正在回覆', write: `正在準備「${toolName(d.name)}」`, run: `正在${toolName(d.name)}` }[d.kind] || '等 AI 回應';
  const time = sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
  const quiet = d.quiet + past;
  return `${what}…${d.chars > 400 ? `已寫約 ${d.chars.toLocaleString()} 字，` : ''}${time}${quiet > 180 ? `。已經 ${Math.floor(quiet / 60)} 分鐘沒有動靜，可能卡住了，可以按「停止」再送「繼續」` : ''}`;
}
setInterval(() => { if ($('doing')) $('doing').textContent = doingText(); }, 1000);
/* 路徑只留看得懂的部分：專案裡的寫相對路徑，成果資料夾的寫「成果」 */
function shortPath(text) {
  const s = now();
  let t = text.replace(/\\/g, '/');
  for (const [dir, name] of [[s && s.out, '成果/'], [s && s.cwd, '']]) {
    if (!dir) continue;
    const d = dir.replace(/\\/g, '/').replace(/\/$/, '');
    if (t.toLowerCase() === d.toLowerCase()) return name || '整個資料夾';
    t = t.split(`${d}/`).join(name);
  }
  return t === text.replace(/\\/g, '/') ? text : t;
}
function toolName(n) {
  const m = n.match(/^mcp__(.+?)__(.+)$/);
  if (m) return m[1] === 'box' ? '開子工作' : `${m[1]}：${m[2]}`;
  return { Read: '讀檔', Glob: '找檔案', Grep: '搜尋內容', Edit: '改檔', Write: '寫檔', Agent: '子代理', Skill: 'Skill', WebSearch: '上網搜尋', WebFetch: '讀網頁', Bash: '跑指令' }[n] || n;
}
function drawHead() {
  const s = now();
  $('title').textContent = s ? s.title : S.parent ? '新的子工作' : '新工作';
  $('where').textContent = s ? s.cwd : '';
  document.title = s ? `${s.title}｜外包小幫手` : '外包小幫手';
  const last = S.events.filter((e) => e.at).pop();
  $('headact').replaceChildren(...(s ? [
    el('button', { class: 'plain', disabled: !last, onclick: run(() => fork(last.n)) }, '分支'),
    el('button', { class: 'plain', onclick: () => compose(s.id) }, '子工作'),
    el('button', { class: 'plain', onclick: () => rename(s) }, '改名'),
    el('button', { class: 'plain', onclick: run(() => archive(s)) }, s.archived ? '取消封存' : '封存')] : []));
  const busy = s && [...BUSY, 'queued'].includes(s.status);
  $('stop').hidden = !busy;
  $('setup').hidden = Boolean(s);
  $('app').classList.toggle('fresh', !s);
  $('text').placeholder = s ? (busy ? '可以先打下一句，這一輪做完會接著處理' : '接著說，Enter 換行，Ctrl＋Enter 送出') : '例如：檢查 README 有沒有過時的地方，列出來並附改好的版本';
  lockHint();
}
function lockHint() {
  const p = S.d.projects.find((x) => x.path === $('cwd').value);
  const lock = !S.sid && !S.parent && p && p.locked;
  $('lockhint').hidden = !lock;
  $('mode').disabled = Boolean(lock);
  if (lock) $('mode').value = 'out';
}
function fillSetup() {
  const list = S.d.projects;
  const want = S.want && project(S.want);
  const keep = want ? want.path : $('cwd').value || localStorage.cwd;
  S.want = null;
  $('cwd').replaceChildren(...(list.length ? [] : [el('option', { value: '' }, '還沒選')]), ...list.map((p) => el('option', { value: p.path }, p.name)), el('option', { value: '+' }, '選其他資料夾…'));
  $('cwd').value = list.some((p) => p.path === keep) ? keep : list.length ? list[0].path : '';
  if (!$('mode').options.length) {
    $('mode').replaceChildren(...Object.entries(S.d.modes).map(([k, v]) => el('option', { value: k }, v)));
    $('model').replaceChildren(...S.d.models.map((m) => el('option', { value: m.id }, m.name)));
    $('cap').value = S.d.task_cap;
  }
  $('cwd').disabled = Boolean(S.parent);
  const up = S.parent && S.d.sessions.find((s) => s.id === S.parent);
  if (up) { const o = el('option', { value: up.cwd }, folderName(up.cwd)); $('cwd').replaceChildren(o); $('mode').value = up.mode; }
}

/* ---------- 右邊：額度、上下文、這件工作 ---------- */
const PART = { system_prompt: '開場說明與專案規則', system_tools: '內建工具', mcp_tools: 'MCP 工具', skills: 'Skills 說明（含內建）', messages: '對話', memory_files: '記憶檔', custom_agents: '子代理設定' };
function typing(box) { return box.contains(document.activeElement) && document.activeElement.matches('input,select'); }
function drawInfo() {
  const q = S.d.quota;
  if (q.unset) {
    $('quota').replaceChildren(el('h2', {}, '額度', el('button', { class: 'plain', onclick: quotaDialog }, '填入')), el('p', {}, '還不知道剩多少。到 Console 看一次餘額填進來，才會開始計算，也才能派工作。'));
    drawRest();
    return;
  }
  const pct = q.usd ? Math.max(0, Math.min(100, (q.left / q.usd) * 100)) : 0;
  const start = new Date(q.at);
  const end = new Date(`${q.expires}T23:59:59`);
  const should = Math.max(0, Math.min(100, ((end - Date.now()) / Math.max(1, end - start)) * 100));
  const tank = el('div', { class: `tank${pct < 10 ? ' low' : ''}`, role: 'img', 'aria-label': `剩 ${pct.toFixed(0)}%` }, el('i'), q.days >= 0 && el('b', { title: '照日期平均花，現在應該剩到這裡' }));
  tank.firstChild.style.width = `${pct}%`;
  if (q.days >= 0) tank.lastChild.style.left = `calc(${should}% - 1px)`;
  const day = q.expires.slice(5).replace('-', '/').replace(/^0/, '').replace('/0', '/');
  $('quota').replaceChildren(...[el('h2', {}, '額度', el('button', { class: 'plain', onclick: quotaDialog }, '校正')),
    el('p', { class: 'left' }, '剩約', el('strong', {}, usd(Math.max(0, q.left))), '美元'), tank,
    el('p', {}, q.days < 0 ? `${day} 已到期，請校正後再用` : q.days === 0 ? '今天到期' : `${day} 到期，還有 ${q.days} 天`),
    q.days > 0 && q.left > 0 && el('p', {}, `平均每天可用 ${usd(q.left / (q.days + 1))} 美元。白線是照日期平均花，現在該剩到的位置。`)].filter(Boolean));
  drawRest();
}
function drawRest() {
  const s = now();
  const o = S.open;
  $('ctx').hidden = $('job').hidden = !s;
  if (s) {
    const u = o && o.usage;
    const max = (u && u.max) || S.d.autocompact;
    const parts = ((u && u.parts) || []).filter((p) => p.kind === 'used' && p.tokens);
    const bar = el('div', { class: 'bar' }, ...parts.map((p, i) => { const x = el('i', { class: `c${i % 7}` }); x.style.width = `${(p.tokens / max) * 100}%`; return x; }));
    if (!parts.length && s.ctx) { const x = el('i', { class: 'c0' }); x.style.width = `${Math.min(100, (s.ctx / max) * 100)}%`; bar.append(x); }
    if (!typing($('ctx'))) {
      const sel = el('select', { 'aria-label': '自動整理門檻', onchange: run((ev) => { const v = ev.currentTarget.value; ev.currentTarget.blur(); return api('/api/do/autocompact', { tokens: v }); }) },
        ...[...new Set([100000, 150000, 200000, 300000, S.d.autocompact])].sort((a, b) => a - b).map((n) => el('option', { value: n, selected: n === S.d.autocompact }, tok(n))));
      $('ctx').replaceChildren(el('h2', {}, '上下文', el('button', { class: 'plain', disabled: s.status !== 'idle' || !s.started, title: '把前面的對話整理成摘要，會花一點錢', onclick: run(() => api(`/api/sessions/${s.id}/send`, { text: '/compact' })) }, '現在整理')),
        el('p', {}, s.ctx ? `已用 ${tok(s.ctx)}／${tok(max)}（${Math.round((s.ctx / max) * 100)}%）` : '送出後才有數字'), bar,
        el('dl', {}, ...parts.flatMap((p, i) => [el('dt', {}, el('i', { class: `c${i % 7}` }), PART[p.id] || p.name), el('dd', {}, tok(p.tokens))])),
        el('div', { class: 'field' }, '超過多少自動整理', sel));
    }
    if (!typing($('job'))) {
      const edit = (k, done) => run(async (ev) => { const t = ev.currentTarget; const v = t.value; t.blur(); try { await api(`/api/sessions/${s.id}/edit`, { [k]: v }); if (done) toast(done); } finally { drawInfo(); } });
      const busy = BUSY.includes(s.status);
      const pick = (k, list, label) => el('div', { class: 'field' }, label, el('select', { 'aria-label': label, disabled: busy || (k === 'mode' && isLocked(s.cwd)), onchange: edit(k) }, ...list.map(([v, t]) => el('option', { value: v, selected: v === s[k] }, t))));
      const files = (o && o.files) || [];
      $('job').replaceChildren(...[el('h2', {}, '這件工作'), el('dl', {}, el('dt', {}, '已花'), el('dd', {}, `${usd(s.cost)} 美元`)),
        el('div', { class: 'field' }, '上限（美元）', el('input', { type: 'number', step: 0.5, min: 0.5, value: s.cap, 'aria-label': '這件工作的金額上限', onchange: edit('cap', busy && '已改。做到原本的上限時，會用新的上限接著做') })),
        !s.attended && !s.parent && el('p', {}, '這件是從命令列派來的（通常是別的 AI），上限、模型都是當時給的。'),
        pick('model', S.d.models.map((m) => [m.id, m.name]), '模型'), pick('mode', Object.entries(S.d.modes), '權限'), busy && el('p', {}, '模型和權限要等這一輪做完才能改。'),
        el('h2', { class: 'mt' }, '成果', el('button', { class: 'plain', onclick: run(() => api(`/api/sessions/${s.id}/open`)) }, '開資料夾')),
        files.length ? el('ul', { class: 'files' }, ...files.map((f) => el('li', {}, el('button', { class: 'plain', onclick: run(() => preview(s.id, f.name)) }, f.name)))) : el('p', {}, '還沒有檔案')].filter(Boolean));
    }
  }
  const line = (name, count, fn) => el('button', { class: 'line', onclick: run(fn) }, name, el('span', {}, count));
  $('ext').replaceChildren(el('h2', {}, '擴充'), line('記憶', '查看、修改', memoryDialog), line('Skills', `開 ${S.d.skills_on} 個`, skillsDialog), line('MCP', `開 ${S.d.mcp_on} 個`, mcpDialog));
}
const isLocked = (cwd) => Boolean((project(cwd) || {}).locked);

/* ---------- 對話框 ---------- */
function dialog(title, ...body) {
  $('dlgtitle').textContent = title;
  $('dlgbody').replaceChildren(...body.filter(Boolean));
  if (!$('dlg').open) $('dlg').showModal();
}
const field = (label, props) => { const i = el('input', props); return [el('label', { class: 'f' }, label, i), i]; };
function keyDialog() {
  const [l, i] = field('API 金鑰（sk-ant- 開頭）', { type: 'password', autocomplete: 'off', placeholder: S.d.key.set ? `現在用的是 …${S.d.key.tail}，貼新的就會換掉` : 'sk-ant-…' });
  dialog('金鑰', el('p', {}, '只存在這台電腦的 .env，不會進 Git。在 Anthropic Console 的 API Keys 建立。'), l,
    el('div', { class: 'btns' }, el('button', { class: 'main', onclick: run(async () => { await api('/api/do/key', { key: i.value }); i.value = ''; const r = await api('/api/do/key-test'); $('dlg').close(); toast(`已儲存。${r.text}`); }) }, '儲存並測試'),
      el('button', { disabled: !S.d.key.set, onclick: run(async () => toast((await api('/api/do/key-test')).text)) }, '測試現在這把')));
}
function quotaDialog() {
  const q = S.d.quota;
  const [a, usdIn] = field('Console 現在顯示的餘額（美元）', { type: 'number', min: 0, step: 0.01, value: q.unset ? '' : Math.max(0, q.left).toFixed(2) });
  const [b, dayIn] = field('到期日', { type: 'date', value: q.expires });
  dialog('校正額度', el('p', {}, '一般金鑰查不到 Console 的真實餘額，所以這裡是估算：你填的餘額，減掉之後在這裡花的。別的程式用同一把金鑰花的不會算到，隔幾天對一次就好。'), a, b,
    el('p', {}, el('a', { href: 'https://platform.claude.com/spending/billing', target: '_blank', rel: 'noopener noreferrer' }, '打開 Console 帳單頁（附贈額度在 Promotional credits 那區）')),
    el('div', { class: 'btns' }, el('button', { class: 'main', onclick: run(async () => { await api('/api/do/quota', { usd: usdIn.value, expires: dayIn.value }); $('dlg').close(); }) }, '儲存')));
}
async function memoryDialog() {
  const cwd = now() ? now().cwd : $('cwd').value;
  if (!cwd) throw new Error('先選一個資料夾，記憶是每個資料夾各一份');
  const d = await api('/api/do/memory', { cwd });
  const t = el('textarea', { value: d.text, 'aria-label': '記憶內容', placeholder: '例如：回覆要短，先講結論' });
  dialog(`記憶：${folderName(cwd)}`, el('p', {}, '每次開工都會先讀這裡。你糾正它、或說以後都要這樣做，它也會自己記進來。'), t,
    d.files.length ? el('p', {}, `另有 ${d.files.length} 份細節：${d.files.join('、')}`) : null,
    d.shared ? el('p', {}, '這個專案還會先讀你在 Claude Code 累積的決定（只讀，不會改到）。') : null,
    el('div', { class: 'btns' }, el('button', { class: 'main', onclick: run(async () => { await api('/api/do/memory', { cwd, text: t.value }); $('dlg').close(); toast('已儲存，下一句開始生效'); }) }, '儲存')));
}
async function skillsDialog() {
  const { items } = await api('/api/do/skills');
  dialog('Skills', el('p', {}, '打開後它會在需要時自己使用。需要跑程式的 skill，只有「改檔、跑指令先問」的工作能用。每開一個都會多占一點上下文。'),
    ...(items.length ? items.map((s, i) => el('div', { class: 'item' }, el('input', { type: 'checkbox', id: `sk${i}`, checked: s.on, onchange: run(async (ev) => { const c = ev.currentTarget; try { await api('/api/do/skill', { path: s.path, on: c.checked }); } catch (e) { c.checked = !c.checked; throw e; } }) }),
      el('label', { htmlFor: `sk${i}` }, s.name, el('small', {}, `來自 ${s.from}。${s.text}`)))) : [el('p', {}, '還沒有 skill。把 skill 資料夾放進「外包小幫手\\skills」就會出現。')]));
}
async function mcpDialog() {
  const d = await api('/api/do/mcp-list');
  const set = (b) => run(async () => { await api('/api/do/mcp-set', b); await mcpDialog(); });
  const state = new Map(((now() && now().mcp) || []).map((m) => [m.name, m.status]));
  const [a, name] = field('名稱（英文）', { placeholder: 'blender' });
  const [b, what] = field('網址、啟動指令，或整段 JSON 設定', { placeholder: 'https://…/mcp　或　uvx blender-mcp' });
  dialog('MCP', el('p', {}, '打開後它就能用那個工具，第一次用會先問你。Gmail、雲端硬碟這類在 claude.ai 連好的連接器屬於訂閱帳號，API 金鑰用不到。'),
    ...d.items.map((m, i) => el('div', { class: 'item' }, el('input', { type: 'checkbox', id: `mc${i}`, checked: m.on, onchange: (ev) => set({ name: m.name, on: ev.currentTarget.checked })() }),
      el('label', { htmlFor: `mc${i}` }, m.name, m.rule && el('small', {}, m.rule), el('small', {}, m.text), state.has(m.name) && el('small', {}, { connected: '這件工作：已連上', failed: '這件工作：連不上', 'needs-auth': '這件工作：需要登入' }[state.get(m.name)] || state.get(m.name))),
      el('button', { class: 'plain', onclick: set({ name: m.name, remove: true }) }, '移除'))),
    d.import.length ? el('div', {}, el('p', {}, '從 Claude Code 複製設定過來：'), el('div', { class: 'btns' }, ...d.import.map((n) => el('button', { onclick: set({ name: n, import: true }) }, n)))) : null,
    el('h3', {}, '自己加'), a, b, el('div', { class: 'btns' }, el('button', { class: 'main', onclick: run(async () => { await api('/api/do/mcp-set', { name: name.value, add: what.value || ' ' }); await mcpDialog(); }) }, '加入')));
}
async function preview(id, name) {
  const { text } = await api(`/api/sessions/${id}/file`, { name });
  dialog(name, /\.(md|txt)$/i.test(name) ? md(text) : el('pre', {}, el('code', {}, text)));
}
function rename(s) {
  const [l, i] = field('名稱', { value: s.title, maxLength: 40 });
  dialog('改名', l, el('div', { class: 'btns' }, el('button', { class: 'main', onclick: run(async () => { await api(`/api/sessions/${s.id}/edit`, { title: i.value }); $('dlg').close(); }) }, '儲存')));
}

/* ---------- 切換與更新 ---------- */
const narrow = () => matchMedia('(max-width: 1080px)').matches;
function open(id) {
  Object.assign(S, { sid: id, parent: null, events: [], open: null });
  localStorage.sid = id || '';
  if (narrow()) $('app').classList.add('noside');
  poll(true);
  $('text').focus();
}
function compose(parent, cwd) {
  Object.assign(S, { sid: null, parent: parent || null, want: cwd || null, events: [], open: null });
  localStorage.sid = '';
  if (cwd) localStorage.cwd = project(cwd).path;
  if (narrow()) $('app').classList.add('noside');
  draw(true);
  poll(true);
  $('text').focus();
}
async function fork(n, from = S.sid) { const { id } = await api(`/api/sessions/${from}/fork`, { n }); open(id); toast('已分支，在這裡接著說就好，原本那條不受影響'); }
/* 滑鼠按著的時候先不重畫，不然按鈕會在按下到放開之間被換掉，變成按了沒反應 */
const press = { on: false, late: null, timer: 0 };
function release() {
  clearTimeout(press.timer);
  press.on = false;
  if (press.late !== null) { const full = press.late; press.late = null; draw(full); }
}
document.addEventListener('pointerdown', () => { press.on = true; clearTimeout(press.timer); press.timer = setTimeout(release, 1500); }, true);
for (const k of ['pointerup', 'pointercancel']) document.addEventListener(k, () => setTimeout(release), true);
function draw(full) {
  if (press.on && !full) { press.late = press.late || false; return; }
  if (full || !S.sid) fillSetup();
  drawTree();
  drawHead();
  drawLog(full);
  drawInfo();
  tourDraw();
}
async function poll(reset) {
  if (S.ctl) S.ctl.abort();
  const ctl = S.ctl = new AbortController();
  let full = reset;
  let ver = reset ? 0 : S.d.ver;
  while (!ctl.signal.aborted) {
    try {
      const r = await fetch(`/api/state?ver=${ver}&sid=${S.sid || ''}&after=${S.events.length}`, { headers: { 'X-Box': TOKEN }, signal: ctl.signal });
      if (r.status === 403) { location.reload(); return; }
      if (!r.ok) throw new Error((await r.json()).error);
      const d = await r.json();
      if (ctl.signal.aborted) return;
      S.d = d;
      if (S.sid && !d.open) { S.sid = null; full = true; }
      if (d.open) { S.events.push(...d.open.events); S.open = d.open; }
      ver = d.ver;
      draw(full);
      full = false;
      const s = now();
      if (s && s.unread && !document.hidden) api(`/api/sessions/${s.id}/read`).catch(() => {});
    } catch (e) {
      if (ctl.signal.aborted) return;
      toast(e instanceof TypeError ? '小幫手已經關了，重新打開「開啟外包小幫手」' : e.message);
      await new Promise((ok) => { setTimeout(ok, 3000); });
    }
  }
}

$('new').onclick = () => compose(null);
$('guide').onclick = tourStart;
$('key').onclick = keyDialog;
addEventListener('resize', () => { if (T.list) tourDraw(); });
$('showold').onchange = drawTree;
$('tside').onclick = () => { $('app').classList.toggle('noside'); if (narrow()) $('app').classList.add('noinfo'); };
$('tinfo').onclick = () => { $('app').classList.toggle('noinfo'); if (narrow()) $('app').classList.add('noside'); };
$('log').addEventListener('click', () => { if (narrow()) $('app').classList.add('noside', 'noinfo'); });
$('stop').onclick = run(() => api(`/api/sessions/${S.sid}/stop`));
async function pickFolder() {
  fillSetup();
  lockHint();
  const { path } = await api('/api/do/pick');
  if (!path) return;
  await api('/api/do/project', { path });
  $('cwd').append(el('option', { value: path }, path));
  $('cwd').value = localStorage.cwd = path;
  lockHint();
}
$('cwd').onchange = run(async () => {
  if ($('cwd').value === '+') { await pickFolder(); return; }
  localStorage.cwd = $('cwd').value;
  lockHint();
});
$('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } });
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text || $('send').disabled) return;
  if (!S.d.key.set) { keyDialog(); return; }
  if (!S.sid && !$('cwd').value) { toast('先在上面選一個資料夾'); return; }
  $('send').disabled = true;
  try {
    if (S.sid) await api(`/api/sessions/${S.sid}/send`, { text });
    else open((await api('/api/sessions', { prompt: text, cwd: $('cwd').value, mode: $('mode').value, model: $('model').value, cap: $('cap').value, parent: S.parent })).id);
    $('text').value = '';
    $('log').scrollTop = $('log').scrollHeight;
  } catch (err) { toast(err.message); } finally { $('send').disabled = false; }
});
const fit = () => ['noside', 'noinfo'].forEach((c) => $('app').classList.toggle(c, narrow()));
matchMedia('(max-width: 1080px)').addEventListener('change', fit);
fit();
S.sid = localStorage.sid || null;
poll(true);
