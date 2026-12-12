import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { campusPointerFrame, campusPointerPoint } from "../web/src/campus/campusViewport.js";

test("a clockwise quarter turn maps an off-center physical rectangle back to stage pixels", () => {
  const stage = { closest: () => stage, getBoundingClientRect: () => ({left:21,top:39,width:320,height:640}) };
  assert.deepEqual(campusPointerFrame(stage), {x:39,y:-341,width:640,height:320,rotated:true});
  assert.deepEqual(campusPointerPoint(stage,{clientX:341,clientY:39}), {x:0,y:0});
  assert.deepEqual(campusPointerPoint(stage,{clientX:21,clientY:679}), {x:640,y:320});
  stage.closest = () => null;
  assert.deepEqual(campusPointerPoint(stage,{clientX:41,clientY:69}), {x:20,y:30});
});

async function openControlStage(t) {
  const {default:puppeteer} = await import("../deploy/private-browser/node_modules/puppeteer-core/lib/puppeteer/puppeteer-core.js");
  const browser = await puppeteer.launch({executablePath:process.env.POLYFLOW_TEST_CHROME,headless:true,pipe:true});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  await page.setViewport({width:860,height:760,hasTouch:true});
  await page.setRequestInterception(true);
  page.on("request",async req=>{
    const path = new URL(req.url()).pathname.slice(1);
    const module = path==="three.module.min.js" ? "vendor/"+path : /^campus\w+\.js$/.test(path) ? "src/campus/"+path : null;
    if (module) return req.respond({contentType:"text/javascript",body:await readFile(new URL("../web/"+module,import.meta.url))});
    if (path) return req.abort();
    return req.respond({contentType:"text/html",body:`<script type="importmap">{"imports":{"three":"/three.module.min.js"}}</script><style>
      #stage {position:absolute;left:21px;top:39px;width:640px;height:320px;transform-origin:top left}
      #stage.campus-landscape-rotated {transform:translateX(320px) rotate(90deg)}
      canvas {display:block;touch-action:none} </style><div id="stage"><canvas width="640" height="320"></canvas></div>`});
  });
  await page.goto("https://campus.test/");
  await page.evaluate(async()=>{
    const stage=document.querySelector("#stage"), canvas=stage.querySelector("canvas"), ctx=canvas.getContext("2d");
    ctx.fillStyle="red";ctx.fillRect(0,0,320,320);ctx.fillStyle="blue";ctx.fillRect(320,0,320,320);
    Object.defineProperties(navigator,{canShare:{value:()=>true},share:{value:async()=>{}}});
    localStorage.setItem("polyflow.campusDroneSound","off");
    const {CampusScene}=await import("/campusScene.js");
    const scene=window.testScene=Object.assign(Object.create(CampusScene.prototype),{
      size:{width:stage.clientWidth,height:stage.clientHeight},canvas,droneView:{yaw:0,pitch:0},lawnView:{},
      view:{},hooks:{},pointers:new Map(),hovered:null,requestRender(){},renderDronePhoto:null,
      setDroneInput(value){this.axes=value;},render(){this.droneMedia.frame(performance.now());}});
    scene.listen();
    const {createDroneControls}=await import("/campusDroneControls.js");
    window.testControls=createDroneControls(stage,{getScene:()=>scene,isLawn:()=>true,isEnglish:()=>true});
  });
  return page;
}

test("walk actions work with a held stick, CSS rotation and keyboard controls", {skip:!process.env.POLYFLOW_TEST_CHROME}, async t => {
  const page = await openControlStage(t);
  await page.evaluate(async()=>{
    const {Vector3} = await import("three");
    const {WALK_EYE,walkInput} = await import("/campusWalk.js");
    Object.assign(testScene,{
      droneView:null, index:new Map(), walkWorld:{ground:()=>0}, lastWalkStep:performance.now(),
      walkView:{eye:new Vector3(0,WALK_EYE,0),cameraY:WALK_EYE,yaw:0,input:walkInput()}
    });
    testControls.update();
  });
  const center = selector => page.$eval(selector,el=>{
    const r = el.getBoundingClientRect();
    return [r.x+r.width/2,r.y+r.height/2];
  });
  const press = async selector => {
    const finger = await page.touchscreen.touchStart(...await center(selector));
    await finger.end();
  };
  const land = () => page.evaluate(()=>{
    for (let i=0;i<9;i++) testScene.advanceWalkTo(testScene.lastWalkStep+100);
    return !testScene.walkView.jump;
  });
  for (const turned of [false,true]) {
    await page.evaluate(rotated=>{
      stage.classList.toggle("campus-landscape-rotated",rotated);
      stage.classList.toggle("campus-landscape-active",rotated);
      testControls.update();
    },turned);
    const stick = await page.touchscreen.touchStart(...await center('[data-stick="move"] [data-direction="0"]'));
    await press(".campus-walk-fast");
    await press(".campus-walk-jump");
    assert.deepEqual(await page.evaluate(()=>testScene.walkView.input),{forward:1,right:0,fast:true});
    assert.ok(await page.evaluate(()=>{
      const view = testScene.walkView, before = view.cameraY;
      testScene.advanceWalkTo(testScene.lastWalkStep+100);
      return view.jump && view.cameraY > before && view.cameraY === view.eye.y;
    }));
    await stick.end();
    assert.ok(await land(), "releasing the stick in the air still finishes the jump");
    await press(".campus-walk-fast");
    assert.deepEqual(await page.evaluate(()=>testScene.walkView.input),{forward:0,right:0,fast:false});
  }
  await page.keyboard.down("Shift");
  await page.keyboard.down("Space");
  assert.ok(await page.evaluate(()=>testScene.walkView.input.fast && !!testScene.walkView.jump));
  await page.keyboard.up("Shift");
  assert.ok(await land());
  await page.keyboard.down("Space");
  assert.ok(await page.evaluate(()=>!testScene.walkView.input.fast && !testScene.walkView.jump), "no auto-jump on key repeat");
  await page.keyboard.up("Space");
  await page.evaluate(()=>{ testScene.petFocus = {}; testControls.update(); });
  await page.keyboard.press("Space");
  assert.ok(await page.evaluate(()=>!testScene.walkView.jump && document.querySelector(".campus-walk-actions").hidden));
});

