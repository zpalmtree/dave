import assert from 'node:assert/strict';
import test from 'node:test';
import {ComponentType, ContainerComponent, MediaGalleryComponent, MessageFlags, TextDisplayComponent} from 'discord.js';
import {Response} from 'node-fetch';
import {createCanvas, loadImage} from 'canvas';
import {font, lines, needsNativePhotoText, renderTweetAlbum, renderTweetCaption} from '../dist/TweetCaption.js';
import {attachTweetMedia,discordVideoBytes,tweetUploadBytes} from '../dist/TweetMedia.js';
import {timelineDate} from '../dist/TweetTimeline.js';
import {discordTweetPreview, tweetLinks, tweetReaderSections} from '../dist/TweetTranslation.js';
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

// Opt into transcripts for the browser fixtures. Discord tests below use the production default.
const black = {theme:'dark',descriptions:true,photo:async()=>null};
test('timeline ages use elapsed time across midnight and revert to New York dates at 24 hours',()=>{
    const now=Date.parse('2026-12-17T04:30:00Z');
    for(const [seconds,label] of [[0,'now'],[1,'1s'],[59,'59s'],[60,'1m'],[3599,'59m'],
        [3600,'1h'],[12*3600+90,'12h'],[86399,'23h'],[86400,'Dec 15']]) {
        assert.equal(timelineDate(now/1000-seconds,now),label);
    }
    const newYear=Date.parse('2027-01-01T06:00:00Z');
    assert.equal(timelineDate(newYear/1000-7200,newYear),'2h');
    assert.equal(timelineDate(newYear/1000-86400,newYear),'Dec 31, 2026');
});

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
    // One-line post (86), quote (90), padding (12) and timeline actions (32) at 2x.
    assert.deepEqual([png.width,png.height],[1196,440]);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    const pixel=(x,y)=>Buffer.from(ctx.getImageData(x*2,y*2,1,1).data).toString('hex').slice(0,6);
    assert.equal(pixel(0,0),'000000');
    assert.equal(pixel(36,18),'2f3336');
    assert.equal(pixel(35,60),'000000');
    assert.equal(pixel(64,110),'2f3336');
    assert.equal(pixel(65,110),'000000');
    assert.equal(pixel(140,86),'2f3336');
    assert.equal(pixel(140,175),'2f3336');
    assert.equal(pixel(140,188),'000000');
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
            ? new MediaGalleryComponent(c) : c.type===ComponentType.Container ? new ContainerComponent(c)
            : c.type===ComponentType.Separator ? c : new TextDisplayComponent(c))};
}

function playerFrame(message) {
    assert.deepEqual(message.components.map(c=>c.type),[ComponentType.Container]);
    assert.equal(message.components[0].accent_color,undefined);
    return message.components[0].components;
}

function uploadedMessage(card) {
    const files=new Map(card.files.map(f=>[f.name,{name:f.name,size:f.attachment.length,
        contentType:f.name.endsWith('.mp4')?'video/mp4':f.name.endsWith('.jpg')?'image/jpeg':'image/png',
        url:'https://cdn.discordapp.com/attachments/123/456/'+f.name+'?ex=abc'}]));
    const components=structuredClone(card.components);
    for(const part of playerFrame({components})) for(const {media} of part.items??[]) {
        if(media.url.startsWith('attachment://')) media.url=files.get(media.url.slice('attachment://'.length)).url;
    }
    return {...timelineMessage({components}),attachments:files};
}

test('a photo above a translated quote travels with both bylines and replies still find the original',async()=>{
    const item={...photo,width:1320,height:1318};
    const card=await preview({media:{all:[item]},quote:{...quote,lang:'zh',text:'早安！'}},async()=>'Good morning!',black);
    const bytes=createCanvas(16,16).toBuffer('image/jpeg');
    const calls=[];
    const sent=await attachTweetMedia(card,async(url,options)=>{
        calls.push({url,options});
        return new Response(bytes,{headers:{'content-type':'image/jpeg','content-length':String(bytes.length)}});
    });
    const original=photo.url+'?name=orig';
    assert.deepEqual(calls.map(c=>c.url),[original]);
    assert.equal(calls[0].options.redirect,'error');
    assert.ok(calls[0].options.signal);
    assert.equal(calls[0].options.size,8*1024*1024-card.files.reduce((n,f)=>n+f.attachment.length,0));
    assert.equal(sent.files.length,3);
    assert.deepEqual(sent.files.at(-1).attachment,bytes);
    assert.equal(playerFrame(card)[2].items[0].media.url,original);
    const expected=structuredClone(card.components);
    expected[0].components[2].items[0].media.url='attachment://'+sent.files.at(-1).name;
    assert.deepEqual(sent.components,expected);
    const msg=uploadedMessage(sent);
    assert.deepEqual(getImageURLsFromMessage(msg),[original]);
    assert.deepEqual(getImageURLsFromMessage(msg,undefined,{includeEmbeds:false}),[]);
    assert.equal(getImageURLsFromMessage({...msg,author:{id:'human'}}).length,3);
});

test('partial gallery uploads keep the original order and share one deadline',async()=>{
    const items=[photo,second].map(p=>({...p,width:800,height:1600}));
    const card=await preview({media:{all:items},quote},undefined,black);
    const signals=[];
    const sent=await attachTweetMedia(card,async(url,{signal})=>{
        signals.push(signal);
        if(url.startsWith(photo.url)) throw new Error('Timed out');
        return new Response(createCanvas(8,8).toBuffer('image/jpeg'),{headers:{'content-type':'image/jpeg'}});
    });
    assert.equal(signals.length,2);
    assert.equal(signals[0],signals[1]);
    assert.equal(sent.files.length,card.files.length+1);
    assert.deepEqual(getImageURLsFromMessage(uploadedMessage(sent)),items.map(p=>p.url+'?name=orig'));
});

test('a small quoted MP4 stays playable as an attachment and video replies keep its post text',async()=>{
    const fields={...quote,media:{all:[video],videos:[video]}};
    const card=await preview({quote:fields},undefined,black);
    const sent=await attachTweetMedia(card,async()=>new Response(Buffer.from('clip'),{headers:{'content-type':'video/mp4'}}));
    assert.match(playerFrame(sent).at(-1).items[0].media.url,/^attachment:\/\/x-media-\d+\.mp4$/);
    const message=uploadedMessage(sent);
    const command={content:'animate',attachments:new Map(),embeds:[]};
    const source=await videoSourcesFromMessages(command,message,false,m=>twitterPostFromMessage(m,async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response(fields);
    }));
    assert.equal(source.image.clip_url,video.url);
    assert.equal(source.postText,quote.text);
});

test('failed, oversized or invalid media keep their URL and hidden or looping media are never fetched',async()=>{
    const card=await preview({media:{all:[video]}},undefined,black);
    for(const headers of [{'content-type':'text/html'},{'content-type':'video/mp4','content-length':'9000000'},
        {'content-type':'video/mp4','content-length':'50'}]) {
        assert.equal(await attachTweetMedia(card,async()=>new Response(Buffer.from('clip'),{headers})),card);
    }
    let calls=0;
    for(const skipped of [await preview({media:{all:[video]},possibly_sensitive:true},undefined,black),
        await preview({media:{all:[gif]}},undefined,black),{...card,files:Array(10).fill(card.files[0])}]) {
        assert.equal(await attachTweetMedia(skipped,async()=>{calls++;}),skipped);
    }
    assert.equal(calls,0);
});

async function captionBackground(file) {
    const img=await loadImage(file.attachment);
    const ctx=createCanvas(1,1).getContext('2d');
    ctx.drawImage(img,0,0);
    return Buffer.from(ctx.getImageData(0,0,1,1).data).toString('hex');
}

async function swatch(color,height=16) {
    const canvas=createCanvas(32,height);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=color;
    ctx.fillRect(0,0,32,height);
    return loadImage(canvas.toBuffer('image/png'));
}

async function cardHeight(result) {
    const png=await loadImage(result.files[0].attachment);
    return png.height*598/png.width;
}

async function cardPixels(result) {
    assert.equal(result.files.length,1);
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
    const png=await loadImage(result.files[0].attachment);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    const scale=png.width/598;
    return {png,ctx,pixel:(x,y)=>Buffer.from(ctx.getImageData(scale*x,scale*y,1,1).data).toString('hex').slice(0,6)};
}

test('timeline post and quote wrap to the right of the avatar',async()=>{
    const text='We left before sunrise and still had to walk the last few miles in the rain before we reached the lake.';
    const pair=await preview({text,quote:{...quote,text}},undefined,black);
    const {png}=await cardPixels(pair);
    // The post and quote each need three lines, with no timestamp when unavailable.
    assert.deepEqual([png.width,png.height],[1196,440+2*4*31]);
    const detail=await preview({text,created_timestamp:1142974214,media:{all:[photo]}},
        undefined,{...black,photo:()=>swatch('red')});
    const {png:card,pixel}=await cardPixels(detail);
    // The photo post needs two more 31px lines without changing the image width.
    assert.deepEqual([card.width,card.height],[1196,778+2*2*31]);
    assert.equal(pixel(68,175),'ff0000');
    assert.equal(pixel(578,175),'ff0000');
});

test('a crowded author line uses X’s post view with both flags, badge and handle intact',async t=>{
    const author={name:'Jeremy Stamper 🇨🇦 🇺🇦',screen_name:'jeremymstamper',verification:{verified:true,type:'individual'}};
    const created=Date.parse('2026-12-21T16:10:00-05:00')/1000;
    t.mock.method(Date,'now',()=>1000*(created+25*3600));
    const engagement={replies:124,reposts:98,likes:2000,bookmarks:215,views:182100};
    const fields={author,created_timestamp:created,...engagement};
    const result=await preview(fields,undefined,black);
    assert.match(result.files[0].description,/^Jeremy Stamper 🇨🇦 🇺🇦 @jeremymstamper\n/);
    const {png,ctx,pixel}=await cardPixels(result);
    // Stacked header, one normal-size body row, full timestamp and actions.
    assert.equal(png.height,2*(13+54+31+52+48));
    assert.equal(pixel(16,150),'2f3336');
    // A transcript can be complete even when the PNG cuts off the flags.
    const top=ctx.getImageData(128,24,900,53).data;
    assert.ok(top.some((r,i)=>i%4===0 && r>200 && top[i+1]<80 && top[i+2]<80)); // Canada
    assert.ok(top.some((r,i)=>i%4===0 && r>200 && top[i+1]>170 && top[i+2]<80)); // Ukraine
    assert.ok(Buffer.from(top).includes(Buffer.from('1d9bf0ff','hex')));
    const second=Buffer.from(ctx.getImageData(128,78,350,46).data);
    assert.ok(second.includes(Buffer.from('71767bff','hex')));
    const live=await preview(fields,undefined,{theme:'dark'});
    assert.ok(live.files[0].attachment.equals(result.files[0].attachment));
    assert.equal(live.files[0].description,null);
});

test('the rendered width of the name, handle, badge and date determines when to stack',async()=>{
    const author={name:'W'.repeat(15),screen_name:'ridge'};
    const height=async(a,created_timestamp)=>(await cardPixels(await preview({author:a,created_timestamp},undefined,black))).png.height;
    const single=await height(author);
    assert.equal(single,2*(86+32));
    const old=1142974214;
    assert.equal(await height({...author,name:'i'.repeat(15)},old),single);
    assert.ok(await height(author,old)>single);
    assert.ok(await height({...author,screen_name:'wwwwwwwwwwwwwww'})>single);
    assert.equal(await height({...author,screen_name:'wwwwwwww'}),single);
    assert.ok(await height({...author,screen_name:'wwwwwwww',verification:{verified:true}})>single);
});

test('a very wide name wraps before its final flag and keeps the badge on that line',async()=>{
    // Starting the long word on the second line would lose the flag.
    const name='A '+'W'.repeat(43)+' 🇨🇦';
    const author={name,screen_name:'wildlife',verification:{verified:true}};
    const result=await preview({author},undefined,black);
    const {ctx}=await cardPixels(result);
    const row=y=>Buffer.from(ctx.getImageData(128,y,900,40).data);
    const badge=Buffer.from('1d9bf0ff','hex');
    assert.ok(!row(26).includes(badge));
    const second=row(66);
    assert.ok(second.some((r,i)=>i%4===0 && r>200 && second[i+1]<80 && second[i+2]<80));
    assert.ok(second.includes(badge));
    assert.ok(row(106).includes(Buffer.from('71767bff','hex')));
    assert.equal(result.files[0].description,name+' @wildlife\n'+main.text);
});

test('nested quotes, video icons and photo sizing reserve space for the extra author row',async()=>{
    const short={name:'Ridge',handle:'wwwwwwww',text:'The river.',quoted:false};
    const wide={...short,name:'W'.repeat(15)};
    const height=async(...args)=>(await loadImage((await renderTweetCaption(...args)).buffer)).height;
    // The same author fits inline on the main post, but not next to a play icon.
    const reply=await height(wide,black,undefined,short);
    assert.equal(await height({...wide,hasVideo:true},black,undefined,short),reply+2*24);
    const quote=author=>({...author,quoted:true,translatedFrom:'French'});
    const thread=author=>height(short,black,{...quote(author),innerQuote:quote(author)});
    assert.equal(await thread(wide),await thread(short)+2*2*24);
    // X limits a photo to 510px, so only a very long caption makes a card unreadable.
    const gallery=(text,width,height)=>needsNativePhotoText([{caption:{...wide,text,engagement:{}},media:[{width,height}]}]);
    assert.equal(gallery('One line.',518,460),false);
    assert.equal(gallery('One line.',368,1600),false);
    assert.equal(gallery('A long line for the caption. '.repeat(20),518,460),false);
    assert.equal(gallery('One line.\n'.repeat(30),368,1600),true);
});

test('body text on image cards stays legible after fitting the PNG into a phone message column',async()=>{
    // Measure capital letters at chat width, independent of the PNG's device scale.
    for (const [width,fields] of [[356,{}],[356,{author:{name:'W'.repeat(18),screen_name:'wildlife'}}],
        [324,{replying_to:{status:'999'},media:{all:[video]}}]]) {
        const result=await preview({text:'H\nH',...fields},undefined,{theme:'dark'});
        const png=await loadImage(result.files[0].attachment);
        const height=Math.round(png.height*width/png.width);
        const ctx=createCanvas(width,height).getContext('2d');
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(png,0,0,width,height);
        const bands=[];
        for(let y=0;y<height;y++) {
            const row=ctx.getImageData(0,y,width,1).data;
            if(!row.some((v,i)=>i%4===0 && v>150)) continue;
            if(bands.at(-1)?.end!==y) bands.push({start:y});
            bands.at(-1).end=y+1;
        }
        // The two bands after the byline are the two H glyphs.
        const [,first,second]=bands;
        for(const band of [first,second]) assert.ok(band.end-band.start>=9);
        assert.ok(second.start-first.end>=6);
    }
});

test('a wrapped last word or emoji keeps a neighbor without crossing a hard break',()=>{
    const ctx=createCanvas(1,1).getContext('2d');
    ctx.font=font(27);
    const width=ctx.measureText('Look at the lake').width+1;
    for (const end of ['today','⬇️']) {
        assert.deepEqual(lines(ctx,'Look at the lake '+end+'\nNext',width),['Look at the','lake '+end,'Next']);
    }
});

test('wrapped list items align under the first word and the next paragraph resets',()=>{
    const ctx=createCanvas(1,1).getContext('2d');
    ctx.font=font(27);
    const width=ctx.measureText('→ Look at the lake').width+1;
    const indents=[];
    const rows=lines(ctx,'→ Look at the lake today\nNext stop',width,indents);
    assert.deepEqual(rows,['→ Look at the','lake today','Next stop']);
    assert.deepEqual(rows.map((_,i)=>indents[i]??0),[0,ctx.measureText('→ ').width,0]);
    rows.forEach((line,i)=>assert.ok(ctx.measureText(line).width+(indents[i]??0)<=width));
});

test('a standalone video puts the byline, native paragraphs, compact list and player in order',async()=>{
    const text=['Our new guide to the lakeside trail is ready for the weekend.','',
        'Five stops along the way','',...Array(5).fill('→ Wildflowers on the north side of the footbridge'),
        '','Watch the video for a closer look at the trail ⬇️'].join('\n');
    const result=await preview({text,media:{all:[video]}},undefined,black);
    const [caption,intro,list,end,player]=playerFrame(result);
    assert.equal(caption.items[0].description,'Ridge @ridge\nVideo');
    const paragraphs=text.split('\n\n');
    assert.deepEqual([intro,list,end],[paragraphs[0],paragraphs[1]+'\n'+paragraphs[2].replace(/^→ /gm,'- '),paragraphs[3]]
        .map(content=>({type:ComponentType.TextDisplay,content})));
    const png=await loadImage(result.files[0].attachment);
    assert.deepEqual([png.width,png.height],[1024,60]);
    assert.equal(player.items[0].media.url,video.url);
    const source=await twitterPostFromMessage(timelineMessage(result),async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{videos:[video]}});
    });
    assert.equal(source.clip.clip_url,video.url);
});

