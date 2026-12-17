import {readFile} from 'node:fs/promises';
import {loadImage} from 'canvas';
import fetch, {Response} from 'node-fetch';
import {discordTweetPreview, tweetLinks} from '../../dist/TweetTranslation.js';
import {renderPost} from './render.mjs';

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
  // A white screenshot attached to a post is a photo, even when the content
  // of that screenshot looks like a conversation. Use only sample accounts.
  const screenshot = renderPost({
    ...author(notes,'A correction to yesterday’s trail report.\n\nThe sign at the bridge says three miles to the summit. It took us two hours to reach the next bend, where a second sign said four miles.',[]),
    quote:author(ridge,'“Just past the next bend.”\n\nThis was the third time we’d heard that since leaving the lake. At this point I think we’re walking in a circle.',[]),
  },'light');
  const thread = await loadImage(screenshot.buffer);
  assets.set('/thread.png',screenshot.buffer);
  const update = renderPost(author(notes,'The new trail map is finally up at the lake. Look for the green marker behind the old sign.',[3]),'light');
  assets.set('/update.png',update.buffer);
  return {
    text:[
      {timelineOnly:true,...example('reply','Reply with its immediate parent',
        'Yes, the bridge is open again. We crossed just after sunrise.',[],
        'Has anyone walked the lakeside trail since the storm? The last update said the footbridge was still closed.',[])},
      {timelineOnly:true,...example('note','Sample Community Note on a quote',
        'This explains why we had to turn around yesterday.',[],
        'Both approaches to the fire tower have reopened.',[])},
      {timelineOnly:true,...example('continued','Long quote in one card',
        'We found the old logbook tucked behind the map in the lookout. This was the last entry before the winter closure.',[],
        [
          'It took us three tries to get to the tower this year. In May the snow was still waist deep at the saddle, and in July a thunderstorm chased us back down to the trees. This morning we left the car at five with a clear sky and a thermos of coffee. There was just enough light to see the first bend in the path.',
          'The first mile follows the river. Just after the wooden bridge, a little path branches off to the right and disappears into the ferns. We missed it at first. A pair of hikers coming the other way sent us back to look for the old paint mark on the rock. From there the trail climbs through the trees until you can see the valley floor again. For a while we could hear the bells from the town below. Then the wind picked up, and the only sound was the creak of the steps as we climbed the last flight to the lookout.',
          'We left a pencil and a fresh notebook in the box. If you come up here in the spring, let us know whether you can still see the blue roof of the old cabin across the lake.',
        ].join('\n\n'),[])},
      example('long','Two paragraphs in the quote',
        'We nearly turned around at the old bridge. Twenty minutes later the fog broke, and we could see the whole valley from the trail.',[],
        'There’s a stretch of trail just past the bridge where the trees grow so close together that you can’t see the sky.\n\nKeep going until you reach the first bend. The view opens up all at once, and on a clear morning you can see the lake in the distance.',[]),
      example('short','Short reply',
        'The old fire tower. Worth every step.',[],
        'If you had one morning here, where would you go?',[]),
    ],
    photos:[
      {key:'thread',title:'Screenshot attached to a post',post:{
        ...ridge,text:'So much for the shortcut.',ids:['thread'],photos:[thread],
        captions:['Field Notes and Ridge Journal compare contradictory trail signs.'],
      }},
      example('above','Photo above the quote','The view at six.',[0],'Did anyone catch the sunrise?',[]),
      example('inside','Photo inside the quote','This is why we got up at five.',[],translated,[0]),
      example('both','Both authors posted photos','The fog finally lifted up here.',[2],'Still cloudy at the lake.',[3]),
    ],
    galleries:[
      {key:'screens',title:'Two screenshots above a quoted photo',post:{
        ...ridge,name:'林晓东',text:'We found the missing mile.\n\nThe first trail report used the old route. The second includes the detour by the lake, which explains the extra distance.',
        ids:['thread','update'],photos:[thread,await loadImage(update.buffer)],
        captions:['The original trail report.','The new map at the lake.'],
        quote:author(notes,'The new route is open. Follow the green markers from the lake to the ridge.',[0]),
      }},
      example('pair','Two photos','From the woods to the water.',[1,3],'Where did the trail take you?',[]),
      example('three','Three quoted photos','Saving this route for next weekend.',[],'Three views from the ridge.',[2,0,5]),
      example('sets','Two sets of photos','Sunrise and sunset from camp.',[0,4],'Four stops on the way there.',[1,2,5,3]),
    ],
    media:[
      {key:'clips',title:'Two videos from the same author',post:{
        ...author(ridge,'A visitor showed up on the trail just after we stopped filming the flowers.',[]),
        quote:author(ridge,'The first flowers opened this morning, just past the bend in the trail.',[]),
      }},
      example('film','Video and link','The first blooms on the trail.',[],'Where should we look this week?',[]),
      example('motion','GIF inside the quote','Found my new alarm clock.',[],'Good morning from the lookout.',[]),
      example('hidden','Spoiler and quoted photo','A surprise behind the trees.',[1],'Just past the boathouse.',[3]),
    ],
  };
}
