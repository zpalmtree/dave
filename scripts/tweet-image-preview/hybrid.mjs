import {ComponentType} from 'discord.js';
import {Response} from 'node-fetch';
import {discordTweetPreview, tweetLinks} from '../../dist/TweetTranslation.js';
import {PreviewError} from './post.mjs';

const prefix = 'https://pbs.twimg.com/media/landscape-';
const flower = 'https://video.twimg.com/demo/flower.mp4';
const gif = 'https://video.twimg.com/tweet_video/marmot.mp4';

function fixture(sample) {
  function status(p, id) {
    return {type:'status', id, text:p.text, lang:'en',
      author:{name:p.name,screen_name:p.handle,avatar_url:'https://pbs.twimg.com/profile_images/'+id+'/avatar.png'},
      media:{all:p.ids.map((i,j)=>({type:'photo',url:prefix+i+'.jpg',alt_text:p.captions[j]}))}};
  }
  const main = status(sample.post,'122');
  main.quote = status(sample.post.quote,'125');
  if (sample.key === 'film') {
    main.card = {url:'https://example.org/?trail=wildflowers'};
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
  const options = {theme};
  if (sample) options.avatar = async url => url.includes('/122/') ? sample.post.avatar : sample.post.quote.avatar;
  // This preview never calls a paid translator for pasted links.
  const original = {...status, lang:'und', quote:status.quote && {...status.quote,lang:'und'}};
  const message = await discordTweetPreview(tweetLinks('https://x.com/i/status/'+status.id),
    async ()=>new Response(JSON.stringify({code:200,status:original})),undefined,true,options);
  if (!message?.files) throw new PreviewError('This post needs the regular Discord layout. Try a shorter post with supported media.');
  const paths = new Map();
  for (const file of message.files) {
    const path = sample ? '/'+sample.key+'-'+theme+'-'+file.name : 'data:image/png;base64,'+file.attachment.toString('base64');
    if (sample) assets.set(path,file.attachment);
    paths.set('attachment://'+file.name,path);
  }
  const card = message.components[0];
  for (const part of card.components) {
    if (part.type !== ComponentType.MediaGallery) continue;
    for (const item of part.items) {
      const url = item.media.url;
      if (paths.has(url)) {
        item.media.url = paths.get(url);
        item.caption = true;
      } else if (sample) {
        if (url.startsWith(prefix)) item.media.url = '/'+url.split('/').at(-1);
        else if (url === flower) item.media.url = assets.has('/flower.mp4') ? '/flower.mp4'
          : 'https://developer.mozilla.org/shared-assets/videos/flower.mp4';
        else if (url === 'https://gif.fxtwitter.com/tweet_video/marmot.webp') item.media.url = '/marmot.gif';
        else throw new Error('Unexpected fixture media');
      }
    }
  }
  return card.components;
}
