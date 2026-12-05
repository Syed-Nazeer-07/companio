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
