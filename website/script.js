'use strict';
const options=[...document.querySelectorAll('.example-option')];
const command=document.getElementById('example-command');
const result=document.getElementById('example-result');
const detail=document.getElementById('example-detail');
for(const option of options){
 option.addEventListener('click',()=>{
  if(!command||!result||!detail)return;
  for(const other of options)other.setAttribute('aria-pressed',String(other===option));
  command.textContent=option.dataset.command;
  result.textContent=option.dataset.result;
  detail.textContent=option.dataset.detail;
  result.parentElement.classList.remove('changed');
  void result.parentElement.offsetWidth;
  result.parentElement.classList.add('changed');
 });
}
const toggle=document.querySelector('.menu-toggle'),menu=document.getElementById('mobile-nav');
if(toggle&&menu){
 function setOpen(open){toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Close menu':'Open menu');menu.hidden=!open;}
 toggle.addEventListener('click',()=>setOpen(toggle.getAttribute('aria-expanded')!=='true'));
 for(const link of menu.querySelectorAll('a'))link.addEventListener('click',()=>setOpen(false));
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&toggle.getAttribute('aria-expanded')==='true'){setOpen(false);toggle.focus();}});
 window.addEventListener('resize',()=>{if(window.innerWidth>760)setOpen(false);});
}
const year=document.getElementById('year');if(year)year.textContent=String(new Date().getFullYear());

const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer=window.matchMedia('(hover: hover) and (pointer: fine)');
const presence=document.querySelector('[data-tilt]');
if(presence){
 const reset=()=>{for(const [key,value] of [['--rx','0deg'],['--ry','0deg'],['--mx','50%'],['--my','45%']])presence.style.setProperty(key,value);};
 presence.addEventListener('pointermove',event=>{
  if(reducedMotion.matches||!finePointer.matches)return;
  const bounds=presence.getBoundingClientRect();
  const x=Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width));
  const y=Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height));
  presence.style.setProperty('--rx',String((.5-y)*5)+'deg');
  presence.style.setProperty('--ry',String((x-.5)*5)+'deg');
  presence.style.setProperty('--mx',String(x*100)+'%');
  presence.style.setProperty('--my',String(y*100)+'%');
 });
 presence.addEventListener('pointerleave',reset);
 reducedMotion.addEventListener?.('change',reset);
}
const profileOptions=[...document.querySelectorAll('.profile-option')];
const sculpture=document.querySelector('.profile-sculpture');
const profileName=document.getElementById('profile-name'),profileTone=document.getElementById('profile-tone');
for(const option of profileOptions){
 option.addEventListener('click',()=>{
  if(!sculpture||!profileName||!profileTone)return;
  for(const other of profileOptions)other.setAttribute('aria-pressed',String(other===option));
  sculpture.dataset.profile=option.dataset.profile;
  profileName.textContent=option.dataset.name;
  profileTone.textContent=option.dataset.tone;
 });
}
if('IntersectionObserver' in window&&!reducedMotion.matches){
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){entry.target.classList.add('entered');observer.unobserve(entry.target);}
 },{threshold:.08});
 for(const section of document.querySelectorAll('.reveal'))observer.observe(section);
}
