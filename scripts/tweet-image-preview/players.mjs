// Local comparison only. No video conversion runs in a Discord bot.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createCanvas,loadImage} from 'canvas';
import {renderTweetCaption} from '../../dist/TweetCaption.js';

// The frame comes from the actual renderer. Find the video slot in it so
// changes in wrapping or padding also move the footage in the sample MP4.
async function composite(frame) {
  const image=await loadImage(frame);
  const {width,height}=image;
  const ctx=createCanvas(width,height).getContext('2d');
  ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,width,height);
  let x=width,y=height,right=0,bottom=0;
  for(let k=0;k<pixels.data.length;k+=4) {
    if(pixels.data[k]!==0 || pixels.data[k+1]!==255 || pixels.data[k+2]!==0) continue;
    const a=k/4%width,b=Math.floor(k/4/width);
    x=Math.min(x,a);y=Math.min(y,b);right=Math.max(right,a);bottom=Math.max(bottom,b);
    pixels.data[k+3]=0;
  }
  ctx.putImageData(pixels,0,0);
  const filter='[0:v]scale='+(right-x+1)+':'+(bottom-y+1)+',pad='+width+':'+height+':'+x+':'+y+'[clip];[clip][1:v]overlay=0:0';
  const clip=fileURLToPath(new URL('../../artifacts/tweet-options/flower.mp4',import.meta.url));
  return execFileSync('ffmpeg',['-v','error','-threads','2','-i',clip,'-i','pipe:0',
    '-filter_complex_threads','1','-filter_complex',filter,'-map','0:a?','-c:a','copy','-c:v','libx264',
    '-threads','2','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov',
    '-f','mp4','pipe:1'],{input:ctx.canvas.toBuffer('image/png'),maxBuffer:12*1024*1024,timeout:15000});
}

export async function playerOptions(assets,post) {
  const {quote}=post;
  const source=assets.has('/flower.mp4')?'/flower.mp4':'https://developer.mozilla.org/shared-assets/videos/flower.mp4';
  const options={theme:'dark',avatar:async url=>url.includes('/122/')?post.avatar:quote.avatar};
  const author=(person,id,quoted)=>({
    quoted,name:person.name,handle:person.handle,text:person.text,
    avatar:'https://pbs.twimg.com/profile_images/'+id+'/avatar.png',
    created:Math.floor(Date.now()/1000)-(quoted?86400:43200),
  });
  const main={...author(post,'122',false),engagement:{replies:18,reposts:49,likes:1320}};
  const nested=author(quote,'125',true);
  const video=url=>({items:[{media:{url},description:'Wildflowers moving in the breeze'}]});
  const samples=[];
  for(const compact of [false,true]) {
    const [png]=await renderTweetCaption(compact?{...main,engagement:undefined}:main,options,
      compact?{...nested,videoLabel:'Video'}:nested);
    const url=compact?'/compact-player.png':'/current-player.png';
    assets.set(url,png.buffer);
    samples.push({title:compact?'Compact caption · live':'Full caption',
      note:compact?'The video label identifies the source. The original clip opens full screen.':'The action row sits between the quote and the original clip.',
      components:[{type:17,components:[{items:[{caption:true,media:{url},description:png.alt}]},video(source)]}]});
  }
  if (assets.has('/flower.mp4')) {
    try {
      const clip=fileURLToPath(new URL('../../artifacts/tweet-options/flower.mp4',import.meta.url));
      assets.set('/portrait.mp4',execFileSync('ffmpeg',['-v','error','-threads','2','-i',clip,
        '-vf','crop=ih*9/16:ih,scale=270:480','-c:v','libx264','-threads','2','-c:a','copy',
        '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],{maxBuffer:8*1024*1024,timeout:15000}));
    } catch(error) {
      console.warn('Portrait player sample unavailable:',error.message.slice(0,128));
    }
    const slot=createCanvas(160,90);
    const ctx=slot.getContext('2d');
    ctx.fillStyle='#00ff00';ctx.fillRect(0,0,160,90);
    const [frame]=await renderTweetCaption(main,options,{...nested,photos:[{image:await loadImage(slot.toBuffer('image/png'))}]});
    try {
      assets.set('/inside-post.mp4',await composite(frame.buffer));
      samples.push({title:'One video with the post',note:'The quote stays around the video, even full screen. Each post needs a new encode and upload.',
        components:[video('/inside-post.mp4')]});
    } catch(error) {
      console.warn('Combined player sample unavailable:',error.message.slice(0,128));
    }
  }
  return samples;
}
