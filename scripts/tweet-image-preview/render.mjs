// The single-image comparison uses the same fonts and palette as the Discord captions.
import {createCanvas} from 'canvas';
import {colors, cut, font, lines, mark} from '../../dist/TweetCaption.js';

const width = 482, scale = 2, pad = 18, box = width - 2 * pad, inset = 13;

// The two galleries have independent bounds. Preserve every pixel of a single
// photo, especially text in screenshots. Only crop tiles in a multi-photo grid.
function gallery(photos, y) {
  if (!photos.length) return { tiles: [], end: y };
  const gap = 3;
  const h = photos.length === 1 ? Math.round(box * photos[0].height / photos[0].width)
    : photos.length === 2 ? 214 : 252;
  const half = (box - gap) / 2, row = (h - gap) / 2;
  const tiles = photos.map((image, i) => {
    if (photos.length === 1) return { image, x:pad, y, w:box, h };
    const large = photos.length === 3 && i === 0;
    const right = photos.length === 3 ? !large : i % 2 === 1;
    return { image, x:pad + (right ? half + gap : 0), y:y + (i >= 2 ? row + gap : 0),
      w:half, h:large || photos.length === 2 ? h : row };
  });
  return { tiles, end:y+h };
}

function layout(post) {
  const q = post.quote;
  for (const p of [post, q].filter(Boolean)) {
    if (p.video || p.sensitive || p.text.length > 600 || p.photos.length > 4 ||
        p.photos.some(image => !image?.width || !image.height)) return null;
  }
  const measure = createCanvas(1, 1).getContext('2d');
  measure.font = font(21);
  const body = lines(measure, post.text, box);
  measure.font = font(16);
  const reply = lines(measure, q?.text, box - 2 * inset);
  const bodyEnd = 72 + body.length * 27;
  const media = gallery(post.photos, bodyEnd + (body.length && (q || post.photos.length) ? 13 : 0));
  const quoteY = media.end + (post.photos.length ? 13 : 0);
  const quoted = q && gallery(q.photos, quoteY + 12 + 23 + (reply.length ? 6 + reply.length * 21 : 0) + 12);
  const height = (quoted ? quoted.end : media.end) + pad;
  return height <= 870 ? {body, reply, media, quoteY, quoted, height} : null;
}

export function renderPost(post, theme = 'discord') {
  const c = colors[theme], q = post.quote;
  const plan = layout(post);
  if (!plan || !Object.hasOwn(colors, theme)) return null;
  const {body, reply, media, quoteY, quoted, height} = plan;
  const canvas = createCanvas(width * scale, height * scale);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  function rounded(x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect(x + .5, y + .5, w - 1, h - 1, r);
    ctx.closePath();
  }
  function tile({image, x, y, w, h}) {
    const s = Math.min(image.width / w, image.height / h);
    ctx.drawImage(image, (image.width-w*s)/2, (image.height-h*s)/2, w*s, h*s, x, y, w, h);
  }
  function avatar(image, x, y, size) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x+size/2, y+size/2, size/2, 0, 2*Math.PI);
    ctx.clip();
    ctx.fillStyle = c.edge;
    ctx.fillRect(x,y,size,size);
    if (image) tile({image,x,y,w:size,h:size});
    ctx.restore();
  }
  function label(str, x, baseline, size, color, bold = false, available = Infinity) {
    ctx.font = font(size,bold);
    ctx.fillStyle = color;
    const clipped = cut(ctx,str,available);
    ctx.fillText(clipped,x,baseline);
    return ctx.measureText(clipped).width;
  }

  rounded(0,0,width,height,18);
  ctx.fillStyle = c.paper;
  ctx.fill();
  ctx.strokeStyle = c.edge;
  ctx.stroke();
  avatar(post.avatar,pad,16,44);
  label(post.name,pad+55,34,17,c.ink,true,box-94);
  label('@'+post.handle,pad+55,54,15.5,c.quiet,false,box-94);
  ctx.save();
  ctx.translate(width-pad-24,19);
  ctx.fillStyle = c.ink;
  ctx.fill(mark);
  ctx.restore();
  body.forEach((line,i)=>label(line,pad,92+i*27,21,c.body ?? c.ink));

  if (media.tiles.length) {
    const top = media.tiles[0].y;
    rounded(pad,top,box,media.end-top,14);
    ctx.save();
    ctx.clip();
    media.tiles.forEach(tile);
    ctx.restore();
    ctx.stroke();
  }
  if (q) {
    const h = quoted.end-quoteY;
    rounded(pad,quoteY,box,h,15);
    ctx.save();
    ctx.clip();
    if (c.quote) {
      ctx.fillStyle = c.quote;
      ctx.fillRect(pad,quoteY,box,h);
    }
    avatar(q.avatar,pad+inset,quoteY+12,23);
    const x = pad+inset+30, space = box-2*inset-30;
    const nameW = label(q.name,x,quoteY+29,16,c.ink,true,space-114);
    label('@'+q.handle,x+nameW+6,quoteY+29,15.5,c.quiet,false,space-nameW-6);
    reply.forEach((line,i)=>label(line,pad+inset,quoteY+57+21*i,16,c.body ?? c.ink));
    quoted.tiles.forEach(tile);
    ctx.restore();
    rounded(pad,quoteY,box,h,15);
    ctx.stroke();
  }
  return {buffer:canvas.toBuffer('image/png'),width:canvas.width,height:canvas.height};
}
