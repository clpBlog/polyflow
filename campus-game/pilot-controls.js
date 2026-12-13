import { campusPointerFrame, campusPointerPoint } from "./src/campus/campusViewport.js";

const bindings = [
  [["前进","KeyW"],["向右平移","KeyD"],["后退","KeyS"],["向左平移","KeyA"]],
  [["上升","KeyE","ArrowUp"],["右转","ArrowRight"],["下降","KeyQ","ArrowDown"],["左转","ArrowLeft"]]
];
const vectors = [[0,-1],[1,0],[0,1],[-1,0]];

// Each stick owns one contact. Pointer coordinates stay in stage space on
// phones using the CSS landscape fallback. Looking around remains independent.
export function pilotControls(hud) {
  const input=hud.querySelector("#pilot-input");
  const axes={forward:0,right:0,lift:0,turn:0};
  const keys=new Set(), events=new AbortController();
  const listen=(node,type,fn)=>node.addEventListener(type,fn,{signal:events.signal});
  const sticks=[...input.querySelectorAll(".pilot-stick")].map((pad,index)=>{
    const names=bindings[index];
    const stick={pad,x:0,y:0,id:null};
    for (const [i,[label,code]] of names.entries()) {
      const button=document.createElement("button");
      button.type="button";
      button.setAttribute("aria-label",label);
      button.setAttribute("aria-keyshortcuts",code.replace("Key",""));
      button.dataset.dir=i;
      button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13 12 6l7 7M12 6v14"/></svg>';
      pad.append(button);
    }
    function move(event) {
      if (stick.id!==event.pointerId) return;
      const point=campusPointerPoint(pad,event,stick.frame);
      const x=(point.x/stick.frame.width-.5)/.36, y=(point.y/stick.frame.height-.5)/.36;
      const r=Math.hypot(x,y), scale=r<.12 ? 0 : Math.min(1,(r-.12)/.88)/r;
      stick.x=x*scale; stick.y=y*scale;
      publish();
    }
    listen(pad,"pointerdown",event=>{
      if (input.hidden || event.button!==0 || stick.id!==null) return;
      event.preventDefault();
      clearTimeout(stick.timer);
      stick.id=event.pointerId;
      pad.setPointerCapture(stick.id);
      stick.frame=campusPointerFrame(pad);
      move(event);
    });
    listen(pad,"pointermove",move);
    for (const type of ["pointerup","pointercancel","lostpointercapture"]) listen(pad,type,event=>{
      if (event.pointerId!==stick.id) return;
      release(stick);
      publish();
    });
    // Keyboard / screen-reader activation of a direction without a pointer.
    listen(pad,"click",event=>{
      const i=event.target.closest("button")?.dataset.dir;
      if (event.detail || i===undefined || input.hidden || stick.id!==null) return;
      clearTimeout(stick.timer);
      [stick.x,stick.y]=vectors[i];
      publish();
      stick.timer=setTimeout(()=>{ release(stick); publish(); },230);
    });
    return stick;
  });
  function release(stick) {
    clearTimeout(stick.timer);
    stick.id=null;
    stick.x=stick.y=0;
  }
  function publish() {
    for (const [i,s] of sticks.entries()) {
      const down=j=>Number(bindings[i][j].slice(1).some(key=>keys.has(key)));
      const dx=s.x+down(1)-down(3), dy=s.y+down(2)-down(0);
      const len=Math.max(1,Math.hypot(dx,dy));
      axes[i?"turn":"right"]=dx/len;
      axes[i?"lift":"forward"]=-dy/len;
      s.pad.style.setProperty("--dx",(dx/len*104)+"%");
      s.pad.style.setProperty("--dy",(dy/len*104)+"%");
      s.pad.classList.toggle("active",!!(dx || dy));
    }
  }
  function clear() {
    keys.clear();
    sticks.forEach(release);
    publish();
  }
  const codes=new Set(bindings.flat().flatMap(([, ...values])=>values));
  listen(window,"keydown",event=>{
    if (input.hidden || hud.inert || event.metaKey || event.ctrlKey || event.altKey ||
      event.target.closest?.("input,textarea,select,[contenteditable]") || !codes.has(event.code)) return;
    event.preventDefault();
    if (!keys.has(event.code)) { keys.add(event.code); publish(); }
  });
  listen(window,"keyup",event=>{ if (keys.delete(event.code)) publish(); });
  const cancel=()=>{ if (!input.hidden) clear(); };
  for (const type of ["blur","resize","pagehide"]) listen(window,type,cancel);
  listen(document,"visibilitychange",cancel);
  const observer=new MutationObserver(cancel);
  observer.observe(hud,{attributes:true,attributeFilter:["inert"]});
  return { axes, enable(value) { clear(); input.hidden=!value; },
    dispose() { clear(); observer.disconnect(); events.abort(); } };
}