test('a very long standalone caption keeps a native excerpt and the player',async()=>{
    const text=Array(28).fill('Along the ridge.').join('\n');
    const result=await preview({text,media:{all:[video]}},undefined,black);
    const [,caption,player]=playerFrame(result);
    assert.match(caption.content,/^(Along the ridge\.\n){13}…$/);
    assert.equal(player.items[0].media.url,video.url);
});

test('video headers preserve translation labels and render no duplicate title, body or Community Note',async()=>{
    const post={text:'',lang:'fr',article:{title:'Le sentier',preview_text:'Tournez ici.'},
        media:{all:[video]},community_note:{text:'Porte fermée.'}};
    const result=await preview(post,async()=>'The trail\n\nTurn here.',black);
    const [header,title,body,note,clip]=playerFrame(result);
    assert.equal(header.items[0].description,'Ridge @ridge\nVideo\nTranslated from French');
    assert.deepEqual([title.content,body.content,note.content],['**The trail**','Turn here.','**Community Note**\nPorte fermée.']);
    const expected=await renderTweetCaption({name:'Ridge',handle:'ridge',quoted:false,text:'',translatedFrom:'French'},
        {theme:'dark',videoFrame:true});
    assert.ok(result.files[0].attachment.equals(expected.buffer));
    const png=await loadImage(result.files[0].attachment);
    assert.deepEqual([png.width,png.height],[1024,108]);
    assert.equal(clip.items[0].media.url,video.url);
});

test('native video captions neutralize mentions, Discord formatting and links, and keep spoiler controls',async()=>{
    const post={text:'@everyone **bold** <@123> <#456>\n>>> quote\n-# subtext\n• First\n* Second https://example.org/',
        media:{all:[video]},possibly_sensitive:true,lang:'es'};
    const result=await preview(post,async()=>'',{theme:'dark'});
    const [header,body,clip]=playerFrame(result);
    assert.equal(body.content,'@\u2060everyone \\*\\*bold\\*\\* <\u2060@\u2060123> <\u2060#456>\n\\>>> quote\n\\-# subtext\n- First\n- Second\n[example.org](https://example.org/)');
    assert.deepEqual(result.allowedMentions.parse,[]);
    assert.equal(header.items[0].description,undefined);
    assert.equal(result.files[0].description,null);
    assert.equal(clip.items[0].spoiler,true);
});

test('standalone video batches share Discord text and component limits without losing their players',async()=>{
    const links=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const text=Array.from({length:10},(_,i)=>'Stop '+i+' '+('🌲'.repeat(50))).join('\n\n');
    const result=await discordTweetPreview(links,async url=>response({...main,id:url.split('/').at(-1),
        text,media:{all:[video]},community_note:{text:'Open. '.repeat(120)}}),undefined,true,{theme:'dark'});
    const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
    const body=pieces.map(c=>c.content??'').join('');
    assert.ok(pieces.length<=40 && body.length<=4000 && body.isWellFormed());
    assert.equal(result.files.length,4);
    assert.equal(pieces.filter(c=>c.items?.[0].media.url===video.url).length,4);
    assert.equal(pieces.filter(c=>c.content?.includes('Stop 0')).length,4);
    assert.equal(pieces.filter(c=>c.content?.includes('Community Note')).length,4);
    const short=await preview({text:Array(9).fill('A paragraph.').join('\n\n'),media:{all:[video]}},undefined,black);
    const blocks=playerFrame(short).slice(1,-1);
    assert.equal(blocks.length,6);
    assert.equal(blocks.map(c=>c.content).join('\n\n'),Array(9).fill('A paragraph.').join('\n\n'));
});

test('no empty text component for a silent caption, and no new layout for GIFs or unavailable context',async()=>{
    const fields={media:{all:[video]}};
    const empty=await preview({...fields,text:''},undefined,black);
    assert.deepEqual(playerFrame(empty).map(c=>c.type),[ComponentType.MediaGallery,ComponentType.MediaGallery]);
    for(const other of [{media:{all:[{...gif,type:'video'}]}},{replying_to:{status:'999'}},{quote:{type:'tombstone'}}]) {
        const result=await preview({...fields,...other},undefined,black);
        const [caption,media]=playerFrame(result);
        assert.ok(caption.items[0].description.endsWith(main.text));
        assert.equal(media.type,ComponentType.MediaGallery);
    }
});

test('a 1,023-character quote stops after five of X’s lines on one card without a Discord ALT overlay',async()=>{
    const first='A trail update. '.repeat(20).trim();
    const last='The upper trail has reopened. '.repeat(23).trim();
    const text=(first+'\n\n'+last).padEnd(1023,'!');
    const fields={text:'Look here. '.repeat(15),quote:{...quote,text}};
    const result=await preview(fields,undefined,{theme:'dark'});
    const shown=await preview(fields,undefined,black);
    assert.ok(result.files[0].attachment.equals(shown.files[0].attachment));
    const excerpt=shown.files[0].description.split('Notes @notes\n')[1];
    assert.ok(excerpt.startsWith('A trail update.') && excerpt.endsWith('…'));
    assert.ok(excerpt.length>250 && excerpt.length<=first.length+4);
    assert.equal(result.files[0].description,null);
    assert.equal(result.components[0].items[0].description,undefined);
    const source=await twitterPostFromMessage(timelineMessage(result),async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response(main);
    });
    assert.equal(source.text,main.text);
});

test('very long posts show only the excerpt card, with no button row',async()=>{
    const first=Array(15).fill('Up the ridge.').join('\n');
    const last=Array(15).fill('On the way down.').join('\n');
    const result=await preview({text:'Look here. '.repeat(16),quote:{...quote,text:first+'\n\n'+last}},undefined,black);
    const {png}=await cardPixels(result);
    assert.equal(png.height,440+7*31*2);
    assert.match(result.files[0].description,/Quoting Notes @notes\n(Up the ridge\.\n){4}Up the ridge\.…$/);
    const huge=await preview({text:'a'.repeat(5000)},undefined,black);
    assert.equal(huge.files.length,1);
    // It fills the largest card.
    const {png:full}=await cardPixels(huge);
    assert.ok(full.height>1360*2 && full.height<=1400*2,String(full.height));
    assert.deepEqual(huge.components.map(c=>c.type),[ComponentType.MediaGallery]);
});

test('one frame holds the comment, both selectable captions and the quoted clip',async()=>{
    const fields={likes:22,quote:{...quote,media:{all:[{...video,alt_text:'Trail video'}]}}};
    const visible=await preview(fields,undefined,black);
    assert.deepEqual(visible.files.map(f=>f.description),['Ridge @ridge','Quoting Notes @notes\nVideo']);
    assert.deepEqual(await Promise.all(visible.files.map(captionBackground)),['393a41ff','393a41ff']);
    const liveQuote=await preview(fields,undefined,{theme:'dark'});
    assert.ok(visible.files.every((file,i)=>file.attachment.equals(liveQuote.files[i].attachment)));
    const parts=playerFrame(liveQuote);
    assert.deepEqual(parts.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.TextDisplay,
        ComponentType.MediaGallery,ComponentType.TextDisplay,ComponentType.MediaGallery]);
    const [header,comment,quoted,caption,player]=parts;
    assert.equal(header.items[0].media.url,'attachment://x-post-0-125.png');
    assert.equal(quoted.items[0].media.url,'attachment://x-caption-1-1-125.png');
    assert.equal(comment.content,main.text);
    assert.equal(caption.content,quote.text);
    assert.equal(player.items[0].media.url,video.url);
    const source=await twitterPostFromMessage(timelineMessage(liveQuote),async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response({media:{videos:[video]}});
    });
    assert.equal(source.clip.clip_url,video.url);
    for(const data of [fields,{...fields,media:{all:[video]}},{media:{all:[photo]}},{media:{all:[photo]},possibly_sensitive:true}]) {
        const live=await preview(data,undefined,{theme:'dark',photo:()=>swatch('red')});
        assert.ok(live.files.length>0);
        assert.ok(live.files.every(file=>file.description==null));
        const parts=live.components.flatMap(c=>c.components??c);
        assert.ok(parts.flatMap(c=>c.items??[]).every(item=>item.description===undefined));
    }
});

test('quoted videos keep the comment, translation and note above the quoted byline',async()=>{
    for (const fields of [
        {text:'If you get a chance to walk this trail in the morning, take the turn by the old bridge. Here’s why.'},
        {text:'Looking up 🏔️',community_note:{text:'Watch the crossing.'}},
        {text:'Les falaises au coucher du soleil.',lang:'fr'},
    ]) {
        const result=await preview({...fields,quote:{...quote,text:'Wildflowers in spring.',media:{all:[video]}}},
            async()=>'The cliffs at sunset.',black);
        const parts=playerFrame(result);
        assert.equal(parts[0].items[0].description,'Ridge @ridge'+(fields.lang?'\nTranslated from French':''));
        assert.equal(parts[1].content,fields.lang?'The cliffs at sunset.':fields.text);
        if(fields.community_note) assert.equal(parts[2].content,'**Community Note**\nWatch the crossing.');
        assert.equal(parts.at(-3).items[0].description,'Quoting Notes @notes\nVideo');
        assert.equal(parts.at(-2).content,'Wildflowers in spring.');
        assert.equal(parts.at(-1).items[0].media.url,video.url);
    }
});

test('a quoted video keeps its player and can quote the first author again',async()=>{
    const fields={quote:{...quote,media:{all:[video]},quote:{...main,id:'130',text:'Take the north trail.'}}};
    const result=await preview(fields,undefined,black);
    const [header,body,quoted,caption,player,inner]=playerFrame(result);
    assert.equal(header.items[0].description,'Ridge @ridge');
    assert.equal(body.content,main.text);
    assert.equal(quoted.items[0].description,'Quoting Notes @notes\nVideo');
    assert.equal(caption.content,quote.text);
    assert.equal(inner.items[0].description,'Quoting Ridge @ridge\nTake the north trail.');
    assert.equal(result.files.length,3);
    assert.equal(player.items[0].media.url,video.url);
});

test('community notes display under their own post or quote only when returned',async()=>{
    const note={text:'Only the north entrance is open.'};
    const empty=await preview({quote,community_note:null},undefined,black);
    const ordinary=await cardPixels(empty);
    for(const quoted of [false,true]) {
        const r=await preview(quoted?{quote:{...quote,community_note:note}}:{quote,community_note:note},undefined,black);
        const {png,pixel}=await cardPixels(r);
        assert.equal(png.height,ordinary.png.height+2*(70+27));
        assert.equal(r.files[0].description.indexOf('Readers added context')>r.files[0].description.indexOf('Quoting'),quoted);
        assert.ok(r.files[0].description.includes(note.text));
    }
    const bad=await preview({quote,community_note:{text:'  '}},undefined,black);
    assert.ok(bad.files[0].attachment.equals(empty.files[0].attachment));
});

test('a Community Note starts below the quoted thumbnail without shifting the photo',async()=>{
    const thumbnail={...photo,url:'https://pbs.twimg.com/media/Thumbnail.jpg'};
    const fields={media:{all:[photo,second]},quote:{...quote,media:{all:[thumbnail]}}};
    const options={...black,photo:url=>url.startsWith(thumbnail.url)?swatch('lime',32):swatch('red',22)};
    const plain=await cardPixels(await preview(fields,undefined,options));
    const noted=await cardPixels(await preview({...fields,quote:{...fields.quote,
        community_note:{text:'Only the north entrance is open.'}}},undefined,options));
    const column=card=>Array.from({length:card.png.height/2},(_,y)=>y)
        .filter(y=>card.pixel(120,y)==='00ff00');
    const rows=column(plain);
    assert.ok(rows.length>100);
    assert.deepEqual(column(noted),rows);
    assert.equal(noted.png.height,plain.png.height+2*(70+27));
});

test('the renderer translates the parent, reply and quote individually and keeps the supplied note intact',async()=>{
    const parent={...main,id:'120',lang:'fr',text:'Le pont est ouvert ?'};
    const reply={...main,lang:'es',text:'Sí, desde ayer.',replying_to:{status:'120'},
        quote:{...quote,lang:'de',text:'Beide Wege sind offen.',community_note:{text:'Nur der Nordweg ist offen.'}}};
    const translations=new Map([[parent.text,'Is the bridge open?'],[reply.text,'Yes, since yesterday.'],
        [reply.quote.text,'Both paths are open.']]);
    const calls=[];
    const result=await discordTweetPreview(links,async url=>response(url.endsWith('/101')?reply:parent),
        async text=>{calls.push(text);return translations.get(text);},true,black);
    assert.deepEqual(calls.sort(),[...translations.keys()].sort());
    assert.equal(result.files[0].description,[
        'Parent post · Ridge @ridge\nTranslated from French\nIs the bridge open?',
        'Reply · Ridge @ridge\nTranslated from Spanish\nYes, since yesterday.',
        'Quoting Notes @notes\nTranslated from German\nBoth paths are open.',
        'Readers added context\nNur der Nordweg ist offen.',
    ].join('\n\n'));
    const english=p=>({...p,lang:'en',text:translations.get(p.text)});
    const expected=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
        ?{...english(reply),quote:english(reply.quote)}:english(parent)),undefined,true,{theme:'dark'});
    const translated=await cardPixels(result);
    const original=await cardPixels(expected);
    assert.equal(translated.png.height,original.png.height+3*26*2);
});

test('only the translated byline gets a label, even when Discord ALT descriptions are off',async()=>{
    const plain=await cardPixels(await preview({quote},undefined,black));
    for(const quoted of [true,false]) {
        const fields=quoted?{quote:{...quote,lang:'fr',text:'Bonjour !'}}:{lang:'fr',text:'La vue à six heures.',quote};
        const translate=async()=>quoted?quote.text:main.text;
        const sample=await preview(fields,translate,black);
        assert.equal(sample.files[0].description.split('Translated from French').length,2);
        assert.equal(sample.files[0].description.indexOf('Translated from French')>
            sample.files[0].description.indexOf('Quoting'),quoted);
        const live=await preview(fields,translate,{theme:'dark'});
        assert.ok(live.files[0].description==null);
        assert.ok(live.files[0].attachment.equals(sample.files[0].attachment));
        const {png,pixel}=await cardPixels(live);
        assert.equal(png.height,plain.png.height+2*26);
        assert.equal(pixel(64,107)==='2f3336',quoted);
    }
});

test('a failed quote translation keeps the original quote, video credit and native player',async()=>{
    const original='山道上有兔子吗？';
    const fields={media:{all:[video]},quote:{...quote,lang:'zh',text:original+' https://t.co/example'}};
    const expected=await preview({...fields,quote:{...quote,text:original}},undefined,black);
    for (const translator of [async()=>'',async text=>text,async()=>{throw new Error('fixture timeout');}]) {
        const result=await preview(fields,translator,black);
        assert.equal(result.files.length,2);
        assert.ok(result.files.every((file,i)=>file.attachment.equals(expected.files[i].attachment)));
        assert.equal(result.files[1].description,'Quoting Notes @notes');
        const [header,caption,player,quoted,text]=playerFrame(result);
        assert.equal(quoted.items[0].media.url,'attachment://'+result.files[1].name);
        assert.equal(text.content,original);
        assert.equal(header.items[0].description,'Ridge @ridge\nVideo');
        assert.equal(caption.content,main.text);
        assert.equal(player.items[0].media.url,video.url);
    }
});

test('timeline posts keep successful translations when another author needs the original text',async()=>{
    const fields={lang:'es',text:'¿Hay conejos?',quote:{...quote,lang:'fr',text:'Oui.'}};
    const result=await preview(fields,async text=>text===fields.text?'':'Yes.',black);
    assert.equal(result.files[0].description,'Ridge @ridge\n¿Hay conejos?\n\nQuoting Notes @notes\nTranslated from French\nYes.');
});

test('timeline bylines can display a dingbat after a name, and organization avatars have square corners',async()=>{
    const glyph=s=>{
        const c=createCanvas(64,64);
        const ctx=c.getContext('2d');
        ctx.font=font(36,true);
        ctx.fillText(s,0,46);
        return c.toBuffer('image/png');
    };
    assert.ok(!glyph('✞').equals(glyph('\u{10ffff}')));
    const avatar_url='https://pbs.twimg.com/profile_images/125/avatar.png';
    const options={...black,avatar:()=>swatch('red',32)};
    for(const type of ['organization','individual']) {
        const result=await preview({quote:{...quote,author:{...quote.author,name:'Max✞',avatar_url,
            verification:{type,verified:true}}}},undefined,options);
        const {pixel}=await cardPixels(result);
        assert.match(result.files[0].description,/Max✞/);
        assert.equal(pixel(79,101),type==='organization'?'ff0000':'000000');
    }
});

