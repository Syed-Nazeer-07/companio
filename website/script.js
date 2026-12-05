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

  // Interactive Command & Voice Mode Switcher
  let currentInputMode = 'type';
  let activeExample = document.querySelector('.example-option[aria-pressed="true"]') || document.querySelector('.example-option');

  const modeButtons = Array.from(document.querySelectorAll('.mode-option'));
  const exampleButtons = Array.from(document.querySelectorAll('.example-option'));
  const modeLabelEl = document.getElementById('example-mode-label');
  const safetyTagEl = document.getElementById('example-safety-tag');
  const commandEl = document.getElementById('example-command');
  const resultEl = document.getElementById('example-result');
  const detailEl = document.getElementById('example-detail');

  function renderWorkflowExample() {
    if (!activeExample) return;
    const isVoice = currentInputMode === 'speak';
    const commandText = isVoice
      ? (activeExample.dataset.voiceCommand || activeExample.dataset.command || '')
      : (activeExample.dataset.command || '');

    if (modeLabelEl) modeLabelEl.textContent = isVoice ? 'PUSH-TO-TALK SPEECH' : 'TYPED REQUEST';
    if (safetyTagEl) safetyTagEl.textContent = activeExample.dataset.safety || 'Verified plan';
    if (commandEl) commandEl.textContent = commandText;
    if (resultEl) resultEl.textContent = activeExample.dataset.result || '';
    if (detailEl) detailEl.textContent = activeExample.dataset.detail || '';

    const stage = document.querySelector('.workflow-stage');
    if (stage) { stage.classList.remove('changed'); void stage.offsetWidth; stage.classList.add('changed'); }
  }

  for (const btn of modeButtons) {
    btn.addEventListener('click', () => {
      currentInputMode = btn.dataset.inputMode || 'type';
      for (const other of modeButtons) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      renderWorkflowExample();
    });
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

  // Real Windows 11 Desktop Capture Switcher
  const screenTabs = Array.from(document.querySelectorAll('.screen-tab'));
  const screenImage = document.getElementById('screen-image');
  const screenCaption = document.getElementById('screen-caption');

  for (const tab of screenTabs) {
    tab.addEventListener('click', () => {
      for (const other of screenTabs) {
        other.setAttribute('aria-pressed', String(other === tab));
      }
      if (screenImage && tab.dataset.screenSrc) {
        screenImage.src = tab.dataset.screenSrc;
        screenImage.alt = tab.dataset.screenAlt || '';
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && screenImage.animate) screenImage.animate([{opacity:.4},{opacity:1}], {duration:300,easing:'ease-out'});
      }
      if (screenCaption && tab.dataset.screenCaption) {
        screenCaption.textContent = tab.dataset.screenCaption;
      }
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
  const progress = document.querySelector('.scroll-line');
  let queued = false;
  const draw = () => { queued=false; const max=document.documentElement.scrollHeight-window.innerHeight; if(progress) progress.style.transform='scaleX('+(max>0?Math.min(1,Math.max(0,window.scrollY/max)):0)+')'; };
  const schedule=()=>{if(!queued){queued=true;requestAnimationFrame(draw);}};
  window.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule);draw();
  const hero = document.querySelector('.hero-visual');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if(hero && window.matchMedia('(hover:hover) and (pointer:fine)').matches){
    hero.addEventListener('pointermove',e=>{if(motion.matches)return;const b=hero.getBoundingClientRect();hero.style.setProperty('--mx',((e.clientX-b.left)/b.width-.5)*12+'px');hero.style.setProperty('--my',((e.clientY-b.top)/b.height-.5)*8+'px');});
    hero.addEventListener('pointerleave',()=>{hero.style.setProperty('--mx','0px');hero.style.setProperty('--my','0px');});
  }
  if('IntersectionObserver' in window){
    const links=[...document.querySelectorAll('.nav-links a')];
    const navObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){for(const link of links){if(link.getAttribute('href')==='#'+entry.target.id)link.setAttribute('aria-current','location');else link.removeAttribute('aria-current');}}},{rootMargin:'-20% 0px -55% 0px'});
    for(const link of links){const target=document.querySelector(link.getAttribute('href'));if(target)navObserver.observe(target);}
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
