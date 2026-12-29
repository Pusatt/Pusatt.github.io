// QRKLY: the small pieces of each project that can be tried on the page.
// The words are in the HTML (data-…), so both languages share this file.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Finding the way ----------
// Once the opening is gone its icons stay at hand in a small dock, which also
// knows which project is on the screen.
const shelf = $('.shelf');
const rooms = $$('main > section');
let here = null;
if (shelf) {
  const dock = document.createElement('nav');
  dock.className = 'dock';
  dock.inert = true;
  dock.setAttribute('aria-label', shelf.closest('nav').getAttribute('aria-label'));
  dock.append(...$$('a', shelf).map(a => {
    const link = document.createElement('a');
    link.href = a.hash;
    link.title = $('b', a).textContent;
    link.setAttribute('aria-label', link.title);
    link.append($('img', a).cloneNode());
    return link;
  }));
  document.body.append(dock);

  // Only the line across the middle of the screen counts, so one room is current at a time.
  const spots = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) here = e.target;
      else if (here === e.target) here = null;
    });
    const id = here?.id && rooms.includes(here) ? `#${here.id}` : '';
    dock.inert = !id; // out of reach of the keyboard while there is nothing to point at
    dock.classList.toggle('on', Boolean(id));
    $$('a', dock).forEach(a => {
      if (a.hash === id) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }, { rootMargin: '-50% 0px -50% 0px' });
  [...rooms, $('.opening'), $('#contact')].forEach(el => spots.observe(el));

  // On a phone it would sit on the buttons, so it comes only when somebody scrolls back up.
  let was = scrollY;
  addEventListener('scroll', () => {
    if (Math.abs(scrollY - was) < 6) return;
    dock.classList.toggle('back', scrollY < was);
    was = scrollY;
  }, { passive: true });
}

// The language somebody picks is the one they get next time, at the project they were reading.
$$('[data-lang]').forEach(a => a.addEventListener('click', () => {
  try { localStorage.setItem('lang', a.dataset.lang); } catch { /* private window */ }
  a.hash = here && rooms.includes(here) ? here.id : '';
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
if (sea) {
  const still = $('.still');
  // Somebody who asked for less motion or less data starts with the still picture.
  let wanted = !calm && !navigator.connection?.saveData, seen = false;
  const act = () => {
    still.setAttribute('aria-label', wanted ? still.dataset.pause : still.dataset.play);
    $('path', still).setAttribute('d', wanted ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 3.5v17l13-8.5z');
    if (!wanted || !seen) return sea.pause();
    if (!sea.src) sea.src = sea.dataset.src;
    sea.play().catch(() => { /* the still picture stays */ });
  };
  still.hidden = false;
  still.addEventListener('click', () => { wanted = !wanted; act(); });
  act();
  // The last entry is the newest: a quick scroll can deliver several at once.
  new IntersectionObserver(entries => { seen = entries.at(-1).isIntersecting; act(); }, { rootMargin: '200px' }).observe(sea);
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
    time.classList.toggle('long', ms >= 60000);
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
  // Like a real timer: once it runs, any key stops it, wherever the focus is.
  document.addEventListener('keydown', e => {
    if (pad.dataset.state !== 'run' || (e.target === pad && key(e)) || e.repeat || /^(Shift|Control|Alt|Meta|Tab)/.test(e.key)) return;
    e.preventDefault();
    stop();
  });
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
  const lit = castles.filter(x => x.getAttribute('aria-pressed') === 'true').length;
  const woke = c.getAttribute('aria-pressed') === 'true';
  hint.textContent = lit === castles.length ? hint.dataset.all : woke ? hint.dataset.some : hint.dataset.none;
}));

// ---------- The address ----------
const copy = $('[data-copy]');
if (copy) {
  const label = copy.textContent;
  let back = 0;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copy.dataset.copy);
    } catch {
      getSelection().selectAllChildren($('.mail'));
      return;
    }
    copy.textContent = copy.dataset.done;
    clearTimeout(back);
    back = setTimeout(() => { copy.textContent = label; }, 2200);
  });
}
