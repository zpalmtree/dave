import assert from 'node:assert/strict';
import test from 'node:test';
import {ComponentType, ContainerComponent, MediaGalleryComponent, MessageFlags, TextDisplayComponent} from 'discord.js';
import {Response} from 'node-fetch';
import {createCanvas, loadImage} from 'canvas';
import {timelineDate} from '../dist/TweetTimeline.js';
import {discordTweetPreview, tweetLinks} from '../dist/TweetTranslation.js';
import {twitterPostFromMessage} from '../dist/TwitterVideo.js';
import {getImageURLsFromMessage} from '../dist/Utilities.js';
import {videoSourcesFromMessages} from '../dist/VideoGeneration.js';

const photo = {type:'photo', url:'https://pbs.twimg.com/media/Example.jpg', alt_text:'At dawn'};
const second = {...photo, url:'https://pbs.twimg.com/media/Other.jpg'};
const video = {type:'video', url:'https://video.twimg.com/ext_tw_video/128/vid/flower.mp4'};
const gif = {type:'gif', url:'https://video.twimg.com/tweet_video/Loop.mp4'};
const main = {id:'101',type:'status',author:{name:'Ridge',screen_name:'ridge'},lang:'en',text:'The view at six.'};
const quote = {...main,id:'125',author:{name:'Notes',screen_name:'notes'},text:'Morning!'};
const links = tweetLinks('https://x.com/ridge/status/101');
const response = status => new Response(JSON.stringify({code:200,status}));
const preview = (fields,translate,options={}) => discordTweetPreview(links,async()=>response({...main,...fields}),translate,true,options);

const black = {theme:'dark',photo:async()=>null};
test('black posts retain the byline, quote and engagement row without a link footer',async()=>{
    const fields={quote,author:{...main.author,verification:{verified:true,type:'individual'}},
        created_timestamp:1142974214,replies:9,reposts:28,likes:1350};
    const result=await preview(fields,undefined,black);
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
    const post=await twitterPostFromMessage(timelineMessage(result),async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response(main);
    });
    assert.equal(post.text,main.text);
    assert.equal(result.files.length,1);
    const png=await loadImage(result.files[0].attachment);
    // Two one-line posts, 12px gap, 40px timestamp row and 48px interaction row, at 2x.
    assert.deepEqual([png.width,png.height],[1196,554]);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    const pixel=(x,y)=>Buffer.from(ctx.getImageData(x*2,y*2,1,1).data).toString('hex').slice(0,6);
    assert.equal(pixel(0,0),'000000');
    assert.equal(pixel(36,18),'2f3336');
    assert.equal(pixel(35,60),'000000');
    assert.equal(pixel(16,140),'2f3336');
    assert.equal(pixel(17,140),'000000');
    assert.equal(pixel(140,101),'2f3336');
    assert.equal(pixel(140,176),'2f3336');
    assert.equal(pixel(140,229),'2f3336');
    assert.match(result.files[0].description,/Replies 9 · Reposts 28 · Likes 1,350\n\nQuoting/);
    const blue=p=>{let n=0;for(let i=0;i<p.length;i+=4)if(p[i+2]>200&&p[i]<80)n++;return n;};
    assert.ok(blue(ctx.getImageData(125,22,500,42).data)>0);
    const unverified=await preview({...fields,author:main.author},undefined,black);
    ctx.drawImage(await loadImage(unverified.files[0].attachment),0,0);
    assert.equal(blue(ctx.getImageData(125,22,500,42).data),0);
    assert.equal(timelineDate(1142974214),'Mar 21, 2006');
    assert.equal(timelineDate(1142974214000),'');
    assert.equal(timelineDate(undefined),'');
});

function timelineMessage(payload) {
    return {author:{id:'bot'},client:{user:{id:'bot'}},content:'',embeds:[],attachments:new Map(),
        components:payload.components.map(c=>c.type===ComponentType.MediaGallery
            ? new MediaGalleryComponent(c) : new TextDisplayComponent(c))};
}

