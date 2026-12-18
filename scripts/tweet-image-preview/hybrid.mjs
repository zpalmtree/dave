import {ComponentType} from 'discord.js';
import {Response} from 'node-fetch';
import {discordTweetPreview, tweetLinks} from '../../dist/TweetTranslation.js';
import {tweetAlbumPages} from '../../dist/TweetReader.js';
import {PreviewError,publicStatus} from './post.mjs';

const prefix = 'https://pbs.twimg.com/media/landscape-';
const flower = 'https://video.twimg.com/demo/flower.mp4';
const rabbit = 'https://video.twimg.com/demo/rabbit.mp4';
const portrait = 'https://video.twimg.com/demo/portrait.mp4';
const gif = 'https://video.twimg.com/tweet_video/marmot.mp4';

function fixture(sample) {
  function status(p, id) {
    return {type:'status', id, text:p.text, lang:'en', ...p.original,
      author:{name:p.name,screen_name:p.handle,avatar_url:'https://pbs.twimg.com/profile_images/'+id+'/avatar.png'},
      media:{all:p.ids.map((i,j)=>({type:'photo',alt_text:p.captions[j],width:p.photos[j].width,height:p.photos[j].height,
        url:typeof i==='string'?'https://pbs.twimg.com/media/'+i+'.png':prefix+i+'.jpg'}))}};
  }
  const main = status(sample.post,'122');
  if (sample.post.quote) main.quote = status(sample.post.quote,'125');
  const now = Math.floor(Date.now()/1000);
  const reply = sample.key==='reply' || sample.key==='reply-clip';
  main.created_timestamp = now - (reply ? 38*60 : 12*3600);
  if (main.quote) main.quote.created_timestamp = now - (reply ? 12*3600 : 36*3600);
  if (sample.key==='note' || sample.key==='photo-note') {
    main.quote.community_note={text:'Only the north approach has reopened. The south entrance remains closed while the trail crew replaces the steps.'};
  }
  if (sample.key==='portrait-note') {
    main.community_note={text:'Only the entrance by the lake has reopened. The bridge is still closed.'};
  }
  if (reply) {
    main.replying_to={status:main.quote.id};
    main.quote.replying_to={status:'100'};
    main.quote.author.verification={verified:true,type:'organization'};
    main.parent=main.quote;
    delete main.quote;
  }
  main.author.verification = {verified:true,type:'individual'};
  if (sample.key==='link-photo' || sample.key==='photo-link') {
    const source=sample.key==='link-photo' ? main : main.quote;
    source.card={url:'https://www.example.org/trails/news/lake-trail-update',title:'Lake trail update',
      image:{url:'https://pbs.twimg.com/card_img/123/report?format=png&name=800x419'}};
    source.text+='\n\n'+source.card.url;
    if (sample.key==='link-photo') {
      main.quote.author=main.author;
      main.quote.created_timestamp=now-400*86400;
    }
  } else if (sample.key==='quoted-landscape' || sample.key==='quoted-screen') {
    delete main.author.verification;
    main.quote.author.verification = {verified:true,type:'individual'};
    main.quote.created_timestamp = now - 7*3600;
  }
  Object.assign(main,{replies:18,reposts:49,likes:1320,bookmarks:73,views:7451});
  if (sample.key==='short') {
    delete main.author.verification;
    delete main.views;
    delete main.bookmarks;
    main.quote.author.verification = {verified:true,type:'organization'};
    Object.assign(main,{replies:4,reposts:0,likes:71});
  }
  if (sample.post.quote?.quote) {
    main.quote.quote = status(sample.post.quote.quote,'130');
    main.quote.quote.created_timestamp = main.quote.created_timestamp - 3600;
  }
  if (sample.key === 'video-album') {
    main.media.all = [{type:'video',url:flower,alt_text:'Wildflowers moving in the breeze'}];
    main.quote.author = main.author;
  } else if (sample.key === 'portrait' || sample.key === 'vertical') {
    main.media.all = [{type:'video',url:portrait,alt_text:'A flower in the breeze'}];
  } else if (['quoted-clip','wrapped-comment','self-clip','no-handle','photo-clip','nested-clip'].includes(sample.key)) {
    main.quote.media.all = [{type:'video',url:flower,alt_text:'Wildflowers moving in the breeze'}];
    if (sample.key === 'self-clip') main.quote.author = main.author;
    if (sample.key === 'photo-clip') main.quote.possibly_sensitive = true;
  } else if (sample.key === 'solo' || sample.key === 'untranslated') {
    main.media.all = [{type:'video',url:rabbit,alt_text:'A rabbit in the grass'}];
    if (sample.key === 'untranslated') main.quote.lang='zh';
  } else if (['clips','two-authors','hidden-clip'].includes(sample.key)) {
    main.media.all = [{type:'video',url:rabbit,alt_text:'A rabbit in the grass'}];
    main.quote.media.all = [{type:'video',url:flower,alt_text:'A flower in the breeze'}];
    main.quote.author.verification = main.author.verification;
    if (sample.key === 'hidden-clip') main.quote.possibly_sensitive = true;
  } else if (['film','reply-clip','highlights','silent','translated-video','long-video'].includes(sample.key)) {
    if (sample.key === 'film') main.card = {url:'https://example.org/?trail=wildflowers'};
    if (sample.key === 'translated-video') main.community_note={text:'Only the north trail has reopened. The bridge is still closed.'};
    main.media.all = [{type:'video',url:flower,alt_text:'A flower in the breeze'}];
  } else if (sample.key === 'motion') {
    main.quote.media.all = [{type:'gif',url:gif,alt_text:'A marmot at the lookout'}];
  } else if (sample.key === 'hidden') {
    main.possibly_sensitive = true;
  } else if (sample.key === 'three') {
    main.quote.card = {url:'https://example.org/?trail=ridge'};
  }
  return main;
}

