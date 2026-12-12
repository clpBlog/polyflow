// A Nordmann fir grown from whorls of woody boughs and flattened, upturned sprays.
// Each spray carries a Blender bake of real twigs and individually modelled needles.
import * as THREE from "three";
import { ToyMesh, place } from "./campusToys.js";

export const TREE_TOP = 6.55;
export const LIGHTS = ["#ffdc99", "#fff1cc", "#ffc97e", "#fff4da", "#ffd895", "#ffebb6", "#fff3cd"]
  .map(color => new THREE.Color(color));

const TAU = Math.PI * 2;
const Y = new THREE.Vector3(0,1,0);
const m = new THREE.Matrix4(), q = new THREE.Quaternion();
const V = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);

/** Outer crown, in tree-local metres, for lights and effects. */
export function treeRadius(y) {
  const t = THREE.MathUtils.clamp((y - .90) / (TREE_TOP - .90), 0, 1);
  return 2.30 * (1-t)**.86;
}

function seeded() {
  let state = 19073;
  return () => { state = (Math.imul(state,1664525)+1013904223)>>>0; return state/4294967296; };
}

function rod(toy, from, to, bottom, top, paint, sides=6) {
  const dir = to.clone().sub(from);
  const length = dir.length();
  q.setFromUnitVectors(Y,dir.normalize());
  m.makeRotationFromQuaternion(q).setPosition(from.clone().lerp(to,.5));
  toy.add(new THREE.CylinderGeometry(top,bottom,length,sides,1,true),m,paint);
}