test('a linked reply renders only its immediate parent, with a connector and the linked author’s counts',async()=>{
    const reply={...main,replying_to:{status:'125'},likes:9};
    const parent={...quote,replying_to:{status:'130'},likes:123};
    for(const inline of [false,true]) {
        const calls=[];
        const r=await discordTweetPreview(links,async url=>{
            const id=url.split('/').at(-1);
            calls.push(id);
            if(id==='101')return new Response(JSON.stringify({code:200,status:reply,thread:inline?[parent]:null}));
            return response(parent);
        },undefined,true,black);
        assert.deepEqual(calls,inline?['101']:['101','125']);
        const {pixel}=await cardPixels(r);
        assert.equal(pixel(35,62),'2f3336');
        assert.equal(r.files[0].description,'Parent post · Notes @notes\nMorning!\n\nReply · Ridge @ridge\nThe view at six.\nLikes 9');
        const src=await twitterPostFromMessage(timelineMessage(r),async endpoint=>{
            assert.ok(endpoint.endsWith('/101'));
            return response(reply);
        });
        assert.equal(src.text,main.text);
    }
});

test('missing or invalid parents leave the reply intact, and quoted replies never fetch their parents',async()=>{
    for(const id of ['125','101','../bad','']) {
        const calls=[];
        const result=await discordTweetPreview(links,async url=>{
            calls.push(url.split('/').at(-1));
            if(calls.length>1) throw Error('unavailable');
            return response({...main,replying_to:{status:id},quote:{...quote,id:'145',replying_to:{status:'160'}}});
        },undefined,true,black);
        assert.deepEqual(calls.sort(),id==='125'?['101','125']:['101']);
        assert.match(result.files[0].description,/^Ridge @ridge.*Quoting Notes/s);
    }
    let requests=0;
    await discordTweetPreview(links,async()=>{requests++;return response({...main,replying_to:{status:'125'}});});
    assert.equal(requests,1);
});

const inner={...main,id:'138',author:{name:'Trail',screen_name:'trail'},text:'First line.\nSecond line.\nThird line.'};

test('nested quotes use inline, thread or one extra lookup, and stop at a two-line excerpt',async()=>{
    const direct={...quote,text:'One\nTwo\nThree\nFour\nFive\nSix'};
    const full={...direct,quote:{...inner,quote:{...main,id:'151',text:'Too deep.'}}};
    for(const source of ['inline','thread','lookup']) {
        const calls=[];
        const result=await discordTweetPreview(links,async url=>{
            const id=url.split('/').at(-1);
            calls.push(id);
            if (id==='125') return response(full);
            return new Response(JSON.stringify({code:200,status:{...main,quote:source==='inline'?full:direct},
                thread:source==='thread'?[full]:[]}));
        },undefined,true,black);
        assert.deepEqual(calls,source==='lookup'?['101','125']:['101']);
        assert.match(result.files[0].description,/Quoting Notes @notes\nOne\nTwo\nThree\nFour\nFive…\nQuoting Trail @trail\nFirst line\. Second line\. Third line\.$/);
        const {pixel}=await cardPixels(result);
        assert.equal(pixel(77,316),'2f3336');
        assert.equal(result.files[0].name,'x-post-0-101.png');
    }
});

test('known disqualifiers avoid the nested lookup even when FxTwitter omits the third post',async()=>{
    const note={community_note:{text:'Closed.'}};
    const media={media:{all:[photo]}};
    for(const [outer,middle] of [
        [{},{author:{screen_name:'RIDGE'}}],
        [{author:{...main.author,id:'222'}},{author:{...quote.author,id:'222'}}],
        [{reposted_by:main.author},{}], [note,{}], [{},note],
        [{},{possibly_sensitive:true}], [{},{withheld_scope:'user'}],
        [media,{media:{all:[video]}}], [{card:{title:'Map'}},media],
        [{article:{cover_media:{}}},media], [{},{id:main.id}], [{},{author:undefined}],
    ]) {
        const calls=[];
        const result=await discordTweetPreview(links,async url=>{
            calls.push(url);
            return response({...main,...outer,quote:{...quote,...middle}});
        },undefined,true,black);
        assert.equal(calls.length,1);
        assert.ok(result.files.length);
    }
});

test('ineligible third posts never trigger a translation or thumbnail',async()=>{
    for(const [fields,outer={}] of [
        [{id:main.id}], [{id:quote.id}], [{id:'bad'}], [{author:quote.author}], [{author:undefined}],
        [{type:'tombstone'}], [{article:{title:'Route'}}], [{card:{url:'https://example.org'}}],
        [{poll:{}}], [{community_note:{text:'Correction'}}], [{possibly_sensitive:true}],
        [{withheld_scope:'status'}], [{author:{...inner.author,blocking:true}}],
        [{media:{all:[{...photo,sensitive_media_warning:{}}]}}], [{media:{all:[{type:'unknown'}]}}],
        [{},{media:{all:[video]}}], [{},{author:quote.author}], [{},{community_note:{text:'Correction'}}],
    ]) {
        const calls=[];
        const hidden={...inner,lang:'fr',text:'Un autre message.',media:{all:[photo]},...fields};
        const result=await preview({...outer,quote:{...quote,quote:hidden}},
            async text=>{calls.push(text);return 'Another post.'}, {...black,photo:async url=>{calls.push(url);return null}});
        assert.deepEqual(calls,[]);
        assert.ok(!result.files.some(f=>f.description?.includes('Another post.')||f.description?.includes(hidden.text)));
    }
});

test('a missing quote lookup or newly reported Community Note leaves the direct quote intact',async()=>{
    for(const fallback of [null,{...quote,community_note:{text:'Update'},quote:inner},{...quote,id:'126',quote:inner}]) {
        const calls=[];
        const result=await discordTweetPreview(links,async url=>{
            calls.push(url.split('/').at(-1));
            if(calls.length===1) return response({...main,quote});
            if(!fallback) throw Error('timeout');
            return response(fallback);
        },undefined,true,black);
        assert.deepEqual(calls,['101','125']);
        assert.equal(result.files[0].description,'Ridge @ridge\nThe view at six.\n\nQuoting Notes @notes\nMorning!');
    }
});

test('the third author can have one thumbnail and a translation without changing the command source',async()=>{
    const thumb='https://pbs.twimg.com/amplify_video_thumb/456/img/Clip.jpg';
    for(const media of [[photo,second],[{...video,thumbnail_url:thumb}],[{...gif,thumbnail_url:'https://example.org/unsafe.jpg'}]]) {
        const calls=[];
        const nested={...inner,text:'La rivière.',lang:'fr',media:{all:media}};
        const result=await preview({quote:{...quote,quote:nested}},async text=>{calls.push(text);return 'The river.'},
            {...black,photo:async(url,size)=>{calls.push([url,size]);return swatch('lime')}});
        const {pixel}=await cardPixels(result);
        const expected=media[0].type==='photo'?photo.url:media[0].type==='video'?thumb:null;
        assert.deepEqual(calls,[nested.text,...(expected?[[expected,'small']]:[])]);
        if(expected) assert.equal(pixel(115,245),'00ff00');
        assert.match(result.files[0].description,/Quoting Trail @trail\nTranslated from French\nThe river\.$/);
        const source=await twitterPostFromMessage(timelineMessage(result),async endpoint=>{
            assert.ok(endpoint.endsWith('/101'));
            return response(main);
        });
        assert.equal(source.text,main.text);
    }
});

test('large quoted albums and nested excerpts share the component and file budgets for four links',async()=>{
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),
        quote:{...quote,media:{all:album(8)},quote:inner}}),undefined,true,{...black,photo:()=>swatch('lime',64)});
    const flatten=c=>[c,...(c.components??[]).flatMap(flatten)];
    const pieces=result.components.flatMap(flatten);
    assert.ok(pieces.length<=40 && result.files.length<=10);
    assert.equal(pieces.filter(c=>c.type===ComponentType.ActionRow).length,0);
    assert.equal(pieces.filter(c=>c.items?.length===8).length+result.files.filter(f=>f.name.startsWith('x-album-')).length,4);
    assert.equal(result.files.filter(f=>f.description?.includes('Quoting Trail @trail')).length,4);
});

test('a parent portrait and square open together at their own proportions above the linked reply',async()=>{
    const reply={...main,replying_to:{status:quote.id},likes:9};
    const photos=[{...photo,width:236,height:367},{...second,width:400,height:400,alt_text:'At noon'}];
    const parent={...quote,media:{all:photos},quote:inner};
    const calls=[];
    const card=await discordTweetPreview(links,async url=>response(url.endsWith('/101')?reply:parent),undefined,true,
        {...black,photo:async(url,size)=>{
            calls.push([url,size]);
            const {width,height}=photos.find(p=>url.startsWith(p.url));
            const canvas=createCanvas(width,height);
            const ctx=canvas.getContext('2d');
            ctx.fillStyle=width===236?'red':'blue';
            ctx.fillRect(0,0,width,height);
            ctx.fillStyle='lime';
            for(const y of [0,height-12])ctx.fillRect(0,y,width,12);
            return loadImage(canvas.toBuffer('image/png'));
        }});
    const originals=photos.map(p=>p.url+'?name=orig');
    assert.deepEqual(calls,originals.map(url=>[url,'large']));
    const parts=playerFrame(card);
    assert.deepEqual(parts.map(c=>c.items.length),[1,1,1]);
    assert.deepEqual(parts.map(c=>c.items[0].description),['Notes @notes\nMorning!','At dawn\nAt noon',
        'Ridge @ridge\nThe view at six.\nLikes 9']);
    const pair=card.files[1];
    assert.match(pair.name,/^x-pair-\d+\.jpg-Example\.jpg-Other\.jpg$/);
    assert.equal(parts[1].items[0].media.url,'attachment://'+pair.name);
    const image=await loadImage(pair.attachment);
    const ctx=createCanvas(image.width,image.height).getContext('2d');
    ctx.drawImage(image,0,0);
    const left=Math.round(image.height*236/367);
    assert.ok(Math.abs(image.width-(left+2+image.height))<=1);
    const pixel=(x,y)=>ctx.getImageData(x,y,1,1).data;
    for(const x of [8,left-8,left+10,image.width-8]){
        for(const y of [6,image.height-7])assert.ok(pixel(x,y)[1]>240);
        assert.ok(pixel(x,100)[x<left?0:2]>240);
    }
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(card)),originals);
    const msg=uploadedMessage(card);
    assert.deepEqual(getImageURLsFromMessage(msg),originals);
    assert.deepEqual(getImageURLsFromMessage(msg,undefined,{includeEmbeds:false}),[]);
    assert.equal((await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response(reply);
    })).text,reply.text);
});

test('a failed pair keeps both photos in one native gallery with the parent and linked reply',async()=>{
    const reply={...main,replying_to:{status:quote.id},likes:9};
    const photos=[photo,second].map(p=>({...p,url:p.url+'?name=orig'}));
    const parent={...quote,media:{all:photos},quote:inner};
    const calls=[];
    const card=await discordTweetPreview(links,async endpoint=>{
        calls.push(endpoint.split('/').at(-1));
        return response(calls.length===1?reply:parent);
    },undefined,true,black);
    assert.deepEqual(calls,[reply.id,parent.id]);
    const parts=playerFrame(card);
    assert.equal(parts.length,3);
    const [before,album,after]=parts;
    assert.equal(before.items[0].description,'Notes @notes\nMorning!');
    assert.deepEqual(album.items.map(item=>item.media.url),photos.map(p=>p.url));
    assert.equal(after.items[0].description,'Ridge @ridge\nThe view at six.\nLikes 9');
    assert.deepEqual(await Promise.all(card.files.map(captionBackground)),['393a41ff','393a41ff']);
    const sent=await attachTweetMedia(card,async()=>new Response(Buffer.from('photo'),{headers:{'content-type':'image/jpeg'}}));
    const message=uploadedMessage(sent);
    assert.equal(sent.files.length,4);
    assert.deepEqual(getImageURLsFromMessage(message),photos.map(p=>p.url));
    const source=await twitterPostFromMessage(message,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response(reply);
    });
    assert.equal(source.text,reply.text);
});

test('parent media stays above the linked reply and sensitive media keeps its spoiler',async()=>{
    for(const [item,sensitive] of [[photo,false],[photo,true],[video,false]]) {
        const result=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
            ?{...main,replying_to:{status:'125'},media:{all:[second]}}
            :{...quote,media:{all:[item]},possibly_sensitive:sensitive}),undefined,true,
            {...black,photo:url=>swatch(url.startsWith(photo.url)?'red':'blue')});
        if(item===photo&&!sensitive) {
            const {pixel}=await cardPixels(result);
            const height=result.files[0].attachment.readUInt32BE(20)*598/1196;
            assert.equal(pixel(140,150),'ff0000');
            assert.equal(pixel(140,height-80),'0000ff');
        } else {
            const parts=playerFrame(result);
            assert.equal(parts.length,3);
            assert.equal(parts[1].items[0].media.url,item.url);
            assert.equal(parts[1].items[0].spoiler,sensitive);
            assert.match(result.files[1].description,/Ridge @ridge/);
            assert.deepEqual(await Promise.all(result.files.map(captionBackground)),['393a41ff','393a41ff']);
        }
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[second.url+'?name=orig']);
    }
});

test('single photos fill the post below the caption and replies can still resolve the original',async()=>{
    const result=await preview({media:{all:[photo]},created_timestamp:1142974214,views:7451,bookmarks:73},
        undefined,{...black,photo:()=>swatch('red')});
    const {png,pixel}=await cardPixels(result);
    assert.deepEqual([png.width,png.height],[1196,778]);
    assert.equal(pixel(8,180),'000000');
    assert.equal(pixel(68,180),'ff0000');
    assert.equal(pixel(580,180),'ff0000');
    assert.equal(pixel(20,333),'000000');
    assert.equal(result.files[0].description,'Ridge @ridge\nThe view at six.\nAt dawn\n3:50 PM · Mar 21, 2006 · 7,451 views · Bookmarks 73');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo.url+'?name=orig']);
});

test('compact photos stay with their authors in one card and replies select the original',async()=>{
    const red=await swatch('red',11),blue=await swatch('blue',11);
    const options={...black,photo:async url=>url.startsWith(photo.url)?red:blue};
    for (const [own,quoted] of [[true,false],[false,true],[true,true]]) {
        const result=await preview({media:{all:own?[photo]:[]},
            quote:{...quote,media:{all:quoted?[second]:[]}}},undefined,options);
        const {pixel}=await cardPixels(result);
        const quoteTop=own?267:86;
        if(own) assert.equal(pixel(68,180),'ff0000');
        assert.equal(pixel(64,quoteTop+40),'2f3336');
        if(quoted) {
            assert.equal(pixel(20,quoteTop+150),'000000');
            assert.equal(pixel(85,quoteTop+150),'0000ff');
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
    assert.equal(result.components[1].content,'[example.org/map](https://example.org/map)');
    const {png,pixel}=await cardPixels({...result,components:result.components.slice(0,1)});
    assert.deepEqual(sizes,['medium','medium','large']);
    assert.equal(pixel(100,170),'ff0000');
    assert.equal(pixel(490,170),'0000ff');
    const quoteTop=png.height*598/png.width-110;
    assert.equal(pixel(120,quoteTop),'00ff00');
    assert.equal(pixel(300,quoteTop),'000000');
    assert.equal(pixel(20,quoteTop),'000000');
    assert.match(result.files[0].description,/林晓东 @ridge.*321 views.*Quoting Notes.*Trail map/s);
    assert.doesNotMatch(JSON.stringify(result.components),/View post|Open quoted image/);
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),urls);
});

test('a small patch of high-contrast lettering does not split two quoted photos into panels',async()=>{
    const canvas=createCanvas(640,560);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,640,560);
    ctx.fillStyle='black';
    for(let y=90;y<210;y+=20) for(let x=20;x<270;x+=6) ctx.fillRect(x,y,3,4);
    const picture=await loadImage(canvas.toBuffer('image/png'));
    const result=await preview({quote:{...quote,media:{all:[photo,second]}}},undefined,
        {theme:'dark',photo:async()=>picture});
    await cardPixels(result);
});

async function article(edge,dark=false,height=400,border=4) {
    const canvas=createCanvas(400,height);
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=edge;
    ctx.fillRect(0,0,400,height);
    ctx.fillStyle=dark?'black':'white';
    ctx.fillRect(border,border,400-2*border,height-2*border);
    ctx.fillStyle=dark?'white':'black';
    ctx.font='16px "Liberation Sans"';
    for(let y=32;y<height-12;y+=28) ctx.fillText('A new walking route connects the two trails.',16,y);
    return loadImage(canvas.toBuffer('image/png'));
}

