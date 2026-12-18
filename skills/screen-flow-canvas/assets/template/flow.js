// 스토리보드 명세(specs.json)의 행동별 이동을 화살표로, 프로젝트 와이어프레임을 프레임으로 배치한다.
// 화면 안에서 여는 팝업은 popups.mjs에서 읽어 부모 화면 아래에 두고, 와이어프레임에서 실제로 열어 보여준다.
import { wireframeReferences } from '../storyboard/wireframe-refs.mjs';
import { accounts } from '../wireframe/model.mjs';
import { popups as popupList } from './popups.mjs';

const FRAME_W = 300;
const FRAME_H = 228;
const POP_GAP = 56;
// 팝업 썸네일을 동시에 여는 수. 늘리면 빨리 채워지지만 처음 열 때 브라우저가 무거워진다.
const POPUP_CONCURRENCY = 6;
const ROW_GAP = 64;
const COL_GAP = 230;
const LANE_PAD = 28;
const TOP = 96;
const LANES = [
  { title: '진입', sub: 'C01 공통', ids: ['C01'] },
  { title: '서비스 어드민·조직', sub: 'A01–A02 · M07–M08', ids: ['A02', 'A01', 'M08', 'M07'] },
  { title: '분석 운영', sub: 'M01–M06', ids: ['M01', 'M03', 'M04', 'M05', 'M06', 'M02'] },
  { title: '업무', sub: 'O01–O04', ids: ['O03', 'O01', 'O04', 'O02'] },
  { title: '보고서', sub: 'O05–O07 · O10', ids: ['O05', 'O06', 'O10', 'O07'] },
  { title: '공통 근거', sub: 'C02–C03', ids: ['C02', 'C03'] },
  { title: '후속', sub: 'O08–O09', ids: ['O08', 'O09'] },
];
const ROLE_ORDER = ['admin', 'hq', 'supervisor', 'owner'];
// 선택한 화면의 이동마다 색을 하나씩 주고, 와이어프레임 안의 해당 버튼과 연결선을 같은 색으로 칠한다.
const PALETTE = ['#465dc1', '#c2571a', '#1f8a6d', '#9b4dca', '#b8860b', '#1f7fb0', '#c23b6e', '#5f7a1f', '#6d5bd0', '#a0522d'];
const MAX_MARKS = 8;

const $ = selector => document.querySelector(selector);
const canvas = $('#flow-canvas');
const stage = $('#flow-stage');
const svg = $('#flow-edges');
const framesLayer = $('#flow-frames');
const panel = $('#flow-panel');
const emptyPanel = panel.innerHTML;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const view = { x: 40, y: 20, k: 0.5 };
let screens = new Map();
let popups = new Map();
let positions = new Map();
let edges = [];
let access = {};
let role = 'all';
let selected = null;
let edgeColors = new Map();
let edgeMarks = new Map();
let hovered = null;
let markRetry = null;
let viewBeforeHover = null;
let anim = null;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const expanded = new Set();
const THUMB_SCALE = FRAME_W / 1280;
const MAX_PAGE_H = 4000;

const isPopup = id => popups.has(id);
const nodeTitle = id => (screens.get(id) || popups.get(id))?.title ?? '';
const nodeRef = id => wireframeReferences[isPopup(id) ? popups.get(id).parent : id];

const applyView = () => {
  stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  $('#zoom-value').textContent = `${Math.round(view.k * 100)}%`;
};
// 캔버스를 목표 위치로 부드럽게 옮긴다. 사용자가 끌거나 확대하면 바로 멈춘다.
const cancelAnim = () => { if (anim) cancelAnimationFrame(anim.frame); anim = null; };
const animateTo = (target, { restoring = false, duration = 420 } = {}) => {
  cancelAnim();
  if (reduceMotion.matches) { Object.assign(view, target); applyView(); return; }
  const from = { ...view };
  const start = performance.now();
  const ease = p => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
  anim = { target: { ...target }, restoring };
  const step = now => {
    const p = Math.min(1, (now - start) / duration);
    const e = ease(p);
    // 배율은 비율로 보간해야 확대·축소가 일정한 속도로 보인다.
    view.k = from.k * (target.k / from.k) ** e;
    view.x = from.x + (target.x - from.x) * e;
    view.y = from.y + (target.y - from.y) * e;
    applyView();
    if (p < 1) anim.frame = requestAnimationFrame(step); else anim = null;
  };
  anim.frame = requestAnimationFrame(step);
};
const zoomAt = (k, cx, cy) => {
  cancelAnim();
  const next = Math.min(2, Math.max(0.1, k));
  view.x = cx - (cx - view.x) * next / view.k;
  view.y = cy - (cy - view.y) * next / view.k;
  view.k = next;
  applyView();
};
const contentBounds = () => {
  const boxes = [...positions.values()];
  return {
    width: Math.max(...boxes.map(b => b.x + b.w)) + LANE_PAD,
    height: Math.max(...boxes.map(b => b.y + b.h)) + LANE_PAD,
  };
};
const fit = () => {
  cancelAnim();
  const { width, height } = contentBounds();
  const rect = canvas.getBoundingClientRect();
  view.k = Math.min(1.2, Math.max(0.1, Math.min(rect.width / width, rect.height / height) * 0.94));
  view.x = (rect.width - width * view.k) / 2;
  view.y = (rect.height - height * view.k) / 2;
  applyView();
};
const centerOn = id => {
  const box = positions.get(id);
  if (!box) return;
  const rect = canvas.getBoundingClientRect();
  const k = view.k < 0.45 ? 0.6 : view.k;
  animateTo({ k, x: rect.width / 2 - (box.x + box.w / 2) * k, y: rect.height / 2 - (box.y + box.h / 2) * k });
};

