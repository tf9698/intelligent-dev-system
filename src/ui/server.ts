/**
 * M2 最简 Web UI：本地 HTTP 服务，读 SQLite store，渲染任务依赖图 + 状态/分支/PR/成本。
 * 零第三方框架（node:http + node:sqlite），自包含 HTML（不依赖外网 CDN）。
 * 跑法：npm run ui   然后开 http://localhost:5178
 */
import { createServer } from "http";
import { config } from "../config";
import { createStore, Store } from "../store";
import { topoWaves } from "../orchestrator/scheduler";
import { runOrchestration } from "../orchestrator/run";
import { runPending, rerunTask, ExecCtx } from "../orchestrator/engine";
import { syncFromPRs } from "../orchestrator/poller";
import { verifySignature, parsePrEvent, applyPrEvent } from "../repo/webhook";
import { createAgentRunner } from "../worker/agentRunner";
import { createRepoProvider } from "../repo";
import { createGitClient } from "../repo/git";
import { TaskRecord } from "../types";

const PORT = parseInt(process.env.PORT || "5178", 10);

interface NodeView {
  id: string;
  runId?: string;
  title: string;
  state: string;
  dependsOn: string[];
  scope: string[];
  branch?: string;
  commitSha?: string;
  prNumber?: number;
  prUrl?: string;
  costUsd?: number;
  inputTokens?: number;
  turns?: number;
  wave: number;
  row: number;
  history: string[];
}

async function buildState(): Promise<{ ok: boolean; nodes: NodeView[]; edges: { from: string; to: string }[]; counts: Record<string, number>; error?: string }> {
  let store;
  try {
    store = await createStore();
  } catch (e: any) {
    return { ok: false, nodes: [], edges: [], counts: {}, error: String(e?.message || e) };
  }
  const records: TaskRecord[] = await store.all();
  await store.close();
  const tasks = records.map((r) => r.task);
  const { waves } = topoWaves(tasks);
  const waveOf = new Map<string, number>();
  waves.forEach((w, i) => w.forEach((t) => waveOf.set(t.id, i)));

  const nodes: NodeView[] = records.map((r) => ({
    id: r.task.id,
    runId: r.runId,
    title: r.task.title,
    state: r.state,
    dependsOn: r.task.dependsOn,
    scope: r.task.scope || [],
    branch: r.result?.branch,
    commitSha: r.result?.commitSha,
    prNumber: r.prNumber,
    prUrl: r.prUrl,
    costUsd: r.result?.costUsd,
    inputTokens: r.result?.inputTokens,
    turns: r.result?.turns,
    wave: waveOf.get(r.task.id) ?? 0,
    row: 0,
    history: r.history.map((h) => h.state),
  }));
  // 行号：每波内按出现顺序
  const perWaveCount = new Map<number, number>();
  for (const n of nodes) {
    const c = perWaveCount.get(n.wave) ?? 0;
    n.row = c;
    perWaveCount.set(n.wave, c + 1);
  }
  const edges: { from: string; to: string }[] = [];
  for (const n of nodes) for (const d of n.dependsOn) edges.push({ from: d, to: n.id });
  const counts: Record<string, number> = {};
  for (const n of nodes) counts[n.state] = (counts[n.state] || 0) + 1;
  return { ok: true, nodes, edges, counts };
}