function firCrown(own, wood, rnd, onCanopyReady) {
  const pos=[], uv=[], color=[], index=[], attachments=[];
  const shade = new THREE.Color();
  function spray(root,tip,tilt,width,gain) {
    const direction=tip.clone().sub(root), length=direction.length();
    direction.normalize();
    const side=direction.clone().cross(Y).normalize().applyAxisAngle(direction,tilt);
    const upper=side.clone().cross(direction).normalize();
    const start=pos.length/3, atlas=rnd()<.53 ? 0 : .5;
    // Facets arch the spray above its stalk and allow the two sides to pick up
    // different light. Pitch the younger growth upwards at the end of the shoot.
    for (const t of [0,.36,.72,1]) {
      const spine=root.clone().lerp(tip,t).addScaledVector(Y,length*(.14*t*t-.07*Math.sin(Math.PI*t)));
      for (const across of [-1,0,1]) {
        const point=spine.clone().addScaledVector(side,across*width*.5)
          .addScaledVector(upper,-Math.abs(across)*width*.15*Math.sin(t*Math.PI));
        pos.push(point.x,point.y,point.z);
        uv.push(atlas+.5*((across+1)*.5),t);
        shade.setRGB(.81*gain,.93*gain,.84*gain).multiplyScalar(.79+.25*t+.04*(1-Math.abs(across)));
        color.push(shade.r,shade.g,shade.b);
      }
    }
    for(let j=0;j<3;j++) for(let k=0;k<2;k++) {
      const a=start+3*j+k;index.push(a,a+1,a+3,a+1,a+4,a+3);
    }
  }
  const whorls=17;
  for (let level=0;level<whorls;level++) {
    const frac=level/(whorls-1);
    const y=1.22+4.97*frac;
    const count=Math.round(13-7*frac);
    const rotation=level*2.39996+(rnd()-.5)*.46;
    for(let j=0;j<count;j++){
      const a=TAU*(j+(rnd()-.5)*.39)/count+rotation;
      const outward=V(Math.cos(a),0,Math.sin(a)),side=V(-outward.z,0,outward.x);
      const start=V((rnd()-.5)*.045,y+(rnd()-.5)*.23, (rnd()-.5)*.045);
      const radius=treeRadius(y-.27)*(.88+.20*rnd());
      const droop=(.18+.18*rnd())*(.42+radius*.40), curve=(rnd()-.5)*.35*radius;
      const axis=t=>start.clone().addScaledVector(outward,radius*t).addScaledVector(side,curve*t*t)
        .addScaledVector(Y,-droop*Math.sin(Math.PI*t*.80) + t*t*(.04+.08*frac));
      const tip=axis(1), mid=axis(.48), base=axis(.08);
      rod(wood,base,mid,.024*(1-frac*.65),.013*(1-frac*.65),"#70523b");
      rod(wood,mid,tip,.013*(1-frac*.65),.0035,"#6b513a",5);
      const pairs=Math.max(3,Math.round(3+radius*2.4));
      const branchTint=.90+.49*rnd()+.14*frac;
      for(let k=0;k<pairs;k++){
        const t=.13+.76*k/(pairs-1);
        for(const sign of [-1,1]){
          const where=Math.max(0,t+(rnd()-.5)*.065);
          const root=axis(where);
          const reach=(.17+radius*.235)*(.69+.39*Math.sin(t*Math.PI))*(.86+.26*rnd());
          const dir=outward.clone().multiplyScalar(.42+.47*t).addScaledVector(side,sign*(.85-.30*t))
            .addScaledVector(Y,-.31+.38*t+(rnd()-.5)*.44).normalize();
          const end=root.clone().addScaledVector(dir,reach);
          spray(root,end,sign*(.21+.66*rnd()),reach*(.94+.17*rnd()),branchTint*(.80+.20*where));
        }
      }
      const root=axis(.70);
      const end=tip.clone().addScaledVector(outward,.09+.09*radius).addScaledVector(Y,.07+.08*rnd());
      const leaderLength=root.distanceTo(end);
      spray(root,end,(rnd()-.5)*.88,leaderLength*.94,branchTint*1.06);
      // A second, shorter, upright shoot gives the outer boughs thickness
      // when walking beneath them or seeing them edge-on from across the lawn.
      const upright=axis(.75).addScaledVector(side,(rnd()-.5)*.20*radius).addScaledVector(Y,.19+.10*radius);
      spray(axis(.52),upright,(rnd()-.5)*1.6,(.22+.11*radius),branchTint);
      attachments.push({a,height:y,point:axis(.86+rnd()*.10),end});
    }
  }
  // Young, ascending shoots form a narrow leader rather than a chopped tip.
  for(let i=0;i<13;i++){
    const f=i/13,a=i*2.40;
    const root=V(0,5.97+.49*f,0), reach=.21*(1-f)+.035;
    const end=root.clone().add(V(Math.cos(a)*reach,.26-.08*f,Math.sin(a)*reach));
    spray(root,end,(rnd()-.5)*1.25,.23-.12*f,1.12);
  }
  const geometry=own(new THREE.BufferGeometry());
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute("color",new THREE.Float32BufferAttribute(color,3));
  geometry.setIndex(index);geometry.computeVertexNormals();geometry.computeBoundingSphere();

  // An opaque, needled silhouette is available on the first frame and when
  // the detailed local atlas is still loading. It shares the final UV layout.
  const width=96,height=48,rgba=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const u=(x%48+.5)/48-.5,t=(y+.5)/48,k=4*(y*width+x);
    const branchWidth=(.31+.075*Math.sin(34*t))*Math.sin(Math.PI*t)**.62;
    rgba.set([86,119,91,Math.abs(u)<branchWidth ? 255 : 0],k);
  }
  const fallback=own(new THREE.DataTexture(rgba,width,height));
  fallback.colorSpace=THREE.SRGBColorSpace;fallback.magFilter=THREE.LinearFilter;fallback.needsUpdate=true;
  const mat=own(new THREE.MeshLambertMaterial({map:fallback,vertexColors:true,side:THREE.DoubleSide,
    emissive:0x0a140e,emissiveIntensity:.43,alphaTest:.26}));
  if(typeof Image!=="undefined") {
    const atlas=own(new THREE.TextureLoader().load(new URL("../../assets/winter/fir-sprays.png",import.meta.url).href, texture=>{
      mat.map=texture;mat.needsUpdate=true;
      onCanopyReady?.();
    }));
    atlas.colorSpace=THREE.SRGBColorSpace;atlas.anisotropy=4;
  }
  const mesh=new THREE.Mesh(geometry,mat);
  mesh.name="Nordmann fir • needled boughs";mesh.receiveShadow=true;mesh.castShadow=true;
  return {mesh,attachments};
}