async function swatch(color,height=16) {
    const canvas=createCanvas(32,height);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=color;
    ctx.fillRect(0,0,32,height);
    return loadImage(canvas.toBuffer('image/png'));
}

async function cardPixels(result) {
    assert.equal(result.files.length,1);
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
    return filePixels(result.files[0]);
}

async function filePixels(file) {
    const png=await loadImage(file.attachment);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    return {png,pixel:(x,y)=>Buffer.from(ctx.getImageData(2*x,2*y,1,1).data).toString('hex').slice(0,6)};
}

test('larger black post and quote text wrap while preserving card and photo widths',async()=>{
    const text='We left before sunrise and still had to walk the last few miles in the rain.';
    const pair=await preview({text,quote:{...quote,text}},undefined,black);
    const {png}=await cardPixels(pair);
    // The post and quote each wrap once, with no timestamp when unavailable.
    assert.deepEqual([png.width,png.height],[1196,554+2*(25+22-40)]);
    const detail=await preview({text,created_timestamp:1142974214,media:{all:[photo]}},
        undefined,{...black,photo:()=>swatch('red')});
    const {png:card,pixel}=await cardPixels(detail);
    // The photo post needs one more 25px line without changing the image width.
    assert.deepEqual([card.width,card.height],[1196,968+2*25]);
    assert.equal(pixel(20,140),'ff0000');
    assert.equal(pixel(578,140),'ff0000');
});

test('single photos fill the post below the caption and replies can still resolve the original',async()=>{
    const result=await preview({media:{all:[photo]},created_timestamp:1142974214,views:7451,bookmarks:73},
        undefined,{...black,photo:()=>swatch('red')});
    const {png,pixel}=await cardPixels(result);
    assert.deepEqual([png.width,png.height],[1196,968]);
    assert.equal(pixel(8,180),'000000');
    assert.equal(pixel(20,180),'ff0000');
    assert.equal(pixel(580,180),'ff0000');
    assert.equal(pixel(20,436),'2f3336');
    assert.equal(result.files[0].description,'Ridge @ridge\nThe view at six.\nAt dawn\n3:50 PM · Mar 21, 2006 · 7,451 views · Bookmarks 73');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo.url+'?name=orig']);
});

test('a photo stays with its author inside the post or quote and replies select the original',async()=>{
    const red=await swatch('red'),blue=await swatch('blue');
    const options={...black,photo:async url=>url.startsWith(photo.url)?red:blue};
    for (const [own,quoted] of [[true,false],[false,true],[true,true]]) {
        const result=await preview({media:{all:own?[photo]:[]},
            quote:{...quote,media:{all:quoted?[second]:[]}}},undefined,options);
        const {pixel}=await cardPixels(result);
        const quoteTop=own?396:101;
        if(own) assert.equal(pixel(20,180),'ff0000');
        assert.equal(pixel(16,quoteTop+40),'2f3336');
        if(quoted) {
            assert.equal(pixel(20,quoteTop+150),'000000');
            assert.equal(pixel(40,quoteTop+150),'0000ff');
        }
        const msg=timelineMessage(result);
        const originals=[own&&photo,quoted&&second].filter(Boolean).map(p=>p.url+'?name=orig');
        assert.deepEqual(getImageURLsFromMessage(msg),originals);
        const source=await twitterPostFromMessage(msg,async endpoint=>{
            assert.equal(endpoint,'https://api.fxtwitter.com/2/status/'+(own?'101':'125'));
            return response({media:{photos:[own?photo:second]}});
        });
        assert.equal(source.image.url,own?photo.url:second.url);
    }
});

