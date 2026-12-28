import assert from 'node:assert/strict';
import test from 'node:test';
import {ComponentType, MessageFlags} from 'discord.js';
import {Response} from 'node-fetch';
import {createCanvas, loadImage} from 'canvas';
import {renderTweetCaption} from '../dist/TweetCaption.js';
import {discordTweetPreview, tweetLinks} from '../dist/TweetTranslation.js';
import {handleTweetReader, tweetReaderPages} from '../dist/TweetReader.js';

const main = {id:'101',type:'status',author:{name:'Ridge',screen_name:'ridge'},text:'First.\nSecond.\nThird.\nFourth.'};
const photo = {type:'photo',url:'https://pbs.twimg.com/media/Example.jpg?name=orig'};
const quote = {...main,id:'125',author:{name:'Notes',screen_name:'notes'},
    text:Array.from({length:17},(_,i)=>'Report '+(i+1)+' from the ridge. The morning was clear and the lake was still.').join('\n\n'),
    media:{all:[photo]}};
const requestFor = (...posts) => async url => {
    const status=posts.find(p=>url.endsWith('/'+p.id));
    return new Response(JSON.stringify({code:status?200:404,status}));
};
const preview = async post=>discordTweetPreview(tweetLinks('https://x.com/ridge/status/101'),
    requestFor(post),undefined,true,{theme:'dark',descriptions:true,
        photo:async()=>loadImage(createCanvas(32,43).toBuffer('image/png'))});

async function imageQuote(text,quotedText) {
    const image=await loadImage(createCanvas(32,43).toBuffer('image/png'));
    return renderTweetCaption({name:'Ridge',handle:'ridge',quoted:false,text},
        {theme:'dark',allowExcerpt:true},
        {name:'Notes',handle:'notes',quoted:true,text:quotedText,photos:[{image}]});
}

test('the image renderer cuts quoted text at X’s five lines and keeps the photo below it',async()=>{
    const file=await imageQuote(main.text,quote.text);
    assert.ok(file.alt.includes(main.text));
    assert.equal(file.alt.split('Quoting Notes @notes\n')[1].split('\nPhoto')[0].split('\n').length,5);
    assert.match(file.alt,/…\nPhoto$/);
    // The lettering stays above 8px once Discord fits the image.
    const png=await loadImage(file.buffer);
    assert.ok(Math.max(png.height,png.width)*8/350<=2*24*598/448);
});

test('a long quoted photo shares one image with the complete comment',async()=>{
    const result=await preview({...main,quote});
    assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
    assert.match(result.files[0].name,/^x-post-0-125\.jpg-Example/);
    assert.ok(result.files[0].description.startsWith('Ridge @ridge\n'+main.text));
    assert.match(result.files[0].description,/Notes @notes\nReport 1 .*…\nPhoto$/s);
});

test('previously posted buttons still open the complete text with its original photo',async()=>{
    const [page]=await tweetReaderPages('101',requestFor({...main,quote}));
    assert.equal(page[0].content.split('\n').slice(1).join('\n'),main.text);
    assert.equal(page[2].content.split('\n').slice(1).join('\n'),quote.text);
    assert.equal(page[3].items[0].media.url,photo.url);
});

test('the private reader follows the same quote rules and retains the full original language',async()=>{
    const inner={...main,id:'139',lang:'fr',text:'La rivière.\nLe sentier.\nLe lac.'};
    const full={...quote,quote:inner};
    const load=post=>tweetReaderPages('101',requestFor(post,full));
    const [page]=await load({...main,quote});
    assert.match(page.at(-1).content,/Nested quote .*Ridge/);
    assert.ok(page.at(-1).content.endsWith(inner.text));
    const [short]=await load({...main,author:quote.author,quote:full});
    assert.ok(!short.some(c=>c.content?.includes('Nested quote')));
});

test('text-only and quoted photo cards keep their wrapped line thresholds',async()=>{
    const rows=n=>Array(n).fill('Trail open.').join('\n');
    for (const [n,short] of [[33,false],[34,true]]) {
        const result=await preview({...main,text:rows(n)});
        assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
        assert.equal(result.files[0].description.includes('…'),short);
        // Past the limit, the card stays full instead of shrinking to a few lines.
        assert.equal(result.files[0].description.match(/Trail open/g).length,33);
    }
    for(const [n,short] of [[5,false],[6,true]]) {
        const file=await imageQuote(rows(1),rows(n));
        assert.equal(file.alt.includes('…'),short);
    }
});