const HTML = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>智能开发系统 · 编排看板</title>
<style>
:root{--bg:#0f1115;--card:#171a21;--line:#2a2f3a;--txt:#e6e8ec;--muted:#9aa3b2;
--PLANNED:#6b7280;--IN_PROGRESS:#3b82f6;--REVIEW_PENDING:#f59e0b;--MERGED:#22c55e;--BLOCKED:#ef4444}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.5 -apple-system,Segoe UI,Roboto,"Microsoft YaHei",sans-serif}
header{padding:16px 20px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:12px;flex-wrap:wrap}
h1{font-size:16px;margin:0;font-weight:600}
.chips{display:flex;gap:8px;flex-wrap:wrap;margin-left:auto}
.chip{padding:4px 10px;border-radius:999px;border:1px solid var(--line);font-size:12px;color:var(--muted)}
.chip b{color:var(--txt)}
main{padding:20px}
.wrap{overflow:auto;border:1px solid var(--line);border-radius:12px;background:var(--card);padding:16px}
svg{display:block}
.node{cursor:default}
.node rect{stroke:#00000022;rx:10}
.node text{fill:#fff;font-size:12px;pointer-events:none}
.node .id{font-weight:700}
.edge{stroke:#3a4150;stroke-width:1.5;fill:none;marker-end:url(#arr)}
.legend{display:flex;gap:14px;margin:14px 0 0;flex-wrap:wrap;font-size:12px;color:var(--muted)}
.dot{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:middle}
table{width:100%;border-collapse:collapse;margin-top:18px;font-size:13px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--muted);font-weight:600}
.badge{padding:2px 8px;border-radius:6px;font-size:12px;color:#fff}
a{color:#7dd3fc}
.empty{color:var(--muted);padding:40px;text-align:center}
.toolbar{display:flex;gap:8px;align-items:center;margin-left:12px}
button{background:#232836;color:var(--txt);border:1px solid var(--line);border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer}
button:hover{background:#2c3342}
button:disabled{opacity:.5;cursor:default}
.bars{display:flex;flex-direction:column;gap:4px;margin:6px 0 12px}
.barrow{display:flex;align-items:center;gap:8px;font-size:12px}
.blab{width:90px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btrack{flex:1;background:#20263400;border:1px solid var(--line);border-radius:4px;height:14px;overflow:hidden}
.btrack i{display:block;height:100%;background:var(--accent)}
.bval{width:60px;text-align:right;color:var(--muted)}
.filterbar{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.fchip{padding:4px 10px;border-radius:999px;border:1px solid var(--line);font-size:12px;cursor:pointer;color:var(--muted);user-select:none}
.fchip.on{background:var(--accent);color:#fff;border-color:var(--accent)}
</style></head><body>
<header>
  <h1>智能开发系统 · 编排看板</h1>
  <span id="meta" style="color:var(--muted);font-size:12px"></span>
  <div class="toolbar">
    <button id="btnRun">▶ 跑新需求</button>
    <button id="btnResume">⏭ 续跑 resume</button>
    <button id="btnSync">🔄 同步 PR</button>
    <button id="btnPng">⬇ 导出图</button>
    <span id="act" style="font-size:12px;color:var(--muted)"></span>
  </div>
  <div class="chips" id="chips"></div>
</header>
<main>
  <div class="filterbar" id="filterbar"></div>
  <div class="wrap"><svg id="g"></svg></div>
  <div class="legend" id="legend"></div>
  <table id="tbl"><thead><tr><th>任务</th><th>标题</th><th>状态</th><th>分支</th><th>commit</th><th>PR</th><th>成本$</th><th>tokens</th><th>turns</th><th>操作</th></tr></thead><tbody></tbody></table>
  <h1 style="margin-top:26px;font-size:15px">历史 Run · 成本/Token 趋势</h1>
  <div class="bars" id="bars"></div>
  <table id="runs"><thead><tr><th>Run</th><th>需求</th><th>成本$</th><th>输入tok</th><th>输出tok</th><th>时间</th></tr></thead><tbody></tbody></table>
</main>
<script>
const COL={PLANNED:"#6b7280",IN_PROGRESS:"#3b82f6",REVIEW_PENDING:"#f59e0b",MERGED:"#22c55e",BLOCKED:"#ef4444",INTAKE:"#475569"};
const NW=190,NH=64,GX=90,GY=34,PAD=24;
let filter=null; // null=全部；否则为选中状态集合
function pos(n){return{x:PAD+n.wave*(NW+GX),y:PAD+n.row*(NH+GY)};}
async function tick(){
  let d;try{d=await (await fetch("/api/state")).json();}catch(e){document.getElementById("meta").textContent="读取失败:"+e;return;}
  if(!d.ok){document.getElementById("g").innerHTML="";document.querySelector("#tbl tbody").innerHTML="";document.getElementById("meta").textContent="store 错误:"+d.error;return;}
  if(!d.nodes.length){document.getElementById("g").innerHTML='<foreignObject width="100%" height="120"><div xmlns="http://www.w3.org/1999/xhtml" class="empty">库里暂无任务。先跑 <b>npm run dev "&lt;需求&gt;"</b>，再刷新本页。</div></foreignObject>';document.getElementById("meta").textContent="driver=sqlite · 0 任务";return;}
  // 过滤栏（状态 chip，点击切换；filter=null 表示全部）
  const states=["MERGED","REVIEW_PENDING","IN_PROGRESS","PLANNED","BLOCKED"].filter(s=>d.counts[s]);
  document.getElementById("filterbar").innerHTML='<span class="fchip'+(filter===null?' on':'')+'" data-s="__all">全部 '+d.nodes.length+'</span>'+states.map(s=>'<span class="fchip'+(filter&&filter.has(s)?' on':'')+'" data-s="'+s+'">'+s+' '+d.counts[s]+'</span>').join("");
  const visible = filter ? d.nodes.filter(n=>filter.has(n.state)) : d.nodes;
  const visIds = new Set(visible.map(n=>n.id));
  const maxX=visible.length?Math.max(...visible.map(n=>pos(n).x))+NW+PAD:NW+PAD;
  const maxY=visible.length?Math.max(...visible.map(n=>pos(n).y))+NH+PAD:NH+PAD;
  const byId={};d.nodes.forEach(n=>byId[n.id]=n);
  let svg='<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="#3a4150"/></marker></defs>';
  for(const e of d.edges){const a=byId[e.from],b=byId[e.to];if(!a||!b||!visIds.has(a.id)||!visIds.has(b.id))continue;const pa=pos(a),pb=pos(b);svg+='<path class="edge" d="M'+(pa.x+NW)+','+(pa.y+NH/2)+' C'+(pa.x+NW+GX/2)+','+(pa.y+NH/2)+' '+(pb.x-GX/2)+','+(pb.y+NH/2)+' '+pb.x+','+(pb.y+NH/2)+'"/>';}
  for(const n of visible){const p=pos(n);const short=(n.id.indexOf("/")>=0?n.id.split("/")[1]:n.id);svg+='<g class="node"><title>'+esc(n.id)+'</title><rect x="'+p.x+'" y="'+p.y+'" width="'+NW+'" height="'+NH+'" rx="10" fill="'+(COL[n.state]||COL.PLANNED)+'"/>'
    +'<text class="id" x="'+(p.x+12)+'" y="'+(p.y+22)+'">'+esc(short)+'</text>'
    +'<text x="'+(p.x+12)+'" y="'+(p.y+40)+'">'+esc(n.title.slice(0,16))+'</text>'
    +'<text x="'+(p.x+12)+'" y="'+(p.y+55)+'" opacity=".85">'+n.state+'</text></g>';}
  const g=document.getElementById("g");g.setAttribute("width",maxX);g.setAttribute("height",maxY);g.innerHTML=svg;
  // chips
  const order=["MERGED","REVIEW_PENDING","IN_PROGRESS","PLANNED","BLOCKED"];
  document.getElementById("chips").innerHTML=order.filter(s=>d.counts[s]).map(s=>'<span class="chip"><b>'+d.counts[s]+'</b> '+s+'</span>').join("");
  document.getElementById("meta").textContent="driver=sqlite · "+d.nodes.length+" 任务"+(filter?"（过滤 "+visible.length+"）":"")+" · "+new Date().toLocaleTimeString();
  document.getElementById("legend").innerHTML=Object.keys(COL).filter(k=>k!=="INTAKE").map(k=>'<span><i class="dot" style="background:'+COL[k]+'"></i>'+k+'</span>').join("");
  document.querySelector("#tbl tbody").innerHTML=visible.map(n=>'<tr><td><b>'+esc(n.id)+'</b></td><td>'+esc(n.title)+'</td><td><span class="badge" style="background:'+(COL[n.state]||COL.PLANNED)+'">'+n.state+'</span></td><td>'+esc(n.branch||"-")+'</td><td>'+esc((n.commitSha||"-").slice(0,7))+'</td><td>'+(n.prUrl?'<a href="'+n.prUrl+'" target="_blank">#'+n.prNumber+'</a>':(n.prNumber||"-"))+'</td><td>'+(n.costUsd!=null?n.costUsd.toFixed(3):"-")+'</td><td>'+(n.inputTokens||"-")+'</td><td>'+(n.turns||"-")+'</td><td><button class="rerun" data-id="'+esc(n.id)+'">重跑</button></td></tr>').join("");
  try{const rs=await (await fetch("/api/runs")).json();
    if(rs.ok&&rs.runs.length){
      document.querySelector("#runs tbody").innerHTML=rs.runs.map(r=>'<tr><td>'+esc(r.id)+'</td><td>'+esc(r.requirement)+'</td><td>'+(r.totalCostUsd!=null?r.totalCostUsd.toFixed(3):"-")+'</td><td>'+(r.totalInputTokens||0)+'</td><td>'+(r.totalOutputTokens||0)+'</td><td>'+esc((r.startedAt||"").replace("T"," ").slice(0,19))+'</td></tr>').join("");
      const max=Math.max(1,...rs.runs.map(r=>r.totalInputTokens||0));
      document.getElementById("bars").innerHTML=rs.runs.slice(0,12).reverse().map(r=>{const v=r.totalInputTokens||0;return '<div class="barrow"><span class="blab">'+esc(r.id.slice(0,10))+'</span><span class="btrack"><i style="width:'+Math.round(v/max*100)+'%"></i></span><span class="bval">'+v+'</span></div>';}).join("");
    } else {document.querySelector("#runs tbody").innerHTML='<tr><td colspan="6" style="color:var(--muted)">暂无 run 记录</td></tr>';document.getElementById("bars").innerHTML="";}
  }catch(e){}
}
function esc(s){return String(s||"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}
tick();setInterval(tick,3000);
async function act(path,body,btn,label){
  const el=document.getElementById(btn);const a=document.getElementById("act");
  el.disabled=true;a.textContent=label+"…";
  try{const r=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body||{})});
    const j=await r.json();
    a.textContent=j.ok?(label+"完成：合入"+(j.summary&&j.summary.merged!=null?j.summary.merged:"?")+" BLOCKED"+(j.summary&&j.summary.blocked!=null?j.summary.blocked:"?")):(label+"失败："+j.error);
  }catch(e){a.textContent=label+"请求失败:"+e;}
  el.disabled=false;tick();
}
document.getElementById("btnRun").onclick=()=>{const q=prompt("输入需求（会分解成多任务并按依赖编排执行）：","给系统加一个导出 CSV 报告的功能");if(q)act("/api/run",{requirement:q},"btnRun","跑需求");};
document.getElementById("btnResume").onclick=()=>act("/api/resume",{},"btnResume","续跑");
document.getElementById("btnSync").onclick=async()=>{const el=document.getElementById("btnSync");const a=document.getElementById("act");el.disabled=true;a.textContent="同步 PR…";try{const j=await (await fetch("/api/sync",{method:"POST"})).json();a.textContent=j.ok?("同步：检查"+j.result.checked+" → merged "+j.result.merged+" / closed→BLOCKED "+j.result.blocked+" / 仍open "+j.result.stillOpen+(j.result.dryRun?" [DRY-RUN 无PAT]":"")):("同步失败:"+j.error);}catch(e){a.textContent="同步请求失败:"+e;}el.disabled=false;tick();};
document.getElementById("filterbar").addEventListener("click",(ev)=>{const c=ev.target.closest(".fchip");if(!c)return;const s=c.dataset.s;if(s==="__all")filter=null;else{if(!filter)filter=new Set();filter.has(s)?filter.delete(s):filter.add(s);if(!filter.size)filter=null;}tick();});
document.getElementById("btnPng").onclick=()=>{const svg=document.getElementById("g");const w=+svg.getAttribute("width")||800,h=+svg.getAttribute("height")||400;const clone=svg.cloneNode(true);clone.setAttribute("xmlns","http://www.w3.org/2000/svg");const xml=new XMLSerializer().serializeToString(clone);const img=new Image();img.onload=()=>{const cv=document.createElement("canvas");cv.width=w*2;cv.height=h*2;const ctx=cv.getContext("2d");ctx.fillStyle="#0f1115";ctx.fillRect(0,0,cv.width,cv.height);ctx.drawImage(img,0,0,cv.width,cv.height);const a=document.createElement("a");a.download="ids-graph.png";a.href=cv.toDataURL("image/png");a.click();};img.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(xml);};
document.getElementById("tbl").addEventListener("click",async(ev)=>{
  const b=ev.target.closest(".rerun");if(!b)return;
  const id=b.dataset.id;const a=document.getElementById("act");b.disabled=true;a.textContent="重跑 "+id+"…";
  try{const j=await (await fetch("/api/rerun",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({taskId:id})})).json();
    a.textContent=j.ok?("重跑 "+id+" → "+j.state):("重跑失败:"+j.error);}catch(e){a.textContent="重跑请求失败:"+e;}
  tick();
});
</script></body></html>`;

function buildCtx(store: Store): ExecCtx {
  return {
    runner: createAgentRunner(),
    provider: createRepoProvider(),
    git: createGitClient(),
    store,
    autoApprove: config.autoApprove,
  };
}

function readBody(req: any): Promise<any> {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c: any) => (b += c));
    req.on("end", () => {
      try {
        resolve(b ? JSON.parse(b) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function readRaw(req: any): Promise<string> {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c: any) => (b += c));
    req.on("end", () => resolve(b));
  });
}

const server = createServer(async (req, res) => {
  const url = req.url || "/";
  const method = req.method || "GET";

  if (method === "POST" && url === "/api/run") {
    const body = await readBody(req);
    const requirement = String(body.requirement || "").trim();
    if (!requirement) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "requirement 不能为空" }));
    }
    try {
      const store = await createStore();
      const { runId, records, summary } = await runOrchestration(requirement, buildCtx(store));
      await store.saveRun({
        id: runId,
        requirement,
        waves: topoWaves(records.map((r) => r.task)).waves.map((w) => w.map((t) => t.id)),
        totalCostUsd: records.reduce((s, r) => s + (r.result?.costUsd || 0), 0),
        totalInputTokens: records.reduce((s, r) => s + (r.result?.inputTokens || 0), 0),
        totalOutputTokens: records.reduce((s, r) => s + (r.result?.outputTokens || 0), 0),
        startedAt: new Date().toISOString(),
      });
      await store.close();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, runId, summary }));
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  if (url === "/api/runs") {
    try {
      const store = await createStore();
      const runs = await store.listRuns();
      await store.close();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ ok: true, runs }));
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  if (method === "POST" && url === "/api/resume") {
    try {
      const store = await createStore();
      const summary = await runPending(store, buildCtx(store));
      await store.close();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, summary }));
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  if (method === "POST" && url === "/api/rerun") {
    const body = await readBody(req);
    const id = String(body.taskId || "").trim();
    if (!id) {
      res.writeHead(400, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "taskId 不能为空" }));
    }
    try {
      const store = await createStore();
      const r = await rerunTask(store, buildCtx(store), id);
      await store.close();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: !!r, state: r?.state || null }));
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  if (method === "POST" && url === "/api/sync") {
    try {
      const store = await createStore();
      const provider = createRepoProvider();
      const result = await syncFromPRs(store, provider);
      await store.close();
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, result }));
    } catch (e: any) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }
  }

  if (method === "POST" && url === "/webhook") {
    const secret = process.env.WEBHOOK_SECRET || "";
    if (!secret) {
      res.writeHead(501, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "未配置 WEBHOOK_SECRET，拒绝接收" }));
    }
    const raw = await readRaw(req);
    const sig = req.headers["x-hub-signature-256"] as string | undefined;
    if (!verifySignature(raw, sig, secret)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "签名校验失败" }));
    }
    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = {};
    }
    const ev = parsePrEvent(payload);
    if (!ev) {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: true, ignored: true }));
    }
    const store = await createStore();
    const r = await applyPrEvent(store, ev);
    await store.close();
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, ...r }));
  }

  if (url === "/api/state") {
    const data = await buildState();
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
    return;
  }
  if (url === "/" || url.startsWith("/index")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(HTML);
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

server.listen(PORT, () => {
  console.log(`智能开发系统 看板: http://localhost:${PORT}  (store=${config.store.driver}:${config.store.path})`);
});