test('two photos stay side by side above a quoted thumbnail with all originals accessible in order',async()=>{
    const third={...photo,url:'https://pbs.twimg.com/media/Third.png?name=orig',alt_text:'Trail map'};
    const urls=[photo.url+'?name=orig',second.url+'?name=orig',third.url];
    const images=await Promise.all([swatch('red',32),swatch('blue',32),swatch('lime')]);
    const sizes=[];
    const result=await preview({author:{name:'林晓东',screen_name:'ridge'},media:{all:[photo,second]},
        quote:{...quote,media:{all:[third]},card:{url:'https://example.org/map'}},
        created_timestamp:1142974214,views:321},undefined,
        {...black,photo:async(url,size)=>{sizes.push(size);return images[urls.indexOf(url)]}});
    const {png,pixel}=await cardPixels(result);
    assert.deepEqual(sizes,['medium','medium','large']);
    assert.equal(pixel(100,170),'ff0000');
    assert.equal(pixel(490,170),'0000ff');
    assert.equal(pixel(16,430),'2f3336');
    assert.equal(pixel(500,440),'00ff00');
    assert.equal(pixel(20,png.height/2-48),'2f3336');
    assert.match(result.files[0].description,/林晓东 @ridge.*321 views.*Quoting Notes.*Trail map/s);
    assert.doesNotMatch(JSON.stringify(result.components),/example\.org|View post|Open quoted image/);
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),urls);
});

async function article(edge,dark=false,height=400) {
    const canvas=createCanvas(400,height);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=edge;
    ctx.fillRect(0,0,400,height);
    ctx.fillStyle=dark?'black':'white';
    ctx.fillRect(4,4,392,height-8);
    ctx.fillStyle=dark?'white':'black';
    ctx.font='16px "Liberation Sans"';
    for(let y=32;y<height-12;y+=28) ctx.fillText('A new walking route connects the two trails.',16,y);
    return loadImage(canvas.toBuffer('image/png'));
}

test('article images use two full-width panels before the quote, including all four corners of each article',async()=>{
    const next={...second,alt_text:'Update'};
    const third={...photo,url:'https://pbs.twimg.com/media/Map.jpg',alt_text:'Trail map'};
    const urls=[photo,next,third].map(p=>p.url+'?name=orig');
    const images=await Promise.all([article('red'),article('blue'),swatch('lime')]);
    const result=await preview({media:{all:[photo,next]},quote:{...quote,media:{all:[third]}}},undefined,
        {...black,photo:async url=>images[urls.indexOf(url)]});
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.MediaGallery]);
    assert.equal(new Set(result.files.map(f=>f.name)).size,2);
    const [a,b]=await Promise.all(result.files.map(filePixels));
    for(const [panel,top,color] of [[a,101,'ff0000'],[b,0,'0000ff']]) {
        assert.equal(panel.png.width,1196);
        for(const x of [16,581]) for(const y of [top,top+565]) assert.equal(panel.pixel(x,y),color);
    }
    assert.equal(a.png.height,1334);
    // Sample the very last and first physical pixels on either side of the seam.
    assert.equal(a.pixel(299,(a.png.height-1)/2),'ff0000');
    assert.equal(b.pixel(299,0),'0000ff');
    assert.equal(b.pixel(16,620),'2f3336');
    assert.equal(b.pixel(500,630),'00ff00');
    assert.match(result.files[0].description,/Ridge @ridge.*At dawn/s);
    assert.doesNotMatch(result.files[0].description,/Update|Quoting/);
    assert.match(result.files[1].description,/Ridge @ridge\nUpdate\n\nQuoting Notes.*Trail map/s);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),urls);
    await assert.rejects(twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[photo,next]}});
    }),/multiple photos/);
});

test('a dark screenshot in the second position splits a quoted pair and preserves its owner',async()=>{
    const result=await preview({quote:{...quote,media:{all:[photo,second]}}},undefined,
        {...black,photo:async url=>url.startsWith(photo.url)?swatch('red',32):article('blue',true)});
    assert.equal(result.files.length,2);
    assert.match(result.files[1].description,/^Quoting Notes @notes\nAt dawn/);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[photo.url+'?name=orig',second.url+'?name=orig']);
    await assert.rejects(twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response({media:{photos:[photo,second]}});
    }),/multiple photos/);
});

