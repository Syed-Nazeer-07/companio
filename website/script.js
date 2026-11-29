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
  result.parentElement.setAttribute('aria-live','polite');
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