test('standalone photos allow 26 lines of native text before showing an excerpt',async()=>{
    for(const n of [21,26,27]) {
        const text=Array(n).fill('Trail open.').join('\n');
        const result=await preview({...main,text,media:quote.media});
        // About twenty short lines still fit above the photo in one image.
        if(n===21) {
            assert.deepEqual(result.components.map(c=>c.type),[ComponentType.MediaGallery]);
            continue;
        }
        assert.deepEqual(result.components.map(c=>c.type),[ComponentType.Container]);
        const [,caption,photoGallery]=result.components[0].components;
        assert.equal(caption.content,n>26?'Trail open.\n'.repeat(13)+'…':text);
        assert.equal(photoGallery.items[0].media.url,photo.url);
    }
});

test('the reader keeps the original language, author order, spoilers and notes without allowing mentions',async()=>{
    const parent={...main,id:'99',text:'Where?'};
    const post={...main,replying_to:{status:parent.id},text:'@everyone ici',lang:'fr',
        quote:{...quote,possibly_sensitive:true,community_note:{text:'Trail closed.'},quote:{...main,id:'145'}}};
    const [page]=await tweetReaderPages('101',requestFor(post,parent));
    const lines=page.filter(c=>c.type===ComponentType.TextDisplay).map(c=>c.content);
    assert.match(lines[0],/Parent post/);
    assert.match(lines[1],/Reply .*\n@\u2060everyone ici/);
    assert.match(lines[2],/Quoted post .*Notes.*[\s\S]+Community Note\*\*\nTrail closed/);
    assert.equal(lines.length,3);
    assert.equal(page.find(c=>c.items).items[0].spoiler,true);
});

function interaction(customId, privateMessage=false) {
    const calls=[];
    const click={isButton:()=>true,customId,user:{id:'1234'},calls,
        message:{flags:{has:f=>privateMessage && f===MessageFlags.Ephemeral}}};
    for(const name of ['deferReply','deferUpdate','editReply','followUp']) {
        click[name]=async data=>calls.push([name,data]);
    }
    return click;
}

test('buttons defer privately and paginate in that same private reply without losing emoji',async()=>{
    const post={...main,text:'a'.repeat(3499)+'🌲'+'b'.repeat(3700)};
    const request=requestFor(post);
    const result=[];
    for(let i=0;i<3;i++) {
        const click=interaction(i?'tweet:page:101:'+i:'tweet:read:101',i>0);
        assert.equal(await handleTweetReader(click,request),true);
        assert.deepEqual(click.calls[0],i?['deferUpdate',undefined]:['deferReply',{flags:MessageFlags.Ephemeral}]);
        const [method,reply]=click.calls[1];
        assert.equal(method,'editReply');
        assert.equal(reply.flags,MessageFlags.IsComponentsV2);
        assert.deepEqual(reply.allowedMentions,{parse:[]});
        const [text,count,row]=reply.components;
        assert.ok(text.content.length+count.content.length<=4000);
        assert.ok(text.content.isWellFormed());
        result.push(text.content.split('\n')[1]);
        assert.equal(count.content,'-# Page '+(i+1)+' of 3');
        assert.deepEqual(row.components.map(b=>b.label),i===0?['Next']:i===1?['Previous','Next']:['Previous']);
    }
    assert.equal(result.join(''),post.text);
});

test('missing posts stay private and a public message cannot be updated by page navigation',async()=>{
    for(const id of ['tweet:page:101:1','tweet:read:abc','not-a-reader']) {
        const click=interaction(id);
        assert.equal(await handleTweetReader(click,requestFor(main)),false);
        assert.deepEqual(click.calls,[]);
    }
    const open=interaction('tweet:read:101');
    await handleTweetReader(open,requestFor());
    assert.equal(open.calls[0][1].flags,MessageFlags.Ephemeral);
    assert.match(open.calls[1][1].content,/unavailable/);
    const turn=interaction('tweet:page:101:2',true);
    await handleTweetReader(turn,requestFor(main));
    assert.equal(turn.calls[1][0],'followUp');
    assert.equal(turn.calls[1][1].flags,MessageFlags.Ephemeral);
});

