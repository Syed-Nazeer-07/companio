'use strict';

const options = [...document.querySelectorAll('.example-option')];
const modeButtons = [...document.querySelectorAll('.mode-option')];
const command = document.getElementById('example-command');
const result = document.getElementById('example-result');
const detail = document.getElementById('example-detail');
const modeLabel = document.getElementById('example-mode-label');
const safetyTag = document.getElementById('example-safety-tag');

let currentMode = 'type';
let currentOption = options.find((el) => el.getAttribute('aria-pressed') === 'true') || options[0];

function renderExample(option) {
  if (!option || !command || !result || !detail) return;
  currentOption = option;
  for (const other of options) other.setAttribute('aria-pressed', String(other === option));
  const promptText = currentMode === 'speak' && option.dataset.voiceCommand
    ? option.dataset.voiceCommand
    : option.dataset.command;
  command.textContent = promptText;
  result.textContent = option.dataset.result;
  detail.textContent = option.dataset.detail;
  if (modeLabel) {
    modeLabel.textContent = currentMode === 'speak' ? 'SPOKEN REQUEST (WHISPER)' : 'TYPED REQUEST';
  }
  if (safetyTag) {
    safetyTag.textContent = option.dataset.safety || 'Allowlisted action';
  }
  const flow = result.closest('.command-flow');
  if (flow) {
    flow.classList.remove('flow-run');
    void flow.offsetWidth;
    flow.classList.add('flow-run');
  }
}

for (const option of options) {
  option.addEventListener('click', () => renderExample(option));
}

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    currentMode = btn.dataset.inputMode === 'speak' ? 'speak' : 'type';
    for (const other of modeButtons) other.setAttribute('aria-pressed', String(other === btn));
    if (currentOption) renderExample(currentOption);
  });
}

const screenTabs = [...document.querySelectorAll('.screen-tab')];
const screenImg = document.getElementById('screen-image');
const screenCaption = document.getElementById('screen-caption');
for (const tab of screenTabs) {
  tab.addEventListener('click', () => {
    if (!screenImg || !screenCaption) return;
    for (const other of screenTabs) other.setAttribute('aria-pressed', String(other === tab));
    screenImg.src = tab.dataset.screenSrc || '';
    screenImg.alt = tab.dataset.screenAlt || '';
    screenCaption.textContent = tab.dataset.screenCaption || '';
    if (!reducedMotion.matches && typeof screenImg.animate === 'function') screenImg.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
  });
}

const toggle = document.querySelector('.menu-toggle');
const menu = document.getElementById('mobile-nav');
if (toggle && menu) {
  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu.hidden = !open;
  }
  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
  for (const link of menu.querySelectorAll('a')) link.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 760) setOpen(false);
  });
}

const year = document.getElementById('year');
if (year) year.textContent = String(new Date().getFullYear());

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const profileOptions = [...document.querySelectorAll('.profile-option')];
const sculpture = document.querySelector('.profile-sculpture');
const profileName = document.getElementById('profile-name');
const profileTone = document.getElementById('profile-tone');
const profileRole = document.getElementById('profile-role');
for (const option of profileOptions) {
  option.addEventListener('click', () => {
    if (!sculpture || !profileName || !profileTone) return;
    for (const other of profileOptions) other.setAttribute('aria-pressed', String(other === option));
    sculpture.dataset.profile = option.dataset.profile;
    profileName.textContent = option.dataset.name;
    profileTone.textContent = option.dataset.tone;
    if (profileRole) profileRole.textContent = option.dataset.role || '';
  });
}

if ('IntersectionObserver' in window && !reducedMotion.matches) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('entered');
        observer.unobserve(entry.target);
      }
    }
  }, { threshold: 0.08 });
  for (const section of document.querySelectorAll('.reveal')) observer.observe(section);
}

const themeToggle = document.querySelector('.theme-toggle');
if (themeToggle) {
  themeToggle.addEventListener('click', () => {
    const light = document.documentElement.dataset.theme !== 'light';
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    themeToggle.setAttribute('aria-pressed', String(light));
    themeToggle.setAttribute('aria-label', light ? 'Switch to dark theme' : 'Switch to light theme');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#f3ead9' : '#161925');
  });
}
if ('IntersectionObserver' in window) {
  const links = [...document.querySelectorAll('.nav-links a')];
  const navObserver = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      for (const link of links) {
        if (link.getAttribute('href') === '#' + entry.target.id) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
    }
  }, { rootMargin: '-25% 0px -50% 0px' });
  for (const link of links) { const target = document.querySelector(link.getAttribute('href')); if (target) navObserver.observe(target); }
}

const progress = document.querySelector('.scroll-progress');
if (progress) {
  let scheduled = false;
  function drawProgress() {
    scheduled = false;
    const total = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = total > 0 ? Math.max(0, Math.min(1, window.scrollY / total)) : 0;
    progress.style.transform = 'scaleX(' + ratio + ')';
  }
  function scheduleProgress() { if (!scheduled) { scheduled = true; requestAnimationFrame(drawProgress); } }
  window.addEventListener('scroll', scheduleProgress, { passive: true });
  window.addEventListener('resize', scheduleProgress);
  drawProgress();
}
