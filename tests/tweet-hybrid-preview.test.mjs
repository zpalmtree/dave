import assert from 'node:assert/strict';
import test from 'node:test';
import {ComponentType, ContainerComponent, MessageFlags} from 'discord.js';
import {Response} from 'node-fetch';
import {loadImage} from 'canvas';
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
