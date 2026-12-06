(() => {
  'use strict';

  const yearEl = document.getElementById('year');
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  // Mobile navigation drawer
  const menuBtn = document.querySelector('.menu-toggle');
  const mobileNav = document.getElementById('mobile-nav');
  if (menuBtn && mobileNav) {
    menuBtn.addEventListener('click', () => {
      const expanded = menuBtn.getAttribute('aria-expanded') === 'true';
      menuBtn.setAttribute('aria-expanded', String(!expanded));
      if (expanded) {
        mobileNav.setAttribute('hidden', '');
      } else {
        mobileNav.removeAttribute('hidden');
      }
    });

    for (const link of mobileNav.querySelectorAll('a')) {
      link.addEventListener('click', () => {
        menuBtn.setAttribute('aria-expanded', 'false');
        mobileNav.setAttribute('hidden', '');
      });
    }
  }

  // Interactive command examples (no microphone access or simulated input modes)
  let activeExample = document.querySelector('.example-option[aria-pressed="true"]') || document.querySelector('.example-option');

  const exampleButtons = Array.from(document.querySelectorAll('.example-option'));
  const safetyTagEl = document.getElementById('example-safety-tag');
  const commandEl = document.getElementById('example-command');
  const resultEl = document.getElementById('example-result');
  const detailEl = document.getElementById('example-detail');

  function renderWorkflowExample() {
    if (!activeExample) return;
    const commandText = activeExample.dataset.command || '';
    if (safetyTagEl) safetyTagEl.textContent = activeExample.dataset.safety || 'Verified plan';
    if (commandEl) commandEl.textContent = commandText;
    if (resultEl) resultEl.textContent = activeExample.dataset.result || '';
    if (detailEl) detailEl.textContent = activeExample.dataset.detail || '';

    const stage = document.querySelector('.workflow-stage');
    if (stage) { stage.classList.remove('changed'); void stage.offsetWidth; stage.classList.add('changed'); }
  }

  for (const option of exampleButtons) {
    option.addEventListener('click', () => {
      activeExample = option;
      for (const other of exampleButtons) {
        other.setAttribute('aria-pressed', String(other === option));
      }
      renderWorkflowExample();
    });
  }

  const theme = document.querySelector('.theme-toggle');
  if (theme) theme.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', String(dark));
    theme.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#151515' : '#f7f5ef');
  });
  if (menuBtn && mobileNav) {
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !mobileNav.hidden) { mobileNav.hidden = true; menuBtn.setAttribute('aria-expanded','false'); menuBtn.focus(); } });
    window.addEventListener('resize', () => { if(window.innerWidth > 760){ mobileNav.hidden=true; menuBtn.setAttribute('aria-expanded','false'); } });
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
  const progress = document.querySelector('.scroll-line');
  let queued = false;
  const draw = () => { queued=false; const max=document.documentElement.scrollHeight-window.innerHeight; if(progress) progress.style.transform='scaleX('+(max>0?Math.min(1,Math.max(0,window.scrollY/max)):0)+')'; updateActiveNavigation(); };
  const schedule=()=>{if(!queued){queued=true;requestAnimationFrame(draw);}};
  window.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule);window.addEventListener('pageshow',schedule);window.addEventListener('hashchange',schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule);
  if ('ResizeObserver' in window) { const layoutObserver = new ResizeObserver(schedule); const main = document.getElementById('main'); if(main) layoutObserver.observe(main); if(header) layoutObserver.observe(header); }
  draw();
  const hero = document.querySelector('.hero-visual');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if(hero && window.matchMedia('(hover:hover) and (pointer:fine)').matches){
    hero.addEventListener('pointermove',e=>{if(motion.matches)return;const b=hero.getBoundingClientRect();hero.style.setProperty('--mx',((e.clientX-b.left)/b.width-.5)*12+'px');hero.style.setProperty('--my',((e.clientY-b.top)/b.height-.5)*8+'px');});
    hero.addEventListener('pointerleave',()=>{hero.style.setProperty('--mx','0px');hero.style.setProperty('--my','0px');});
  }

  // IntersectionObserver scroll reveal (falls back gracefully when unsupported)
  const revealNodes = Array.from(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    for (const node of revealNodes) {
      observer.observe(node);
    }
  } else {
    for (const node of revealNodes) {
      node.classList.add('is-visible');
    }
  }
})();