test("touch sticks, swipe look and the camera crop follow the upright stage in CSS landscape", {skip:!process.env.POLYFLOW_TEST_CHROME}, async t => {
  const page = await openControlStage(t);
  const cdp = await page.createCDPSession();
  for (const rotated of [false,true]) {
    const points=await page.evaluate(turned=>{
      const stage=document.querySelector("#stage");
      stage.classList.toggle("campus-landscape-rotated",turned);
      stage.classList.toggle("campus-landscape-active",turned);
      window.testControls.update();
      return [...stage.querySelectorAll(".campus-drone-stick")].map((el,i)=>{
        const r=el.getBoundingClientRect();
        return {id:i+1,x:r.left+r.width/2,y:r.top+r.height/2};
      });
    },rotated);
    const [move,lift]=points;
    // Hold forward with one finger, look up and right with the other, then lift only the look finger.
    const pad=await page.touchscreen.touchStart(move.x,move.y);
    await pad.move(move.x+(rotated?38:0),move.y-(rotated?0:38));
    const {x,y}=await page.$eval("canvas",el=>{
      const r=el.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    });
    const {yaw,pitch}=await page.evaluate(()=>testScene.droneView);
    const look=await page.touchscreen.touchStart(x,y);
    await look.move(x+(rotated?20:40),y+(rotated?40:-20));
    await look.end();
    const after=await page.evaluate(()=>({...testScene.droneView,forward:testScene.axes.forward,pointers:testScene.pointers.size}));
    assert.ok(after.yaw>yaw && after.pitch>pitch);
    assert.ok(after.forward>.97 && after.pointers===0);
    await pad.end();
    assert.equal(await page.evaluate(()=>testScene.axes.forward),0);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:points});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[
      {...move,x:move.x+(rotated?0:38),y:move.y+(rotated?38:0)},
      {...lift,x:lift.x+(rotated?38:0),y:lift.y-(rotated?0:38)}]});
    await page.waitForFunction(()=>testScene.axes.right>.97 && testScene.axes.lift>.97);
    assert.deepEqual(await page.evaluate(()=>[testScene.axes.forward,testScene.axes.turn]),[0,0]);
    // Both physical contacts stay down. A CSS turn can preserve the logical dimensions,
    // while a native or split-screen resize can change dimensions without a CSS turn.
    await page.evaluate(turned=>{
      if (turned) stage.style.width="655px";
      else stage.classList.add("campus-landscape-rotated");
      testControls.update();
    },rotated);
    assert.deepEqual(await page.evaluate(()=>testScene.axes),{forward:0,right:0,lift:0,turn:0});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...move,x:move.x+12},{...lift,y:lift.y-9}]});
    assert.deepEqual(await page.evaluate(()=>testScene.axes),{forward:0,right:0,lift:0,turn:0});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    assert.deepEqual(await page.evaluate(()=>testScene.axes),{forward:0,right:0,lift:0,turn:0});
    await page.evaluate(()=>{stage.style.width="";testControls.update();});
  }
  const dimensions=await page.evaluate(async()=>{
    const photo=await testScene.droneMedia.photo("original");
    const bitmap=await createImageBitmap(photo.blob);
    const c=document.createElement("canvas");c.width=bitmap.width;c.height=bitmap.height;
    const ctx=c.getContext("2d");ctx.drawImage(bitmap,0,0);
    const left=ctx.getImageData(10,10,1,1).data,right=ctx.getImageData(c.width-10,10,1,1).data;
    return [photo.width,photo.height,left[0]>240 && left[2]<10,right[2]>240 && right[0]<10];
  });
  assert.deepEqual(dimensions,[640,320,true,true]);
  await page.select(".campus-drone-ratio","9:16");
  assert.deepEqual(await page.$eval(".campus-drone-frame",el=>[el.offsetLeft,el.offsetWidth,el.offsetHeight]),[230,180,320]);
  await page.click(".campus-drone-photo");
  await page.waitForSelector("#stage > .campus-drone-output:not([hidden])");
  await page.evaluate(()=>{stage.classList.remove("campus-landscape-active","campus-landscape-rotated");testControls.update();});
  assert.ok(await page.$("body > .campus-drone-output:not([hidden])"));
});
