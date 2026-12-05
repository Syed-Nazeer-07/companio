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
  const avatarShell = document.getElementById('demo-avatar-shell');
  const stateLabelEl = document.getElementById('demo-state-label');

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

    const nextState = (activeExample.dataset.state || 'idle').toUpperCase();
    if (stateLabelEl) stateLabelEl.textContent = 'STATE · ' + nextState;
    if (avatarShell) avatarShell.setAttribute('data-state', activeExample.dataset.state || 'idle');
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

  // Six Hardware Companion Selector & Optical State Preview
  const profileButtons = Array.from(document.querySelectorAll('.profile-option'));
  const profileModelTag = document.getElementById('profile-model-tag');
  const profileNameEl = document.getElementById('profile-name');
  const profileToneEl = document.getElementById('profile-tone');
  const profileRoleEl = document.getElementById('profile-role');
  const previewImg = document.getElementById('companion-preview-img');

  for (const btn of profileButtons) {
    btn.addEventListener('click', () => {
      for (const other of profileButtons) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      if (profileModelTag) profileModelTag.textContent = btn.dataset.model || '';
      if (profileNameEl) profileNameEl.textContent = btn.dataset.name || '';
      if (profileToneEl) profileToneEl.textContent = btn.dataset.tone || '';
      if (profileRoleEl) profileRoleEl.textContent = btn.dataset.role || '';
      if (previewImg && btn.dataset.img) {
        previewImg.src = btn.dataset.img;
        previewImg.alt = (btn.dataset.name || 'Companion') + ' hardware companion preview';
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && previewImg.animate) previewImg.animate([{opacity:.35,transform:'translateY(8px)'},{opacity:1,transform:'none'}], {duration:350,easing:'ease-out'});
      }
    });
  }

  const opticButtons = Array.from(document.querySelectorAll('.optic-state-btn'));
  const showcaseRing = document.getElementById('showcase-ring');
  const stateBadge = document.getElementById('companion-state-badge');

  for (const btn of opticButtons) {
    btn.addEventListener('click', () => {
      const optic = btn.dataset.optic || 'idle';
      for (const other of opticButtons) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      if (showcaseRing) showcaseRing.setAttribute('data-optic-state', optic);
      if (stateBadge) stateBadge.textContent = 'STATE · ' + (btn.textContent || optic).toUpperCase();
    });
  }

  const theme = document.querySelector('.theme-toggle');
  if (theme) theme.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme !== 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    theme.setAttribute('aria-pressed', String(dark));
    theme.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#141416' : '#f7f6f2');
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
