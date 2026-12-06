import assert from "node:assert/strict";
import {mock} from "node:test";
import {once} from "node:events";
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {shell,type BrowserWindow} from "electron";
import {z} from "zod";

const scenes=[
  {key:"domains",detail:/(?=[\s\S]*financial services)(?=[\s\S]*manufacturing)(?=[\s\S]*automotive)/i},
  {key:"objective",detail:/18–22 mm.*24 mm/i},
  {key:"compare",detail:/same inspection record.*HOLD.*RELEASE/i},
  {key:"agents",detail:/Pi and Hermes.*same commissioning packet.*two releases.*compatible agent endpoint.*tool calls its host reported/i},
  {key:"graders",detail:/verified answer.*HOLD.*RELEASE/i},
  {key:"trace",detail:/tool lookup.*Opik.*Expert Log/i},
  {key:"hosting",detail:/local model.*private deployment.*API/i},
  {key:"hil",detail:/Hardware in the Loop.*target speed in DASH.*physical controller.*simulated motor.*within tolerance/i},
  {key:"resources",detail:/operator guide/i},
];
const tour="#overview-tour", opener="#tour-open", action=(name:string)=>tour+" [data-tour-action="+name+"]";
const destinations={repository:"https://github.com/niksacdev/dash",guide:"https://niksacdev.github.io/dash/first-run.html"};

