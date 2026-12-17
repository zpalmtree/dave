import {readFile} from 'node:fs/promises';
import {loadImage} from 'canvas';
import fetch, {Response} from 'node-fetch';
import {discordTweetPreview, tweetLinks} from '../../dist/TweetTranslation.js';

const file = path => readFile(new URL('../../'+path,import.meta.url));
const landscapes = [
  ['1470252649378-9c29740c9fa8','Sunrise over a misty valley'],
  ['1441974231531-c6227db76b6e','Sunlight on a forest trail'],
  ['1470071459604-3b5ec3a7fe05','Clouds lifting from a ridge'],
  ['1470770841072-f978cf4d019e','A cabin on a mountain lake'],
  ['1472214103451-9374bd1c798e','Sunset between two green hills'],
  ['1501854140801-50d01698950b','Green hills seen from above'],
];

async function landscape([id]) {
  // Use the existing showcase cache when available, including offline on the desktop.
  const bytes = await file('artifacts/tweet-options/'+id+'.jpg').catch(async error => {
    if (error.code !== 'ENOENT') throw error;
    const res = await fetch('https://images.unsplash.com/photo-'+id+'?fit=crop&w=900&q=84&fm=jpg',
      {size:3*1024*1024, redirect:'error', signal:AbortSignal.timeout(10000)});
    if (!res.ok) throw new Error('Could not load sample photo '+id);
    return res.buffer();
  });
  return bytes;
}

export async function samples(assets) {
  const photos = await Promise.all(landscapes.map(async (entry,i)=>{
    const bytes = await landscape(entry);
    assets.set('/landscape-'+i+'.jpg',bytes);
    return loadImage(bytes);
  }));
  const avatar = async name => loadImage(await file('images/slugs/'+name+'.png'));
  const ridge = {name:'Ridge Journal',handle:'ridge',avatar:await avatar('00507')};
  const notes = {name:'Field Notes',handle:'fieldnotes',avatar:await avatar('01496')};
  const caption = 'Première lumière sur la vallée.';
  const sample = await discordTweetPreview(tweetLinks('https://x.com/fieldnotes/status/125'),
    async () => new Response(JSON.stringify({code:200,status:{
      type:'status', id:'125', text:caption, lang:'fr', author:{name:notes.name,screen_name:notes.handle},
    }})), async text=>text === caption ? 'First light over the valley.' : '');
  const translated = sample.embeds[0].description;
  function author(person, text, ids) {
    return {...person,text,ids,photos:ids.map(i=>photos[i]),captions:ids.map(i=>landscapes[i][1])};
  }
  const example = (key,title,body,own,reply,quoted) => ({
    key,title,post:{...author(ridge,body,own),quote:author(notes,reply,quoted)},
  });
  return {
    text:[
      example('long','Two paragraphs in the quote',
        'We nearly turned around at the old bridge. Twenty minutes later the fog broke, and we could see the whole valley from the trail.',[],
        'There’s a stretch of trail just past the bridge where the trees grow so close together that you can’t see the sky.\n\nKeep going until you reach the first bend. The view opens up all at once, and on a clear morning you can see the lake in the distance.',[]),
      example('short','Short reply',
        'The old fire tower. Worth every step.',[],
        'If you had one morning here, where would you go?',[]),
    ],
    photos:[
      example('above','Photo above the quote','The view at six.',[0],'Did anyone catch the sunrise?',[]),
      example('inside','Photo inside the quote','This is why we got up at five.',[],translated,[0]),
      example('both','Both authors posted photos','The fog finally lifted up here.',[2],'Still cloudy at the lake.',[3]),
    ],
    galleries:[
      example('pair','Two photos','From the woods to the water.',[1,3],'Where did the trail take you?',[]),
      example('three','Three quoted photos','Saving this route for next weekend.',[],'Three views from the ridge.',[2,0,5]),
      example('sets','Two sets of photos','Sunrise and sunset from camp.',[0,4],'Four stops on the way there.',[1,2,5,3]),
    ],
    media:[
      example('film','Video and link','The first blooms on the trail.',[],'Where should we look this week?',[]),
      example('motion','GIF inside the quote','Found my new alarm clock.',[],'Good morning from the lookout.',[]),
      example('hidden','Spoiler and quoted photo','A surprise behind the trees.',[1],'Just past the boathouse.',[3]),
    ],
  };
}