test('both articles fit above the quote on one card with X’s rounded corners and gap',async()=>{
    const next={...second,alt_text:'Update'};
    const third={...photo,url:'https://pbs.twimg.com/media/Map.jpg',alt_text:'Trail map'};
    const urls=[photo,next,third].map(p=>p.url+'?name=orig');
    const images=await Promise.all([article('red'),article('blue'),swatch('lime')]);
    const result=await preview({media:{all:[photo,next]},quote:{...quote,media:{all:[third]}}},undefined,
        {...black,photo:async url=>images[urls.indexOf(url)]});
    const {pixel}=await cardPixels(result);
    // Like X, round each photo and leave a small gap between them.
    for(const [left,color] of [[64,'ff0000'],[326,'0000ff']]) {
        for(const x of [left+1.8,left+253.2]) for(const y of [110,320]) assert.match(pixel(x,y),color==='ff0000'?/^ff/:/ff$/);
        assert.equal(pixel(left+1,87),'000000');
    }
    assert.equal(pixel(322,200),'000000');
    // The quoted map becomes a square beside its text.
    const quoteTop=Math.floor(await cardHeight(result))-110;
    assert.equal(pixel(120,quoteTop),'00ff00');
    assert.equal(pixel(300,quoteTop),'000000');
    assert.match(result.files[0].description,/Ridge @ridge.*At dawn\nUpdate\n\nQuoting Notes.*Trail map/s);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),urls);
    assert.deepEqual((await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[photo,next]}});
    })).image.map(p=>p.url),[photo.url,next.url]);
});

test('a dark screenshot stays beside the first photo under the quoted author',async()=>{
    const result=await preview({quote:{...quote,media:{all:[photo,second]}}},undefined,
        {...black,photo:async url=>url.startsWith(photo.url)?swatch('red',32):article('blue',true)});
    await cardPixels(result);
    assert.match(result.files[0].description,/Quoting Notes @notes\nMorning!\nAt dawn\nAt dawn/);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[photo.url+'?name=orig',second.url+'?name=orig']);
    assert.deepEqual((await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response({media:{photos:[photo,second]}});
    })).image.map(p=>p.url),[photo.url,second.url]);
});

test('a tall screenshot and a wide photo fit together in one image',async()=>{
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
    assert.deepEqual([89,190,310].map(y=>pixel(92,y)),['ff0000','0000ff','ff0000']);
    const result=await pair(await article('red',false,1400));
    const zoom=await cardPixels(result);
    assert.equal(zoom.png.width,598*3);
    assert.equal(zoom.pixel(380,172),'00ff00');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo.url+'?name=orig',second.url+'?name=orig']);
});

test('panoramas fill consecutive rows of one image in source order',async()=>{
    const result=await preview({media:{all:[photo,second]}},undefined,
        {...black,photo:async url=>swatch(url.startsWith(photo.url)?'red':'blue',8)});
    const {pixel}=await cardPixels(result);
    for(const x of [84,561]) {
        assert.equal(pixel(x,90),'ff0000');
        assert.equal(pixel(x,208),'ff0000');
        assert.equal(pixel(x,226),'0000ff');
        assert.equal(pixel(x,340),'0000ff');
    }
});

test('compact three and four image grids keep their tile and reply order inside a quote',async()=>{
    const tiles=await Promise.all(['red','blue','lime','yellow'].map(c=>swatch(c,14)));
    for(const count of [3,4]) {
        const items=Array.from({length:count},(_,i)=>({...photo,url:'https://pbs.twimg.com/media/Tile'+i+'.jpg'}));
        const result=await preview({quote:{...quote,media:{all:items}}},undefined,
            {...black,photo:async url=>tiles[items.findIndex(item=>url.startsWith(item.url))]});
        const {pixel}=await cardPixels(result);
        assert.deepEqual([pixel(150,230),pixel(470,230),pixel(150,count===3?445:332),pixel(470,count===3?445:332)],count===3
            ? ['ff0000','ff0000','0000ff','00ff00'] : ['ff0000','0000ff','00ff00','ffff00']);
        const msg=timelineMessage(result);
        assert.deepEqual(getImageURLsFromMessage(msg),items.map(i=>i.url+'?name=orig'));
        assert.deepEqual((await twitterPostFromMessage(msg,async endpoint=>{
            assert.ok(endpoint.endsWith('/125'));
            return response({media:{photos:items}});
        })).image.map(p=>p.url),items.slice(0,3).map(p=>p.url));
    }
});

function album(count) {
    return Array.from({length:count},(_,i)=>({...photo,alt_text:'Slide '+(i+1),
        url:'https://pbs.twimg.com/media/TrailReport_'+String(i+1).padStart(3,'0')+'.jpg'}));
}

test('a standalone 13-photo album keeps every slide in order in one PNG and preserves the original CDN keys',async()=>{
    const items=album(13);
    const urls=items.map(p=>p.url+'?name=orig');
    const colors=items.map((_,i)=>(0xa00000+i*0x050509).toString(16));
    const photos=await Promise.all(colors.map(color=>swatch('#'+color,34)));
    let active=0,peak=0;
    const result=await preview({media:{all:items}},undefined,
        {...black,photo:async (url,size)=>{
            assert.equal(size,'small');
            peak=Math.max(peak,++active);
            await new Promise(resolve=>setImmediate(resolve));
            active--;
            return photos[urls.indexOf(url)];
        }});
    const {pixel}=await cardPixels(result);
    assert.ok(peak>0 && peak<=5);
    const samples=[];
    for(const [n,y] of [[4,143],[5,275],[4,402]]) {
        for(let i=0;i<n;i++) samples.push(pixel(64+(i+.5)*518/n,y));
    }
    assert.deepEqual(samples,colors);
    assert.match(result.files[0].description,/Ridge @ridge.*Slide 1\nSlide 2\n.*Slide 13$/s);
    const name=result.files[0].name;
    assert.ok(name.length<=240);
    assert.match(name,/^x-post-0-101\.z-/);
    result.components[0].items[0].media.url='https://cdn.discordapp.com/attachments/123/456/'+name+'?ex=abc';
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),urls);
    assert.deepEqual((await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:items}});
    })).image.map(p=>p.url),items.slice(0,3).map(p=>p.url));
    result.components[0].items[0].media.url='attachment://x-post-0-101.z-invalid.png';
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[]);
});

test('an album and the quote share one image, or one frame when the caption is far too long',async()=>{
    const tile=await swatch('red',32);
    for(const n of [5,10,20]) {
        const items=album(n);
        const whole=await preview({media:{all:items},quote},undefined,{...black,photo:async()=>tile});
        await cardPixels(whole);
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(whole)),items.map(p=>p.url+'?name=orig'));
        const long='The trail report.\n'.repeat(60);
        const result=await preview({text:long,media:{all:items.map(p=>({...p,width:400,height:900}))},quote},undefined,{...black,photo:async()=>null});
        const parts=playerFrame(result);
        const galleries=parts.slice(2,-2);
        assert.equal(galleries.length,Math.ceil(n/10));
        assert.deepEqual(galleries.flatMap(g=>g.items.map(p=>p.description)),items.map(p=>p.alt_text));
        assert.equal(parts.at(-1).content,quote.text);
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),items.map(p=>p.url+'?name=orig'));
    }
});

test('failed, hidden and oversized albums keep all originals in native galleries of at most ten',async()=>{
    const blank=await swatch('red');
    for(const [n,hidden] of [[13,false],[13,true],[21,false]]) {
        const items=album(n);
        const fields={possibly_sensitive:hidden,media:{all:items}};
        let calls=0;
        const result=await preview(fields,undefined,{...black,photo:async url=>{
            calls++;
            return url.startsWith(items[11].url)?null:blank;
        }});
        assert.equal(calls,hidden||n>20?0:13);
        const galleries=playerFrame(result).slice(1);
        assert.ok(galleries.every(c=>c.type===ComponentType.MediaGallery && c.items.length<=10));
        assert.deepEqual(galleries.flatMap(c=>c.items.map(i=>i.media.url)),items.map(p=>p.url));
        assert.ok(galleries.every(c=>c.items.every(item=>item.spoiler===hidden)));
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),hidden?[]:items.map(p=>p.url));
        const native=await discordTweetPreview(links,async()=>response({...main,...fields}));
        assert.deepEqual(native.components[0].components.flatMap(c=>c.items?.map(i=>i.media.url)??[]),items.map(p=>p.url));
    }
});

test('a photo-only quote keeps all four edges of square and portrait photos at their own aspect ratios',async()=>{
    const tiles=await Promise.all([400,530,527,400].map((h,i)=>article(['red','blue','lime','yellow'][i],false,h,12)));
    for (const n of [2,3,4]) {
        const items=tiles.slice(0,n).map((_,i)=>({...photo,url:'https://pbs.twimg.com/media/Full'+i+'.jpg'}));
        const result=await preview({text:'',quote:{...quote,text:'',media:{all:items}}},undefined,
            {...black,photo:async url=>tiles[items.findIndex(item=>url.startsWith(item.url))]});
        const {png}=await cardPixels(result);
        const ctx=createCanvas(png.width,png.height).getContext('2d');
        ctx.drawImage(png,0,0);
        const {data}=ctx.getImageData(0,0,png.width,png.height);
        for(const [i,color] of [0xff0000,0x0000ff,0x00ff00,0xffff00].slice(0,n).entries()) {
            let left=png.width,right=0,top=png.height,bottom=0;
            for(let k=0;k<data.length;k+=4) {
                if([16,8,0].some((shift,c)=>Math.abs(data[k+c]-(color>>shift&255))>60)) continue;
                const x=k/4%png.width,y=Math.floor(k/4/png.width);
                left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
            }
            assert.ok(right-left>150 && bottom-top>150);
            assert.ok(Math.abs((right-left)/(bottom-top)-tiles[i].width/tiles[i].height)<.015);
        }
    }
});

test('one failed tile preserves the entire native gallery without a second download',async()=>{
    const loads=[];
    const result=await preview({media:{all:[photo,second]},quote},undefined,
        {...black,photo:async url=>{loads.push(url);return url.startsWith(photo.url)?swatch('red'):null;}});
    assert.deepEqual(loads,[photo,second].map(p=>p.url+'?name=orig'));
    assert.equal(result.files.length,2);
    const parts=playerFrame(result);
    assert.deepEqual(parts[1].items.map(i=>i.media.url),[photo.url,second.url]);
    assert.ok(parts.every(c=>c.type===ComponentType.MediaGallery));
});

test('spoilers and mixed media skip photo downloads',async()=>{
    let calls=0;
    const options={...black,photo:()=>{calls++;return swatch('red',128);}};
    for(const fields of [{possibly_sensitive:true},{media:{all:[photo,second,gif]}},
        {quote:{...quote,possibly_sensitive:true,media:{all:[second]}}}]) {
        const result=await preview({media:{all:[photo]},...fields},undefined,options);
        const parts=playerFrame(result);
        assert.equal(parts[1].items[0].media.url,photo.url);
        assert.ok(parts.every(c=>c.type===ComponentType.MediaGallery));
    }
    assert.equal(calls,0);
});

test('an extreme caption over a portrait keeps the text selectable and the original photo expandable',async()=>{
    const text=['The first report came in just before sunrise. We could see the lights along the ridge from the cabin.',
        'When we left the lake, the trail was clear. By the time we reached the bridge, a few inches of snow had already covered the steps.',
        'Our group took the lower trail home. The last person down left this drawing in the visitor book for anyone heading out tomorrow.',
        ...Array(5).fill('Another group reached the lake by noon and walked the whole loop before the rain started again in the afternoon.'),
        'Thanks to @everyone who made it back to check on us.'].join('\n\n');
    const portrait={...photo,url:photo.url+'?name=small',width:1152,height:2048};
    let calls=0;
    const result=await preview({text,media:{all:[portrait]}},undefined,{...black,photo:async()=>{calls++;return null;}});
    assert.equal(calls,0);
    const [header,...blocks]=playerFrame(result);
    const gallery=blocks.pop();
    assert.equal(header.items[0].description,'Ridge @ridge');
    assert.ok(blocks.every(c=>c.type===ComponentType.TextDisplay));
    assert.equal(blocks.map(c=>c.content).join('\n\n'),text.replace('@','@\u2060'));
    assert.deepEqual(result.allowedMentions.parse,[]);
    assert.equal(gallery.items[0].media.url,photo.url+'?name=orig');
    assert.equal(gallery.items[0].description,photo.alt_text);
    assert.equal(result.files.length,1);
    const png=await loadImage(result.files[0].attachment);
    assert.deepEqual([png.width,png.height],[1024,60]);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[photo.url+'?name=orig']);
    const source=await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[photo]}});
    });
    assert.equal(source.image.url,photo.url);
});

test('captions of any usual length share one image with a square or portrait photo at X’s size limits',async()=>{
    const sentence='We had the whole ridge to ourselves until the first light hit the trail. ';
    for(const [width,height] of [[1290,1309],[623,869],[800,738],[1600,900],[900,1600]]) {
        const canvas=createCanvas(width,height);
        const paint=canvas.getContext('2d');
        paint.fillStyle='red';
        paint.fillRect(0,0,width,height);
        const image=await loadImage(canvas.toBuffer('image/png'));
        for (const repeats of [1,2,3]) for(const item of [{...photo,width,height},photo]) {
            const text=sentence.repeat(repeats).trim();
            const calls=[];
            const result=await preview({text,media:{all:[item]},likes:123},undefined,
                {...black,photo:async(url,size)=>{calls.push([url,size]);return image;}});
            const {png,ctx}=await cardPixels(result);
            assert.deepEqual(calls,[[photo.url+'?name=orig','large']]);
            assert.equal(png.width,1196);
            assert.ok(result.files[0].description.includes(text));
            assert.match(result.files[0].description,/Likes 123/);
            assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo.url+'?name=orig']);
            const {data}=ctx.getImageData(0,0,png.width,png.height);
            let left=png.width,right=0,top=png.height,bottom=0;
            for(let k=0;k<data.length;k+=4) if(data[k]>250 && data[k+1]<5) {
                const x=k/4%png.width,y=Math.floor(k/4/png.width);
                left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
            }
            // Never cropped, left-aligned and no taller than X's 510 of 598px.
            assert.ok(Math.abs((right-left)/(bottom-top)-width/height)<.02);
            assert.ok(bottom-top<=2*511 && left<200);
            // Discord fits the longer side into about 350px.
            assert.ok(Math.max(png.width,png.height)*8/350<=2*24*598/448);
        }
    }
});

test('a quoted portrait is centered and cropped to 3:4, while the linked post’s own portrait is not',async()=>{
    const canvas=createCanvas(400,1000);
    const paint=canvas.getContext('2d');
    paint.fillStyle='red';
    paint.fillRect(0,0,400,1000);
    const image=await loadImage(canvas.toBuffer('image/png'));
    for(const quoted of [false,true]) {
        const media={all:[{...photo,width:400,height:1000}]};
        const {png,ctx}=await cardPixels(await preview(quoted?{quote:{...quote,media}}:{media},undefined,{...black,photo:async()=>image}));
        const {data}=ctx.getImageData(0,0,png.width,png.height);
        let left=png.width,right=0,top=png.height,bottom=0;
        for(let k=0;k<data.length;k+=4) if(data[k]>250 && data[k+1]<5) {
            const x=k/4%png.width,y=Math.floor(k/4/png.width);
            left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
        }
        assert.ok(Math.abs((right-left)/(bottom-top)-(quoted?.75:.4))<.01);
    }
});

test('a missing photo falls back without losing the caption or retrying',async()=>{
    const item={...photo,width:623,height:869};
    const loads=[];
    const result=await preview({media:{all:[item]}},undefined,
        {...black,photo:async url=>{loads.push(url);return null;}});
    const original=photo.url+'?name=orig';
    assert.deepEqual(loads,[original]);
    const [header,body,photoGallery]=playerFrame(result);
    assert.equal(header.items[0].description,'Ridge @ridge');
    assert.equal(body.content,main.text);
    assert.equal(photoGallery.items[0].media.url,original);
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[original]);
});

test('an oversized portrait in a batch keeps its original without splitting the other posts',async()=>{
    const canvas=createCanvas(800,1120);
    const ctx=canvas.getContext('2d');
    const noise=ctx.createImageData(800,1120);
    // A repeatable, hard-to-compress photo with an ordinary portrait aspect ratio.
    let seed=1;
    for(let i=0;i<noise.data.length;i++) {
        seed=Math.imul(seed,1664525)+1013904223;
        noise.data[i]=i%4===3?255:seed>>>24;
    }
    ctx.putImageData(noise,0,0);
    const small=await swatch('red',45);
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),
        media:{all:[url.endsWith('101')?photo:second]}}),undefined,true,
        {...black,photo:async url=>url.startsWith(photo.url)?canvas:small});
    const cards=result.components.filter(c=>c.type!==ComponentType.Separator);
    assert.deepEqual(cards.map(c=>c.type),[ComponentType.Container,...Array(3).fill(ComponentType.MediaGallery)]);
    assert.equal(cards[0].components[1].content,main.text);
    assert.equal(cards[0].components[2].items[0].media.url,photo.url+'?name=orig');
    assert.ok(result.files.reduce((n,f)=>n+f.attachment.length,0)<=tweetUploadBytes);
});

