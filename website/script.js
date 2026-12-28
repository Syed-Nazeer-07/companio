(() => {
  'use strict';
  const menu = document.getElementById('mobile-nav');
  const toggle = document.querySelector('.menu-toggle');
  if (menu && toggle) {
    const showMenu = open => {
      menu.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
    };
    toggle.addEventListener('click', () => showMenu(menu.hidden));
    document.addEventListener('click', event => {
      if (!toggle.contains(event.target)) showMenu(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !menu.hidden) {
        showMenu(false);
        toggle.focus();
      }
    });
    document.addEventListener('focusin', event => {
      if (!menu.contains(event.target) && !toggle.contains(event.target)) showMenu(false);
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 880) showMenu(false);
    });
  }

  const theme = document.querySelector('.theme-toggle');
  theme?.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', String(dark));
    theme.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    document.querySelector('meta[name="theme-color"]').content = dark ? '#0c0e13' : '#ffffff';
  });

  // Interpolate between two Bézier curves per ribbon. Draw once at the
  // displayed size and let CSS move the finished layer during the demo.
  const canvas = document.querySelector('.wave');
  const ctx = canvas?.getContext('2d');
  if (ctx) {
    function paintWave() {
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2, 3200 / canvas.clientWidth);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      ctx.scale(canvas.width / 1440, canvas.height / 400);
      const color = ctx.createLinearGradient(0, 0, 1440, 0);
      for (const [offset, hex] of [[0, '#5d98ff'], [.15, '#1545fa'], [.36, '#5fc3ff'],
        [.53, '#7395ff'], [.76, '#2649fa'], [.9, '#1660ff'], [1, '#68c7ff']]) {
        color.addColorStop(offset, hex);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = canvas.clientWidth < 700 ? 1.5 : .85;

      function ribbon(start, end, opacity, count) {
        for (let i = 0; i <= count; i++) {
          const t = i / count;
          const points = start.map((v, j) => v + (end[j] - v) * t);
          ctx.globalAlpha = opacity * (0.18 + 0.82 * Math.sin(t * Math.PI));
          ctx.beginPath();
          ctx.moveTo(-5, points[0]);
          for (let j = 1; j < points.length; j += 6) {
            ctx.bezierCurveTo(...points.slice(j, j + 6));
          }
          ctx.stroke();
        }
      }
      ribbon(
        [150, 175,-105, 324,343, 590,224, 910,65, 1245,427, 1445,127],
        [289, 210,461, 253,69, 654,200, 938,342, 1249,-110, 1445,123],
        .27, 76
      );
      ribbon(
        [86, 200,374, 313,25, 560,185, 970,434, 1094,45, 1445,284],
        [300, 170,-100, 316,368, 595,199, 940,60, 1200,427, 1445,130],
        .54, 106
      );
      ribbon(
        [236, 239,485, 278,53, 642,177, 944,313, 1210,-95, 1445,220],
        [147, 195,-95, 240,375, 632,221, 1017,140, 1226,476, 1445,174],
        .78, 95
      );
    }
    if ('ResizeObserver' in window) {
      new ResizeObserver(paintWave).observe(canvas);
    } else {
      paintWave();
      window.addEventListener('resize', paintWave);
    }
  }

  // A local illustration only. No speech recording or Windows APIs.
  const sample = document.querySelector('.sample');
  if (sample) {
    sample.hidden = false;
    const phrase = sample.querySelector('.phrase');
    const label = sample.querySelector('.play span');
    const original = phrase.textContent;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer;
    function reset() {
      clearTimeout(timer);
      sample.classList.remove('complete');
      sample.classList.remove('playing');
      phrase.textContent = original;
      label.textContent = 'Play demo';
      sample.setAttribute('aria-label', 'Play a simulated volume command');
    }
    function finish() {
      sample.classList.add('complete');
      sample.classList.remove('playing');
      phrase.textContent = 'Volume set to 40%';
      label.textContent = 'Replay';
      sample.setAttribute('aria-label', 'Replay the simulated volume command');
      timer = setTimeout(reset, 4500);
    }
    sample.addEventListener('click', () => {
      if (sample.classList.contains('playing')) return reset();
      reset();
      if (reduced.matches) return finish();
      sample.classList.add('playing');
      sample.setAttribute('aria-label', 'Stop demo');
      label.textContent = 'Stop';
      phrase.textContent = 'Set the volume…';
      timer = setTimeout(() => {
        phrase.textContent = original;
        timer = setTimeout(finish, 950);
      }, 900);
    });
  }

  const options = document.querySelectorAll('.example-option');
  for (const option of options) {
    option.addEventListener('click', () => {
      for (const item of options) item.setAttribute('aria-pressed', String(item === option));
      document.getElementById('example-command').textContent = option.dataset.command;
      document.getElementById('example-result').textContent = option.dataset.result;
      document.getElementById('example-detail').textContent = option.dataset.detail;
    });
  }

  // Scrollspy: evaluate every section at a stable viewport reading line.
  // Observer entry order is not a reliable indication of the currently read section.
  const navLinks = Array.from(document.querySelectorAll('.nav-links a, .mobile-nav a'));
  const navTargets = Array.from(new Set(navLinks.map(link => link.getAttribute('href'))))
    .filter(hash => hash && hash.startsWith('#'))
    .map(hash => ({ hash, section: document.getElementById(hash.slice(1)) }))
    .filter(item => item.section);
  const header = document.querySelector('.site-header');
  const navBar = document.querySelector('.nav');
  function updateActiveNavigation() {
    const viewport = window.innerHeight;
    const navBottom = navBar ? navBar.getBoundingClientRect().bottom : 0;
    const readingLine = Math.min(viewport - 1, Math.max(navBottom + 16, viewport * .25));
    let active = null;
    for (const item of navTargets) {
      const bounds = item.section.getBoundingClientRect();
      if (bounds.top <= readingLine && bounds.bottom > readingLine) {
        active = item.hash;
        break;
      }
    }
    // Clear stale highlights in unlinked sections, and make the mobile links agree.
    for (const link of navLinks) {
      if (link.getAttribute('href') === active) {
        if (link.getAttribute('aria-current') !== 'location') link.setAttribute('aria-current', 'location');
      } else if (link.hasAttribute('aria-current')) {
        link.removeAttribute('aria-current');
      }
    }
  }
  let queued = false;
  function draw() {
    queued = false;
    header?.classList.toggle('scrolled', window.scrollY > 16);
    updateActiveNavigation();
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(draw);
  }
  for (const event of ['scroll', 'resize', 'pageshow', 'hashchange']) {
    window.addEventListener(event, schedule, { passive: true });
  }
  document.fonts?.ready.then(schedule);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(schedule);
    observer.observe(document.getElementById('main'));
  }
  draw();
})();