// 와이어프레임의 화면별 접근 수준(data-access)과 계정 수준으로 역할별 화면을 정한다. 팝업은 부모 화면을 따른다.
const roleCanSee = (who, id) => {
  if (isPopup(id)) return roleCanSee(who, popups.get(id).parent);
  if (who === 'all' || who === 'admin' || id === 'C01') return true;
  const need = access[id] || 'owner';
  if (need === 'admin') return false;
  return (accounts[who]?.level ?? 0) >= (accounts[need]?.level ?? 0);
};
const homeOf = who => accounts[who]?.screen?.toUpperCase();

function layout(list) {
  const placed = new Set();
  const lanes = LANES.map(lane => ({ ...lane, ids: lane.ids.filter(id => screens.has(id)) }));
  lanes.forEach(lane => lane.ids.forEach(id => placed.add(id)));
  const rest = list.map(s => s.id).filter(id => !placed.has(id));
  if (rest.length) lanes.push({ title: '기타', sub: '배치 미지정', ids: rest });
  positions = new Map();
  const parts = [];
  lanes.forEach((lane, col) => {
    const x = LANE_PAD + col * (FRAME_W + COL_GAP);
    let y = TOP;
    lane.ids.forEach(id => {
      positions.set(id, { x, y, w: FRAME_W, h: FRAME_H, col });
      const children = [...popups.values()].filter(p => p.parent === id);
      let bottom = y + FRAME_H;
      // 팝업도 화면과 같은 크기의 프레임으로 부모 화면 아래에 차례로 둔다.
      children.forEach((popup, order) => {
        const top = bottom + POP_GAP;
        positions.set(popup.id, { x, y: top, w: FRAME_W, h: FRAME_H, col, order });
        bottom = top + FRAME_H;
      });
      y = bottom + ROW_GAP;
    });
    const height = y - ROW_GAP - TOP;
    parts.push(`<div class="lane-box" style="left:${x - 18}px;top:${TOP - 44}px;width:${FRAME_W + 36}px;height:${height + 62}px"></div>`);
    parts.push(`<h2 class="lane-title" style="left:${x}px;top:${TOP - 92}px">${escape(lane.title)}<small>${escape(lane.sub)}</small></h2>`);
  });
  return parts.join('');
}

function frameHTML(screen) {
  const box = positions.get(screen.id);
  const ref = wireframeReferences[screen.id];
  const stageName = screen.delivery?.stage || screen.stage;
  const thumb = ref
    ? `<iframe src="/wireframe/index.html#${escape(ref[0])}" loading="lazy" tabindex="-1" title="${escape(screen.id)} 와이어프레임 축소 보기"></iframe>`
    : '<p class="no-preview">연결된 와이어프레임이 없습니다.</p>';
  return `<div class="frame" role="button" tabindex="0" data-id="${escape(screen.id)}" style="left:${box.x}px;top:${box.y}px"
    aria-label="${escape(screen.id)} ${escape(screen.title)}, ${escape(stageName)}">
    <span class="frame-head"><span class="frame-id">${escape(screen.id)}</span><span class="frame-title">${escape(screen.title)}</span><span class="stage-chip" data-stage="${escape(stageName)}">${escape(stageName)}</span></span>
    <span class="frame-thumb" aria-hidden="true">${thumb}</span>
  </div>`;
}

function popupHTML(popup) {
  const box = positions.get(popup.id);
  const ref = wireframeReferences[popup.parent];
  return `<div class="frame popup" role="button" tabindex="0" data-id="${escape(popup.id)}" style="left:${box.x}px;top:${box.y}px"
    aria-label="${escape(popup.id)} 팝업 ${escape(popup.title)}, ${escape(popup.parent)}에서 열기">
    <span class="frame-head"><span class="frame-id">${escape(popup.id)}</span><span class="frame-title">${escape(popup.title)}</span><span class="popup-chip">팝업</span></span>
    <span class="frame-thumb" aria-hidden="true">${ref
      ? `<iframe data-popup-src="/wireframe/index.html#${escape(ref[0])}" tabindex="-1" title="${escape(popup.id)} 팝업 축소 보기"></iframe><span class="popup-wait">여는 중</span>`
      : '<p class="no-preview">연결된 와이어프레임이 없습니다.</p>'}</span>
  </div>`;
}