test('the caption and photo together determine readability, including when dimensions are missing',async()=>{
    const options={...black,photo:()=>swatch('red',18)};
    const media={all:[{...photo,width:1600,height:900}]};
    const short=await preview({media},undefined,options);
    await cardPixels(short);
    const text='We followed the lakeside path all the way to the new bridge. '.repeat(6).trim();
    const long=await preview({text,media},undefined,options);
    await cardPixels(long);
    assert.ok(long.files[0].description.includes(text));
    const translated=await preview({media:{all:[photo]},lang:'fr',text:'Bonjour.',community_note:{text:'Dawn.'}},
        async()=>'Good morning.',{...black,photo:()=>swatch('red',57)});
    await cardPixels(translated);
    assert.match(translated.files[0].description,/Translated from French\nGood morning\..*Readers added context\nDawn\./s);
    const tall=await preview({media:{all:[{...photo,width:9,height:16}]},lang:'fr',text:'Bonjour.',community_note:{text:'Dawn.'}},
        async()=>'Good morning.',{...black,photo:async()=>null});
    const [header,body,note,image]=playerFrame(tall);
    assert.equal(header.items[0].description,'Ridge @ridge\nTranslated from French');
    assert.equal(body.content,'Good morning.');
    assert.equal(note.content,'**Community Note**\nDawn.');
    assert.equal(image.items[0].media.url,photo.url+'?name=orig');
});

test('a landscape above two quoted portraits keeps both captions and all three originals in order',async()=>{
    const originals=album(3).map((item,i)=>({...item,width:[1290,1206,1179][i],height:[760,2622,1820][i]}));
    const text='The view from the other side of the lake.';
    const paragraphs=['We followed the river back to the lake.','Here are the two photos I took on the way.'];
    const downloads=[];
    const result=await preview({text,media:{all:originals.slice(0,1)},
        quote:{...quote,text:paragraphs.join('\n\n'),media:{all:originals.slice(1)}}},undefined,
        {...black,photo:async url=>{downloads.push(url);return null;}});
    assert.deepEqual([...new Set(downloads)],originals.map(item=>item.url+'?name=orig'));
    const [byline,body,landscape,quoted,...rest]=playerFrame(result);
    assert.equal(byline.items[0].description,'Ridge @ridge');
    assert.equal(body.content,text);
    const portraits=rest.pop();
    assert.equal(quoted.items[0].description,'Quoting Notes @notes');
    assert.deepEqual(rest.map(c=>c.content),paragraphs);
    const urls=originals.map(p=>p.url+'?name=orig');
    assert.deepEqual(landscape.items.map(i=>i.media.url),urls.slice(0,1));
    assert.deepEqual(portraits.items.map(i=>i.media.url),urls.slice(1));
    assert.equal(result.files.length,2);
    assert.equal(await captionBackground(result.files[0]),'393a41ff');
    assert.equal(await captionBackground(result.files[1]),'393a41ff');
    for(const header of [byline,quoted]) {
        const media=header.items[0].media;
        media.url=media.url.replace('attachment://','https://cdn.discordapp.com/attachments/123/456/')+'?ex=abc';
    }
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),urls);
    // Already-posted split cards still expose both galleries to replies.
    const legacy=timelineMessage({components:[byline,body,landscape,
        {type:ComponentType.Container,components:[quoted,...rest,portraits]}]});
    assert.deepEqual(getImageURLsFromMessage(legacy),urls);
    const source=await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[originals[0]]}});
    });
    assert.equal(source.image.url,originals[0].url);
});

const linkCard={
    title:'The old trail is closed',
    url:'https://www.example.org/trails/news/lake-trail-update',
    image:{url:'https://pbs.twimg.com/card_img/123/banner?format=png&name=800x419'},
};

const youtube=id=>({external:{type:'video',url:'https://www.youtube.com/embed/'+id,width:1280,height:720}});
const videoTitle='A Winter Walk Around the Lake | Trail Diaries Ep. 1';

test('a YouTube post draws the video card and keeps its address clickable below the image',async()=>{
    const id='abc-DEF_123', url='https://www.youtube.com/watch?v='+id, ids=[];
    const thumbnail=await swatch('red');
    const fields={text:main.text+'\n'+url,media:youtube(id),replies:3};
    const player=async value=>{ids.push(value);return {title:videoTitle,thumbnail};};
    const result=await preview(fields,undefined,{...black,player});
    assert.deepEqual(ids,[id]);
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.TextDisplay]);
    assert.equal(result.components[1].content,'[youtube.com/watch]('+url+')');
    assert.ok(result.files[0].description.includes(main.text+'\nyoutube.com\n'+videoTitle));
    const {png,pixel}=await cardPixels({...result,components:result.components.slice(0,1)});
    const plain=await cardPixels(await preview({replies:3},undefined,black));
    assert.equal(png.height-plain.png.height,2*(12+120));
    const y=plain.png.height/2-32-13+12;
    assert.equal(pixel(64+20,y+60),'ff0000');
    assert.equal(pixel(64+58,y+60),'ffffff'); // Play button.
    assert.equal(pixel(64+130,y+60),'000000');
    const source=await twitterPostFromMessage(timelineMessage(result),async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response(main);
    });
    assert.equal(source.text,main.text);

    // A quoted video uses the same card inside the quote.
    const quoted=await preview({quote:{...quote,text:quote.text+' '+url,media:youtube(id)}},undefined,{...black,player});
    assert.match(quoted.files[0].description,/Quoting Notes @notes\nMorning!\nyoutube\.com\nA Winter Walk/);
    assert.equal(quoted.components.at(-1).content,'[youtube.com/watch]('+url+')');
});

test('YouTube links survive a failed lookup, and unknown players are never requested',async()=>{
    const id='abc-DEF_123', url='https://www.youtube.com/watch?v='+id;
    for(const player of [async()=>null,async()=>{throw new Error('offline');}]) {
        const result=await preview({media:youtube(id)},undefined,{...black,player});
        assert.equal(result.files[0].description,'Ridge @ridge\n'+main.text);
        assert.equal(result.components[1].content,'[youtube.com/watch]('+url+')');
    }
    // A short address for the same video isn't repeated.
    const short=await preview({text:main.text+' https://youtu.be/'+id+'?t=30',media:youtube(id)},undefined,
        {...black,player:async()=>({title:videoTitle})});
    assert.equal(short.components[1].content,'[youtu.be/abc-DEF…](https://youtu.be/'+id+'?t=30)');
    const player=()=>assert.fail('Requested an unsupported player');
    for(const bad of ['https://www.youtube.com/embed/../../x','https://youtube.com.example.org/embed/'+id,42]) {
        const result=await preview({media:{external:{url:bad}}},undefined,{...black,player});
        assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
    }
    // Uploaded photos take the place of the video card, as they do on X.
    const photos=await preview({text:main.text+' '+url,media:{...youtube(id),all:[photo]}},undefined,{...black,player});
    assert.ok(JSON.stringify(photos.components).includes(']('+url+')'));
    const plain=await preview({media:youtube(id)});
    assert.ok(JSON.stringify(plain).includes(']('+url+')'));
});

test('website links removed from a rendered caption stay clickable once, without links back to X',async()=>{
    const text=main.text+' https://example.org/map, https://t.co/abc https://x.com/notes/status/125 https://example.org/map';
    const result=await preview({text,quote:{...quote,text:quote.text+' (https://notes.test/sun)'}},undefined,black);
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.TextDisplay]);
    assert.equal(result.components[1].content,'[example.org/map](https://example.org/map)\n[notes.test/sun](https://notes.test/sun)');
    const calls=[];
    const site=await preview({text:main.text+' '+linkCard.url,card:linkCard},undefined,
        {...black,photo:async(url,size)=>{calls.push([url,size]);return swatch('red',17);}});
    assert.deepEqual(calls,[[linkCard.image.url,'card']]);
    assert.deepEqual(site.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.TextDisplay]);
    assert.ok(site.files[0].description.endsWith('example.org\n'+linkCard.title));
    assert.equal(site.components[1].content,'[example.org/trails/news/la…]('+linkCard.url+')');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(site)),[]);
});

test('link text, hidden mentions, long posts and polls follow X',async()=>{
    const facet=(replacement,display)=>({type:'url',replacement,display});
    const far='https://example.org/trails/news/lake-trail-update';
    const raw_text={facets:[facet('https://example.org/map','example.org/map'),facet(far,'example.org/trails/news…')]};
    const text='See https://example.org/map before you go. '+far;
    const shown=async fields=>(await preview(fields,undefined,black)).files[0].description;
    assert.match(await shown({text,raw_text}),/\nSee example\.org\/map before you go\. example\.org\/trails\/news…$/);
    // Its card replaces a link at the end, but not one inside a quote.
    assert.match(await shown({text,raw_text,card:linkCard}),/\nSee example\.org\/map before you go\.\nexample\.org\n/);
    const quoted=await preview({quote:{...quote,text,raw_text,card:linkCard}},undefined,black);
    assert.match(quoted.files[0].description,/\nSee example\.org\/map before you go\. example\.org\/trails\/news…$/);
    assert.doesNotMatch(JSON.stringify(quoted.components),/card_img/);

    const answer='@notes @trail The bridge is open.';
    const reply={text:answer,replying_to:{status:'999'},raw_text:{text:answer,display_text_range:[14,answer.length],facets:[]}};
    assert.equal(await shown(reply),'Ridge @ridge\nThe bridge is open.');

    // The timeline cuts at 280, but a linked post shows as much as stays readable.
    const note=(count,fields)=>shown({text:'word '.repeat(count).trim(),is_note_tweet:true,...fields});
    const whole='Ridge @ridge\n'+'word '.repeat(80).trim();
    assert.equal(await note(80),whole);
    assert.equal((await note(80,{quote})).split('\n\nQuoting ')[0],whole);
    // Four paragraphs and a thousand characters wrap to 24 lines.
    const statement=[155,325,190,295].map(n=>'word '.repeat(n/5).trim()).join('\n\n');
    assert.equal(await shown({text:statement,is_note_tweet:true}),'Ridge @ridge\n'+statement);
    // A post over the limit fills the card. It never falls back to a few lines.
    for(const [fields,least] of [[{},40],[{quote},36]]) for(const count of [20,28,33,34,37,38,40,41,42,43,45,60]) {
        const stops=Array.from({length:count},(_,i)=>'Stop '+i);
        const text=(await shown({text:stops.join('\n'),is_note_tweet:true,...fields})).split('\n\nQuoting ')[0].split('\n').slice(1);
        const cut=text.at(-1)==='Show more';
        if(cut) text.pop();
        const trimmed=text.at(-1).endsWith('…');
        if(trimmed) text.push(text.pop().slice(0,-1));
        assert.deepEqual(text,stops.slice(0,text.length));
        assert.ok(cut || trimmed ? text.length>=least && text.length<count : text.length===count,text.length+' of '+count+' lines');
    }
    const parentPost={...quote,text:'word '.repeat(80).trim(),is_note_tweet:true};
    const answered=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
        ?{...main,replying_to:{status:'125'}}:parentPost),undefined,true,black);
    assert.match(answered.files[0].description,/^Parent post · Notes @notes\n(?:word ){55}word\nShow more/);
    const cut=await preview({quote:{...quote,is_note_tweet:true,text:'One\nTwo\nThree\nFour\nFive\n'+text,raw_text}},undefined,black);
    assert.match(cut.files[0].description,/Five…$/);
    assert.deepEqual(cut.components.map(c=>c.type),[ComponentType.MediaGallery]);

    const poll={choices:[{label:'North',percentage:62.5},{label:'South',percentage:37.5}],total_votes:1234,ends_at:'2020-01-01T00:00:00Z'};
    const plain=await cardPixels(await preview({},undefined,black));
    const voted=await preview({poll},undefined,black);
    assert.match(voted.files[0].description,/North 62\.5%\nSouth 37\.5%/);
    assert.ok((await cardPixels(voted)).png.height>plain.png.height+200);
});

test('a long post with photos and a quote shrinks before it loses any words',async()=>{
    const sizes={Example:[1348,926],Other:[1224,1584],Quoted:[1080,1242]};
    const image=name=>({type:'photo',url:'https://pbs.twimg.com/media/'+name+'.jpg',width:sizes[name][0],height:sizes[name][1]});
    const options={...black,photo:async url=>createCanvas(...sizes[url.match(/media\/(\w+)/)[1]])};
    const paragraphs=[85,115,165,120,100,95].map(n=>'word '.repeat(n/5).trim());
    const quoted={...quote,text:'word '.repeat(30).trim(),media:{all:[image('Quoted')]}};
    const post=(text,media=['Example','Other'])=>preview({text,is_note_tweet:true,likes:1,quote:quoted,media:{all:media.map(image)}},undefined,options);
    const body=result=>result.files[0].description.split('\n\nQuoting ')[0];
    // About 700 characters, two photos and a quoted photo need slightly more than 1120.
    const text=paragraphs.join('\n\n');
    const whole=await post(text);
    assert.deepEqual(whole.components.map(c=>c.type),[ComponentType.MediaGallery]);
    assert.ok(body(whole).includes(text) && !body(whole).includes('Show more'),body(whole));
    // Past the largest card, the text fills the space the photos leave.
    const stops=body(await post(['word '.repeat(56).trim(),...Array.from({length:40},(_,i)=>'Stop '+i)].join('\n'))).match(/Stop \d+|Show more/g);
    assert.equal(stops.pop(),'Show more');
    assert.ok(stops.length>=12,String(stops.length));
    // A tall photo leaves no room for X's cut, so native text carries the whole post.
    const tall=await post(text,['Other']);
    assert.deepEqual(tall.components.map(c=>c.type),[ComponentType.Container]);
    const native=tall.components[0].components.filter(c=>c.type===ComponentType.TextDisplay).map(c=>c.content).join('\n');
    for(const paragraph of paragraphs) assert.ok(native.includes(paragraph));
});

test('text without spaces fills each row without measuring every character',()=>{
    const ctx=createCanvas(1,1).getContext('2d');
    ctx.font=font(24);
    let calls=0;
    const counted={measureText:text=>{calls++;return ctx.measureText(text);}};
    const text='我们昨天花了大半天寻找通往湖边的旧路。'.repeat(100);
    const rows=lines(counted,text,768,undefined,false);
    assert.equal(rows.join(''),text);
    for(const [i,row] of rows.entries()) {
        assert.ok(ctx.measureText(row).width<=768);
        if(rows[i+1]) assert.ok(ctx.measureText(row+rows[i+1][0]).width>768);
    }
    assert.ok(calls<rows.length*14,calls+' measurements for '+rows.length+' rows');
});

test('a reply keeps links from both posts below their shared image',async()=>{
    const parent={...quote,text:quote.text+' https://notes.test/sun'};
    const reply={...main,text:main.text+' https://example.org/map',replying_to:{status:parent.id}};
    const result=await discordTweetPreview(links,async url=>response(url.endsWith('/101')?reply:parent),undefined,true,black);
    assert.equal(result.files.length,1);
    assert.equal(result.components.at(-1).content,'[notes.test/sun](https://notes.test/sun)\n[example.org/map](https://example.org/map)');
});

test('long links across four posts are kept whole or left out within the Discord limits',async()=>{
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const long='https://example.org/'+'a'.repeat(700);
    const text=[main.text,long,...Array.from({length:8},(_,i)=>'https://example.org/'+i)].join(' ');
    for(const media of [{},{all:[video]}]) {
        const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),text,media,
            quote:{...quote,text}}),undefined,true,black);
        const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
        const body=pieces.map(c=>c.content??'').join('');
        assert.ok(result.files.length && pieces.length<=40 && body.length<=4000);
        assert.ok(body.split('](https://example.org/').length>=5);
        for(const [,href] of body.matchAll(/\]\(([^)]*)\)/g)) assert.ok(href===long || /^https:\/\/example\.org\/\d$/.test(href));
    }
});

const xArticle={
    title:'The Hidden Trail to the Top of the Falls',
    preview_text:'A small wooden sign marks the turn beside the river. From there, a narrow path climbs through old pine trees to a clearing just above the waterfall.',
    content:{blocks:[{text:'Full article text for the reader.'}]},
    cover_media:{media_info:{__typename:'ApiImage',original_img_url:photo.url,ext_alt_text:'Clouds over the falls'}},
};

