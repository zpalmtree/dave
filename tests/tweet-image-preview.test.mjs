import assert from 'node:assert/strict';
import test from 'node:test';
import {createCanvas, loadImage} from 'canvas';
import {Response} from 'node-fetch';
import {renderPost} from '../scripts/tweet-image-preview/render.mjs';
import {publicPost, description} from '../scripts/tweet-image-preview/post.mjs';

function swatch(color) {
    const canvas = createCanvas(32, 16);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 32, 16);
    return canvas;
}
const [red, blue, green, yellow] = ['#f00', '#00f', '#0f0', '#ff0'].map(swatch);
const post = {name:'Journal', handle:'ridge', text:'Sunrise', photos:[red]};
const quote = {name:'Notes', handle:'notes', text:'Sunset', photos:[blue]};

async function pixels(png) {
    const ctx = createCanvas(png.width, png.height).getContext('2d');
    ctx.drawImage(await loadImage(png.buffer), 0, 0);
    return (x,y) => Buffer.from(ctx.getImageData(2*x, 2*y, 1, 1).data).toString('hex').slice(0,6);
}

test('PNG has separate photo areas before and inside the quote in each theme', async () => {
    for (const theme of ['discord','dark','light']) {
        const png = renderPost({...post,quote},theme);
        assert.equal(png.width,964);
        const pixel = await pixels(png);
        assert.equal(pixel(2,160),pixel(8,160),theme+' should have a plain left margin');
        assert.equal(pixel(220,160),'ff0000');
        assert.notEqual(pixel(220,380),'ff0000');
        assert.notEqual(pixel(220,380),'0000ff');
        assert.equal(pixel(220,png.height/2-50),'0000ff');
    }
    const firstOnly = renderPost({...post,quote:{...quote,photos:[]}});
    const secondOnly = renderPost({...post,photos:[],quote});
    assert.equal((await pixels(firstOnly))(220,160),'ff0000');
    assert.equal((await pixels(secondOnly))(220,230),'0000ff');
});

test('PNG preserves gallery order for two, three and four photos', async () => {
    for (const [n,expected] of [
        [2,['ff0000','0000ff','ff0000','0000ff']],
        [3,['ff0000','0000ff','ff0000','00ff00']],
        [4,['ff0000','0000ff','00ff00','ffff00']],
    ]) {
        const pixel = await pixels(renderPost({...post,photos:[red,blue,green,yellow].slice(0,n),quote}));
        assert.deepEqual([pixel(100,150),pixel(330,150),pixel(100,290),pixel(330,290)],expected);
    }
    assert.equal(renderPost({...post,text:'row\n'.repeat(45)}),null);
    assert.equal(renderPost({...post,quote:{...quote,sensitive:true}}),null);
    assert.ok(renderPost({...post,text:'',quote:{...quote,text:''}}));
});

const photo = id => ({type:'photo',url:'https://pbs.twimg.com/media/'+id+'.jpg',alt_text:id});
const fixture = {type:'status', id:'101', author:{screen_name:'ridge',name:'Journal'}, text:'At dawn.',
    media:{all:[photo('morning')]},quote:{type:'status',id:'102',text:'At dusk.',author:{screen_name:'notes'},
        media:{photos:[photo('evening')]}}};
const lookup = status => async (url, options) => {
    assert.equal(url,'https://api.fxtwitter.com/2/status/101');
    assert.equal(options.redirect,'error');
    return new Response(JSON.stringify({code:200,status}));
};

test('public post previews keep captions, sources and alt text in author order', async () => {
    const item = await publicPost('101',lookup(fixture),async url=>url);
    assert.equal(item.url,'https://x.com/ridge/status/101');
    assert.equal(item.quote.url,'https://x.com/notes/status/102');
    assert.deepEqual(item.photos,[photo('morning').url+'?name=medium']);
    assert.deepEqual(item.quote.photos,[photo('evening').url+'?name=medium']);
    assert.match(description(item),/At dawn\. · morning\nQuoting .*At dusk\. · evening/);
});

test('link preview rejects unavailable, mismatched, sensitive and unsupported posts before loading images', async () => {
    const never = () => assert.fail('unexpected network request');
    await assert.rejects(publicPost('101/extra',never,never),/public X post/);
    for (const fields of [{id:'100'},{quote:{type:'tombstone'}},{possibly_sensitive:true},
        {quote:{...fixture.quote,possibly_sensitive:true}},{text:'x'.repeat(601)},
        {media:{all:[{type:'photo',url:'https://bad.example/a.jpg'}]}},
        {media:{all:[{type:'video'}]}},{media:{all:[{type:'gif'}]}}]) {
        await assert.rejects(publicPost('101',lookup({...fixture,...fields}),never),{name:'Error',message:/post|media|photo/i});
    }
});