test('different aspect ratios fit inside a photo pair and oversized articles keep the native gallery',async()=>{
    const canvas=createCanvas(32,128);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='red';
    ctx.fillRect(0,0,32,128);
    ctx.fillStyle='blue';
    ctx.fillRect(0,8,32,112);
    const tall=await loadImage(canvas.toBuffer('image/png'));
    const pair=first=>preview({media:{all:[photo,second]}},undefined,
        {...black,photo:async url=>url.startsWith(photo.url)?first:swatch('lime')});
    const {pixel}=await cardPixels(await pair(tall));
    assert.deepEqual([104,210,348].map(y=>pixel(100,y)),['ff0000','0000ff','ff0000']);
    const result=await pair(await article('red',false,1400));
    assert.deepEqual(result.components[1].items.map(i=>i.media.url),[photo.url,second.url]);
});

test('three and four image grids keep their tile and reply order inside a quote',async()=>{
    const tiles=await Promise.all(['red','blue','lime','yellow'].map(c=>swatch(c)));
    for(const count of [3,4]) {
        const items=Array.from({length:count},(_,i)=>({...photo,url:'https://pbs.twimg.com/media/Tile'+i+'.jpg'}));
        const result=await preview({quote:{...quote,media:{all:items}}},undefined,
            {...black,photo:async url=>tiles[items.findIndex(item=>url.startsWith(item.url))]});
        const {pixel}=await cardPixels(result);
        assert.deepEqual([pixel(150,230),pixel(470,230),pixel(150,400),pixel(470,400)],count===3
            ? ['ff0000','0000ff','ff0000','00ff00'] : ['ff0000','0000ff','00ff00','ffff00']);
        const msg=timelineMessage(result);
        assert.deepEqual(getImageURLsFromMessage(msg),items.map(i=>i.url+'?name=orig'));
        await assert.rejects(twitterPostFromMessage(msg,async endpoint=>{
            assert.ok(endpoint.endsWith('/125'));
            return response({media:{photos:items}});
        }),/multiple photos/);
    }
});

test('one failed tile preserves the entire native gallery without broken image links',async()=>{
    const result=await preview({media:{all:[photo,second]},quote},undefined,
        {...black,photo:async url=>url.startsWith(photo.url)?swatch('red'):null});
    assert.equal(result.files.length,2);
    assert.deepEqual(result.components[1].items.map(i=>i.media.url),[photo.url,second.url]);
    assert.ok(result.components.every(c=>c.type===ComponentType.MediaGallery));
});

test('spoilers and mixed media skip photo downloads, and tall images fall back intact',async()=>{
    let calls=0;
    const options={...black,photo:()=>{calls++;return swatch('red',128);}};
    for(const fields of [{possibly_sensitive:true},{media:{all:[photo,second,gif]}},{quote:{...quote,media:{all:[video]}}},
        {quote:{...quote,possibly_sensitive:true,media:{all:[second]}}}]) {
        const result=await preview({media:{all:[photo]},...fields},undefined,options);
        assert.equal(result.components[1].items[0].media.url,photo.url);
        assert.ok(result.components.every(c=>c.type===ComponentType.MediaGallery));
    }
    assert.equal(calls,0);
    const tall=await preview({media:{all:[photo]}},undefined,options);
    assert.equal(calls,1);
    assert.equal(tall.components[1].items[0].media.url,photo.url);
    assert.ok(tall.components.every(c=>c.type===ComponentType.MediaGallery));
});

test('failed photo loads keep native galleries under their owners, including a quoted photo',async()=>{
    for (const own of [true,false]) {
        const result=await preview({media:{all:own?[photo]:[]},quote:{...quote,media:{all:[second]}}},undefined,black);
        assert.equal(result.files.length,own?2:1);
        assert.equal(result.components.at(-1).items[0].media.url,second.url);
        if(own)assert.equal(result.components[1].items[0].media.url,photo.url);
        const msg=timelineMessage(result);
        assert.deepEqual(getImageURLsFromMessage(msg),own?[photo.url,second.url]:[second.url]);
        const source=await twitterPostFromMessage(msg,async endpoint=>{
            assert.equal(endpoint,'https://api.fxtwitter.com/2/status/'+(own?'101':'125'));
            return response({media:{photos:[own?photo:second]}});
        });
        assert.equal(source.image.url,own?photo.url:second.url);
    }
});