function brassStar(own) {
  const positions=[],colors=[];
  const ring=Array.from({length:10},(_,i)=>{
    const a=Math.PI/2+i*Math.PI/5,r=i%2 ? .191 : .435;
    return V(r*Math.cos(a),r*Math.sin(a),0);
  });
  const tones=[0xffe3a0,0xd8a55b,0xf2c982,0xe4b96c];
  function facet(a,b,c,tone,reverse=false) {
    const tint=new THREE.Color(tone);
    for(const p of reverse ? [a,c,b] : [a,b,c]){
      positions.push(p.x,p.y,p.z);colors.push(tint.r,tint.g,tint.b);
    }
  }
  // A folded five-point brass lantern with a pierced, bevelled centre. The
  // back is folded too, so low sun or a night sky shows through the aperture.
  for(const side of [-1,1]) for(let i=0;i<10;i++){
    const j=(i+1)%10, front=side>0;
    const inset=(k,scale,depth)=>ring[k].clone().multiplyScalar(scale).addScaledVector(V(0,0,1),side*depth);
    const rimA=inset(i,.98,.013),rimB=inset(j,.98,.013);
    const innerA=inset(i,i%2?.61:.44,.095),innerB=inset(j,j%2?.61:.44,.095);
    const lipA=inset(i,i%2?.54:.39,.077),lipB=inset(j,j%2?.54:.39,.077);
    const tone=tones[(i+(front?0:2))%4];
    facet(ring[i],ring[j],rimB,0xffe4a0,!front);facet(ring[i],rimB,rimA,0xffe4a0,!front);
    facet(rimA,rimB,innerB,tone,!front);facet(rimA,innerB,innerA,tone,!front);
    facet(innerA,innerB,lipB,0xffdfa0,!front);facet(innerA,lipB,lipA,0xffdfa0,!front);
    const a=lipA.clone(),b=lipB.clone();a.z=0;b.z=0;
    facet(lipA,lipB,b,0xf1c778,!front);facet(lipA,b,a,0xf1c778,!front);
  }
  const g=own(new THREE.BufferGeometry());g.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));g.computeVertexNormals();
  const star=new THREE.Mesh(g,own(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.34,roughness:.31,
    emissive:0xb37629,emissiveIntensity:.37})));
  star.name="Folded brass star";star.position.y=TREE_TOP+.27;
  return star;
}

function standAndParcels(wood,wrap) {
  const rings=[V(.49,.055),V(.54,.08),V(.56,.52),V(.61,.57),V(.61,.61),V(.53,.61)];
  wood.add(new THREE.LatheGeometry(rings,32),new THREE.Matrix4(),"#39423b");
  for(const [radius,y] of [[.538,.12],[.563,.49],[.604,.58]]){
    wood.add(new THREE.TorusGeometry(radius,.013,6,48),place(0,y,0,{rx:Math.PI/2}),"#bc9758");
  }
  const parcels=[
    [.78,.57,.49,.35,.42,.26,"#a83934","#d4af75"],[-.74,.45,.50,.31,.42,-.46,"#e1cda2","#9f413c"],
    [.08,1.05,.43,.33,.35,.49,"#344b41","#d5b77c"],[-.67,-.75,.32,.42,.3,.23,"#9f443a","#efd9ab"],
    [.78,-.57,.39,.28,.36,-.29,"#d3b98a","#384c42"]
  ];
  for(const [x,z,w,h,d,yaw,paper,ribbon] of parcels){
    const loc=new THREE.Matrix4().makeRotationY(yaw).setPosition(x,.01,z);
    const box=(sx,sy,sz,y,c)=>wrap.add(new THREE.BoxGeometry(sx,sy,sz),loc.clone().multiply(place(0,y,0)),c);
    box(w,h,d,h/2,paper);box(w+.009,h*.13,d+.009,h*.93,paper);
    box(w+.011,h+.01,.044,h*.50,ribbon);box(.044,h+.012,d+.012,h*.50,ribbon);
    for(const sign of [-1,1]){
      const matrix=loc.clone().multiply(place(sign*.052,h+.057,0,{sx:.099,sy:.047,sz:.37,rz:sign*.38}));
      wrap.add(new THREE.TorusGeometry(1,.085,5,14),matrix,ribbon);
    }
  }
}

