'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {test}=require('node:test');
const root=path.resolve(__dirname,'..');

function loadSeasons(search='',stored=null){
  const appended=[],storage=new Map(stored?[['pk-season',stored]]:[]);let replaced=null;
  const context={
    location:{search,href:'https://example.test/index.html'+search,replace:u=>{replaced=u;}},
    URL,URLSearchParams,
    localStorage:{getItem:k=>storage.has(k)?storage.get(k):null,setItem:(k,v)=>storage.set(k,String(v))},
    document:{title:'',createElement:()=>({}),body:{appendChild:s=>appended.push(s.src)}},
  };
  context.window=context;
  vm.runInNewContext(fs.readFileSync(path.join(root,'seasons.js'),'utf8'),context);
  return {seasons:context.PK_SEASONS,active:context.PK_ACTIVE_SEASON,appended,storage,title:context.document.title,switchTo:id=>{context.PK_SWITCH_SEASON(id);return replaced;}};
}
function loadData(season){
  const context={window:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,season.dataScript),'utf8'),context);
  return context.window[season.dataGlobal];
}
function pngSize(file){
  const b=fs.readFileSync(path.join(root,file));
  assert.equal(b.toString('latin1',12,16),'IHDR');
  return [b.readUInt32BE(16),b.readUInt32BE(20)];
}
function bitsFromRuns(runs,bytes){const out=new Uint8Array(bytes);for(let k=0;k<runs.length;k+=2)for(let i=runs[k];i<runs[k]+runs[k+1];i++)out[i>>3]|=1<<(i&7);return out;}
const on=(bits,i)=>((bits[i>>3]>>(i&7))&1)===1;

test('season loader: query, stored choice and fallback',()=>{
  let s=loadSeasons('?season=pk3');
  assert.equal(s.active.id,'pk3');assert.equal(s.title,'真戦 PK3マップ');
  assert.deepEqual(s.appended,['pk3_embedded_data.js?v=v13','app.js?v=v13']);
  assert.equal(s.storage.get('pk-season'),'pk3');
  assert.equal(loadSeasons('','pk3').active.id,'pk3');
  assert.equal(loadSeasons('?season=nope','pk3').active.id,'pk3');
  assert.equal(loadSeasons('?season=nope').active.id,'pk2');
  assert.equal(loadSeasons('').active.id,'pk2');
  s=loadSeasons('?season=pk2');
  assert.match(s.switchTo('pk3'),/[?&]season=pk3$/);
  assert.equal(s.storage.get('pk-season'),'pk3');
});

for(const id of ['pk2','pk3']){
  test(`${id}: display transform, image size and facility placement agree`,()=>{
    const season=loadSeasons('?season='+id).active,data=loadData(season),t=season.transform;
    assert.deepEqual(pngSize(season.mapImage),[season.displayWidth,season.displayHeight]);
    if(season.zoneImage)assert.deepEqual(pngSize(season.zoneImage),[season.displayWidth,season.displayHeight]);
    for(const [a,b,c,d] of [[t.m00*t.im00+t.m01*t.im10,1,t.m00*t.im01+t.m01*t.im11,0],[t.m10*t.im00+t.m11*t.im10,0,t.m10*t.im01+t.m11*t.im11,1]]){assert.ok(Math.abs(a-b)<1e-9);assert.ok(Math.abs(c-d)<1e-9);}
    for(const p of [...data.cities,...data.gates]){
      const x=t.m00*p.center_x+t.m01*p.center_y+t.tx,y=t.m10*p.center_x+t.m11*p.center_y+t.ty;
      assert.ok(x>0&&x<season.displayWidth&&y>0&&y<season.displayHeight,`${p.name} is outside the image`);
    }
    if(id==='pk2')assert.deepEqual([...season.resourceZoneGateIds].sort((a,b)=>a-b),[126,127,128,129,131,132,133,136,137,138,139,142,143]);
    else assert.equal(season.resourceZoneGateIds.length,0);
  });

  test(`${id}: facilities sit on movement land and are excluded from capture`,()=>{
    const season=loadSeasons('?season='+id).active,data=loadData(season),W=season.width,N=W*season.height,bytes=Math.ceil(N/8);
    const land=new Uint8Array(Buffer.from(data.passableLandB64,'base64'));
    assert.equal(land.length,bytes);
    const excluded=bitsFromRuns(data.occupationExcludedRuns,bytes);
    const ids=new Set();
    for(const p of [...data.cities,...data.gates]){
      assert.ok(!ids.has(p.id));ids.add(p.id);
      assert.ok(String(p.name).length>0);
      for(let y=p.ymin;y<=p.ymax;y++)for(let x=p.xmin;x<=p.xmax;x++){const i=y*W+x;assert.ok(on(land,i));assert.ok(on(excluded,i));}
    }
    for(const runs of [data.stationRoadRuns,data.seaRouteRuns,data.occupationExcludedRuns]){
      assert.equal(runs.length%2,0);
      for(let k=0;k<runs.length;k+=2)assert.ok(runs[k]>=0&&runs[k+1]>0&&runs[k]+runs[k+1]<=N);
    }
  });
}

test('pk2: 堂崎城 follows its own region (肥後・日向)',()=>{
  const data=loadData(loadSeasons('?season=pk2').active);
  const city=data.cities.find(c=>c.id===99),region=data.regions.find(r=>r.region_id===56);
  assert.equal(city.name,'堂崎城');
  assert.equal(city.province_ids,String(region.province_id));
  assert.equal(city.province_names,'肥後・日向');
});