test('a quoted long post keeps the entire comment, five quote lines and the linked post’s counts in one black image',async()=>{
    const text='The path to the falls is open again. '.repeat(6)+'We will see you tomorrow.';
    const opening=['One long walk along the ridge. '.repeat(4).trim(),'The sky is clear all morning. '.repeat(2).trim(),
        'The sky is clear all morning. '.repeat(3)+'Bring'].join('\n');
    assert.deepEqual([text.length,opening.length],[247,279]);
    const story={...quote,is_note_tweet:true,card:linkCard,media:{},reposts:999,
        text:opening+' a camera. '+'The new trail crosses the river. '.repeat(25)+'Last paragraph.\n\n'+linkCard.url};
    const fields={text,quote:story,created_timestamp:Date.parse('2026-12-20T17:45:53-05:00')/1000,
        replies:71,reposts:164,quotes:110,likes:1420,bookmarks:474,views:86300};
    const result=await preview(fields,undefined,black);
    const {png,pixel}=await cardPixels(result);
    assert.equal(png.width,1196);
    assert.equal(pixel(0,0),'000000');
    const [outer,nested]=result.files[0].description.split('\n\nQuoting ');
    assert.equal(outer,'Ridge @ridge\n'+text+'\n5:45 PM · Dec 20, 2026 · 86,300 views · Replies 71 · Reposts 274 · Likes 1,420 · Bookmarks 474');
    assert.ok(nested.startsWith('Notes @notes\nOne long walk along the ridge.'));
    const excerpt=nested.slice('Notes @notes\n'.length).replace(/…$/,'');
    assert.ok(opening.startsWith(excerpt) && excerpt.length>200);
    assert.equal(result.files[0].name,'x-post-0-101.png');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[]);
    assert.doesNotMatch(JSON.stringify(result.components),/card_img|example\.org|Last paragraph|…/);
    const production=await preview(fields,undefined,{theme:'dark'});
    assert.ok(production.files[0].attachment.equals(result.files[0].attachment));
    assert.equal(production.files[0].description,null);
    const withoutFlag=await preview({...fields,quote:{...story,is_note_tweet:undefined}},undefined,black);
    assert.ok(withoutFlag.files[0].attachment.equals(result.files[0].attachment));
    // The existing reader and ordinary embeds still receive the unabridged source.
    const sections=await tweetReaderSections(main.id,async()=>response({...main,...fields}));
    assert.match(sections[1].body,/Last paragraph\.$/);
    const fallback=await discordTweetPreview(links,async()=>response({...main,...fields}));
    assert.equal(fallback.embeds[0].image.url,linkCard.image.url);
    assert.ok(fallback.embeds[0].description.includes(linkCard.url));
});

test('long quote previews respect hard breaks, translations, whole words and emoji without needing a site image',async()=>{
    const fields={...quote,is_note_tweet:true};
    const list=await preview({quote:{...fields,text:'One\nTwo\nThree\nFour\nFive\nSix\n'+'More. '.repeat(80)}},undefined,black);
    assert.equal(list.files[0].description,'Ridge @ridge\n'+main.text+'\n\nQuoting Notes @notes\nOne\nTwo\nThree\nFour\nFive…');
    const {png}=await cardPixels(list);
    const prefix='Walk '.repeat(55)+'up';
    for(const [ending,visible] of [[' 🧑🏽‍🚀 today',' 🧑🏽‍🚀'],[' there tomorrow',''],[' on. Next sentence.','']]) {
        const result=await preview({quote:{...fields,text:prefix+ending}},undefined,black);
        const alt=result.files[0].description.split('Notes @notes\n')[1].replaceAll('\n',' ');
        assert.equal(alt,prefix+visible);
    }
    const translated=await preview({quote:{...fields,lang:'es',text:'La ruta. '.repeat(70),card:linkCard}},
        async()=>'The route is open.',black);
    assert.match(translated.files[0].description,/Translated from Spanish\nThe route is open\.$/);
    assert.doesNotMatch(JSON.stringify(translated.components),/card_img/);
});

test('the long quote layout leaves uploaded photos, players, articles and short website previews intact',async()=>{
    const story={...quote,is_note_tweet:true,text:'A long update. '.repeat(24)};
    for(const item of [photo,video]) {
        const result=await preview({quote:{...story,media:{all:[item]}}},undefined,black);
        assert.ok(playerFrame(result).some(c=>c.items?.[0].media.url.startsWith(item.url)));
    }
    const site=await preview({quote:{...quote,card:linkCard}},undefined,black);
    assert.deepEqual(site.components.map(c=>c.type),[ComponentType.MediaGallery,ComponentType.TextDisplay]);
    assert.equal(site.components[1].content,'[example.org/trails/news/la…]('+linkCard.url+')');
    const article=await preview({quote:{...story,article:xArticle}},undefined,black);
    assert.ok(playerFrame(article).some(c=>c.content?.includes(xArticle.title)));
});

test('an X Article sits inside the quote, with paragraphs above the banner and a short headline and preview below',async()=>{
    const text='We finally found the trail above the falls.\n\nThe view is worth the climb.\n\nHere’s how to get there. 👇';
    const story={...quote,text:text+' https://x.com/i/article/555',article:xArticle};
    const downloads=[];
    const result=await preview({text:'One sunny weekend.\n\nOur hiking group:',quote:story},undefined,
        {...black,photo:async(url,size)=>{downloads.push([url,size]);return swatch('red',13)}});
    assert.deepEqual(downloads,[[photo.url+'?name=orig','large']]);
    const {png,pixel}=await cardPixels(result);
    assert.ok(350*28*2/png.height>=9.5);
    const file=result.files[0];
    assert.equal(file.name,'x-post-0-125.jpg-Example.png');
    assert.ok(file.description.includes('Quoting Notes @notes\n'+text+'\nX Article\nClouds over the falls\n'+xArticle.title+'\nA small wooden sign'));
    assert.match(file.description,/…$/);
    assert.doesNotMatch(file.description,/Full article text|https:/);
    // The cover fills the quote below its text, with the X Article badge in a corner.
    const red=Array.from({length:Math.floor(png.height*598/png.width)},(_,y)=>y).filter(y=>pixel(330,y)==='ff0000');
    assert.ok(red.length>150 && red.at(-1)-red[0]===red.length-1);
    assert.equal(pixel(540,red.at(-1)-25),'ff0000');
    assert.ok(Array.from({length:60},(_,x)=>pixel(90+x,red.at(-1)-25)).some(p=>p!=='ff0000'));
    result.components[0].items[0].media.url='https://cdn.discordapp.com/attachments/123/456/'+file.name+'?ex=abc';
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[photo.url+'?name=orig']);
    const source=await twitterPostFromMessage(msg,async url=>{
        assert.ok(url.endsWith('/125'));
        return response(story);
    });
    assert.equal(source.image.url,photo.url);
});

test('a standalone article without an intro uses the first blocks when there is no preview',async()=>{
    const result=await preview({text:'https://x.com/i/article/999',article:{...xArticle,preview_text:''}},
        undefined,{...black,photo:()=>swatch('red',13)});
    await cardPixels(result);
    assert.equal(result.files[0].description,'Ridge @ridge\nX Article\nClouds over the falls\n'+xArticle.title+'\nFull article text for the reader.');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo.url+'?name=orig']);
});

test('a translated introduction keeps its paragraphs separate from the translated article preview',async()=>{
    const result=await preview({text:'Un détour.\n\nSuivez le guide.',lang:'fr',article:{...xArticle,title:'Le sentier',preview_text:'Depuis la rivière.'}},
        async text=>{
            assert.equal(text,'Le sentier\n\nUn détour.\n\nSuivez le guide.\n\nDepuis la rivière.');
            return 'The trail\n\nA detour.\n\nFollow the guide.\n\nFrom the river.';
        },{...black,photo:()=>swatch('red',13)});
    await cardPixels(result);
    assert.equal(result.files[0].description,'Ridge @ridge\nTranslated from French\nA detour.\n\nFollow the guide.\nX Article\nClouds over the falls\nThe trail\nFrom the river.');
});

test('an unavailable, tall or sensitive cover keeps the quote, cover and article in order in one frame',async()=>{
    for(const mode of ['failed','tall','hidden']){
        let calls=0;
        const result=await preview({quote:{...quote,text:'Turn here.',article:xArticle,possibly_sensitive:mode==='hidden'}},
            undefined,{...black,photo:async()=>{calls++;return mode==='failed'?null:swatch('red',80)}});
        assert.equal(calls,mode==='hidden'?0:1);
        const [,body,header,intro,cover,story]=playerFrame(result);
        assert.equal(body.content,main.text);
        assert.equal(header.items[0].description,'Quoting Notes @notes');
        assert.equal(intro.content,'Turn here.');
        assert.equal(cover.items[0].media.url,photo.url+'?name=orig');
        assert.equal(cover.items[0].spoiler,mode==='hidden');
        assert.equal(story.content,'**'+xArticle.title+'**\n'+xArticle.preview_text);
        assert.deepEqual(getImageURLsFromMessage(uploadedMessage(result)),mode==='hidden'?[]:[photo.url+'?name=orig']);
    }
});

test('article fallbacks across four links keep the Discord text and component budgets',async()=>{
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const text=Array(15).fill('The entire trail report. '.repeat(5)).join('\n\n');
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),text,
        quote:{...quote,text,article:xArticle}}),undefined,true,black);
    const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
    const body=pieces.map(c=>c.content??'').join('');
    assert.ok(pieces.length<=40 && body.length<=4000);
    assert.equal(body.split(xArticle.title).length,5);
    assert.equal(pieces.filter(c=>c.items?.[0].media.url===photo.url+'?name=orig').length,4);
});

test('a shared article stays clickable below an earlier photo by the same author',async()=>{
    const item={...photo,width:731,height:1024};
    const older={...main,id:quote.id,text:'Still open?',media:{all:[item]}};
    const result=await preview({text:main.text+'\n\n'+linkCard.url,card:linkCard,quote:older},undefined,{theme:'dark',photo:async()=>null});
    const [header,caption,quoted,body,photos]=playerFrame(result);
    assert.equal(header.items[0].media.url,'attachment://x-post-0-125.png');
    assert.equal(caption.content,main.text+'\n[example.org/trails/news/la…]('+linkCard.url+')');
    assert.equal(quoted.items[0].media.url,'attachment://x-caption-1-1-125.png');
    assert.equal(body.content,older.text);
    assert.equal(photos.items[0].media.url,photo.url+'?name=orig');
    assert.doesNotMatch(JSON.stringify(result.components),/card_img|View post/);
    assert.deepEqual(await Promise.all(result.files.map(captionBackground)),['393a41ff','393a41ff']);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[photo.url+'?name=orig']);
    const source=await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/125'));
        return response({media:{photos:[item]}});
    });
    assert.equal(source.image.url,photo.url);
});

test('a quoted link stays in the same frame below the original gallery, with or without a site image',async()=>{
    const url='https://example.org/news/(lake)?q=1';
    for(const image of [linkCard.image,undefined]) {
        const result=await preview({media:{all:[photo,second]},quote:{...quote,text:url,card:{...linkCard,url,image}}},
            undefined,black);
        // The photos can't load, so they keep their own gallery above the link.
        const [,photos,,link]=playerFrame(result);
        assert.equal(photos.items.length,2);
        assert.equal(link.content,'[example.org/news/…](https://example.org/news/%28lake%29?q=1)');
        assert.doesNotMatch(JSON.stringify(result.components),/card_img/);
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),[photo,second].map(p=>p.url));
    }
});

test('photo quotes reserve room for complete links across long captions and community notes',async()=>{
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const text='Lake trail updates. '.repeat(100);
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),
        text,card:linkCard,community_note:{text:'Check local conditions.'},
        quote:{...quote,text,media:{all:[photo]}}}),undefined,true,black);
    const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
    const body=pieces.map(c=>c.content??'').join('');
    assert.ok(pieces.length<=40 && body.length<=4000);
    assert.equal(body.split(']('+linkCard.url+')').length,5);
    assert.ok(result.files.length<=10);
    assert.ok(result.files.some(f=>f.description?.includes('Readers added context')) || body.includes('Community Note'));
});

test('a labeled divider separates aligned photo bylines inside one frame',async()=>{
    const paragraphs=['We had the wrong name for the lake all summer. The map at the trailhead calls it Mirror Lake.',
        'Now I can see why.'];
    const fields={text:paragraphs.join('\n\n'),quote:{...quote,
        author:{...quote.author,verification:{verified:true,type:'individual'}},
        text:'Is this the turn by the old bridge?',media:{all:[{...photo,width:1500,height:1000}]}}};
    const result=await preview(fields,undefined,black);
    const [byline,first,second,quoted,text,photos]=playerFrame(result);
    assert.equal(byline.items[0].description,'Ridge @ridge');
    assert.deepEqual([first.content,second.content],paragraphs);
    assert.equal(quoted.items[0].description,'Quoting Notes @notes');
    assert.equal(text.content,fields.quote.text);
    assert.equal(photos.items[0].media.url,photo.url+'?name=orig');
    const [parent,child]=await Promise.all(result.files.map(f=>loadImage(f.attachment)));
    assert.deepEqual([parent.width,parent.height,child.width,child.height],[1024,60,1024,111]);
    const ctx=createCanvas(child.width,child.height).getContext('2d');
    ctx.drawImage(child,0,0);
    const pixel=(x,y)=>Buffer.from(ctx.getImageData(x,y,1,1).data).toString('hex');
    // Rules on either side of the centered label, with clear space around it.
    for(const x of [24,390,634,1000]) assert.equal(pixel(x,21),'5e606bff');
    for(const x of [416,608]) assert.equal(pixel(x,21),'393a41ff');
    assert.ok(Buffer.from(ctx.getImageData(430,0,164,46).data).includes(Buffer.from('c0c2cbff','hex')));
    assert.equal(pixel(12,child.height-30),'5e606bff');
    assert.deepEqual(await Promise.all(result.files.map(captionBackground)),['393a41ff','393a41ff']);
});

test('quoted headers preserve the entire byline width and translation alignment',async()=>{
    const author={name:'North Ridge Nature Reserve and Wildlife Observatory',handle:'northridgereserve',
        verification:{verified:true,type:'organization'},translatedFrom:'French',text:''};
    const [parent,child]=await Promise.all([false,true].map(async quoted=>{
        const result=await renderTweetCaption({...author,quoted},{theme:'dark',videoFrame:true});
        return loadImage(result.buffer);
    }));
    assert.equal(parent.height,Math.round((4+2*24+6+26+4)*1.5));
    const ctx=createCanvas(parent.width,parent.height).getContext('2d');
    ctx.drawImage(parent,0,0);
    const pixels=()=>ctx.getImageData(0,0,parent.width,parent.height).data;
    const original=pixels();
    // Below the divider, every pixel should match the same author at the top.
    ctx.drawImage(child,0,parent.height-child.height);
    assert.deepEqual(pixels(),original);
});

test('a translated quote keeps its language label above the account it replies to',async()=>{
    const pixels=async translatedFrom=>{
        const quoted={name:'Notes',handle:'notes',quoted:true,text:'Morning.',replyingTo:'trail',translatedFrom};
        const image=await loadImage((await renderTweetCaption({name:'Ridge',handle:'ridge',quoted:false,text:'The view.'},black,quoted)).buffer);
        const ctx=createCanvas(image.width,image.height).getContext('2d');
        ctx.drawImage(image,0,0);
        return {width:image.width,data:ctx.getImageData(0,0,image.width,image.height).data};
    };
    const [french,german]=await Promise.all(['French','German'].map(pixels));
    assert.equal(french.data.length,german.data.length);
    // Only the language differs. The replied-to handle is the first link-blue text.
    let label=-1,handle=Infinity;
    for(let i=0;i<french.data.length;i+=4) {
        const row=Math.floor(i/4/french.width);
        if([0,1,2].some(c=>french.data[i+c]!==german.data[i+c])) label=row;
        if(french.data[i+2]-french.data[i]>100) handle=Math.min(handle,row);
    }
    assert.ok(label>0);
    assert.ok(label<handle,`label ends at ${label}, handle starts at ${handle}`);
});

test('a longer comment stays in one image with a quoted gallery',async()=>{
    const items=[photo,second].map(item=>({...item,width:400,height:400}));
    const quoted={...quote,media:{all:items}};
    const options={...black,photo:()=>swatch('red',32)};
    const text='The river was running so high that we had to turn back at the bridge. '.repeat(5).trim();
    for(const fields of [{quote:quoted},{text,quote:quoted}]) await cardPixels(await preview(fields,undefined,options));
});

