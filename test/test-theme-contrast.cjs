'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const css=fs.readFileSync(path.join(__dirname,'../src/index.css'),'utf8');
function parseColor(value) {
  if (/^#[0-9a-f]{6}$/i.test(value)) return {rgb:[1,3,5].map(i=>parseInt(value.slice(i,i+2),16)),alpha:1};
  const m=/^rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)$/.exec(value);
  assert.ok(m,value);
  return {rgb:m.slice(1,4).map(Number),alpha:m[4]===undefined?1:Number(m[4])};
}
function composite(fg,bg) {return fg.rgb.map((v,i)=>v*fg.alpha+bg.rgb[i]*(1-fg.alpha));}
function lum(rgb){return rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);}
function contrast(a,b) { const [lo,hi]=[lum(a),lum(b)].sort((x,y)=>x-y);return (hi+.05)/(lo+.05);}
for(const theme of ['light','dark']) {
  test(theme+' dashboard text and semantic colors maintain 4.5:1 contrast on intended surfaces', () => {
    const block=css.split(':root[data-theme="'+theme+'"] {')[1].split('}')[0];
    const colors=Object.fromEntries([...block.matchAll(/--studio-([\w-]+):\s*([^;]+);/g)].map(m=>[m[1],m[2].trim()]));
    const get=key=>parseColor(colors[key]);
    for(const foreground of ['ink','muted','muted-2','accent','success','warning','vermilion']) {
      for(const background of ['bg','surface','surface-2','surface-3']) {
        const ratio=contrast(get(foreground).rgb,get(background).rgb);
        assert.ok(ratio>=4.5,theme+' '+foreground+'/'+background+': '+ratio.toFixed(2));
      }
    }
    for(const foreground of ['accent','success','warning','vermilion']) {
      const background=composite(get(foreground+'-soft'),get('surface'));
      assert.ok(contrast(get(foreground).rgb,background)>=4.5,theme+' '+foreground+' on soft tint');
    }
    assert.ok(contrast(get('accent-ink').rgb,get('accent').rgb)>=4.5, theme+' primary button text');
  });
}