// 와이어프레임 안에서 팝업을 여는 조작을 순서대로 실행한다. 확인 버튼은 누르지 않는다.
async function runSteps(doc, popup) {
  const pause = () => new Promise(resolve => setTimeout(resolve, 250));
  const visible = selector => [...doc.querySelectorAll(selector)].find(node => node.offsetParent);
  for (const [kind, selector] of popup.steps || [['click', popup.trigger]]) {
    const node = visible(selector);
    if (!node) return;
    if (kind === 'click') node.click();
    if (kind === 'choose') {
      const value = [...node.options].map(option => option.value).find(option => option && option !== node.value);
      if (value === undefined) return;
      node.value = value;
      node.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (kind === 'submit') node.requestSubmit();
    await pause();
  }
}

// 팝업 축소 보기: 부모 화면을 불러와 버튼을 눌러 팝업이 열린 화면 전체를 보여준다.
function loadPopupThumbs() {
  const queue = [...framesLayer.querySelectorAll('iframe[data-popup-src]')];
  const next = () => {
    const frame = queue.shift();
    if (!frame) return;
    const popup = popups.get(frame.closest('.frame').dataset.id);
    frame.addEventListener('load', () => setTimeout(() => {
      try {
        const doc = frame.contentDocument;
        runSteps(doc, popup).then(() => setTimeout(() => {
          const dialog = [...doc.querySelectorAll('dialog')].find(node => node.open);
          const wait = frame.parentElement.querySelector('.popup-wait');
          if (dialog) {
            doc.activeElement?.blur?.();
            wait?.remove();
          } else if (wait) wait.textContent = '와이어프레임에서 팝업을 열지 못했습니다.';
          // 팝업의 자동 초점이 캔버스의 키보드 조작을 가져가지 않게 한다.
          if (document.activeElement === frame) canvas.focus({ preventScroll: true });
          next();
        }, 350));
      } catch { next(); }
    }, 700), { once: true });
    frame.src = frame.dataset.popupSrc;
  };
  for (let i = 0; i < POPUP_CONCURRENCY; i += 1) next();
}

function collectEdges(list) {
  const byPair = new Map();
  const add = (from, to, action, when, kind) => {
    const key = `${from}>${to}`;
    const edge = byPair.get(key) || { from, to, actions: new Set(), whens: new Set(), kind };
    if (action) edge.actions.add(action);
    if (when) edge.whens.add(when);
    byPair.set(key, edge);
  };
  for (const screen of list) {
    for (const contract of screen.contracts) {
      for (const dest of contract.destinations || []) {
        if (screens.has(dest.screen) && dest.screen !== screen.id) add(screen.id, dest.screen, contract.id, dest.when, 'screen');
      }
    }
  }
  for (const popup of popups.values()) {
    add(popup.parent, popup.id, null, '팝업 열기 · 닫으면 이 화면으로 돌아옴', 'popup');
    for (const route of popup.routes || []) {
      // 팝업을 거쳐 이어지는 이동은 부모 화면에서 바로 가는 선 대신 팝업에서 시작한다.
      const direct = byPair.get(`${popup.parent}>${route.to}`);
      if (direct && [...direct.actions].every(id => route.actions.includes(id))) byPair.delete(`${popup.parent}>${route.to}`);
      route.actions.forEach(id => add(popup.id, route.to, id, route.when, 'via'));
    }
  }
  return [...byPair.values()];
}

// 같은 면으로 드나드는 화살표가 겹치지 않게 상대 화면의 높이 순서로 연결점을 나눈다.
function routeEdges() {
  const ports = new Map();
  const addPort = (id, side, edge, end, otherY) => {
    const key = `${id}:${side}`;
    if (!ports.has(key)) ports.set(key, []);
    ports.get(key).push({ edge, end, otherY });
  };
  for (const edge of edges) {
    const a = positions.get(edge.from), b = positions.get(edge.to);
    if (edge.kind === 'popup') {
      // 첫 팝업은 부모 바로 아래로 잇고, 다음 팝업은 앞 팝업을 가로지르지 않게 왼쪽으로 돌아서 잇는다.
      if (!b.order) {
        edge.d = `M${a.x + a.w / 2},${a.y + a.h} L${b.x + b.w / 2},${b.y}`;
      } else {
        const out = a.x - 28 - (b.order - 1) * 10;
        const from = a.y + a.h - 30, to = b.y + b.h / 2;
        edge.d = `M${a.x},${from} L${out},${from} L${out},${to} L${b.x},${to}`;
      }
      continue;
    }
    if (b.col > a.col) edge.sides = ['right', 'left'];
    else if (b.col < a.col) edge.sides = ['left', 'right'];
    else edge.sides = ['right', 'right'];
    addPort(edge.from, edge.sides[0], edge, 'from', b.y);
    addPort(edge.to, edge.sides[1], edge, 'to', a.y);
  }
  for (const [key, list] of ports) {
    const [id, side] = key.split(':');
    const box = positions.get(id);
    list.sort((p, q) => p.otherY - q.otherY);
    const top = 52;
    const usable = box.h - top - 20;
    list.forEach((port, i) => {
      const y = box.y + (list.length === 1 ? top + usable / 2 : top + i * usable / (list.length - 1));
      const x = side === 'right' ? box.x + box.w : box.x;
      port.edge[port.end === 'from' ? 'p1' : 'p2'] = { x, y };
    });
  }
  return edges.map(edge => {
    const { p1, p2 } = edge;
    let d;
    if (edge.kind === 'popup') d = edge.d;
    else {
      const span = Math.abs(p2.x - p1.x);
      let c1, c2;
      if (edge.sides[0] === 'right' && edge.sides[1] === 'left') {
        const dx = Math.max(70, span / 2);
        c1 = { x: p1.x + dx, y: p1.y }; c2 = { x: p2.x - dx, y: p2.y };
      } else if (edge.sides[0] === 'left') {
        const dx = Math.max(90, span / 3);
        c1 = { x: p1.x - dx, y: p1.y }; c2 = { x: p2.x + dx, y: p2.y };
      } else {
        const dx = 70 + Math.abs(p2.y - p1.y) * 0.18;
        c1 = { x: p1.x + dx, y: p1.y }; c2 = { x: p2.x + dx, y: p2.y };
      }
      d = `M${p1.x},${p1.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p2.x},${p2.y}`;
    }
    const width = edge.kind === 'popup' ? '1.6' : (1.6 + Math.min(edge.actions.size, 4) * 0.7).toFixed(1);
    const label = edge.kind === 'popup' ? '팝업 열기·복귀' : [...edge.actions].join(', ');
    return `<path class="edge-${edge.kind}" data-from="${edge.from}" data-to="${edge.to}" stroke-width="${width}" d="${d}"><title>${escape(edge.from)} → ${escape(edge.to)} · ${escape(label)}</title></path>`;
  }).join('');
}

function markers() {
  const marker = (id, color) => `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0,0 L10,5 L0,10 z" fill="${color}" stroke="none"/></marker>`;
  return `<defs>${marker('arrow', '#9aa6bf')}${marker('arrow-out', '#465dc1')}${marker('arrow-in', '#2f7d6a')}${marker('arrow-home', '#20283b')}${marker('arrow-popup', '#7d6aa8')}${PALETTE.map((color, i) => marker(`arrow-c${i}`, color)).join('')}</defs>`;
}

function styleEdges() {
  const home = role === 'all' ? null : homeOf(role);
  svg.classList.toggle('focused', Boolean(selected));
  svg.querySelectorAll('path[data-from]').forEach(path => {
    const { from, to } = path.dataset;
    const visible = roleCanSee(role, from) && roleCanSee(role, to);
    const popupLink = path.classList.contains('edge-popup');
    path.classList.toggle('hidden', !visible);
    path.classList.toggle('hot-out', selected === from);
    path.classList.toggle('hot-in', selected === to);
    path.classList.toggle('home', from === 'C01' && to === home);
    const color = edgeColors.get(`${from}>${to}`);
    path.style.stroke = color || '';
    const kind = color ? `arrow-c${PALETTE.indexOf(color)}` : selected === from ? 'arrow-out' : selected === to ? 'arrow-in'
      : from === 'C01' && to === home ? 'arrow-home' : popupLink ? 'arrow-popup' : 'arrow';
    path.setAttribute('marker-end', `url(#${kind})`);
    // 팝업은 닫으면 부모 화면으로 돌아오므로 양쪽에 화살표를 둔다.
    if (popupLink) path.setAttribute('marker-start', `url(#${kind})`);
  });
}

function styleFrames() {
  const neighbors = new Set(selected ? [selected] : []);
  if (selected) edges.forEach(e => { if (e.from === selected) neighbors.add(e.to); if (e.to === selected) neighbors.add(e.from); });
  framesLayer.querySelectorAll('.frame').forEach(frame => {
    const id = frame.dataset.id;
    const inRole = roleCanSee(role, id);
    frame.classList.toggle('out-of-role', !inRole);
    frame.classList.toggle('selected', id === selected);
    frame.classList.toggle('dim', Boolean(selected) && inRole && !neighbors.has(id));
    frame.setAttribute('tabindex', inRole ? '0' : '-1');
    frame.setAttribute('aria-disabled', String(!inRole));
    if (isPopup(id)) return;
    frame.querySelector('.home-badge')?.remove();
    const homes = ROLE_ORDER.filter(who => (role === 'all' || role === who) && homeOf(who) === id);
    if (homes.length) frame.insertAdjacentHTML('afterbegin', `<span class="home-badge">${homes.map(who => accounts[who].role).join('·')} 시작</span>`);
  });
}

function summary() {
  const screenCount = [...screens.keys()].filter(id => roleCanSee(role, id)).length;
  const popupCount = [...popups.keys()].filter(id => roleCanSee(role, id)).length;
  const moves = edges.filter(e => e.kind !== 'popup' && roleCanSee(role, e.from) && roleCanSee(role, e.to)).length;
  const lead = role === 'all'
    ? '전체 역할'
    : `${accounts[role].role} · 로그인 후 ${homeOf(role)} ${screens.get(homeOf(role))?.title ?? ''}에서 시작`;
  $('#flow-summary').textContent = `${lead} · ${screenCount}개 화면 · 팝업 ${popupCount}개 · ${moves}개 화면 이동`;
}

function routeList(list, direction) {
  if (!list.length) return `<p class="route-empty">${direction === 'out' ? '이 화면에서 다른 화면으로 가는 이동이 없습니다.' : '이 화면으로 들어오는 이동이 없습니다.'}</p>`;
  return `<ul class="route-list">${list.map(edge => {
    const other = direction === 'out' ? edge.to : edge.from;
    const arrow = edge.kind === 'popup' ? '⇅' : direction === 'out' ? '→' : '←';
    const actions = edge.kind === 'popup' ? '팝업' : [...edge.actions].join(', ');
    const key = edgeKey(edge);
    const color = edgeColors.get(key);
    return `<li data-edge="${escape(key)}"${color ? ` style="--edge-color:${color}"` : ''}><button type="button" data-go="${escape(other)}"><strong>${color ? '<span class="swatch" aria-hidden="true"></span>' : ''}${arrow} ${escape(other)}</strong><span>${escape(nodeTitle(other))}</span>
      <span class="route-when">${escape([...edge.whens].join(' · ') || '조건 없음')}</span>
      <span class="route-action">${escape(actions)} · ${escape(markText(edge))}</span></button></li>`;
  }).join('')}</ul>`;
}

function renderPanel() {
  if (!selected) { panel.innerHTML = emptyPanel; return; }
  const visible = e => roleCanSee(role, e.from) && roleCanSee(role, e.to);
  const out = edges.filter(e => e.from === selected && visible(e));
  const incoming = edges.filter(e => e.to === selected && visible(e));
  const ref = nodeRef(selected);
  if (isPopup(selected)) {
    const popup = popups.get(selected);
    const routes = out.filter(e => e.kind === 'via');
    panel.innerHTML = `
      <div class="panel-meta"><span class="frame-id">${escape(popup.id)}</span><span class="popup-chip">팝업</span></div>
      <h2>${escape(popup.title)}</h2>
      <p>${escape(popup.note)}</p>
      <div class="panel-actions">
        ${ref ? '<button type="button" class="primary" data-preview>팝업 크게 보기</button>' : ''}
        <a href="/storyboard/index.html#${escape(popup.parent)}">부모 화면 명세</a>
      </div>
      <h3>여는 화면</h3>${routeList(incoming, 'in')}
      <h3>팝업에서 이어지는 화면 ${routes.length}</h3>${routes.length ? routeList(routes, 'out') : '<p class="route-empty">닫거나 적용하면 여는 화면으로 돌아옵니다.</p>'}`;
    return;
  }
  const screen = screens.get(selected);
  const stageName = screen.delivery?.stage || screen.stage;
  const popupLinks = out.filter(e => e.kind === 'popup');
  const moves = out.filter(e => e.kind !== 'popup');
  panel.innerHTML = `
    <div class="panel-meta"><span class="frame-id">${escape(screen.id)}</span><span class="stage-chip" data-stage="${escape(stageName)}">${escape(stageName)}</span></div>
    <h2>${escape(screen.title)}</h2>
    <p>${escape(screen.purpose)}</p>
    ${ref ? `<p style="margin-top:8px">${escape(ref[1])}</p>` : ''}
    <div class="panel-actions">
      ${ref ? '<button type="button" class="primary" data-preview>와이어프레임 크게 보기</button>' : ''}
      <a href="/storyboard/index.html#${escape(screen.id)}">스토리보드 명세</a>
    </div>
    ${popupLinks.length ? `<h3>이 화면의 팝업 ${popupLinks.length}</h3>${routeList(popupLinks, 'out')}` : ''}
    <h3>나가는 흐름 ${moves.length}</h3>${routeList(moves, 'out')}
    <h3>들어오는 흐름 ${incoming.length}</h3>${routeList(incoming, 'in')}`;
}

const edgeKey = edge => `${edge.from}>${edge.to}`;
const parseHash = href => {
  const parts = String(href || '').replace(/^#/, '').split('/');
  return { role: Object.hasOwn(accounts, parts[0]) ? parts[0] : null, screen: parts.find(part => /^[acmo]\d\d$/i.test(part))?.toUpperCase() };
};

// 썸네일 iframe의 문서. 와이어프레임이 그려지고, 팝업이면 대화상자까지 열린 뒤에만 돌려준다.
function frameDoc(id) {
  const frame = framesLayer.querySelector(`.frame[data-id="${id}"]`);
  const iframe = frame?.querySelector('iframe');
  try {
    const doc = iframe?.contentDocument;
    if (!doc || doc.readyState !== 'complete' || !doc.location.pathname.startsWith('/wireframe/')) return null;
    if (frame.querySelector('.popup-wait')) return null;
    return doc;
  } catch { return null; }
}

// 이동을 일으키는 와이어프레임 요소를 찾는다. 팝업은 여는 버튼, 화면 이동은 그 화면 주소로 가는 링크다.
// 다른 역할로 바꾸는 시연용 계정 링크는 흐름이 아니므로 뺀다. 본문 링크가 있으면 메뉴 링크보다 먼저 쓴다.
function findTriggers(edge) {
  const doc = frameDoc(edge.from);
  if (!doc) return null;
  const visible = (root, selector) => [...root.querySelectorAll(selector)].filter(node => node.getClientRects().length);
  if (edge.kind === 'popup') {
    const popup = popups.get(edge.to);
    return visible(doc, popup.steps ? popup.steps[0][1] : popup.trigger);
  }
  const root = isPopup(edge.from) ? doc.querySelector('dialog[open]') || doc : doc;
  const ownRole = (nodeRef(edge.from)?.[0] || '').split('/')[0];
  const links = visible(root, 'a[href^="#"]').filter(link => {
    const target = parseHash(link.getAttribute('href'));
    return target.screen === edge.to && !link.closest('.switch-account')
      && (edge.from === 'C01' || !target.role || target.role === ownRole);
  });
  const main = links.filter(link => !link.closest('aside, nav, .rail, .sidebar-menu-group, .workspace-sidebar'));
  return main.length ? main : links;
}

function ensureMarkStyle(doc) {
  if (doc.getElementById('flow-mark-style')) return;
  const style = doc.createElement('style');
  style.id = 'flow-mark-style';
  // 썸네일은 약 4분의 1로 줄어 보이므로 굵은 선으로 칠한다.
  style.textContent = `.flow-mark{outline:9px solid var(--flow-c)!important;outline-offset:3px!important;background-image:linear-gradient(color-mix(in srgb,var(--flow-c) 16%,transparent),color-mix(in srgb,var(--flow-c) 16%,transparent))!important;transition:outline-width .15s}
.flow-mark.flow-focus{outline-width:18px!important;background-image:linear-gradient(color-mix(in srgb,var(--flow-c) 30%,transparent),color-mix(in srgb,var(--flow-c) 30%,transparent))!important}
.flow-mark.flow-faded{outline-width:4px!important;outline-color:color-mix(in srgb,var(--flow-c) 40%,transparent)!important;background-image:none!important}`;
  doc.head.append(style);
}

function clearMarks() {
  for (const { nodes } of edgeMarks.values()) {
    nodes.forEach(node => { node.classList.remove('flow-mark', 'flow-focus', 'flow-faded'); node.style.removeProperty('--flow-c'); });
  }
  edgeMarks = new Map();
  edgeColors = new Map();
  clearTimeout(markRetry);
}

function applyMarks(attempt = 0) {
  clearMarks();
  if (!selected) return;
  const visible = e => roleCanSee(role, e.from) && roleCanSee(role, e.to);
  const related = [...edges.filter(e => e.from === selected && visible(e)), ...edges.filter(e => e.to === selected && visible(e))];
  let waiting = false;
  related.forEach((edge, i) => {
    const key = edgeKey(edge);
    const color = PALETTE[i % PALETTE.length];
    edgeColors.set(key, color);
    const found = findTriggers(edge);
    if (!found) { waiting = true; edgeMarks.set(key, { nodes: [], total: null }); return; }
    const nodes = found.slice(0, MAX_MARKS);
    if (nodes[0]) ensureMarkStyle(nodes[0].ownerDocument);
    nodes.forEach(node => { node.classList.add('flow-mark'); node.style.setProperty('--flow-c', color); });
    edgeMarks.set(key, { nodes, total: found.length });
  });
  expandFrame(selected);
  // 아직 열리지 않은 썸네일이 있으면 잠시 뒤 다시 찾는다.
  if ((waiting || !frameDoc(selected)) && attempt < 15) {
    const current = selected;
    markRetry = setTimeout(() => { if (selected === current && !hovered) { applyMarks(attempt + 1); styleEdges(); renderPanel(); } }, 1200);
  }
}

function markText(edge) {
  const mark = edgeMarks.get(edgeKey(edge));
  const where = edge.from === selected ? '이 화면' : `${edge.from} 화면`;
  if (!mark || mark.total === null) return '버튼 찾는 중';
  if (!mark.total) return '와이어프레임에 누를 곳 없음';
  return `${where}의 ${edge.kind === 'popup' ? '여는 버튼' : '누를 곳'} ${mark.total}곳${mark.total > MAX_MARKS ? ` · ${MAX_MARKS}곳 표시` : ''}`;
}

// 썸네일을 와이어프레임 페이지 끝까지 펼쳐 아래쪽 버튼도 보이게 한다. 펼친 프레임은 아래 프레임 위에 겹쳐 보인다.
function expandFrame(id) {
  if (isPopup(id) || expanded.has(id)) return;
  const doc = frameDoc(id);
  const frame = framesLayer.querySelector(`.frame[data-id="${id}"]`);
  if (!doc || !frame) return;
  let extra = Math.max(0, doc.scrollingElement.scrollHeight - doc.scrollingElement.clientHeight);
  doc.querySelectorAll('body *').forEach(node => {
    if (node.scrollHeight - node.clientHeight > 4 && /auto|scroll/.test(getComputedStyle(node).overflowY)) extra = Math.max(extra, node.scrollHeight - node.clientHeight);
  });
  if (extra < 4) return;
  const height = Math.min(MAX_PAGE_H, 800 + extra);
  frame.querySelector('iframe').style.height = `${height}px`;
  frame.querySelector('.frame-thumb').style.height = `${height * THUMB_SCALE}px`;
  frame.classList.add('expanded');
  expanded.add(id);
}

function collapseFrames(keep = new Set()) {
  for (const id of [...expanded]) {
    if (keep.has(id)) continue;
    const frame = framesLayer.querySelector(`.frame[data-id="${id}"]`);
    frame?.querySelector('iframe')?.style.removeProperty('height');
    frame?.querySelector('.frame-thumb')?.style.removeProperty('height');
    frame?.classList.remove('expanded');
    expanded.delete(id);
  }
}

// 들어오는 흐름은 출발 화면의 버튼이 보이도록 캔버스를 그 버튼으로 옮긴다.
// 출발 화면의 버튼과 도착 화면이 함께 보이도록 캔버스를 맞춘다. 버튼을 못 찾으면 출발 화면 전체를 쓴다.
function panToEdge(edge, node) {
  // 펼친 썸네일은 실제 높이를 쓴다.
  const boxOf = id => ({ ...positions.get(id), h: framesLayer.querySelector(`.frame[data-id="${id}"]`)?.offsetHeight || positions.get(id).h });
  const from = boxOf(edge.from);
  const to = boxOf(edge.to);
  const rect = canvas.getBoundingClientRect();
  let start = { x1: from.x, y1: from.y, x2: from.x + from.w, y2: from.y + from.h };
  if (node && !isPopup(edge.from)) {
    const r = node.getBoundingClientRect();
    const x = from.x + r.left * THUMB_SCALE, y = from.y + 37 + r.top * THUMB_SCALE;
    start = { x1: x - 30, y1: y - 30, x2: x + r.width * THUMB_SCALE + 30, y2: y + r.height * THUMB_SCALE + 30 };
  }
  const x1 = Math.min(start.x1, to.x), y1 = Math.min(start.y1, to.y);
  const x2 = Math.max(start.x2, to.x + to.w), y2 = Math.max(start.y2, to.y + to.h);
  const pad = 70;
  const k = Math.max(0.15, Math.min(1, (rect.width - pad * 2) / (x2 - x1), (rect.height - pad * 2) / (y2 - y1)));
  animateTo({ k, x: rect.width / 2 - (x1 + x2) / 2 * k, y: rect.height / 2 - (y1 + y2) / 2 * k });
}

// 오른쪽 목록에 올린 이동의 연결선과 버튼만 강조하고, 그 이동이 한눈에 보이게 캔버스를 옮긴다.
function focusEdge(key) {
  if (hovered === key) return;
  unfocusEdge();
  hovered = key;
  svg.classList.add('hovering');
  svg.querySelectorAll('path[data-from]').forEach(path => path.classList.toggle('edge-hover', `${path.dataset.from}>${path.dataset.to}` === key));
  for (const [other, { nodes }] of edgeMarks) {
    nodes.forEach(node => { node.classList.toggle('flow-focus', other === key); node.classList.toggle('flow-faded', other !== key); });
  }
  panel.querySelectorAll('[data-edge]').forEach(item => item.classList.toggle('hover', item.dataset.edge === key));
  const edge = edges.find(e => edgeKey(e) === key);
  if (!edge) return;
  // 나가는 흐름이든 들어오는 흐름이든 출발 버튼에서 도착 화면까지 보이도록 옮긴다.
  // 원래 위치로 돌아가는 중이면 그 도착점을 원래 위치로 기억한다.
  viewBeforeHover ??= anim?.restoring ? { ...anim.target } : { ...view };
  expandFrame(edge.from);
  collapseFrames(new Set([selected, edge.from]));
  const node = edgeMarks.get(key)?.nodes[0];
  // 펼친 뒤 와이어프레임이 다시 그려진 다음 버튼 위치를 읽는다.
  requestAnimationFrame(() => requestAnimationFrame(() => { if (hovered === key) panToEdge(edge, node); }));
}

function unfocusEdge() {
  if (!hovered) return;
  hovered = null;
  svg.classList.remove('hovering');
  svg.querySelectorAll('path.edge-hover').forEach(path => path.classList.remove('edge-hover'));
  for (const { nodes } of edgeMarks.values()) nodes.forEach(node => node.classList.remove('flow-focus', 'flow-faded'));
  panel.querySelectorAll('[data-edge].hover').forEach(item => item.classList.remove('hover'));
  if (viewBeforeHover) {
    animateTo(viewBeforeHover, { restoring: true });
    viewBeforeHover = null;
  }
  collapseFrames(new Set([selected]));
}

function select(id, { pan = false } = {}) {
  unfocusEdge();
  selected = id && (screens.has(id) || popups.has(id)) && roleCanSee(role, id) ? id : null;
  collapseFrames();
  applyMarks();
  styleFrames();
  styleEdges();
  renderPanel();
  history.replaceState(null, '', selected ? `#${selected}` : location.pathname + location.search);
  if (pan && selected) centerOn(selected);
}

function setRole(next) {
  role = next;
  document.querySelectorAll('[data-role]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.role === role)));
  if (selected && !roleCanSee(role, selected)) selected = null;
  unfocusEdge();
  applyMarks();
  styleFrames();
  styleEdges();
  renderPanel();
  summary();
}

function openPreview(id) {
  const ref = nodeRef(id);
  if (!ref) return;
  const url = `/wireframe/index.html#${ref[0]}`;
  const frame = $('#preview-frame');
  $('#preview-title').textContent = `${id} ${nodeTitle(id)}`;
  $('#preview-open').href = url;
  frame.onload = null;
  if (isPopup(id)) {
    // 크게 보기에서도 부모 화면을 연 뒤 같은 버튼을 눌러 팝업을 띄운다.
    const popup = popups.get(id);
    frame.onload = () => setTimeout(() => {
      try { runSteps(frame.contentDocument, popup); } catch {}
    }, 700);
  }
  frame.src = url;
  $('#flow-preview').showModal();
}

function bindCanvas() {
  let drag = null;
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    cancelAnim();
    viewBeforeHover = null;
    drag = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: false, id: event.pointerId };
  });
  canvas.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) { drag.moved = true; canvas.setPointerCapture(event.pointerId); canvas.classList.add('dragging'); }
    view.x = drag.vx + dx; view.y = drag.vy + dy;
    applyView();
  });
  const end = event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.moved) {
      canvas.classList.remove('dragging');
      // 끌기를 마친 자리의 클릭이 프레임 선택으로 이어지지 않게 한다.
      canvas.addEventListener('click', stop => stop.stopPropagation(), { capture: true, once: true });
    }
    drag = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    cancelAnim();
    viewBeforeHover = null;
    const rect = canvas.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) zoomAt(view.k * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
    else { view.x -= event.deltaX; view.y -= event.deltaY; applyView(); }
  }, { passive: false });
  canvas.addEventListener('click', event => {
    const frame = event.target.closest('.frame');
    select(frame ? frame.dataset.id : null);
  });
  canvas.addEventListener('dblclick', event => {
    const frame = event.target.closest('.frame');
    if (frame) openPreview(frame.dataset.id);
  });
  canvas.addEventListener('keydown', event => {
    const rect = canvas.getBoundingClientRect();
    const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[event.key];
    if (step && event.target === canvas) { view.x += step[0]; view.y += step[1]; applyView(); event.preventDefault(); }
    else if (event.key === '+' || event.key === '=') zoomAt(view.k * 1.2, rect.width / 2, rect.height / 2);
    else if (event.key === '-') zoomAt(view.k / 1.2, rect.width / 2, rect.height / 2);
    else if (event.key === '0') fit();
    else if (event.key === 'Escape') select(null);
    else if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('.frame')) {
      event.preventDefault();
      const id = event.target.closest('.frame').dataset.id;
      if (event.shiftKey) openPreview(id); else select(id);
    }
  });
  document.querySelector('.flow-zoom').addEventListener('click', event => {
    const action = event.target.closest('[data-zoom]')?.dataset.zoom;
    const rect = canvas.getBoundingClientRect();
    if (action === 'in') zoomAt(view.k * 1.2, rect.width / 2, rect.height / 2);
    if (action === 'out') zoomAt(view.k / 1.2, rect.width / 2, rect.height / 2);
    if (action === 'reset') zoomAt(1, rect.width / 2, rect.height / 2);
    if (action === 'fit') fit();
  });
  document.querySelector('.flow-roles').addEventListener('click', event => {
    const next = event.target.closest('[data-role]')?.dataset.role;
    if (next) setRole(next);
  });
  panel.addEventListener('mouseover', event => {
    const key = event.target.closest('[data-edge]')?.dataset.edge;
    if (key) focusEdge(key); else unfocusEdge();
  });
  panel.addEventListener('mouseleave', unfocusEdge);
  panel.addEventListener('focusin', event => {
    const key = event.target.closest('[data-edge]')?.dataset.edge;
    if (key) focusEdge(key);
  });
  panel.addEventListener('focusout', event => { if (!panel.contains(event.relatedTarget)) unfocusEdge(); });
  panel.addEventListener('click', event => {
    const go = event.target.closest('[data-go]')?.dataset.go;
    if (go) select(go, { pan: true });
    if (event.target.closest('[data-preview]')) openPreview(selected);
  });
  const dialog = $('#flow-preview');
  $('#preview-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { $('#preview-frame').src = 'about:blank'; });
  window.addEventListener('resize', () => { if (!selected) fit(); });
}