test('pk3: facility split, names and gates without their own Japanese entry are as extracted',()=>{
  const data=loadData(loadSeasons('?season=pk3').active);
  assert.equal(data.cities.length,166);assert.equal(data.gates.length,40);
  assert.equal(data.seaRouteRuns.length,0);
  assert.ok(data.stationRoadRuns.length>0);
  assert.ok(data.cities.every(c=>c.kind==='1'&&c.gate_type===0));
  assert.ok(data.gates.every(g=>g.kind==='2'&&g.gate_type>0));
  // No own dictionary entry: only the suffix 关所 becomes 関所 (the dictionary's own term); the rest is kept.
  const suffixOnly=data.gates.filter(g=>g.name_source==='dictionary_suffix');
  assert.deepEqual([...suffixOnly.map(g=>g.id)],[208,209,210,211,212,213]);
  for(const g of suffixOnly)assert.equal(g.name,g.internal_name.replace(/关所$/,'関所'));
  assert.deepEqual([...suffixOnly.map(g=>g.name)],['深谷関所','屋头関所','新川関所','大平山関所','奥工石山関所','朝谷川関所']);
  const places=[...data.cities,...data.gates];
  assert.ok(places.every(p=>!p.name.includes('关')));
  // The one character still outside Shift_JIS is 头 in 屋头関所 (left for confirmation).
  const nonJis=places.filter(p=>/[头关]/.test(p.name)).map(p=>p.name);
  assert.deepEqual([...nonJis],['屋头関所']);
  assert.equal(JSON.stringify(data.sources.short_res_cells),'[[567,3249]]');
});

test('pk3: the route worker finds a long shortest route and a facility-to-facility capture chain',()=>{
  const source=fs.readFileSync(path.join(root,'app.js'),'utf8').match(/const ROUTE_WORKER_SOURCE = String\.raw`([\s\S]*?)`;/)[1];
  let output=null;
  const context=vm.createContext({self:{postMessage:m=>{output=m;}},Uint8Array,Uint16Array,Uint32Array,Set,Math,Number,Array,Error});
  vm.runInContext(source,context);
  const season=loadSeasons('?season=pk3').active,data=loadData(season),W=season.width,H=season.height;
  const land=new Uint8Array(Buffer.from(data.passableLandB64,'base64'));
  const capture=land.slice();
  for(let k=0;k<data.occupationExcludedRuns.length;k+=2)for(let i=data.occupationExcludedRuns[k];i<data.occupationExcludedRuns[k]+data.occupationExcludedRuns[k+1];i++)capture[i>>3]&=~(1<<(i&7));
  context.self.onmessage({data:{type:'init',width:W,height:H,buffer:land.slice().buffer,occupationBuffer:capture.buffer,stationRuns:new Uint32Array(data.stationRoadRuns).buffer,seaRuns:new Uint32Array(0).buffer}});
  assert.equal(output.type,'ready');
  const facilities=[...data.cities,...data.gates];
  const a=data.cities.find(c=>c.name==='勝瑞城'),b=data.cities.find(c=>c.name==='常盤城');
  context.self.onmessage({data:{type:'route',requestId:3,points:[[a.center_x,a.center_y],[b.center_x,b.center_y]],facilities,gates:data.gates,routeCount:1}});
  assert.equal(output.status,'ok');
  const dist=new Int32Array(W*H).fill(-1),queue=new Uint32Array(W*H),s=a.center_y*W+a.center_x,g=b.center_y*W+b.center_x;
  let head=0,tail=0;dist[s]=0;queue[tail++]=s;
  while(head<tail&&dist[g]<0){const i=queue[head++],x=i%W,y=(i-x)/W;for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||nx>=W||ny<0||ny>=H)continue;const j=ny*W+nx;if(dist[j]<0&&on(land,j)){dist[j]=dist[i]+1;queue[tail++]=j;}}}
  assert.equal(output.routes[0].totalSteps,dist[g]);
  assert.ok(output.routes[0].stationCells>0);
  // Gates are facilities: capture chains stop at them, so a long cross-province chain needs the gates as via points.
  assert.equal(output.occupation.status,'no_path');
  // Capture count between the closest pair of cities equals an independent multi-source BFS
  // (origin rectangle owned, any tile adjacent to the destination rectangle ends the chain).
  let pair=null,best=Infinity;
  for(const c of data.cities)for(const d of data.cities){const k=Math.max(Math.abs(c.center_x-d.center_x),Math.abs(c.center_y-d.center_y));if(c.id<d.id&&k<best){best=k;pair=[c,d];}}
  context.self.onmessage({data:{type:'route',requestId:4,points:pair.map(c=>[c.center_x,c.center_y]),facilities,gates:data.gates,routeCount:1}});
  assert.equal(output.status,'ok');
  const [o,t]=pair,seen=new Int32Array(W*H).fill(-1);head=0;tail=0;
  for(let y=o.ymin;y<=o.ymax;y++)for(let x=o.xmin;x<=o.xmax;x++){seen[y*W+x]=0;queue[tail++]=y*W+x;}
  let expected=null;
  while(head<tail&&expected===null){const i=queue[head++],x=i%W,y=(i-x)/W;
    if(x>=t.xmin-1&&x<=t.xmax+1&&y>=t.ymin-1&&y<=t.ymax+1){expected=seen[i];break;}
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||nx>=W||ny<0||ny>=H)continue;const j=ny*W+nx;if(seen[j]<0&&on(capture,j)){seen[j]=seen[i]+1;queue[tail++]=j;}}}
  assert.ok(expected!==null&&expected>0);
  assert.equal(output.occupation.status,'ok');
  assert.equal(output.occupation.totalCaptures,expected);
});
