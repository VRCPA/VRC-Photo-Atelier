import React, { useState, useRef, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { LayersPanel } from '../src/components/LayersPanel';
import { OverlayHandles } from '../src/components/OverlayHandles';
import { createOverlay } from '../src/engine/overlays';
import { WebGLPhotoEngine } from '../src/engine/WebGLEngine';
import { createDefaultParams } from '../src/constants/defaults';
import { updateSettings } from '../src/settings/settings';
import '../src/styles/app.css';
updateSettings({ language: 'zh' });
const bubble = { ...createOverlay('bubble', '对话框'), x: .7, y: .3, w: .38, h: .32, text: '今天也要\n开心出片！', fontSize: 5, bold: true };
const frame = { ...createOverlay('frame', '极简边框'), w: .92, h: .88, stroke: '#ffffff', strokeWidth: 1 };
const surprise = { ...createOverlay('surprise', '惊讶标'), x: .35, y: .25, w: .12, h: .22, rotation: -12, fill: '#fff09c' };
function Preview() {
 const [layers, setLayers] = useState([frame, bubble, surprise]); const [selected, select] = useState<string | null>(bubble.id);
 const c = useRef<HTMLCanvasElement>(null); const engine = useRef<WebGLPhotoEngine | null>(null);
 useLayoutEffect(() => {
  const e = new WebGLPhotoEngine(c.current!); engine.current = e;
  const base = document.createElement('canvas'); base.width = 960; base.height = 720; const ctx = base.getContext('2d')!;
  const g = ctx.createLinearGradient(0,0,960,720); g.addColorStop(0, '#a5c7cb'); g.addColorStop(.6,'#e3d9cd'); g.addColorStop(1,'#a9b4ce'); ctx.fillStyle = g; ctx.fillRect(0,0,960,720);
  ctx.fillStyle='#769a92';ctx.beginPath();ctx.ellipse(270,750,340,350,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#f4ddc8';ctx.beginPath();ctx.ellipse(285,380,85,110,0,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#4e5966';ctx.beginPath();ctx.ellipse(285,310,110,75,-.1,0,Math.PI*2);ctx.fill();
  e.setImage(base); return () => e.dispose();
 }, []);
 useLayoutEffect(() => { engine.current!.render({ ...createDefaultParams(), overlays: layers }, { view: { x:0,y:0,w:1,h:1,canvasW:960,canvasH:720 } }); }, [layers]);
 return <div style={{height:'100vh',display:'grid',gridTemplateRows:'54px 1fr',background:'var(--app-bg)',color:'var(--fg)'}}>
  <header style={{display:'flex',alignItems:'center',padding:'0 24px',borderBottom:'1px solid var(--hairline)',gap:16}}><strong>VRC Photo Atelier</strong><span style={{color:'var(--fg-3)',fontSize:12}}>图层 · 界面预览</span></header>
  <div style={{display:'grid',gridTemplateColumns:'1fr 320px',minHeight:0}}><main style={{display:'grid',placeItems:'center',padding:32}}><div style={{position:'relative',width:640,height:480}}><canvas ref={c} style={{width:640,height:480,borderRadius:3,boxShadow:'var(--shadow-card)'}}/><OverlayHandles layers={layers} selectedId={selected} onSelect={select} width={640} height={480} zoom={1} panning={false} onChange={setLayers} onCommit={()=>{}}/></div></main>
  <aside style={{padding:20,overflow:'auto',borderLeft:'1px solid var(--hairline)',background:'var(--glass-strong)'}}><LayersPanel layers={layers} masks={[]} selectedId={selected} onSelect={select} onChange={setLayers} onCommit={()=>{}} outSize={{w:960,h:720}}/></aside></div>
 </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);