async function loadAccess() {
  try {
    const html = await (await fetch('/wireframe/index.html', { cache: 'no-store' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('[id][data-access]').forEach(node => { access[node.id.toUpperCase()] = node.dataset.access; });
  } catch { access = {}; }
}

async function init() {
  bindCanvas();
  const [response] = await Promise.all([fetch('/docs/storyboard/generated/specs.json', { cache: 'no-store' }), loadAccess()]);
  if (!response.ok) { $('#flow-loading').textContent = '화면 명세를 불러오지 못했습니다. 문서 서버의 /docs/storyboard/generated/specs.json을 확인해 주세요.'; return; }
  const list = (await response.json()).screens;
  screens = new Map(list.map(screen => [screen.id, screen]));
  popups = new Map(popupList.filter(popup => screens.has(popup.parent)).map(popup => [popup.id, popup]));
  const lanesHTML = layout(list);
  edges = collectEdges(list);
  framesLayer.innerHTML = lanesHTML
    + list.filter(s => positions.has(s.id)).map(frameHTML).join('')
    + [...popups.values()].map(popupHTML).join('');
  const { width, height } = contentBounds();
  svg.setAttribute('width', width + 200);
  svg.setAttribute('height', height);
  svg.innerHTML = markers() + routeEdges();
  $('#flow-loading').hidden = true;
  setRole('all');
  fit();
  const initial = location.hash.slice(1).toUpperCase();
  if (screens.has(initial) || popups.has(initial)) select(initial, { pan: true });
  loadPopupThumbs();
}

init();