test('a tall photo pair reuses the decoded tiles and retains both originals after a native caption',async()=>{
    const loads=[];
    const items=[photo,second];
    const result=await preview({media:{all:items},text:'The river was running high.\n'.repeat(26).trim()},undefined,
        {...black,photo:async(url,size)=>{loads.push([url,size]);return swatch('red',60);}});
    const urls=items.map(item=>item.url+'?name=orig');
    assert.deepEqual(loads,urls.map(url=>[url,'medium']));
    const [,text,grid]=playerFrame(result);
    assert.match(text.content,/The river/);
    assert.equal(grid.items.length,1);
    assert.match(grid.items[0].media.url,/^attachment:\/\/x-pair-/);
    assert.deepEqual(getImageURLsFromMessage(uploadedMessage(result)),urls);
});

test('both authors can have a pair, with native fallbacks when a batch reaches ten files',async()=>{
    const items=album(4).map(p=>({...p,width:400,height:800}));
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    let loads=0;
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),
        text:'The river was running high.\n'.repeat(24).trim(),media:{all:items.slice(0,2)},quote:{...quote,media:{all:items.slice(2)}}}),undefined,true,
        {theme:'dark',photo:async()=>{loads++;return swatch('red',64);}});
    assert.equal(loads,4);
    assert.equal(new Set(result.files.map(f=>f.name)).size,10);
    const cards=result.components.filter(c=>c.type===ComponentType.Container);
    assert.equal(cards.length,4);
    const originals=items.map(item=>item.url+'?name=orig');
    for(const [i,card] of cards.entries()){
        const media=card.components.filter(c=>c.items && !/x-(?:caption|post)-/.test(c.items[0].media.url));
        assert.deepEqual(media.map(c=>c.items.length),i===0?[1,1]:[2,2]);
        assert.deepEqual(getImageURLsFromMessage(timelineMessage({components:[card]})),originals);
    }
});

test('a video keeps its player and quoted pairs skip cropping only when safe and needed',async()=>{
    const items=[{...photo,width:236,height:367},{...second,width:400,height:400}];
    const square={...items[0],width:367};
    const long={...items[0],url:'https://pbs.twimg.com/media/'+'a'.repeat(226)+'.png'};
    for(const [photos,hidden,fit] of [[items,false,true],[items,true,false],[[square,items[1]],false,false],
        [[long,items[1]],false,false],[[items[0],gif],false,false]]){
        let loads=0;
        const result=await preview({media:{all:[video]},quote:{...quote,media:{all:photos},possibly_sensitive:hidden}},
            undefined,{...black,photo:async()=>{loads++;return swatch('red',50);}});
        const parts=playerFrame(result);
        assert.equal(parts[2].items[0].media.url,video.url);
        assert.equal(parts.at(-1).items.length,fit?1:2);
        assert.equal(loads,fit?2:0);
        if(fit){
            assert.deepEqual(getImageURLsFromMessage(uploadedMessage(result)),photos.map(p=>p.url+'?name=orig'));
            assert.equal((await twitterPostFromMessage(uploadedMessage(result),async url=>{
                assert.ok(url.endsWith('/101'));
                return response({...main,media:{videos:[video]}});
            })).clip.clip_url,video.url);
        } else if(hidden) assert.ok(parts.at(-1).items.every(item=>item.spoiler));
    }
});

test('portraits stay with their author on either side of the quote, in one image',async()=>{
    for (const own of [true,false]) {
        const result=await preview({media:{all:own?[photo]:[]},
            quote:{...quote,media:{all:own?[]:[second]},community_note:{text:'Look for @everyone.'}}},undefined,
            {...black,photo:()=>swatch('red',64)});
        await cardPixels(result);
        const alt=result.files[0].description;
        assert.equal(alt.indexOf('At dawn')<alt.indexOf('Quoting Notes'),own);
        assert.match(alt,/Readers added context\nLook for @everyone\.$/);
        const item=own?photo:second;
        const msg=timelineMessage(result);
        assert.deepEqual(getImageURLsFromMessage(msg),[item.url+'?name=orig']);
        const source=await twitterPostFromMessage(msg,async endpoint=>{
            assert.ok(endpoint.endsWith(own?'/101':'/125'));
            return response({media:{photos:[item]}});
        });
        assert.equal(source.image.url,item.url);
    }
});

test('tall photo batches respect component and text limits across authors and gallery continuations',async()=>{
    const links=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const items=album(13).map(p=>({...p,width:400,height:800}));
    const text=Array(9).fill('The trail is open. '.repeat(7)).join('\n\n');
    const note={text:'Check the latest trail conditions. '.repeat(20)};
    const result=await discordTweetPreview(links,async url=>response({...main,id:url.split('/').at(-1),
        text,community_note:note,media:{all:items.slice(0,1)},
        quote:{...quote,text,community_note:note,media:{all:items.slice(1)}}}),undefined,true,black);
    const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
    const body=pieces.map(c=>c.content??'').join('');
    assert.ok(pieces.length<=40 && body.length<=4000);
    assert.equal(result.files.length,8);
    assert.equal(result.components.filter(c=>c.type===ComponentType.Container).length,4);
    assert.equal(result.components.filter(c=>c.type===ComponentType.Separator).length,3);
    assert.equal(body.match(/Community Note/g).length,8);
    assert.ok(body.match(/The trail is open/g).length>=8);
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),items.map(p=>p.url+'?name=orig'));
    await assert.rejects(twitterPostFromMessage(timelineMessage(result)),/exactly one/);
});

test('photo-only posts with or without a photo-only quote still fit in a single card',async()=>{
    const options={...black,photo:async url=>swatch(url.startsWith(photo.url)?'red':'blue',128)};
    for(const quoted of [false,true]) {
        const result=await preview({text:'',media:{all:[photo]},
            quote:quoted?{...quote,text:'',media:{all:[second]}}:undefined},undefined,options);
        const {png,pixel}=await cardPixels(result);
        assert.ok(png.height<=3000);
        // The linked post's narrow photo starts at the text. A quoted one is centered.
        assert.equal(pixel(90,150),'ff0000');
        assert.equal(pixel(323,150),'000000');
        const bottom=png.height*598/png.width-90;
        assert.equal(pixel(quoted?323:90,bottom),quoted?'0000ff':'ff0000');
        assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),(quoted?[photo,second]:[photo]).map(p=>p.url+'?name=orig'));
    }
});

test('failed photo loads keep native galleries under their owners, including a quoted photo',async()=>{
    for (const own of [true,false]) {
        const result=await preview({media:{all:own?[photo]:[]},quote:{...quote,media:{all:[second]}}},undefined,black);
        assert.equal(result.files.length,own?2:1);
        const parts=playerFrame(result);
        assert.equal(parts.at(-1).items[0].media.url,second.url);
        if(own)assert.equal(parts[1].items[0].media.url,photo.url);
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
    const [first,divider,last]=result.components;
    assert.equal(first.type,ComponentType.Container);
    assert.equal(first.components[1].items[0].spoiler,true);
    assert.deepEqual(divider,{type:ComponentType.Separator,divider:true});
    assert.equal(last.type,ComponentType.Container);
    assert.deepEqual(getImageURLsFromMessage(message),[second.url]);
    await assert.rejects(twitterPostFromMessage(message,async()=>assert.fail()),/exactly one/);
});

test('a standalone photo and a grouped player stay distinct in either order',async()=>{
    for(const ids of [['101','102'],['102','101']]) {
        const list=tweetLinks(ids.map(id=>'https://x.com/ridge/status/'+id).join(' '));
        const result=await discordTweetPreview(list,async url=>response({...main,id:url.split('/').at(-1),
            media:{all:[url.endsWith('101')?photo:video]}}),undefined,true,{...black,photo:()=>swatch('red')});
        const message=timelineMessage(result);
        assert.equal(result.components.length,3);
        assert.equal(result.components[1].type,ComponentType.Separator);
        assert.equal(result.components[ids.indexOf('102')*2].type,ComponentType.Container);
        assert.deepEqual(await Promise.all(result.files.map(captionBackground)),ids.map(id=>id==='102'?'393a41ff':'000000ff'));
        assert.deepEqual(getImageURLsFromMessage(message),[photo.url+'?name=orig']);
        await assert.rejects(twitterPostFromMessage(message,async()=>assert.fail()),/exactly one/);
    }
});

test('Discord attachment URLs preserve originals and skip the preview even after a restart',async()=>{
    const items=[{...photo,url:'https://pbs.twimg.com/media/OwN-1_?format=png&name=small'},second];
    const result=await preview({media:{all:items},quote:{...quote,media:{all:[photo]}}},undefined,
        {...black,photo:async url=>url.includes('OwN')?article('red'):swatch('blue',32)});
    const attachments=result.files.map((f,i)=>({name:f.name,contentType:'image/png',
        url:'https://cdn.discordapp.com/attachments/123/45'+i+'/'+f.name+'?ex=abc'}));
    assert.equal(attachments.length,1);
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
    assert.equal(playerFrame(result).length,2);
    const msg=timelineMessage(result);
    assert.deepEqual(getImageURLsFromMessage(msg),[named.url,long.url]);
    assert.deepEqual((await twitterPostFromMessage(msg,async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{photos:[named,long]}});
    })).image.map(p=>p.url),[named.url,long.url]);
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

test('a self-quote places each player under its own translated caption in one frame',async()=>{
    const clip={...video,alt_text:'A flower opening'};
    const other={type:'video',formats:[{bitrate:100,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'}]};
    const fields={lang:'ja',text:'今日の花。',media:{all:[clip]},
        quote:{...quote,lang:'ja',author:main.author,text:'昨日の花。',media:{all:[other]}}};
    const translate=async text=>text===fields.text?'Today’s flowers.':'Yesterday’s flowers.';
    const payload=await preview(fields,translate,black);
    const parts=playerFrame(payload);
    const {MediaGallery:gallery,TextDisplay:body}=ComponentType;
    assert.deepEqual(parts.map(c=>c.type),[gallery,body,gallery,gallery,body,gallery]);
    assert.deepEqual(parts.map(c=>c.content??c.items.map(i=>i.media.url)),[
        ['attachment://x-post-0-101.png'],'Today’s flowers.',[clip.url],
        ['attachment://x-caption-1-1-125.png'],'Yesterday’s flowers.',[other.formats[0].url],
    ]);
    assert.deepEqual(payload.files.map(f=>f.description),[
        'Ridge @ridge\nVideo\nTranslated from Japanese','Quoting Ridge @ridge\nVideo\nTranslated from Japanese',
    ]);
    assert.equal(parts[2].items[0].description,clip.alt_text);
    const hidden=await preview({...fields,quote:{...fields.quote,possibly_sensitive:true}},translate,black);
    assert.deepEqual([2,5].map(i=>playerFrame(hidden)[i].items[0].spoiler),[false,true]);
    const original=await preview(fields,translate);
    assert.equal(original.files.length,2);
    assert.deepEqual(original.components[0].components.map(c=>c.items?.length),[1,1,1,1,undefined]);
});

test('uploading both videos preserves their positions and replies still use the linked clip',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    const fields={media:{all:[video]},likes:1320,quote:{...quote,media:{all:[other]},likes:9000}};
    const card=await preview(fields,undefined,{theme:'dark'});
    const sent=await attachTweetMedia(card,async url=>new Response(Buffer.from(url),{headers:{'content-type':'video/mp4'}}));
    const parts=playerFrame(sent);
    assert.deepEqual(parts.map(c=>c.content??c.items[0].media.url),[
        'attachment://'+sent.files[0].name,main.text,'attachment://'+sent.files[2].name,
        'attachment://'+sent.files[1].name,quote.text,'attachment://'+sent.files[3].name,
    ]);
    assert.deepEqual(sent.files.slice(2).map(f=>f.attachment.toString()),[video.url,other.url]);
    const message=uploadedMessage(sent);
    assert.deepEqual(getImageURLsFromMessage(message),[]);
    const source=await twitterPostFromMessage(message,async endpoint=>{
        assert.equal(endpoint,'https://api.fxtwitter.com/2/status/101');
        return response({media:{videos:[video]}});
    });
    assert.equal(source.clip.clip_url,video.url);
});

test('two videos stay in post order with empty or long captions and a quoted Community Note',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    for(const text of ['',Array(22).fill('Six at dawn.').join('\n')]) {
        const result=await preview({text,media:{all:[video]},quote:{...quote,text,media:{all:[other]},
            community_note:{text:'The north trail is closed.'}}},undefined,black);
        const body=text?[text]:[];
        assert.deepEqual(playerFrame(result).map(c=>c.content??c.items[0].media.url),[
            'attachment://'+result.files[0].name,...body,video.url,
            'attachment://'+result.files[1].name,...body,'**Community Note**\nThe north trail is closed.',other.url,
        ]);
    }
});

test('thread context and nested quotes cannot move a player past its own caption',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    const parent={...main,id:'99',text:'Where did you go?'};
    const fields={...main,replying_to:{status:parent.id},media:{all:[video]},
        quote:{...quote,media:{all:[other]},quote:{...main,id:'130',text:'Along the ridge.'}}};
    const result=await discordTweetPreview(links,async url=>response(url.endsWith('/99')?parent:fields),undefined,true,black);
    const parts=playerFrame(result);
    assert.equal(parts.length,4);
    assert.match(parts[0].items[0].description,/Where did you go\?.*Reply · Ridge @ridge\nVideo\nThe view at six\./s);
    assert.equal(parts[1].items[0].media.url,video.url);
    assert.equal(parts[2].items[0].description,'Quoting Notes @notes\nVideo\nMorning!');
    assert.equal(parts[3].items[0].media.url,other.url);
});

test('the main video plays above its text quote even when its caption is empty',async()=>{
    const result=await preview({text:'',media:{all:[video]},quote},undefined,black);
    const [header,player,after,body]=playerFrame(result);
    assert.equal(header.items[0].description,'Ridge @ridge\nVideo');
    assert.equal(player.items[0].media.url,video.url);
    assert.equal(after.items[0].description,'Quoting Notes @notes');
    assert.equal(body.content,quote.text);
    assert.deepEqual(await Promise.all(result.files.map(captionBackground)),['393a41ff','393a41ff']);
});

test('self-quotes keep the spoiler and reply source with the right clip after Discord renames URLs',async()=>{
    const film={media:{all:[video]},possibly_sensitive:true};
    const self={...quote,author:main.author,text:''};
    for(const quoted of [false,true]) {
        const result=await preview(quoted?{quote:{...self,...film}}:{quote:self,...film},undefined,black);
        const parts=playerFrame(result);
        assert.equal(parts.length,4);
        const player=parts[quoted?3:2];
        assert.equal(player.items[0].media.url,video.url);
        assert.equal(player.items[0].spoiler,true);
        const attachments=new Map(result.files.map(file=>[file.name,{name:file.name,contentType:'image/png',
            size:file.attachment.length,url:'https://cdn.discordapp.com/attachments/123/456/'+file.name+'?ex=abc'}]));
        for(const part of result.components.flatMap(c=>c.components??c)) {
            const item=part.items?.[0];
            if(item?.media.url.startsWith('attachment://'))item.media.url=attachments.get(item.media.url.slice(13)).url;
        }
        const msg={...timelineMessage(result),attachments};
        assert.deepEqual(getImageURLsFromMessage(msg),[]);
        const source=await twitterPostFromMessage(msg,async endpoint=>{
            assert.ok(endpoint.endsWith(quoted?'/125':'/101'));
            return response({media:{videos:[video]}});
        });
        assert.equal(source.clip.clip_url,video.url);
    }
});

test('the full text stays with each author across long video captions and Community Notes',async()=>{
    const text=Array(14).fill('Along the ridge.').join('\n');
    const film={media:{all:[video]}};
    for(const quoted of [false,true]) {
        const result=await preview({text,community_note:{text:'Outer note.'},
            quote:{...quote,text,community_note:{text:'Inner note.'},...(quoted?film:{})},...(quoted?{}:film)},undefined,black);
        assert.equal(result.files.length,2);
        const parts=playerFrame(result);
        assert.deepEqual(parts.map(c=>c.content??c.items[0].media.url),[
            'attachment://'+result.files[0].name,text,'**Community Note**\nOuter note.',
            ...(quoted?[]:[video.url]),
            'attachment://'+result.files[1].name,text,'**Community Note**\nInner note.',
            ...(quoted?[video.url]:[]),
        ]);
    }
});

test('four video posts with video quotes stay within both Discord budgets',async()=>{
    const links=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const text=Array.from({length:12},(_,i)=>'Stop '+i).join('\n\n');
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    const result=await discordTweetPreview(links,async url=>response({...main,id:url.split('/').at(-1),text,
        quote:{...quote,text,media:{all:[other]}},media:{all:[video]}}),undefined,true,{theme:'dark'});
    const pieces=result.components.flatMap(c=>[c,...(c.components??[])]);
    assert.ok(pieces.length<=40 && pieces.map(c=>c.content??'').join('').length<=4000);
    assert.equal(result.files.length,8);
    assert.equal(new Set(result.files.map(f=>f.name)).size,8);
    assert.equal(pieces.filter(c=>c.type===ComponentType.Separator).length,3);
    assert.equal(pieces.filter(c=>c.items?.[0].media.url===video.url).length,4);
    assert.equal(pieces.filter(c=>c.items?.[0].media.url===other.url).length,4);
    assert.equal(pieces.filter(c=>c.content?.includes('Stop 11')).length,8);
});

