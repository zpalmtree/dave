import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {AttachmentBuilder} from 'discord.js';
import {renderPost} from './render.mjs';
import {description, PreviewError, publicPost, publicStatus} from './post.mjs';
import {hybridCard} from './hybrid.mjs';
import {samples} from './samples.mjs';
import {playerOptions} from './players.mjs';

const file = path => readFileSync(new URL(path,import.meta.url));
const rev = execFileSync('git',['rev-parse','--short','HEAD'],{cwd:new URL('.',import.meta.url),encoding:'utf8'}).trim();
const hash = createHash('sha256');
for (const path of ['../../dist/TweetCaption.js','../../dist/TweetTimeline.js','../../dist/TweetTranslation.js','../../dist/TweetReader.js','hybrid.mjs','players.mjs','render.mjs','post.mjs','samples.mjs','serve.mjs','index.html']) hash.update(file(path));
const build = rev+' · '+hash.digest('hex').slice(0,8);
const themes = {discord:'Discord',dark:'Black',light:'Light'};

function render(post, theme, key) {
  const png = renderPost(post, theme);
  if (!png) throw new PreviewError('This post is too tall for one image. The regular Discord preview keeps its full media.');
  const alt = description(post);
  const name = key+'-'+theme+'.png';
  const attachment = new AttachmentBuilder(png.buffer,{name,description:alt.slice(0,1024)});
  return {name,alt,width:png.width,height:png.height,buffer:attachment.attachment};
}

// Build demo attachments once. Live lookups are opt-in and never written to disk.
const assets = new Map();
for (const name of ['flower.mp4','rabbit.mp4']) {
  const video = '../../artifacts/tweet-options/'+name;
  if (existsSync(new URL(video, import.meta.url))) assets.set('/'+name,file(video));
}
assets.set('/marmot.gif',file('../../images/hog.gif'));
const sets = await samples(assets);
const players = await playerOptions(assets,sets.media.find(s=>s.key==='quoted-clip'));
for (const sample of Object.values(sets).flat()) {
  sample.versions = {};
  sample.hybrid = {};
  for (const theme of Object.keys(themes)) {
    if (sample.timelineOnly && theme!=='dark') continue;
    sample.hybrid[theme] = await hybridCard({sample,theme,assets});
    if (sets.media.includes(sample) || sample.timelineOnly) continue;
    const {name,buffer,...meta} = render(sample.post,theme,sample.key);
    const src = '/'+name;
    assets.set(src,buffer);
    sample.versions[theme] = {...meta,src,name};
    if (sample.key === 'inside') assets.set('/tweet-'+theme+'.png',buffer);
  }
  sample.sources = [sample.post,sample.post.quote].filter(Boolean).map(p=>p.name+' @'+p.handle+'\n'+p.text);
  delete sample.post;
}
const html = file('index.html').toString().replace('%%BUILD%%',build)
  .replace('%%DATA%%',()=>JSON.stringify({themes,sets,players}).replaceAll('<','\\u003c'));
let busy = false;
createServer(async (req,res) => {
  const send = (code,type,body) => res.writeHead(code,{
    'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
  }).end(body);
  const json = (code,data) => send(code,'application/json',JSON.stringify(data));
  const path = req.url.split('?')[0];
  const host = req.headers.host;
  if (!['127.0.0.1:4199','localhost:4199'].includes(host)) return json(403,{error:'Use localhost.'});
  if (req.method === 'GET' && path === '/') return send(200,'text/html; charset=utf-8',html);
  if (req.method === 'GET' && assets.has(path)) {
    const body = assets.get(path);
    if (path.endsWith('.mp4')) {
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      res.setHeader('Accept-Ranges','bytes');
      if (!range) return send(200,'video/mp4',body);
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]),body.length-1) : body.length-1;
      if (start > end) return res.writeHead(416,{'Content-Range':'bytes */'+body.length}).end();
      res.setHeader('Content-Range',`bytes ${start}-${end}/${body.length}`);
      return send(206,'video/mp4',body.subarray(start,end+1));
    }
    return send(200,path.endsWith('.jpg')?'image/jpeg':path.endsWith('.gif')?'image/gif':'image/png',body);
  }
  const live = /^\/post\/(\d{1,20})$/.exec(path);
  if (req.method !== 'POST' || !live) return json(404,{error:'Unknown preview.'});
  if (req.headers.origin !== 'http://'+host || req.headers['x-preview'] !== '1') return json(403,{error:'Open the preview locally.'});
  if (busy) return json(429,{error:'Another post is loading. Try again shortly.'});
  busy = true;
  try {
    if (req.headers['x-layout'] === 'hybrid') {
      const status = await publicStatus(live[1]);
      const theme = req.headers['x-theme'];
      const components = await hybridCard({status, theme:Object.hasOwn(themes,theme) ? theme : 'discord'});
      return json(200,{components});
    }
    const post = await publicPost(live[1]);
    const versions = {};
    for (const theme of Object.keys(themes)) {
      const {buffer,...meta} = render(post,theme,'post-'+live[1]);
      versions[theme] = {...meta,src:'data:image/png;base64,'+buffer.toString('base64')};
    }
    json(200,{versions,url:post.url,quoteUrl:post.quote?.url});
  } catch (error) {
    json(422,{error:error instanceof PreviewError ? error.message : 'The post or its photos could not be loaded. Please try again.'});
  } finally {
    busy = false;
  }
}).listen(4199,'127.0.0.1',()=>console.log('http://localhost:4199/  '+build));
