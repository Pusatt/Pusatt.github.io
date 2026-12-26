// QRKLY: the small pieces of each project that can be tried on the page.
// The words are in the HTML (data-…), so both languages share this file.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// The language somebody picks is the one they get next time.
$$('[data-lang]').forEach(a => a.addEventListener('click', () => {
  try { localStorage.setItem('lang', a.dataset.lang); } catch { /* private window */ }
}));

// The crown comes down again when the logo is touched.
const logo = $('.logo');
logo?.addEventListener('click', () => {
  logo.classList.remove('crowning');
  void logo.offsetWidth;
  logo.classList.add('crowning');
});

// ---------- Qrkly: the battle is only fetched and played while it is seen ----------
const sea = $('video.sea');
if (sea && !calm && !navigator.connection?.saveData) {
  new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return sea.pause();
    if (!sea.src) sea.src = sea.dataset.src;
    sea.play().catch(() => { /* the still picture stays */ });
  }, { rootMargin: '200px' }).observe(sea);
}

// ---------- FCS Timer: hold, let go, tap ----------
const pad = $('.pad');
if (pad) {
  const time = $('.time', pad), cue = $('.cue', pad), scramble = $('.scramble', pad), list = $('.solves');
  const solves = [];
  let since = 0, frame = 0, hold = 0;

  const text = ms => {
    const cs = Math.floor(ms / 10), m = Math.floor(cs / 6000);
    const s = (cs / 100 % 60).toFixed(2).padStart(5, '0');
    return m ? `${m}:${s}` : s;
  };
  // Every figure has a place of its own, so the time stands still while it runs.
  const show = ms => {
    time.replaceChildren(...[...text(ms)].map(c => {
      const el = document.createElement(/\d/.test(c) ? 'b' : 'i');
      el.textContent = c;
      return el;
    }));
  };
  const state = s => { pad.dataset.state = s; cue.textContent = pad.dataset[s]; };
  const mix = () => {
    const faces = 'UDRLFB', out = [];
    let last = -1, before = -1;
    while (out.length < 20) {
      const f = Math.floor(Math.random() * 6);
      // Never the same face twice, nor R L R: that is one turn written as three.
      if (f === last || (f >> 1 === last >> 1 && f === before)) continue;
      out.push(faces[f] + ['', "'", '2'][Math.floor(Math.random() * 3)]);
      before = last; last = f;
    }
    scramble.textContent = out.join(' ');
  };

  const press = () => {
    if (pad.dataset.state === 'run') return stop();
    if (hold) return;
    state('hold');
    hold = setTimeout(() => { show(0); state('ready'); }, 350);
  };
  const release = () => {
    clearTimeout(hold); hold = 0;
    if (pad.dataset.state === 'ready') return start();
    if (pad.dataset.state === 'hold') state('idle');
  };
  const letGo = () => { clearTimeout(hold); hold = 0; if (/hold|ready/.test(pad.dataset.state)) state('idle'); };
  const start = () => {
    since = performance.now();
    state('run');
    const tick = () => { show(performance.now() - since); frame = requestAnimationFrame(tick); };
    tick();
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    const ms = performance.now() - since;
    show(ms);
    state('done');
    const best = solves.every(s => ms < s) && solves.length > 0;
    if (best) cue.textContent = pad.dataset.best;
    solves.push(ms);
    draw();
    mix();
  };
  const draw = () => {
    const low = Math.min(...solves), items = solves.slice(-5).map(s => [text(s), s === low]);
    if (solves.length >= 5) {
      const five = solves.slice(-5).sort((a, b) => a - b).slice(1, 4);
      items.push([`Ao5 ${text(five.reduce((a, b) => a + b) / 3)}`, false]);
    }
    list.replaceChildren(...items.map(([t, best]) => {
      const li = document.createElement('li');
      li.textContent = t;
      if (best) li.className = 'best';
      return li;
    }));
  };

  pad.addEventListener('pointerdown', e => { if (e.button === 0) press(); });
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointerleave', letGo);
  pad.addEventListener('pointercancel', letGo);
  pad.addEventListener('contextmenu', e => e.preventDefault());
  const key = e => e.code === 'Space' || e.code === 'Enter';
  pad.addEventListener('keydown', e => { if (key(e)) { e.preventDefault(); if (!e.repeat) press(); } });
  pad.addEventListener('keyup', e => { if (key(e)) { e.preventDefault(); release(); } });
  pad.addEventListener('blur', letGo);
  mix();
}

// ---------- ALPUS: one letter is missing ----------
const keys = $('.keys');
if (keys) {
  const ask = $('.ask');
  keys.addEventListener('click', e => {
    const k = e.target.closest('.key');
    if (!k || k.disabled) return;
    if (k.dataset.right === undefined) {
      k.classList.add('shake');
      k.disabled = true;
      ask.textContent = ask.dataset.wrong.replace('*', k.textContent);
      return;
    }
    const last = $('.row.last');
    $('.gap', last).textContent = k.textContent;
    $$('.t', last).forEach((t, i) => {
      t.classList.remove('gap');
      t.style.animationDelay = `${i * 90}ms`;
      t.classList.add('yes', 'turn');
    });
    $$('.key', keys).forEach(b => { b.disabled = true; });
    k.classList.add('yes');
    ask.textContent = ask.dataset.right;
  });
}

// ---------- Chroma Bastion: every castle brings its colour back ----------
const castles = $$('.castle');
castles.forEach(c => c.addEventListener('click', () => {
  c.setAttribute('aria-pressed', c.getAttribute('aria-pressed') !== 'true');
  const hint = $('.chroma .hint');
  const all = castles.every(x => x.getAttribute('aria-pressed') === 'true');
  hint.textContent = all ? hint.dataset.all : hint.dataset.some;
}));

// ---------- The address ----------
const copy = $('[data-copy]');
copy?.addEventListener('click', async () => {
  const before = copy.textContent;
  try {
    await navigator.clipboard.writeText(copy.dataset.copy);
    copy.textContent = copy.dataset.done;
  } catch {
    getSelection().selectAllChildren($('.mail'));
    return;
  }
  setTimeout(() => { copy.textContent = before; }, 2200);
});