test('Discord rejecting a gallery still leaves a private text reply',async()=>{
    const click=interaction('tweet:read:101');
    const edit=click.editReply;
    click.editReply=async data=>{
        if(data.components.some(c=>c.items)) throw Object.assign(new Error(),{code:50035});
        return edit(data);
    };
    await handleTweetReader(click,requestFor({...main,quote}));
    assert.ok(click.calls[1][1].components.at(-1).content.endsWith(quote.text));
});

const photos=Array.from({length:8},(_,i)=>({...photo,alt_text:'Trail '+i,
    url:'https://pbs.twimg.com/media/Trail'+i+'.jpg?name=small'}));
const album={...quote,media:{all:photos},quote:{...main,id:'130',text:'Do not expand.'}};
test('an album opens privately with one original per page and navigates in the same reply',async()=>{
    for (const i of [0,1,7,6]) {
        const click=interaction(i?'tweet:photo:125:'+i:'tweet:album:125:0',i>0);
        const calls=[];
        assert.ok(await handleTweetReader(click,async url=>{
            calls.push(url);
            return requestFor(album)(url);
        }));
        assert.deepEqual(calls,['https://api.fxtwitter.com/2/status/125']);
        assert.deepEqual(click.calls[0],i?['deferUpdate',undefined]:['deferReply',{flags:MessageFlags.Ephemeral}]);
        const [method,reply]=click.calls[1];
        assert.equal(method,'editReply');
        assert.equal(reply.flags,MessageFlags.IsComponentsV2);
        assert.deepEqual(reply.allowedMentions,{parse:[]});
        assert.equal(reply.components.length,3);
        const [count,gallery,controls]=reply.components;
        assert.equal(count.content,'Photo '+(i+1)+' of 8');
        assert.equal(gallery.items.length,1);
        const expected=photos[i].url.replace('small','orig');
        assert.equal(gallery.items[0].media.url,expected);
        assert.equal(gallery.items[0].description,photos[i].alt_text);
        const [prev,next,link]=controls.components;
        assert.equal(prev.disabled,i===0);
        assert.equal(next.disabled,i===7);
        if(i) assert.equal(prev.custom_id,'tweet:photo:125:'+(i-1));
        if(i<7) assert.equal(next.custom_id,'tweet:photo:125:'+(i+1));
        assert.equal(link.url,expected);
    }
});

test('invalid album requests never change a public card or reveal unavailable or sensitive photos',async()=>{
    for(const bad of ['tweet:photo:125:0','tweet:album:125:4','tweet:album:abc:0']) {
        const click=interaction(bad);
        assert.equal(await handleTweetReader(click,async()=>assert.fail()),false);
        assert.deepEqual(click.calls,[]);
    }
    for(const data of [main,{...album,possibly_sensitive:true},
        {...album,media:{all:[...photos,{...photo,url:'https://example.com/pic.jpg'}]}}]) {
        const click=interaction('tweet:album:125:0');
        await handleTweetReader(click,requestFor(data));
        assert.equal(click.calls[0][1].flags,MessageFlags.Ephemeral);
        assert.match(click.calls[1][1].content,/album is unavailable/);
    }
    const click=interaction('tweet:photo:125:8',true);
    await handleTweetReader(click,requestFor(album));
    assert.equal(click.calls[1][0],'followUp');
    assert.equal(click.calls[1][1].flags,MessageFlags.Ephemeral);
});

test('a rejected private photo retains the full-size link and navigation',async()=>{
    const click=interaction('tweet:album:125:1');
    const edit=click.editReply;
    click.editReply=async data=>{
        if(data.components.some(c=>c.items)) throw Object.assign(new Error(),{code:50035});
        return edit(data);
    };
    await handleTweetReader(click,requestFor(album));
    const [label,row]=click.calls[1][1].components;
    assert.equal(label.content,'Photo 1 of 8');
    assert.equal(row.components[2].url,photos[0].url.replace('small','orig'));
});
