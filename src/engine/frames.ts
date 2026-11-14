/** Original RPS procedural frame artwork. Distributed under the repository license.
 * No downloaded assets, logos, game UI copies or third-party illustrations. */
import type { FrameStyle, OverlayLayer } from '../types/editor';
export const FRAME_STYLES: FrameStyle[] = ['simple', 'kawaii', 'scrapbook', 'sakura', 'neon', 'hud', 'stage'];
export const FRAME_PALETTES: Record<FrameStyle, { stroke: string; fill: string }> = {
  simple: { stroke: '#ffffff', fill: '#ffffff' }, kawaii: { stroke: '#a48cce', fill: '#fff0b8' },
  scrapbook: { stroke: '#829da8', fill: '#fff4dc' }, sakura: { stroke: '#cf8da5', fill: '#ffe3ed' },
  neon: { stroke: '#64e4ef', fill: '#ec8adf' }, hud: { stroke: '#99eddf', fill: '#e1fff8' },
  stage: { stroke: '#b8a2ff', fill: '#ffe4a5' },
};
export function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number, layer: OverlayLayer, line: number) {
  const style = layer.frameStyle ?? 'simple', S = Math.min(W, H);
  ctx.save();ctx.strokeStyle=layer.stroke;ctx.fillStyle=layer.fill;ctx.lineJoin='round';ctx.lineCap='round';
  if(style==='simple') {ctx.lineWidth=line;const pad=Math.max(line/2,1);ctx.strokeRect(pad,pad,Math.max(0,W-pad*2),Math.max(0,H-pad*2));ctx.restore();return;}
  ctx.lineWidth=Math.max(.6,line*.18);
  const path=(points:number[][])=>{ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.stroke();};
  const star=(x:number,y:number,r:number)=>{ctx.beginPath();ctx.moveTo(x,y-r);ctx.quadraticCurveTo(x+r*.16,y-r*.16,x+r,y);ctx.quadraticCurveTo(x+r*.16,y+r*.16,x,y+r);ctx.quadraticCurveTo(x-r*.16,y+r*.16,x-r,y);ctx.quadraticCurveTo(x-r*.16,y-r*.16,x,y-r);ctx.fill();ctx.stroke();};
  const dot=(x:number,y:number,r:number)=>{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
  const round=(x:number,y:number,w:number,h:number,r:number,fill=false)=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill)ctx.fill();ctx.stroke();};
  const corner=(x:number,y:number,sx:number,sy:number,fn:()=>void)=>{ctx.save();ctx.translate(x,y);ctx.scale(sx,sy);fn();ctx.restore();};
  const corners=(fn:()=>void)=>{corner(0,0,1,1,fn);corner(W,0,-1,1,fn);corner(0,H,1,-1,fn);corner(W,H,-1,-1,fn);};
  if(style==='kawaii') {
    ctx.save();ctx.globalAlpha=.65;ctx.setLineDash([S*.004,S*.012]);round(S*.045,S*.045,W-S*.09,H-S*.09,S*.045);ctx.restore();
    // Tiny original cat-ear tabs, stars and floating dots frame an avatar portrait.
    for(const [x,y,a] of [[S*.09,S*.075,-.12],[W-S*.09,H-S*.075,.12]]) {
      ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.beginPath();ctx.moveTo(-S*.045,S*.02);ctx.lineTo(-S*.04,-S*.045);ctx.lineTo(-S*.012,-S*.018);ctx.quadraticCurveTo(0,-S*.027,S*.012,-S*.018);ctx.lineTo(S*.04,-S*.045);ctx.lineTo(S*.045,S*.02);ctx.quadraticCurveTo(0,S*.045,-S*.045,S*.02);ctx.fill();ctx.stroke();
      ctx.fillStyle=layer.stroke;dot(-S*.014,0,S*.003);dot(S*.014,0,S*.003);path([[-S*.006,S*.009],[0,S*.013],[S*.006,S*.009]]);ctx.restore();
    }
    for(const [x,y,r] of [[W-S*.075,S*.07,.025],[W-S*.13,S*.1,.013],[S*.07,H-S*.08,.023],[S*.13,H-S*.055,.012]])star(x,y,S*r);
    ctx.save();ctx.fillStyle=layer.stroke;for(let i=0;i<5;i++){dot(S*(.17+i*.025),S*(.04+(i%2)*.012),S*.003);dot(W-S*(.17+i*.025),H-S*(.04+(i%2)*.012),S*.003);}ctx.restore();
  } else if(style==='scrapbook') {
    // Broken pencil outline with translucent washi tape, never a solid photo mat.
    ctx.save();ctx.globalAlpha=.65;ctx.setLineDash([S*.022,S*.009]);round(S*.04,S*.04,W-S*.08,H-S*.08,S*.01);ctx.restore();
    const tape=(x:number,y:number,a:number)=>{ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.globalAlpha=.85;ctx.fillStyle=layer.fill;ctx.fillRect(-S*.09,-S*.022,S*.18,S*.044);ctx.strokeRect(-S*.09,-S*.022,S*.18,S*.044);ctx.globalAlpha=.4;for(let i=-4;i<5;i++)path([[i*S*.019,-S*.021],[i*S*.019+S*.015,S*.021]]);ctx.restore();};
    tape(S*.08,S*.06,-.55);tape(W-S*.08,H-S*.06,-.55);
    star(W-S*.08,S*.075,S*.025);star(W-S*.125,S*.055,S*.012);
    ctx.save();ctx.translate(S*.075,H-S*.075);ctx.rotate(-.12);round(-S*.035,-S*.025,S*.09,S*.05,S*.007,true);ctx.beginPath();ctx.arc(S*.01,0,S*.014,0,Math.PI*2);ctx.stroke();ctx.fillStyle=layer.stroke;dot(-S*.022,-S*.012,S*.003);ctx.restore();
  } else if(style==='sakura') {
    const flower=(x:number,y:number,r:number,a:number)=>{ctx.save();ctx.translate(x,y);ctx.rotate(a);for(let i=0;i<5;i++){ctx.rotate(Math.PI*2/5);ctx.beginPath();ctx.moveTo(0,0);ctx.bezierCurveTo(-r*.6,-r*.5,-r*.45,-r*1.1,0,-r*.78);ctx.bezierCurveTo(r*.45,-r*1.1,r*.6,-r*.5,0,0);ctx.fill();ctx.stroke();}ctx.fillStyle=layer.stroke;dot(0,0,r*.12);ctx.restore();};
    ctx.save();ctx.globalAlpha=.6;path([[S*.05,H*.32],[S*.05,S*.05],[W*.45,S*.05]]);path([[W-S*.05,H*.68],[W-S*.05,H-S*.05],[W*.55,H-S*.05]]);ctx.restore();
    for(const [x,y,a] of [[S*.07,S*.075,0],[W-S*.07,H-S*.075,Math.PI]]){ctx.save();ctx.translate(x,y);ctx.rotate(a);ctx.beginPath();ctx.moveTo(-S*.04,S*.14);ctx.quadraticCurveTo(S*.03,S*.02,S*.19,-S*.025);ctx.stroke();for(let i=0;i<4;i++)flower(S*i*.045,S*(.055-i*.023),S*(i%2?.025:.035),i*.7);ctx.restore();}
    for(let i=0;i<4;i++){ctx.save();ctx.translate(W-S*(.06+i*.04),S*(.07+(i%2)*.03));ctx.rotate(i*.7);ctx.beginPath();ctx.ellipse(0,0,S*.007,S*.014,0,0,Math.PI*2);ctx.fill();ctx.restore();}
  } else if(style==='neon') {
    // Open corner rails with dual-color glow keep worlds and avatars unobstructed.
    corners(()=>{for(let pass=0;pass<3;pass++){ctx.save();ctx.globalAlpha=[.08,.2,1][pass];ctx.lineWidth=Math.max(.7,line*.22)*[7,3,1][pass];ctx.strokeStyle=layer.stroke;path([[S*.035,S*.2],[S*.035,S*.065],[S*.065,S*.035],[S*.2,S*.035]]);ctx.strokeStyle=layer.fill;path([[S*.055,S*.15],[S*.055,S*.08],[S*.08,S*.055],[S*.15,S*.055]]);ctx.restore();}});
    for(const y of [S*.035,H-S*.035]){ctx.save();ctx.strokeStyle=layer.fill;path([[W*.4,y],[W*.6,y]]);ctx.restore();}
    for(const x of [S*.035,W-S*.035]){ctx.save();ctx.fillStyle=layer.fill;for(let i=0;i<3;i++)dot(x,H*.5+(i-1)*S*.014,S*.003);ctx.restore();}
  } else if(style==='hud') {
    corners(()=>{path([[S*.025,S*.19],[S*.025,S*.025],[S*.19,S*.025]]);ctx.save();ctx.globalAlpha=.5;path([[S*.045,S*.13],[S*.045,S*.045],[S*.13,S*.045]]);ctx.restore();for(let i=0;i<5;i++)path([[S*(.065+i*.02),S*.025],[S*(.065+i*.02),S*.035]]);});
    ctx.save();ctx.globalAlpha=.65;for(const y of [S*.025,H-S*.025]){path([[W*.38,y],[W*.48,y],[W*.49,y+S*.008],[W*.51,y+S*.008],[W*.52,y],[W*.62,y]]);}ctx.restore();
    for(const x of [S*.025,W-S*.025]){path([[x-S*.008,H*.5],[x+S*.008,H*.5]]);path([[x,H*.5-S*.02],[x,H*.5+S*.02]]);}
    ctx.save();ctx.fillStyle=layer.stroke;for(let i=0;i<6;i++)ctx.fillRect(W-S*(.065+i*.015),H-S*.045,S*.006,S*(.008+(i%3)*.004));ctx.restore();
  } else if(style==='stage') {
    // Soft corner light beams and sparkle rails for dance / live-event captures.
    corners(()=>{const g=ctx.createLinearGradient(0,0,S*.22,S*.22);g.addColorStop(0,layer.stroke+'70');g.addColorStop(1,layer.stroke+'00');ctx.save();ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(S*.04,S*.02);ctx.lineTo(S*.29,S*.13);ctx.lineTo(S*.13,S*.29);ctx.closePath();ctx.fill();ctx.restore();path([[S*.035,S*.13],[S*.035,S*.035],[S*.13,S*.035]]);});
    for(let i=0;i<11;i++){const x=S*.09+(W-S*.18)*i/10;const h=S*(.008+.018*Math.abs(Math.sin(i*1.8)));ctx.save();ctx.strokeStyle=i%2?layer.stroke:layer.fill;path([[x,H-S*.04],[x,H-S*.04-h]]);ctx.restore();}
    star(S*.09,S*.09,S*.024);star(W-S*.09,S*.09,S*.024);star(W/2,S*.04,S*.014);
  }
  ctx.restore();
}
