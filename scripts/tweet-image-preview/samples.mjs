import {readFile} from 'node:fs/promises';
import {createCanvas,loadImage} from 'canvas';
import fetch from 'node-fetch';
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
  const scout = {name:'Summit Log',handle:'summitlog',avatar:await avatar('01863')};
  const walker = {...scout,name:'Jordan Winters 🇨🇦 🇺🇦',handle:'jordanmwinters'};
  const reserve = {...notes,name:'North Ridge Nature Reserve and Wildlife Observatory',handle:'ridgewildlife'};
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
  // Exercise phone photos using the cached scenes at portrait aspect ratios.
  async function portrait(index, id, ratio) {
    const scene = photos[index];
    const canvas = createCanvas(Math.round(scene.height*ratio),scene.height);
    canvas.getContext('2d').drawImage(scene,Math.round((canvas.width-scene.width)/2),0);
    const bytes = canvas.toBuffer('image/png');
    assets.set('/'+id+'.png',bytes);
    return loadImage(bytes);
  }
  const forest = await portrait(1,'forest',9/16);
  const lake = await portrait(3,'lake',2/3);
  const trail = await portrait(1,'trail',236/367);
  const cabin = await portrait(3,'cabin',1);
  const summit = await portrait(2,'summit',1);
  const ridgeView = await portrait(4,'ridge-view',5/7);
  const shortPortrait = {
    ...ridge,text:'The last patch of sun before the clouds rolled over the ridge.',
    ids:['ridge-view'],photos:[ridgeView],captions:[landscapes[4][1]],
  };
  const phonePhoto = {ids:['forest'],photos:[forest],captions:[landscapes[1][1]]};
  const scene = photos[2];
  const banner = createCanvas(scene.width,Math.round(scene.width * .4));
  banner.getContext('2d').drawImage(scene,0,Math.round((banner.height-scene.height)/2));
  const cover = banner.toBuffer('image/png');
  assets.set('/ridge-cover.png',cover);
  const article = {
    ...notes, ids:['ridge-cover'],photos:[await loadImage(cover)],captions:['Clouds lifting from a ridge'],
    text:'We finally found the trail above the falls.\n\nThe view is worth the climb.\n\nHere’s how to get there. 👇',
    article:{title:'The Hidden Trail to the Top of the Falls',
      preview_text:'A small wooden sign marks the turn beside the river. From there, a narrow path climbs through old pine trees to a clearing just above the waterfall.'},
  };
  const trailReport = [
    'We spent most of yesterday looking for the old trail to the lake. The map shows a fork at the bridge, but there’s only one path there now.',
    'We found the turn on the way back. About a hundred yards before the bridge, look for two beech trees growing out of the same stump.',
    'There’s a little wooden arrow on the far side of the trunk. You can only see it if you’re walking away from the lake.',
    'We got there just as the sun came through the trees.',
  ].join('\n\n');
  const seasonReport = [
    'After a full season of repairs, the lake trail is open again from the mill to the falls. Thank you to everyone who hauled gravel, cut steps and fed the crew.',
    'The biggest change is at the bridge. The old crossing washed out in the spring, so the path now follows the high bank for half a mile before it drops back to the water. It’s a little longer, but it stays dry after rain and there’s a bench at the top with a view of the whole valley. Allow an extra twenty minutes if you’re walking with children.',
    'Parking is still limited to the small lot by the mill. The lower lot will reopen once the new surface has settled, and we’ll post here the day it does.',
    'In a survey last month, hikers told us what they want next: clearer signs, more places to refill a bottle, and a loop that doesn’t end on the road. We’ve started with the signs. Look for the green markers, and tell us if you find a turn that still needs one before the first snow arrives.',
  ].join('\n\n');
  const update = renderPost(author(notes,'The new trail map is finally up at the lake. Look for the green marker behind the old sign.',[3]),'light');
  assets.set('/update.png',update.buffer);
  const notices = [
    'The bridge is closed for repairs on Saturday.',
    'The bridge reopened this morning. The riverside path is clear all the way to the lake.',
  ];
  const wide = await Promise.all(notices.map(async (text,i)=>{
    const {buffer} = renderPost(author(notes,text,[]),'light');
    assets.set('/notice-'+i+'.png',buffer);
    return loadImage(buffer);
  }));
  const badges = ['00507','01496','01863','02243','03971','04997','05781','05832','06021','08917','09890','30506'];
  const album = await Promise.all(badges.map(avatar));
  const albumIds = badges.map(id=>'trail-badge-'+id);
  const albumCaptions = badges.map(id=>'Trail badge '+id);
  return {
    text:[
      {timelineOnly:true,key:'author-name',title:'Full name with two flags',post:author(walker,
        'We spent a week following this trail through the mountains. The lake was worth every step.',[])},
      {timelineOnly:true,key:'author-inline',title:'Short name on one line',post:author(ridge,
        'The trail to the lake is open again. Follow the blue markers from the bridge.',[])},
      {timelineOnly:true,key:'author-symbols',title:'Decorative symbols in a name',post:author(
        {...notes,name:'river 𓆌 ꕤ ✿｡˚⋆ ᡣ𐭩 𝓯𝓲𝓮𝓵𝓭 สวัสดี',handle:'river_notes'},
        'The herons are back on the north bank.',[])},
      {timelineOnly:true,key:'author-quote',title:'Long name in a translated quote',post:{
        ...author(ridge,'We saw our first otter there this morning.',[]),
        quote:{...author(reserve,'The observation deck by the river has reopened.',[]),
          original:{lang:'fr',text:'La plateforme d’observation au bord de la rivière est de nouveau ouverte.'}},
      }},
      {timelineOnly:true,key:'reply-names',title:'Reply with two long names',post:{
        ...author({...scout,name:'📚 山田太郎の写真日記 ｜ 週末のハイキング 🌳',handle:'taro_walking'},
          'We took the footpath behind the mill.',[]),
        quote:author(reserve,'Which way did you come down from the lookout?',[]),
      }},
      {timelineOnly:true,key:'author-wrap',title:'Name that needs two lines',post:{
        ...author({...notes,name:'北海道自然観察センター 北の森と野生動物の調査チーム・活動記録 🦉',handle:'kitano_mori'},
          'An owl has returned to the beech tree by the pond.',[]),
        original:{lang:'ja',text:'池のそばのブナの木にフクロウが戻ってきました。'},
      }},
      {timelineOnly:true,key:'author-missing',title:'Quoted author without a handle',post:{
        ...author(scout,'See you all on Saturday.',[]),
        quote:author({...reserve,handle:''},'Meet the trail crew by the old mill at nine.',[]),
      }},
      {timelineOnly:true,key:'youtube',title:'YouTube video with a clickable link',post:{...author(ridge,
        'Our first trail diary is up. 🎬\n\nWe walked the whole lake before the snow came in.',[]),still:photos[3]}},
      {timelineOnly:true,key:'youtube-quote',title:'YouTube video in a quote',post:{
        ...author(scout,'Worth it for the otters alone.',[]),still:photos[3],
        quote:author(ridge,'Our first trail diary is up.',[]),
      }},
      {timelineOnly:true,key:'youtube-still',title:'Video still unavailable',post:author(ridge,'Our first trail diary is up.',[])},
      {timelineOnly:true,key:'youtube-offline',title:'Link only if the video lookup fails',post:author(ridge,'Our first trail diary is up.',[])},
      {timelineOnly:true,key:'web-links',title:'Two website links in the text',post:author(notes,
        'The new trail map is out, along with the winter opening times.',[])},
      {timelineOnly:true,key:'link-card',title:'Link card with a large image',post:{...author(notes,
        'The winter map is ready.',[]),still:photos[2]}},
      {timelineOnly:true,key:'link-small',title:'Link card with a square image',post:{...author(notes,
        'Opening times for the holidays.',[]),still:summit}},
      {timelineOnly:true,key:'poll',title:'Poll in progress',post:author(ridge,'Which trail this weekend?',[])},
      {timelineOnly:true,key:'quoted-poll',title:'Finished poll in a quote',post:{
        ...author(scout,'The lake wins again.',[]),quote:author(ridge,'Which trail this weekend?',[]),
      }},
      {timelineOnly:true,key:'long-post',title:'Long post shown in full',post:author(ridge,trailReport,[])},
      {timelineOnly:true,key:'longer-post',title:'Four long paragraphs shown in full',post:author(ridge,seasonReport,[])},
      {timelineOnly:true,key:'long-photos',title:'Long post with photos and a quote shown in full',post:{
        ...author(ridge,seasonReport.split('\n\n').slice(0,3).join('\n\n'),[0,2]),
        quote:author(scout,trailReport,[4]),
      }},
      {timelineOnly:true,key:'show-more',title:'Post too long for one card',post:author(ridge,[seasonReport,trailReport,seasonReport,trailReport].join('\n\n'),[])},
      {timelineOnly:true,key:'quoted-reply',title:'Quoted reply names who it answers',post:{
        ...author(ridge,'Best answer we got all week.',[]),
        quote:author(scout,'@fieldnotes Turn left at the beech trees. If you reach the mill, you’ve gone too far.',[]),
      }},
      {timelineOnly:true,...example('quoted-note','Five lines from a long quoted post',
        'The bridge is finally open again. We were the first hikers across this morning, just as the mist was lifting off the river. The new path is a little longer, but it takes you past a waterfall you couldn’t see from the old one. Bring a camera.',[],
        [
          'After six months of work, the crew has finished rebuilding the footbridge over Mill Creek. Both banks are open to hikers again.\nThe new bridge is a short walk upstream from the old crossing.\nFollow the blue markers until you reach the wooden steps on the right side of the trail. The path below them is closed while the crew removes the old bridge.',
          'The new route adds half a mile to the loop. There are benches on the far bank and a place to refill water bottles just beyond the turn for the falls.',
          'The first stretch of boardwalk can be slippery in the morning. Volunteers will be out this weekend to put down a new surface.',
          'If you arrive by bus, get off at the mill. Drivers can use the small gravel lot across the road until the lower lot reopens.',
          'The updated trail map shows the new crossing and both parking areas. You can pick up a printed copy at the visitor center.',
        ].join('\n\n'),[])},
      {timelineOnly:true,...example('quoted-list','Five lines from a longer list',
        'Our plan for Saturday. See you at the mill!',[],
        [
          'Here’s the route for our next walk.',
          '1. Meet at the old mill at nine.',
          '2. Follow the trail through the birches.',
          '3. Cross the new footbridge.',
          '4. Stop at the falls for lunch.',
          '5. Climb the steps by the lake to the lookout.',
          '6. Take the lower trail back to the mill. The last bus leaves at four.',
        ].join('\n'),[])},
      {timelineOnly:true,key:'reply-photos',title:'Portrait and square in one image',post:{
        ...author(ridge,'@fieldnotes I know that cabin. Is the footbridge on the way to the lake open again?',[]),
        quote:{...notes,text:'The long way home.',ids:['trail','cabin'],photos:[trail,cabin],
          captions:[landscapes[1][1],landscapes[3][1]]},
      }},
      {timelineOnly:true,key:'reply-squares',title:'Two squares that open separately',post:{
        ...author(ridge,'I can see that ridge from the dock.',[]),
        quote:{...notes,text:'Looking back at our starting point.',ids:['cabin','summit'],photos:[cabin,summit],
          captions:[landscapes[3][1],landscapes[2][1]]},
      }},
      {timelineOnly:true,...example('reply-fallback','Gallery if the pair cannot load',
        'We could see the fog from the campsite, too.',[],
        'First light from the lookout.',[0,2])},
      {timelineOnly:true,...example('reply-spoiler','Reply to two hidden photos',
        'I was hoping you’d found it!',[],
        'The view from the end of the mystery trail.',[2,5])},
      {timelineOnly:true,...example('excerpt','Long quote with a photo',
        'This is the report I was looking for. If you take the lake trail this weekend, read the part about the return trip before you head out.',[],
        [
          'The old lakeside trail is open again. We walked the loop on Sunday with a notebook and marked the turns that gave us trouble last spring.',
          'Start at the small lot by the mill. Follow the river until you come to a footbridge with new cedar railings. On the far side, stay left. The old trail sign is lying face down in the grass.',
          'Just beyond the bridge, a spring runs across the track. Stepping stones kept us dry on the way out, but by the end of the day most of them were under water.',
          'After that the path climbs through a stand of birch trees. The first opening gives you a glimpse of the old cabin. You can see the entire lake from the second one.',
          'Take the lower trail if you want to stop for lunch. A short path leads to a little beach with enough room for a few people to sit on the rocks.',
          'On the return trip, follow the blue markers up the hill. The level path along the fence looks like a shortcut but ends at the old spillway. We had to backtrack for half an hour.',
          'The blue markers lead to a dry crossing just above the spring. A few minutes later you’ll be back at the cedar bridge.',
          'We left a fresh map in the box outside the mill. Here is the view of the cabin from the far shore.',
        ].join('\n\n'),[3])},
      {timelineOnly:true,...example('reply','Reply with its immediate parent',
        'Yes, the bridge is open again. We crossed just after sunrise.',[],
        'Has anyone walked the lakeside trail since the storm? The last update said the footbridge was still closed.',[])},
      {timelineOnly:true,...example('note','Sample Community Note on a quote',
        'This explains why we had to turn around yesterday.',[],
        'Both approaches to the fire tower have reopened.',[])},
      {timelineOnly:true,key:'translated',title:'Translated post with an English quote',post:{
        ...author(ridge,'The lake is still frozen, even in April.',[]),
        original:{lang:'es',text:'El lago sigue congelado, incluso en abril.'},
        quote:author(notes,'How does the trail look this morning?',[]),
      }},
      {timelineOnly:true,key:'depth',title:'Three authors with a two-line preview',post:{
        ...author(ridge,'That explains why the map looked wrong.',[]),
        quote:{...author(notes,'The new trail starts behind the old station. We followed the signs to the lake.',[]),
          quote:author(scout,'The footbridge reopened this morning. Take the left fork after the last bend and follow the blue signs to the water.',[])},
      }},
      {timelineOnly:true,key:'nested-photo',title:'A single thumbnail in the third post',post:{
        ...author(ridge,'The ridge trail is worth the climb.',[]),
        quote:{...author(notes,'We made it just before the clouds rolled in. This is the view from the last bend in the trail.',[]),
          quote:author(scout,'A clear morning above the tree line.',[2])},
      }},
      {timelineOnly:true,key:'self-quote',title:'A self-quote stops at two posts',post:{
        ...author(ridge,'We found the sign under the snow.',[]),
        quote:{...author(ridge,'Has anyone seen the marker for the lakeside trail?',[]),
          quote:author(scout,'The trail starts behind the old station.',[])},
      }},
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
      {timelineOnly:true,key:'short-square',title:'Short caption with a square photo',post:{
        ...scout,text:'We had the whole ridge to ourselves until the first light hit the trail.',
        ids:['summit'],photos:[summit],captions:[landscapes[2][1]],
      }},
      {timelineOnly:true,key:'two-sentences',title:'Two sentences with a nearly square photo',post:{
        ...scout,text:'Our trail map suggests hikers are reaching the summit far too efficiently. The switchbacks will be extended so the climb remains appropriately inconvenient.',
        ids:['summit'],photos:[summit],captions:[landscapes[2][1]],
      }},
      {timelineOnly:true,key:'short-portrait',title:'Larger text with a portrait photo',post:shortPortrait},
      {timelineOnly:true,key:'tall-portrait',title:'Tall photo at X’s height limit',
        post:{...notes,text:'The trail after the rain.',...phonePhoto}},
      {timelineOnly:true,key:'portrait-fallback',title:'Original photo if the preview fails',post:shortPortrait},
      {timelineOnly:true,key:'article',title:'X Article inside a quote',post:{
        ...author(ridge,'One sunny weekend.\n\nOur hiking group:',[]),quote:article,
      }},
      {timelineOnly:true,key:'article-only',title:'X Article with no introduction',post:{...article,text:''}},
      {timelineOnly:true,key:'article-fallback',title:'Original cover if the download fails',post:{
        ...author(ridge,'That’s the turn we missed.',[]),quote:article,
      }},
      {timelineOnly:true,key:'quoted-screen',title:'Conversation above a quoted screenshot',post:{
        ...author(ridge,[
          'Jo: “How far to the top?”',
          'Sam: “Three miles.”',
          'Jo: “That’s what you said two hours ago.”',
          'Sam: “I have an update.”',
        ].join('\n\n'),[]),
        quote:{...notes,text:'We took a photo of the sign for the record.',ids:['thread'],photos:[thread],
          captions:['Two hikers compare the distance on a pair of trail signs.']},
      }},
      {timelineOnly:true,key:'link-photo',title:'Article above an earlier photo',post:{
        ...author(ridge,'They really did close the old trail. I thought the sign was left over from last winter.',[]),
        quote:{...ridge,text:'Found the turnoff just past the bridge. Can anyone tell if this trail is still open?',...phonePhoto},
      }},
      {timelineOnly:true,key:'photo-link',title:'Photo above a quoted article',post:{
        ...author(notes,'The shortcut mentioned in the trail report starts right here.',[3]),
        quote:author(ridge,'The new route to the lake is open.',[]),
      }},
      {timelineOnly:true,key:'quoted-landscape',title:'Comment above a quoted landscape',post:{
        ...author(notes,'We had the wrong name for the lake all summer. The map at the trailhead calls it Mirror Lake.\n\nNow I can see why.',[]),
        quote:author(ridge,'@fieldnotes Is this the turn by the old bridge?',[3]),
      }},
      {timelineOnly:true,key:'photo-quote',title:'One photo above two quoted portraits',post:{
        ...author(ridge,'This was the view from the other side of the lake.',[2]),
        quote:{...notes,ids:['forest','lake'],photos:[forest,lake],captions:[landscapes[1][1],landscapes[3][1]],
          text:'We took the narrow path down through the trees. All morning we could hear someone chopping wood, but we never saw a house.\n\nAt the bottom, the trail comes out by a little cabin. The woodpile runs the full length of the porch.'},
      }},
      {timelineOnly:true,key:'quoted-portrait',title:'Translated quote with a portrait photo',post:{
        ...author(ridge,'I remember that bend in the trail.',[]),
        quote:{...notes,text:'Just past the footbridge, looking back toward the lake.',...phonePhoto,
          original:{lang:'fr',text:'Juste après la passerelle, en regardant vers le lac.'}},
      }},
      {timelineOnly:true,key:'photo-comment',title:'Photo above a text quote',post:{
        ...ridge,text:'Found it on the way back.',...phonePhoto,
        quote:author(notes,'Did you see the little path through the woods?',[]),
      }},
      {timelineOnly:true,key:'photo-grid',title:'Long caption above a gallery',post:author(ridge,trailReport,[2,1,3])},
      {timelineOnly:true,key:'portrait-photo',title:'Long caption with a portrait photo',
        post:{...ridge,text:trailReport,...phonePhoto}},
      {timelineOnly:true,key:'long-landscape',title:'Long caption with a landscape photo',
        post:author(ridge,trailReport,[1])},
      {timelineOnly:true,key:'landscape',title:'Short caption with a landscape photo',
        post:author(notes,'First light on the water.',[3])},
      {timelineOnly:true,key:'photo-only',title:'Portrait photo without a caption',
        post:{...notes,text:'',...phonePhoto}},
      {timelineOnly:true,key:'portrait-note',title:'Translated caption with a Community Note',
        post:{...scout,text:'The forest trail is open again.',...phonePhoto,
          original:{lang:'fr',text:'Le sentier forestier est de nouveau ouvert.'}}},
      {key:'thread',title:'Screenshot attached to a post',post:{
        ...ridge,text:'So much for the shortcut.',ids:['thread'],photos:[thread],
        captions:['Field Notes and Ridge Journal compare contradictory trail signs.'],
      }},
      example('above','Photo above the quote','The view at six.',[0],'Did anyone catch the sunrise?',[]),
      {key:'inside',title:'Photo inside a translated quote',post:{
        ...author(ridge,'This is why we got up at five.',[]),
        quote:{...author(notes,'First light over the valley.',[0]),
          original:{lang:'fr',text:'Première lumière sur la vallée.'}},
      }},
      example('both','Both authors posted photos','The fog finally lifted up here.',[2],'Still cloudy at the lake.',[3]),
    ],
    galleries:[
      {timelineOnly:true,key:'album',title:'13 quoted photos in one image',post:{
        ...author(ridge,'My favorite is the last one.',[]),
        quote:{...notes,text:'The view from camp and all twelve trail badges.',
          ids:[3,...albumIds],photos:[photos[3],...album],captions:[landscapes[3][1],...albumCaptions]},
      }},
      {timelineOnly:true,...example('album-fallback','Native gallery if a photo fails to load',
        'The whole trip in six photos.',[],'From the trailhead to the lake.',[0,1,2,3,4,5])},
      {key:'screens',title:'Two screenshots above a quoted photo',post:{
        ...ridge,name:'林晓东',text:'We found the missing mile.\n\nThe first trail report used the old route. The second includes the detour by the lake, which explains the extra distance.',
        ids:['thread','update'],photos:[thread,await loadImage(update.buffer)],
        captions:['The original trail report.','The new map at the lake.'],
        quote:author(notes,'The new route is open. Follow the green markers from the lake to the ridge.',[0]),
      }},
      example('pair','Two photos','From the woods to the water.',[1,3],'Where did the trail take you?',[]),
      example('three','Three quoted photos','Saving this route for next weekend.',[],'Three views from the ridge.',[2,0,5]),
      example('sets','Two sets of photos','Sunrise and sunset from camp.',[0,4],'Four stops on the way there.',[1,2,5,3]),
      {timelineOnly:true,...example('photo-note','Sample Community Note below a quoted photo',
        'We took the north trail this morning.',[1,2],
        'Both approaches to the fire tower have reopened.',[0])},
      {timelineOnly:true,key:'wide',title:'Two wide screenshots in one card',post:{
        ...ridge,text:'Good news for tomorrow’s hike.',ids:['notice-0','notice-1'],photos:wide,captions:notices,
      }},
    ],
    media:[
      {timelineOnly:true,key:'video-album',title:'Video with eight quoted photos in one image',post:{
        ...author(ridge,[
          '> Pack before sunrise',
          '> Walk to the old trailhead',
          '> Find a brand new sign pointing the wrong way',
          '> Follow the sound of running water',
          '> Cross the bridge',
          '> Check the map again',
          '> Spot bluebells on the far bank',
          '> Spend half an hour filming the flowers',
          '> Look up and see the lake through the trees',
          '',
          'Same trail as last summer. We finally caught the first blooms.',
        ].join('\n'),[]),
        quote:{...ridge,text:trailReport,ids:[0,1,2,3,4,5,'forest','lake'],photos:[...photos,forest,lake],
          captions:[...landscapes.map(entry=>entry[1]),'The forest path','The lake'],
          quote:author(scout,'Look for the fork before the bridge. The old map is missing the last turn.',[3])},
      }},
      {timelineOnly:true,key:'nested-clip',title:'A quoted video with a two-line preview',post:{
        ...author(ridge,'These opened earlier than I expected.',[]),
        quote:{...author(notes,'The first flowers along the new trail.',[]),
          quote:author(scout,'Watch for bluebells on the far bank. They usually bloom just after the last frost in April.',[])},
      }},
      {timelineOnly:true,...example('photo-clip','Photo above a hidden video',
        'We found the same clearing this afternoon.',[1],'',[])},
      {key:'clips',title:'Two videos from the same author',post:{
        ...author(ridge,'A rabbit came to visit just after we filmed the flowers.',[]),
        original:{lang:'ja',text:'花を撮影した直後、ウサギが遊びに来ました。'},
        quote:{...author(ridge,'The first flowers opened this morning, just past the bend in the trail.',[]),
          original:{lang:'ja',text:'今朝、登山道のカーブを曲がったところで最初の花が咲きました。'}},
      }},
      {timelineOnly:true,...example('two-authors','One video from each author',
        'We spotted a rabbit near those flowers.',[],'The first blooms of spring.',[])},
      {timelineOnly:true,...example('hidden-clip','Video-only posts with a hidden quote video','',[],'',[])},
      {timelineOnly:true,...example('quoted-clip','Video from the quoted post',
        'This is why we took the longer route.',[],'Wildflowers on the north trail this morning.',[])},
      {timelineOnly:true,...example('wrapped-comment','Three lines above a quoted video',
        'If you get a chance to walk this trail in the morning, take the turn by the old bridge. Here’s why.',[],
        'The view from the north bank.',[])},
      example('film','Video from the main post','The first blooms on the trail.',[],'Where should we look this week?',[]),
      {timelineOnly:true,key:'reply-clip',title:'Video in a reply',post:{
        ...author(walker,'Just past the bridge. Here’s what to look for.',[]),
        quote:author(notes,'Where did you see the flowers?',[]),
      }},
      {timelineOnly:true,key:'self-clip',title:'Quoting an earlier video',post:{
        ...author(ridge,'Same spot, one week ago.',[]),
        quote:author(ridge,'',[]),
      }},
      {timelineOnly:true,key:'no-handle',title:'Quoted author without a handle',post:{
        ...author(ridge,'The first signs of spring.',[]),
        quote:author({...reserve,handle:''},'At the edge of the woods.',[]),
      }},
      {timelineOnly:true,...example('untranslated','Video with a quote when translation is unavailable',
        'We spotted one just past the trailhead.',[],'山道上有兔子吗？',[])},
      {timelineOnly:true,...example('portrait','Portrait video without a caption','',[],
        'What was growing along the trail this morning?',[])},
      {timelineOnly:true,key:'highlights',title:'Video with a trail guide',post:author(ridge,[
        'The wildflower trail is open again. Here’s a guide to the loop.',
        '',
        'Five stops along the way',
        '',
        '→ A field of bluebells by the river',
        '→ Early violets along the old stone wall by the mill',
        '→ A patch of wild ginger under the cedar trees',
        '→ White trilliums just past the wooden footbridge',
        '→ A hillside of yellow flowers above the lake',
        '',
        'Watch the clip for a closer look at the blooms ⬇️',
      ].join('\n'),[])},
      {timelineOnly:true,key:'vertical',title:'Portrait video',post:author(ridge,
        'The trail was still covered in snow last week. Today the first flowers are opening by the lake.',[])},
      {timelineOnly:true,key:'solo',title:'Landscape video',post:author(ridge,'We had company at the trailhead.',[])},
      {timelineOnly:true,key:'silent',title:'Video without a caption',post:author(ridge,'',[])},
      {timelineOnly:true,key:'translated-video',title:'Translation with a Community Note',post:{
        ...author(reserve,'The trail is open again. Look for bluebells by the river.',[]),
        original:{lang:'es',text:'El sendero ha reabierto. Busca campanillas junto al río.'},
      }},
      {timelineOnly:true,key:'long-video',title:'Long video caption',post:author(ridge,
        Array.from({length:28},(_,i)=>'Stop '+(i+1)+' · '+landscapes[i%landscapes.length][1]).join('\n'),[])},
      example('motion','GIF inside the quote','Found my new alarm clock.',[],'Good morning from the lookout.',[]),
      example('hidden','Spoiler and quoted photo','A surprise behind the trees.',[1],'Just past the boathouse.',[3]),
    ],
  };
}