/** Use native modal state, pointer hit testing, trusted keyboard input, and production main-process link handlers. */
export async function checkOverviewTour(win:BrowserWindow,js:(source:string)=>Promise<unknown>,wait:(source:string)=>Promise<void>) {
  const client=win.webContents.debugger,q=JSON.stringify;
  client.attach();
  const opened=mock.method(shell,"openExternal",async(_url:string)=>{});
  const key=async(name:string,code:number)=>{
    for(const type of ["keyDown","keyUp"])await client.sendCommand("Input.dispatchKeyEvent",{type,key:name,code:name,windowsVirtualKeyCode:code});
  };
  const pointer=async(x:number,y:number)=>{
    for(const type of ["mousePressed","mouseReleased"])await client.sendCommand("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount:1});
  };
  const click=async(selector:string)=>{
    const point=z.object({x:z.number(),y:z.number(),hit:z.boolean()}).parse(await js(`(() => {
      const el=document.querySelector(${q(selector)}); el.scrollIntoView({block:'nearest'});
      const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      return {x,y,hit:el.contains(document.elementFromPoint(x,y))};
    })()`));
    assert.ok(point.hit,"The visible pointer target is "+selector);
    await pointer(point.x,point.y);
  };
  const scene=async(n:number)=>{
    await wait(`document.querySelector('#overview-tour:modal')?.dataset.scene===${q(String(n))}`);
    assert.equal(await js("document.querySelector('#overview-tour').dataset.visual"),scenes[n].key);
    assert.ok(await js("document.querySelector('#tour-title')?.textContent.trim().length>0"));
    assert.match(z.string().parse(await js("document.querySelector('#tour-detail').textContent")),scenes[n].detail);
    const planned=scenes[n].key==="hil";
    assert.equal(await js("document.querySelector('#tour-status').hidden"),!planned);
    if(planned){
      assert.equal(await js("document.querySelector('#tour-title').textContent"),"HIL");
      assert.equal(await js("document.querySelector('#tour-title + #tour-status').innerText"),"Planned Feature");
      assert.match(z.string().parse(await js("document.querySelector('#tour-announcement').textContent")),/HIL.*Planned Feature/);
    }
  };
  const closed="!document.querySelector('#overview-tour:modal')";
  try{
    await client.sendCommand("Emulation.setFocusEmulationEnabled",{enabled:true});
    await scene(0);
    assert.equal(await js("localStorage.getItem('dash.overviewTour.seen')"),"1","Showing the first scene consumes first use");
    assert.equal(await js("document.querySelector('#overview-tour').getAttribute('aria-labelledby')"),"tour-title");
    assert.ok(await js("document.querySelector('#overview-tour').contains(document.activeElement)"));
    await js("document.querySelector('#new-run-trigger').focus()");
    assert.notEqual(await js("document.activeElement.id"),"new-run-trigger","Background stays inert during the modal tour");
    await key("Tab",9);assert.ok(await js("document.querySelector('#overview-tour').contains(document.activeElement)"));
    const firstReload=once(win.webContents,"did-finish-load");win.webContents.reload();await firstReload;
    await wait("document.querySelector('#tour-open:not([hidden])') && "+closed);
    await click(opener);await scene(0);await key("ArrowRight",39);await scene(1);
    await key("ArrowLeft",37);await scene(0);
    await click(action("next"));await scene(1);await click(action("back"));await scene(0);
    await key("Escape",27);await wait(closed+" && document.activeElement.id==='tour-open'");
    await click(opener);await scene(0);
    const backdrop=z.object({x:z.number().positive(),y:z.number().positive(),outside:z.boolean()}).parse(await js(`(() => {
      const box=document.querySelector('#overview-tour:modal').getBoundingClientRect();
      const x=box.left/2,y=box.top+box.height/2;
      return {x,y,outside:x<box.left && y<innerHeight};
    })()`));
    assert.ok(backdrop.outside,"The pointer will land on the backdrop outside the native dialog");
    await pointer(backdrop.x,backdrop.y);
    await wait(closed+" && document.activeElement.id==='tour-open'");
    assert.equal(await js("localStorage.getItem('dash.overviewTour.seen')"),"1");
    await click(opener);await scene(0);await click(action("next"));await scene(1);
    await js("location.hash='developer'");
    await wait("document.querySelector('h1')?.textContent==='Developer' && !document.querySelector('#overview-tour:modal,#tour-open:not([hidden])')");
    await js("history.back()");await wait("document.querySelector('#tour-open:not([hidden])') && "+closed);
    const reload=once(win.webContents,"did-finish-load");win.webContents.reload();await reload;
    await wait("document.querySelector('#tour-open:not([hidden])') && "+closed);
    assert.equal(await js("localStorage.getItem('dash.overviewTour.seen')"),"1");
    await client.sendCommand("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    const titles=new Set<string>();
    for(const [width,theme] of [[360,"light"],[1280,"dark"]] as const){
      await client.sendCommand("Emulation.setDeviceMetricsOverride",{width,height:770,deviceScaleFactor:1,mobile:false});
      await js("document.querySelector('#appearance input[value="+theme+"]').closest('label').click()");
      await click(opener);
      for(let i=0;i<scenes.length;i++){
        await scene(i);
        titles.add(z.string().parse(await js("document.querySelector('#tour-title').textContent.trim()")));
        const layout=await js(`(() => {
          const dialog=document.querySelector('#overview-tour'),art=dialog.querySelector('.tour-art');
          const rect=dialog.getBoundingClientRect(),artRect=art.getBoundingClientRect();
          return {fits:rect.left>=-1 && rect.right<=innerWidth+1 && rect.top>=-1 && rect.bottom<=innerHeight+1 && dialog.scrollWidth<=dialog.clientWidth+1,
            art:artRect.width>0 && artRect.height>0,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,
            moving:art.getAnimations({subtree:true}).filter(a=>a.playState==='running').length};
        })()`);
        assert.deepEqual(layout,{fits:true,art:true,reduce:true,moving:0},scenes[i].key+" at "+width+"px");
        if(process.env.DASH_ART_PREVIEW_DIR){
          const frame=z.object({data:z.string()}).parse(await client.sendCommand("Page.captureScreenshot",{format:"png"}));
          writeFileSync(join(process.env.DASH_ART_PREVIEW_DIR,scenes[i].key+"-"+width+"-"+theme+".png"),Buffer.from(frame.data,"base64"));
        }
        if(i===scenes.length-1){
          assert.match(z.string().parse(await js("document.querySelector('#overview-tour').innerText")),/Nik Sachdeva/);
          assert.match(z.string().parse(await js("document.querySelector('#overview-tour').innerText")),/Apache.{0,26}2\.0/i);
          assert.match(z.string().parse(await js("document.querySelector('[data-tour-action=next]').textContent")),/Done/i);
          for(const [name,url] of Object.entries(destinations)){
            assert.equal(await js("document.querySelector('[data-tour-link="+name+"]').href"),url);
          }
          for(let tries=0;tries<10 && !await js("document.activeElement.matches('[data-tour-link=guide]')");tries++)await key("Tab",9);
          assert.ok(await js("document.activeElement.matches('[data-tour-link=guide]')"),"The guide link is keyboard reachable");
          await key("ArrowLeft",37);await scene(scenes.length-2);
          assert.ok(await js("document.activeElement.matches('[data-tour-action=next]')"),"Moving away from a link preserves focus in the tour");
          await key("ArrowRight",39);await scene(scenes.length-1);
          if(theme==="light"){
            const url=win.webContents.getURL();
            for(const name of ["repository","guide"] as const){
              await click("[data-tour-link="+name+"]");
              for(let n=0;n<50 && !opened.mock.calls.some(c=>c.arguments[0]===destinations[name]);n++)await new Promise(r=>setTimeout(r,20));
              assert.equal(win.webContents.getURL(),url);
            }
            assert.deepEqual(opened.mock.calls.map(c=>c.arguments[0]),[destinations.repository,destinations.guide]);
          }
        }
        await click(action("next"));
      }
      await wait(closed+" && document.activeElement.id==='tour-open'");
    }
    assert.equal(titles.size,scenes.length,"Each manual scene has its own accessible heading");
    await click(opener);await scene(0);await click(action("close"));await wait(closed);
    assert.match(z.string().parse(await js("document.querySelector('.overview-description').innerText")),/models and deployed agents/i);
    for(const [route,name] of [["compare","Quick compare"],["eval-agent","Agent EvalBench"]]){
      const tile='.tiles a[href="#'+route+'"]';
      if(route==="eval-agent")assert.match(z.string().parse(await js("document.querySelector("+q(tile)+").innerText")),/Pi, Hermes.*compatible agent endpoints/);
      await click(tile);
      await wait("location.hash==="+q("#"+route)+" && document.querySelector('#screen h1')?.textContent==="+q(name));
      await js("history.back()");
      await wait("document.querySelector('.overview-work h1')?.textContent==='Overview' && "+closed);
    }
  }finally{
    opened.mock.restore();
    await client.sendCommand("Emulation.setEmulatedMedia",{features:[]});
    await client.sendCommand("Emulation.clearDeviceMetricsOverride");
    client.detach();
    await js("document.querySelector('#appearance input[value=light]').closest('label').click()");
  }
}