test('black cards separate batched posts without a footer and keep spoilers hidden', async()=>{
    const list=tweetLinks('https://x.com/ridge/status/101 https://x.com/ridge/status/102');
    const result=await discordTweetPreview(list,async url=>response({...main,id:url.split('/').at(-1),
        possibly_sensitive:url.endsWith('101'),media:{all:[url.endsWith('101')?photo:second]}}),undefined,true,black);
    const message=timelineMessage(result);
    assert.equal(result.components[1].items[0].spoiler,true);
    assert.deepEqual(getImageURLsFromMessage(message),[second.url]);
    await assert.rejects(twitterPostFromMessage(message,async()=>assert.fail()),/exactly one/);
});

test('Discord attachment URLs preserve originals and skip the preview even after a restart',async()=>{
    const items=[{...photo,url:'https://pbs.twimg.com/media/OwN-1_?format=png&name=small'},second];
    const result=await preview({media:{all:items},quote:{...quote,media:{all:[photo]}}},undefined,
        {...black,photo:async url=>url.includes('OwN')?article('red'):swatch('blue',32)});
    const attachments=result.files.map((f,i)=>({name:f.name,contentType:'image/png',
        url:'https://cdn.discordapp.com/attachments/123/45'+i+'/'+f.name+'?ex=abc'}));
    assert.equal(attachments.length,2);
    result.components.forEach((part,i)=>{part.items[0].media.url=attachments[i].url;});
    const msg=timelineMessage(result);
    msg.attachments=new Map(attachments.map(a=>[a.name,a]));
    assert.deepEqual(getImageURLsFromMessage(msg),['https://pbs.twimg.com/media/OwN-1_.png?name=orig',
        second.url+'?name=orig',photo.url+'?name=orig']);
    assert.deepEqual(getImageURLsFromMessage(msg,undefined,{includeEmbeds:false}),[]);
    const user={...msg,author:{id:'other'}};
    assert.deepEqual(getImageURLsFromMessage(user),attachments.map(a=>a.url));
    assert.equal(await twitterPostFromMessage(user,async()=>assert.fail()),null);
});

test('a long CDN key falls back to a native gallery and cannot start a new post',async()=>{
    const long={...photo,url:'https://pbs.twimg.com/media/'+'a'.repeat(226)+'.png'};
    const named={...photo,url:'https://pbs.twimg.com/media/x-post-0-123.png'};
    const result=await preview({media:{all:[named,long]}},undefined,{...black,photo:()=>swatch('red')});
    assert.equal(result.components.length,2);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[named.url,long.url]);
    await assert.rejects(twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[named,long]}});
    }),/multiple photos/);
});

test('older black cards with link footers still resolve their original images and quote owner',async()=>{
    const msg=timelineMessage({components:[
        {type:ComponentType.MediaGallery,items:[{media:{url:'attachment://x-caption-0-1-125.png'}}]},
        {type:ComponentType.TextDisplay,content:'-# [View post](https://x.com/ridge/status/101)  ·  '+
            '[View quote](https://x.com/notes/status/125)  ·  [Open quoted image]('+second.url+'?name=orig)'},
    ]});
    assert.deepEqual(getImageURLsFromMessage(msg),[second.url+'?name=orig']);
    const source=await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response({media:{photos:[second]}});
    });
    assert.equal(source.image.url,second.url);
});