test('a quoted GIF delivered as an MP4 gets no video marker',async()=>{
    const result=await preview({quote:{...quote,media:{all:[{...gif,type:'video'}]}}},undefined,black);
    assert.doesNotMatch(result.files[0].description,/Video/);
    assert.equal(playerFrame(result)[1].items[0].media.url,'https://gif.fxtwitter.com/tweet_video/Loop.webp');
});

test('video attribution works without a handle, in replies and on standalone clips', async()=>{
    const film={media:{all:[video]}};
    const missing=await preview({quote:{...quote,...film,author:{name:'@everyone',screen_name:'bad **name**'}}},undefined,black);
    assert.equal(missing.files[1].description,'Quoting @everyone\nVideo');
    const parts=playerFrame(missing);
    assert.equal(parts.at(-2).content,quote.text);
    assert.equal(parts.at(-1).items[0].media.url,video.url);
    const reply=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
        ?{...main,...film,replying_to:{status:'125'}}:quote),undefined,true,black);
    assert.match(reply.files[0].description,/Reply · Ridge @ridge\nVideo\nThe view at six\./);
    assert.equal(playerFrame(reply)[1].items[0].media.url,video.url);
    const solo=await preview(film,undefined,black);
    assert.equal(playerFrame(solo).length,3);
    assert.deepEqual(playerFrame(solo)[1],{type:ComponentType.TextDisplay,content:main.text});
    assert.match(solo.files[0].description,/\nVideo$/);
    // The accessible demo transcript can name the video without painting that word on the byline.
    const plain=await renderTweetCaption({name:'Ridge',handle:'ridge',text:'',quoted:false},{...black,videoFrame:true});
    assert.ok(solo.files[0].attachment.equals(plain.buffer));
});

test('a high-density byline keeps the name centered and the avatar compact at chat width',async()=>{
    const result=await preview({media:{all:[video]}},undefined,black);
    const png=await loadImage(result.files[0].attachment);
    // At 125% display scaling and 125% zoom, avoid enlarging the source pixels.
    assert.ok(png.width>=600*1.25*1.25);
    const scale=600/png.width;
    assert.equal(Math.round(png.height*scale),35);
    const ctx=createCanvas(png.width,png.height).getContext('2d');
    ctx.drawImage(png,0,0);
    const pixel=(x,y)=>Buffer.from(ctx.getImageData(x,y,1,1).data).toString('hex');
    for(const x of [0,png.width-1]) for(const y of [0,png.height-1]) assert.equal(pixel(x,y),'393a41ff');
    assert.equal(pixel(12,30),'5e606bff');
    assert.ok(Buffer.from(ctx.getImageData(170,0,120,png.height).data).includes(Buffer.from('c0c2cbff','hex')));
    assert.ok(Buffer.from(ctx.getImageData(62,0,105,png.height).data).includes(Buffer.from('f3f4f6ff','hex')));
    const ink=[];
    for(let y=0;y<png.height;y++) {
        if(ctx.getImageData(62,y,105,1).data.some((v,i)=>i%4===0 && v>130)) ink.push(y);
    }
    assert.ok(Math.abs((ink[0]+ink.at(-1))/2-png.height/2)<2);
    assert.ok(ink.length*scale>=16 && ink.length*scale<=21);
    // A compact byline has no decorative overflow menu in the middle of a message.
    assert.ok(ctx.getImageData(png.width-64,0,64,png.height).data.every((v,i)=>v===[57,58,65,255][i%4]));
    assert.equal(playerFrame(result)[2].items[0].media.url,video.url);
});

test('two-line video captions stay native while reply photos keep their full resolution',async()=>{
    const fields={text:'The first bend in the trail.\nWatch for the bridge.',media:{all:[video]}};
    const result=await preview(fields,undefined,black);
    const caption=await loadImage(result.files[0].attachment);
    assert.deepEqual([caption.width,caption.height],[1024,60]);
    assert.equal(playerFrame(result)[1].content,fields.text);
    assert.equal(playerFrame(result)[2].items[0].media.url,video.url);
    const reply=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
        ?{...main,...fields,replying_to:{status:quote.id}}:{...quote,media:{all:[photo]}}),
        undefined,true,{...black,photo:async()=>swatch('green')});
    assert.equal((await loadImage(reply.files[0].attachment)).width,1148);
    assert.ok(reply.files[0].description.includes(fields.text));
    assert.equal(playerFrame(reply).at(-1).items[0].media.url,video.url);
});

test('a video self-quote keeps readable captions, its player and one uncropped four-by-two photo grid',async()=>{
    const text=Array.from({length:19},(_,i)=>'> Trail marker '+(i+1)+' along the river').join('\n');
    const photos=Array.from({length:8},(_,i)=>({...photo,url:'https://pbs.twimg.com/media/trail'+i+'.jpg'}));
    const album={...quote,author:main.author,text:'The map of our route.',media:{all:photos}};
    const nested={...quote,id:'130',text:'Watch for this turn.',media:{all:[second]}};
    const downloads=[];
    const colors=['#ff0000','#00ff00','#0000ff','#ffffff','#00ffff','#ff00ff','#ffff00','#000000'];
    const result=await discordTweetPreview(links,async url=>response(url.endsWith('/101')
        ?{...main,text:text+'\n\nWe made it.',media:{all:[video]},quote:album}
        :{...album,quote:nested}),undefined,true,{...black,photo:async (url,size)=>{
            downloads.push([url,size]);
            return swatch(colors[photos.findIndex(p=>url.startsWith(p.url))],64);
        }});
    const [header,markers,end,clip,byline,body,grid]=playerFrame(result);
    assert.equal(header.items[0].description,'Ridge @ridge\nVideo');
    assert.equal(markers.content,text.replace(/^>/gm,'\\>'));
    assert.equal(end.content,'We made it.');
    assert.equal(clip.items[0].media.url,video.url);
    assert.equal(byline.items[0].description,'Quoting Ridge @ridge');
    assert.equal(body.content,album.text);
    assert.deepEqual(downloads,photos.map(p=>[p.url+'?name=orig','large']));
    assert.equal(grid.type,ComponentType.MediaGallery);
    assert.deepEqual(grid.items.map(i=>i.media.url),['attachment://x-album-0-125.jpg']);
    assert.equal(result.files.length,3);
    const file=result.files[2];
    assert.equal(file.name,'x-album-0-125.jpg');
    const sheet=await loadImage(file.attachment);
    assert.ok(Math.abs(sheet.width-sheet.height)<10);
    const pixels=createCanvas(sheet.width,sheet.height).getContext('2d');
    pixels.drawImage(sheet,0,0);
    for(const [i,color] of colors.entries()){
        const [x,y]=[(i%4+.5)*sheet.width/4,(Math.floor(i/4)+.5)*sheet.height/2];
        const actual=pixels.getImageData(x,y,1,1).data;
        assert.ok(Buffer.from(color.slice(1),'hex').every((v,j)=>Math.abs(actual[j]-v)<5));
    }
    assert.equal(playerFrame(result).length,7);
    assert.deepEqual(getImageURLsFromMessage(uploadedMessage(result)),photos.map(p=>p.url+'?name=orig'));
    const [first,quoted]=await Promise.all(result.files.slice(0,2).map(f=>loadImage(f.attachment)));
    assert.deepEqual([first.height,quoted.height],[60,111]);
    const ctx=createCanvas(quoted.width,quoted.height).getContext('2d');
    ctx.drawImage(quoted,0,0);
    const pixel=(x,y)=>Buffer.from(ctx.getImageData(x,y,1,1).data).toString('hex');
    assert.equal(pixel(24,21),'5e606bff'); // divider beside the label
    assert.equal(pixel(12,81),'5e606bff'); // left-aligned avatar
    const source=await twitterPostFromMessage(uploadedMessage(result),async endpoint=>{
        assert.ok(endpoint.endsWith('/101'));
        return response({media:{videos:[video]}});
    });
    assert.equal(source.clip.clip_url,video.url);
});

test('a photo above a quoted video uses native captions even without a nested lookup',async()=>{
    let calls=0;
    const result=await preview({media:{all:[photo]},quote:{...quote,media:{all:[video]},possibly_sensitive:true}},
        undefined,{...black,photo:async()=>{calls++;return null}});
    const [header,caption,still,byline,body,clip]=playerFrame(result);
    assert.equal(calls,0);
    assert.equal(header.items[0].description,'Ridge @ridge');
    assert.equal(caption.content,main.text);
    assert.equal(still.items[0].media.url,photo.url);
    assert.equal(byline.items[0].description,'Quoting Notes @notes\nVideo');
    assert.equal(body.content,quote.text);
    assert.equal(clip.items[0].media.url,video.url);
    assert.ok(clip.items[0].spoiler);
});

test('four video links respect file limits and use native galleries when a grid would displace a byline',async()=>{
    const batch=tweetLinks([101,102,103,104].map(id=>'https://x.com/ridge/status/'+id).join(' '));
    const text=Array(10).fill('Tall caption.').join('\n\n');
    const result=await discordTweetPreview(batch,async url=>response({...main,id:url.split('/').at(-1),text,
        media:{all:[video]},quote:{...quote,text,media:{all:album(5)}}}),undefined,true,{...black,photo:()=>swatch('red')});
    const flatten=c=>[c,...(c.components??[]).flatMap(flatten)];
    const pieces=result.components.flatMap(flatten);
    assert.ok(pieces.length<=40 && result.files.length===10);
    assert.equal(pieces.filter(c=>c.items?.[0].media.url===video.url).length,4);
    assert.equal(pieces.filter(c=>c.type===ComponentType.Button).length,0);
    assert.equal(pieces.filter(c=>c.items?.length===5).length,2);
    assert.deepEqual(result.files.filter(f=>f.name.startsWith('x-album-')).map(f=>f.name),
        ['x-album-0-125.jpg','x-album-1-125.jpg']);
});

test('a native photo before a combined album stays first in reply commands, even after upload',async()=>{
    const items=album(13);
    const urls=[photo,...items].map(p=>p.url+'?name=orig');
    const result=await preview({media:{all:[photo]},quote:{...quote,media:{all:items}}},
        undefined,{...black,photo:async (url,size)=>{
            assert.equal(size,'medium');
            return swatch('red');
        }});
    assert.match(result.files[0].name,/^x-post-0-101\.z-/);
    assert.equal(result.files[2].name,'x-album-0-125.jpg');
    assert.deepEqual(getImageURLsFromMessage(timelineMessage(result)),urls);
    const bytes=createCanvas(16,16).toBuffer('image/jpeg');
    const sent=await attachTweetMedia(result,async()=>new Response(bytes,{headers:{'content-type':'image/jpeg'}}));
    assert.equal(sent.files.length,4);
    assert.deepEqual(getImageURLsFromMessage(uploadedMessage(sent)),urls);
});

test('one failed download restores all eight originals in a native gallery',async()=>{
    const items=album(8);
    const card=await preview({quote:{...quote,media:{all:items}}},undefined,
        {...black,photo:async url=>url.startsWith(items[5].url)?null:swatch('red')});
    const urls=items.map(p=>p.url+'?name=orig');
    assert.equal(card.files.length,2);
    assert.equal(card.files[0].name,'x-post-0-125.png');
    assert.deepEqual(playerFrame(card).at(-1).items.map(i=>i.media.url),urls);
    assert.deepEqual(getImageURLsFromMessage(uploadedMessage(card)),urls);
    const image=await swatch('red');
    assert.equal(await renderTweetAlbum(items.map(()=>({image})),1),null);
});

test('a second album during a render uses a native gallery and leaves the next render available',async()=>{
    const fields={quote:{...quote,media:{all:album(5)}}};
    const options={...black,photo:()=>swatch('lime',64)};
    let concurrent;
    const first=await preview(fields,undefined,{...black,photo:async()=>{
        concurrent ??= preview(fields,undefined,options);
        await concurrent;
        return swatch('red',64);
    }});
    assert.equal(first.files[2].name,'x-album-0-125.jpg');
    assert.equal(playerFrame(await concurrent).at(-1).items.length,5);
    assert.equal((await preview(fields,undefined,options)).files[2].name,'x-album-0-125.jpg');
});

test('small, sensitive, mixed and unkeyed photo quotes keep their native galleries',async()=>{
    const tooLong=album(5);
    tooLong[0].url='https://pbs.twimg.com/media/'+'a'.repeat(226)+'.jpg';
    for(const [items,hidden] of [[album(4),false],[album(6),true],[[...album(5),gif],false],[tooLong,false],[album(21),false]]) {
        const downloads=[];
        const result=await preview({media:{all:[video]},quote:{...quote,possibly_sensitive:hidden,media:{all:items}}},
            undefined,{...black,photo:async url=>{downloads.push(url);return swatch('red')}});
        const parts=playerFrame(result);
        assert.deepEqual(downloads,[]);
        assert.ok(!parts.some(c=>c.type===ComponentType.ActionRow));
        assert.ok(parts.at(-1).items.every(item=>item.spoiler===hidden));
    }
});

test('GIFs and multiple attachments stay with their own galleries',async()=>{
    const other={...video,url:'https://video.twimg.com/ext_tw_video/456/vid/grass.mp4'};
    for(const items of [[{...gif,type:'video'}],[photo,other]]) {
        const quoted={...quote,media:{all:items}};
        const result=await preview({media:{all:[video]},quote:quoted},undefined,black);
        assert.equal(result.files.length,2);
        const parts=playerFrame(result);
        assert.equal(parts[1].content,main.text);
        assert.equal(parts[2].items[0].media.url,video.url);
        assert.equal(parts[4].content,quote.text);
        assert.equal(parts[5].items.length,items.length);
        assert.equal(parts[3].items[0].description.includes('Video'),items.includes(other));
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

test('long videos use the best file Discord can load and short ones skip the size lookup',async()=>{
    const base='https://video.twimg.com/amplify_video/2135222036712521728/vid/avc1/';
    const mib=n=>n*1024*1024;
    // Sizes of a real 17-minute post whose 2880x2160 file left a broken tile.
    const files=[['360x270',256000,mib(15)],['480x360',832000,mib(45)],['960x720',2176000,mib(129)],
        ['1440x1080',10368000,mib(427)],['2880x2160',25128000,mib(1466)]];
    const at=name=>base+name+'/clip.mp4?tag=29';
    const show=async({duration=1050.331,sizes={},fail=false,where=v=>({media:{all:[v]}})}={})=>{
        const heads=[];
        const long={type:'video',url:at('2880x2160'),duration,formats:[
            {url:base+'list.m3u8'},{url:'https://video.twimg.com.evil.test/a.mp4',bitrate:1},
            ...files.map(([name,bitrate])=>({url:at(name),bitrate}))]};
        const result=await discordTweetPreview(links,async(endpoint,options)=>{
            if(options?.method!=='HEAD') return response({...main,...where(long)});
            heads.push(endpoint);
            if(fail) throw new Error('offline');
            const name=endpoint.slice(base.length).split('/')[0];
            return new Response('',{headers:{'content-length':String(sizes[name]??files.find(f=>f[0]===name)[2])}});
        },undefined,true,{theme:'dark',photo:async()=>null});
        const urls=JSON.stringify(result.components).match(/https:\/\/video\.twimg\.com[^"]+/g);
        return {urls,heads};
    };
    let shown=await show();
    assert.deepEqual(shown.urls,[at('480x360')]);
    assert.deepEqual(shown.heads,['2880x2160','1440x1080','960x720'].map(at));
    // The actual size wins over X's high bitrate ceiling, up to the exact limit.
    assert.deepEqual((await show({sizes:{'960x720':discordVideoBytes}})).urls,[at('960x720')]);
    assert.deepEqual((await show({sizes:{'2880x2160':mib(100)}})).urls,[at('2880x2160')]);
    assert.deepEqual((await show({fail:true})).urls,[at('480x360')]);
    assert.deepEqual((await show({duration:36000,sizes:{'360x270':mib(500),'480x360':mib(900)}})).urls,[at('360x270')]);
    assert.deepEqual((await show({where:v=>({quote:{...quote,media:{all:[v]}}})})).urls,[at('480x360')]);
    for(const duration of [20,undefined,null]) {
        shown=await show({where:v=>({media:{videos:[{...v,duration}]}})});
        assert.deepEqual(shown.urls,[at('2880x2160')]);
        assert.deepEqual(shown.heads,[]);
    }
});
