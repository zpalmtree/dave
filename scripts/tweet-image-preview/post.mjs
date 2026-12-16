import {loadImage} from 'canvas';
import fetch from 'node-fetch';
import {isTwitterImageUrl} from '../../dist/TwitterVideo.js';

export class PreviewError extends Error {}

function part(status) {
  if (status?.type !== 'status' || !/^\d{1,20}$/.test(status.id)) {
    throw new PreviewError('The post or its quote is unavailable. Try another public link.');
  }
  const {media, author = {}, text = ''} = status;
  const items = media?.all ?? [...(media?.photos || []), ...(media?.videos || [])];
  if (status.possibly_sensitive || items.some(item => item.type !== 'photo')) {
    throw new PreviewError('Videos, GIFs and sensitive media stay in the regular Discord preview.');
  }
  if (status.article || status.card || items.length > 4 || text.length > 600) {
    throw new PreviewError('Use a short post with up to four photos per author. Articles and link cards use the regular preview.');
  }
  const handle = /^\w{1,30}$/.test(author.screen_name ?? '') ? author.screen_name : 'i';
  const caption = text.replace(/https?:\/\/\S+/gi, '').replace(/\r\n?/g, '\n').trim();
  if (items.some(item => !item.url || !isTwitterImageUrl(item.url))) {
    throw new PreviewError('A photo could not be loaded from the X image server.');
  }
  return {
    name: author.name?.replace(/\s+/g,' ').trim().slice(0,100) || handle,
    handle, text:caption, url:'https://x.com/'+handle+'/status/'+status.id,
    avatarUrl:author.avatar_url, items,
  };
}

async function download(url, signal) {
  const res = await fetch(url, {signal, size:5*1024*1024, redirect:'error'});
  if (!res.ok || !/^image\/(?:png|jpeg|webp)\b/i.test(res.headers.get('content-type') ?? '')) {
    throw new PreviewError('A photo could not be loaded from the X image server.');
  }
  return loadImage(await res.buffer());
}

// Send only the numeric ID to FxTwitter. Media is restricted to X's image CDN.
export async function publicStatus(id, request = fetch, signal = AbortSignal.timeout(12000)) {
  if (!/^\d{1,20}$/.test(id)) throw new PreviewError('Enter a link to a public X post.');
  const res = await request('https://api.fxtwitter.com/2/status/'+id, {signal, size:1024*1024, redirect:'error'});
  const data = res.ok ? await res.json() : null;
  if (data?.code !== 200 || data.status?.id !== id) {
    throw new PreviewError('Could not find that public post. Check the link or try another post.');
  }
  return data.status;
}

export async function publicPost(id, request = fetch, image = download) {
  const signal = AbortSignal.timeout(12000);
  const status = await publicStatus(id, request, signal);
  const main = part(status);
  const quote = status.quote && part(status.quote);
  if (!main.text && !main.items.length && !quote) throw new PreviewError('There is no text or photo to preview.');

  async function decode({avatarUrl, items, ...author}) {
    const avatar = /^https:\/\/pbs\.twimg\.com\/profile_images\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(avatarUrl)
      ? await image(avatarUrl,signal).catch(()=>null) : null;
    const photos = await Promise.all(items.map(item => {
      const url = new URL(item.url);
      url.searchParams.set('name','medium');
      return image(url.href,signal);
    }));
    return {...author, avatar, photos, captions:items.map(item=>item.alt_text || 'Photo')};
  }
  const [post, nested] = await Promise.all([decode(main), quote && decode(quote)]);
  return {...post, quote:nested};
}

export function description(post) {
  const describe = p => [p.name+' (@'+p.handle+')',p.text,...p.captions].filter(Boolean).join(' · ');
  return [describe(post),post.quote && 'Quoting '+describe(post.quote)].filter(Boolean).join('\n');
}