// Show the actual Discord components. Only swap sample CDN addresses for local
// assets and expose the caption attachments as browser-readable PNGs.
export async function hybridCard({sample, status, theme, assets}) {
  if (sample) status = fixture(sample);
  const options = {theme,descriptions:true};
  if (sample) {
    const photos = new Map(), avatars = new Map();
    for (const [post,owner] of [[status,sample.post],[status.quote ?? status.parent,sample.post.quote],
      [status.quote?.quote,sample.post.quote?.quote]]) {
      if (!post) continue;
      avatars.set(post.author.avatar_url,owner.avatar);
      post.media.all.forEach((item,i)=>photos.set(item.url,owner.photos[i]));
    }
    options.avatar = async url => avatars.get(url);
    options.photo = async url => photos.get(url.split('?')[0]);
  }
  // Samples exercise translation with fixed answers. Pasted links stay in their original language.
  const translate = async text => [sample?.post,sample?.post.quote,sample?.post.quote?.quote].find(p=>p?.original?.text===text)?.text ?? '';
  const posts = new Map([[status.id,status]]);
  const request = async url=>{
    const id=url.split('/').at(-1);
    if(!posts.has(id)) posts.set(id,sample?status.parent ?? status.quote:await publicStatus(id));
    const post=posts.get(id);
    const data=sample?post:{...post,lang:'und',quote:post.quote && {...post.quote,lang:'und'}};
    return new Response(JSON.stringify({code:200,status:data}));
  };
  const message = await discordTweetPreview(tweetLinks('https://x.com/i/status/'+status.id),request,translate,true,options);
  if (!message?.files) throw new PreviewError('This post needs the regular Discord layout. Try a shorter post with supported media.');
  const paths = new Map();
  for (const file of message.files) {
    const path = sample ? '/'+sample.key+'-'+theme+'-'+file.name : 'data:image/png;base64,'+file.attachment.toString('base64');
    if (sample) assets.set(path,file.attachment);
    paths.set('attachment://'+file.name,path);
  }
  const components = message.components.flatMap(c=>c.type===ComponentType.Container?c.components:c);
  // Demo pages use the direct quote already in the response. Only the
  // selected image loads when opening or paging through the private view.
  for (const row of components.filter(c=>c.type===ComponentType.ActionRow)) {
    const id=row.components[0].custom_id.split(':')[2];
    posts.set(id,status.quote);
    row.pages = await tweetAlbumPages(id,request);
    for (const page of row.pages??[]) {
      components.push(...page.filter(c=>c.type===ComponentType.MediaGallery));
      if (sample) {
        const original = page.find(c=>c.type===ComponentType.ActionRow).components.find(b=>b.url);
        original.url = '/'+new URL(original.url).pathname.split('/').at(-1);
      }
    }
  }
  for (const part of components) {
    if (part.type !== ComponentType.MediaGallery) continue;
    for (const item of part.items) {
      const url = item.media.url;
      if (paths.has(url)) {
        item.media.url = paths.get(url);
        item.caption = true;
        item.description ??= [status,status.quote].filter(Boolean).map(p=>p.author?.name+'\n'+p.text).join('\n\n');
        item.owner = /x-caption-\d+-1-/.test(url) ? 1 : 0;
      } else if (sample) {
        if (url.startsWith('https://pbs.twimg.com/media/')) item.media.url = '/'+new URL(url).pathname.split('/').at(-1);
        else if (url === flower || url === rabbit || url === portrait) {
          const path = new URL(url).pathname.slice('/demo'.length);
          item.media.url = assets.has(path) ? path : url !== rabbit
            ? 'https://developer.mozilla.org/shared-assets/videos/flower.mp4'
            : 'https://www.w3schools.com/html/mov_bbb.mp4';
          item.owner = status.media.all.some(m=>m.url===url) ? 0 : 1;
        }
        else if (url === 'https://gif.fxtwitter.com/tweet_video/marmot.webp') item.media.url = '/marmot.gif';
        else throw new Error('Unexpected fixture media');
      }
    }
  }
  return message.components;
}