export function createChristmasTree(own, onCanopyReady) {
  const group=new THREE.Group(),wood=new ToyMesh(),wrap=new ToyMesh(),rnd=seeded();
  group.name="University Square Christmas fir";
  wood.add(new THREE.CylinderGeometry(.035,.196,6.16,12),place(0,3.35,0),"#654936");
  // Brass sleeve slips over the leader and supports the star behind its lower facet.
  rod(wood,V(0,6.37,-.026),V(0,6.69,-.026),.023,.013,"#af8d52",8);
  standAndParcels(wood,wrap);
  const {mesh:foliage,attachments}=firCrown(own,wood,rnd,onCanopyReady);
  const finish=(toy,params,name)=>{
    const result=new THREE.Mesh(own(toy.geometry()),own(new THREE.MeshStandardMaterial({vertexColors:true,...params})));
    result.name=name;result.receiveShadow=true;return result;
  };
  const fittings=new ToyMesh();
  const ornamentSites=attachments.filter((_,i)=>i%3===0 && rnd()>.09);
  const balls=new THREE.InstancedMesh(own(new THREE.SphereGeometry(1,16,12)),own(new THREE.MeshStandardMaterial({
    roughness:.24,metalness:.38})),ornamentSites.length);
  balls.name="Champagne, pearl and garnet ornaments";
  const enamel=["#c29b5c","#e1c693","#a12f34","#dfd5ba","#c5a878","#812e32","#b29262"];
  ornamentSites.forEach((b,i)=>{
    const r=(.074+.049*rnd())*(1-.30*Math.max(0,(b.height-3.6)/3)),p=b.point.clone();
    const drop=.036+rnd()*.056;
    rod(fittings,p,p.clone().addScaledVector(Y,-drop),.003,.003,"#947950",4);
    p.y-=drop+r;
    const lengthen=i%7===5 ? 1.50 : 1;
    p.y-=r*(lengthen-1);
    m.makeScale(r,r*lengthen,r).setPosition(p);
    balls.setMatrixAt(i,m);balls.setColorAt(i,new THREE.Color(enamel[i%enamel.length]));
    fittings.add(new THREE.CylinderGeometry(r*.24,r*.32,r*.24,8),place(p.x,p.y+r*lengthen+.002,p.z),"#c6aa73");
  });
  const boughs=finish(wood,{roughness:.87},"Trunk and boughs"),parcels=finish(wrap,{roughness:.56},"Wrapped parcels");
  boughs.castShadow=true;parcels.castShadow=true;
  group.add(foliage,boughs,parcels,finish(fittings,{metalness:.28,roughness:.41},"Ornament fittings"),balls);
  const count=188,bulbGeometry=own(new THREE.SphereGeometry(1,10,8));
  const normals=bulbGeometry.getAttribute("normal"),glass=[];
  for(let i=0;i<normals.count;i++){
    const k=.76+.22*normals.getY(i)+.07*normals.getX(i);
    glass.push(k+.025,k,k-.045);
  }
  bulbGeometry.setAttribute("color",new THREE.Float32BufferAttribute(glass,3));
  const lights=new THREE.InstancedMesh(bulbGeometry,own(new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false})),count);
  const lead=new ToyMesh();
  lights.name="Warm seed lights";let previous;
  for(let i=0;i<count;i++){
    const t=i/(count-1),level=.99+t*5.17,a=TAU*(5.85*t+.11);
    // Follow the actual outer shoots at this azimuth rather than a cone.
    let score=Infinity,site;
    for(const b of attachments){
      const adj=Math.atan2(Math.sin(a-b.a),Math.cos(a-b.a));
      const distance=(b.end.y-level)**2+(.60*adj*treeRadius(level))**2;
      if(distance<score){site=b;score=distance;}
    }
    const branchRadius=Math.hypot(site.end.x,site.end.z);
    const radius=.72*branchRadius+.28*treeRadius(level) + .014;
    const p=V(Math.cos(a)*radius,level-.069*(.5+.5*Math.cos(7*a)),Math.sin(a)*radius);
    const bulb=.0155+.009*rnd(),glassCentre=p.clone().addScaledVector(Y,-bulb*1.55);
    lights.setMatrixAt(i,m.makeScale(bulb,bulb*1.28,bulb).setPosition(glassCentre));
    lights.setColorAt(i,LIGHTS[i%LIGHTS.length]);
    rod(lead,p,glassCentre.clone().addScaledVector(Y,bulb*.90),.007,.008,"#5c573c",5);
    if(previous){
      const sag=previous.clone().lerp(p,.50).addScaledVector(Y,-Math.min(.032,p.distanceTo(previous)*.055));
      rod(lead,previous,sag,.0025,.0025,"#394439",4);
      rod(lead,sag,p,.0025,.0025,"#394439",4);
    }
    previous=p;
  }
  group.add(finish(lead,{roughness:.64},"Fairy-light flex"),lights);
  const star=brassStar(own);group.add(star);
  return {group,lights,star};
}