test('two videos share one numbered quote card and one playable gallery even for the same author',async()=>{
    const clip={...video,alt_text:'A flower opening'};
    const other={type:'video',formats:[{bitrate:100,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'}]};
    const fields={media:{all:[clip]},quote:{...quote,author:main.author,media:{all:[other]}}};
    const payload=await preview(fields,undefined,black);
    assert.equal(payload.files.length,1);
    assert.deepEqual(payload.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.MediaGallery]);
    const [card,gallery]=payload.components;
    assert.equal(card.items[0].description,'Ridge @ridge\nVideo 1\nThe view at six.\n\nQuoting Ridge @ridge\nVideo 2\nMorning!');
    assert.deepEqual(gallery.items.map(i=>i.media.url),[clip.url,other.formats[0].url]);
    assert.deepEqual(gallery.items.map(i=>i.description),['Video 1 · Post\nA flower opening','Video 2 · Quote']);
    const message=timelineMessage(payload);
    assert.deepEqual(getImageURLsFromMessage(message),[]);
    const source=await twitterPostFromMessage(message,async endpoint=>{
        assert.equal(endpoint,'https://api.fxtwitter.com/2/status/101');
        return response({media:{videos:[clip]}});
    });
    assert.equal(source.clip.clip_url,clip.url);
    const hidden=await preview({...fields,quote:{...fields.quote,possibly_sensitive:true}},undefined,black);
    assert.deepEqual(hidden.components[1].items.map(i=>i.spoiler),[false,true]);
    const original=await preview(fields);
    assert.equal(original.files.length,2);
    assert.deepEqual(original.components[0].components.map(c=>c.items?.length),[1,1,1,1,undefined]);
});

test('paired clips show the outer post timestamp and counts once, with no extra Discord attachment',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    const fields={media:{all:[video]},created_timestamp:1142974214,
        views:7451,replies:18,reposts:49,likes:1320,bookmarks:73,
        quote:{...quote,media:{all:[other]},views:99999,likes:9000}};
    const result=await preview(fields,undefined,black);
    const [card,gallery]=result.components;
    assert.equal(result.files.length,1);
    const png=await loadImage(result.files[0].attachment);
    assert.equal(png.height,554);
    assert.equal(card.items[0].description,'Ridge @ridge\nVideo 1\nThe view at six.\n'+
        '3:50 PM · Mar 21, 2006 · 7,451 views · Replies 18 · Reposts 49 · Likes 1,320 · Bookmarks 73\n\n'+
        'Quoting Notes @notes\nVideo 2\nMorning!');
    assert.deepEqual(gallery.items.map(i=>i.media.url),[video.url,other.url]);
    assert.equal(result.components.length,2);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    // Date, view count, then five icons on one line under the divider.
    const ink=(x,y,w,h)=>ctx.getImageData(2*x,2*y,2*w,2*h).data.some((v,i)=>i%4===0&&v>75);
    assert.ok(ink(16,189,140,27));
    assert.ok(ink(222,189,146,27));
    for(const x of [16,152,288,424,560]) assert.ok(ink(x,241,22,24));
    const missing=await preview({...fields,views:-1,bookmarks:null,reposts:1.5,created_timestamp:1142974214000},undefined,black);
    assert.equal((await loadImage(missing.files[0].attachment)).height,474);
    assert.doesNotMatch(missing.files[0].description,/views|Bookmarks|Reposts|2006/);
    assert.match(missing.files[0].description,/Replies 18 · Likes 1,320/);
});

test('long video posts keep both clips together when the full footer would force a split',async()=>{
    const quoted={...quote,media:{all:[{...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'}]}};
    for(const count of [20,22]) {
        const text=Array(count).fill('Six at dawn.').join('\n');
        const result=await preview({text,quote:quoted,media:{all:[video]},views:412},undefined,black);
        assert.equal(result.files.length,1);
        assert.equal(result.components[1].items.length,2);
        assert.ok(result.files[0].description.includes(text+'\n412 views'));
        assert.match(result.files[0].description,/Quoting Notes @notes\nVideo 2/);
        assert.ok((await loadImage(result.files[0].attachment)).height<=1280);
    }
});

test('unpaired clips, GIFs, multiple attachments and long captions stay with their own galleries',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    for(const [text,items] of [[main.text,[]],[main.text,[{...gif,type:'video'}]],
        [main.text,[photo,other]],['Over the hills. '.repeat(35),[other]]]) {
        const quoted={...quote,text,media:{all:items}};
        const result=await preview({text,media:{all:[video]},quote:quoted},undefined,black);
        assert.equal(result.files.length,2);
        assert.equal(result.components[1].items[0].media.url,video.url);
        assert.equal(result.components[3]?.items?.length??0,items.length);
        for(const file of result.files) assert.doesNotMatch(file.description,/Video [12]/);
    }
});

test('text-only quotes share a compact PNG with a single source footer',async()=>{
    const result=await preview({quote});
    const [card]=result.components;
    assert.equal(card.accent_color,undefined);
    assert.equal(result.files.length,1);
    const [image,footer]=card.components;
    assert.equal(card.components.length,2);
    assert.equal(image.items[0].media.url,'attachment://'+result.files[0].name);
    assert.equal(image.items[0].description,'Ridge @ridge\nThe view at six.\n\nQuoting Notes @notes\nMorning!');
    assert.equal(footer.content,'-# [View post](https://x.com/ridge/status/101)  ·  [View quote](https://x.com/notes/status/125)');
    const png=await loadImage(result.files[0].attachment);
    assert.equal(png.width,964);
    assert.ok(png.height<300);
});

test('a long text-only pair keeps both accessible descriptions when one would overflow',async()=>{
    const text='The trees beside the lake. '.repeat(21).trim();
    const result=await preview({text,quote:{...quote,text}});
    assert.equal(result.files.length,2);
    for (const file of result.files) {
        assert.ok(file.description.endsWith(text));
        assert.ok(file.description.length<=1024);
    }
    assert.equal(result.components[0].components.at(-1).type,ComponentType.TextDisplay);
});

test('hybrid preview keeps original media in author order and groups source links below it',async()=>{
    const result = await preview({text:'The *view* at six. https://example.org/trail',media:{all:[photo]},
        quote:{...quote,lang:'fr',text:'Bonjour !',card:{url:'https://field.test/path_(a)'},media:{all:[video,second]}}},
        async ()=>'Good morning! https://invented.test/');
    assert.equal(result.flags,MessageFlags.IsComponentsV2);
    assert.deepEqual(result.allowedMentions.parse,[]);
    assert.equal(result.embeds,undefined);
    assert.equal(result.components[0].accent_color,undefined);
    const parts = result.components[0].components;
    const {MediaGallery:gallery,TextDisplay:line} = ComponentType;
    assert.deepEqual(parts.map(p=>p.type),[gallery,gallery,gallery,gallery,line]);
    assert.equal(parts[4].content,'-# [View post](https://x.com/ridge/status/101)  ·  [example.org](https://example.org/trail)'+
        '  ·  [View quote](https://x.com/notes/status/125)  ·  [field.test](https://field.test/path_%28a%29)');
    assert.equal(parts[1].items[0].media.url,photo.url);
    assert.equal(parts[1].items[0].description,photo.alt_text);
    assert.deepEqual(parts[3].items.map(item=>item.media.url),[video.url,second.url]);
    assert.deepEqual(result.files.map(f=>f.description),['Ridge @ridge\nThe *view* at six.','Quoting Notes @notes\nGood morning!']);
    for (const [index,file] of result.files.entries()) {
        assert.equal(parts[index*2].items[0].media.url,'attachment://'+file.name);
        assert.equal(parts[index*2].items[0].description,file.description);
        const image=await loadImage(file.attachment);
        assert.equal(image.width,964);
        assert.ok(image.height<300);
    }
});

test('external links stay with their caption, without trailing prose, duplicate cards or X media links',async()=>{
    const result=await preview({
        text:'See https://field.test/map. More here (https://notes.test/sun). https://x.com/notes/status/125 https://t.co/someMedia',
        card:{url:'https://field.test/map'},quote,
    });
    assert.equal(result.components[0].components[1].content,
        '-# [View post](https://x.com/ridge/status/101)  ·  [field.test](https://field.test/map)  ·  [notes.test](https://notes.test/sun)'+
        '  ·  [View quote](https://x.com/notes/status/125)');
});

test('GIF loop, spoilers, missing quote, missing avatar and unsafe links retain safe behavior',async()=>{
    const payload=await preview({text:'',possibly_sensitive:true,media:{all:[gif]},card:{url:'javascript:alert(1)'},
        author:{...main.author,avatar_url:'https://bad.test/avatar.jpg'},quote:{type:'tombstone'}},
        undefined,{avatar:async()=>assert.fail('invalid avatar')});
    const [,media,notice,links]=payload.components[0].components;
    assert.doesNotMatch(links.content,/javascript:/);
    assert.equal(media.items[0].media.url,'https://gif.fxtwitter.com/tweet_video/Loop.webp');
    assert.equal(media.items[0].spoiler,true);
    assert.match(notice.content,/Quoted post unavailable/);
    assert.equal((await preview({media:{all:[{...photo,url:'https://bad.test/a.jpg'}]}})),null);
});

test('hybrid batches have unique attachments, and fallback does not refetch or retranslate',async()=>{
    const list=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const payload=await discordTweetPreview(list,async url=>response({...main,id:url.split('/').at(-1),media:{all:[photo]},
        quote:{...quote,media:{all:[second]}}}),undefined,true,{});
    assert.equal(new Set(payload.files.map(f=>f.name)).size,8);
    assert.equal(payload.components.reduce((n,c)=>n+c.components.length+1,0),24);
    let requests=0,translations=0;
    const fallback=await discordTweetPreview(links,async()=>{requests++;return response({...main,lang:'es'});},
        async()=>{translations++;return 'Word '.repeat(300);},true,{});
    assert.equal(fallback.files,undefined);
    assert.equal(fallback.embeds.length,1);
    assert.equal(requests,1);
    assert.equal(translations,1);
    const unchanged=await discordTweetPreview(links,async()=>response({...main,quote}));
    assert.equal(unchanged.files,undefined);
    assert.ok(unchanged.embeds[0].description.includes('Quoting'));
});

test('media replies skip caption PNGs, preserve other uploads and prefer the actual gallery owner',async()=>{
    for (const own of [false,true]) for (const legacy of [false,true]) {
        const mainPhotos = own?[photo]:[];
        const result=await preview({media:{all:mainPhotos},quote:{...quote,media:{all:[second]}}});
        const attachments=result.files.map(f=>({name:f.name,size:f.attachment.length,contentType:'image/png',
            url:'https://cdn.discordapp.com/attachments/123/456/'+f.name+'?ex=abc'}));
        if (legacy) {
            const parts=result.components[0].components;
            const footer=parts.pop();
            const captions=parts.filter(part=>part.items[0].media.url.startsWith('attachment://'));
            const sources=footer.content.slice(3).split('  ·  ');
            captions.forEach((part,i)=>{
                part.items[0].media.url=attachments[i].url;
                parts.splice(parts.indexOf(part)+1,0,{type:ComponentType.TextDisplay,content:'-# '+sources[i]});
            });
        }
        const components=result.components.map(c=>new ContainerComponent(c));
        const message={author:{id:'bot'},client:{user:{id:'bot'}},content:'',components,embeds:[],
            attachments:new Map(attachments.map(a=>[a.name,a]))};
        assert.deepEqual(getImageURLsFromMessage(message),[...mainPhotos,second].map(p=>p.url));
        assert.deepEqual(getImageURLsFromMessage(message,undefined,{includeEmbeds:false}),[]);
        const original=own?photo:second;
        const request=async endpoint=>{
            assert.equal(endpoint,'https://api.fxtwitter.com/2/status/'+(own?'101':'125'));
            return response({media:{photos:[original]}});
        };
        const command={content:'animate',attachments:new Map(),embeds:[]};
        const source=await videoSourcesFromMessages(command,message,false,m=>twitterPostFromMessage(m,request));
        assert.equal(source.image.url,original.url);
        const user={...message,author:{id:'other'}};
        assert.deepEqual(getImageURLsFromMessage(user),attachments.map(a=>a.url));
    }
});
