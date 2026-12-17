import { Path2D, type SKRSContext2D } from 'canvas';

export interface Verification {
    verified?: boolean;
    type?: string;
}
export interface Engagement {
    replies?: number;
    reposts?: number;
    likes?: number;
    bookmarks?: number;
    views?: number;
}

const ny = 'America/New_York';
const year = new Intl.DateTimeFormat('en-US', { timeZone: ny, year: 'numeric' });
const monthDay = new Intl.DateTimeFormat('en-US', { timeZone: ny, month: 'short', day: 'numeric' });
const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const postTime = new Intl.DateTimeFormat('en-US', { timeZone: ny, hour: 'numeric', minute: '2-digit' });
const postDate = new Intl.DateTimeFormat('en-US', { timeZone: ny, month: 'short', day: 'numeric', year: 'numeric' });

function postTimestamp(timestamp?: number) {
    if (timestamp && Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp < 1e10) return new Date(timestamp * 1000);
}

// Use calendar dates so the PNG still makes sense when viewed tomorrow.
export function timelineDate(timestamp?: number) {
    const date = postTimestamp(timestamp);
    if (!date) return '';
    const y = year.format(date);
    return monthDay.format(date) + (y === year.format(new Date()) ? '' : ', ' + y);
}

export function detailTime(timestamp?: number) {
    const date = postTimestamp(timestamp);
    return date ? postTime.format(date) + ' · ' + postDate.format(date) : '';
}

// All symbols are drawn in the PNG. The actual links are Discord text below it.
export function badge(ctx: SKRSContext2D, x: number, y: number, type?: string) {
    ctx.save();
    ctx.translate(x + 9.375, y);
    ctx.fillStyle = type === 'business' || type === 'organization' ? '#e2b719'
        : type === 'government' ? '#829aab' : '#1d9bf0';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        const cx = Math.cos(angle) * 5;
        const cy = Math.sin(angle) * 5;
        ctx.moveTo(cx + 3, cy);
        ctx.arc(cx, cy, 3, 0, 2 * Math.PI);
    }
    ctx.moveTo(6, 0);
    ctx.arc(0, 0, 6, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1.8;
    ctx.stroke(new Path2D('M-3.9 0 L-1.3 2.6 L4 -3'));
    ctx.restore();
}

const icons = [
    'M12 3C6.5 3 2.75 6.35 2.75 11.2S6.5 19 11.3 19H12V21C18.2 18.2 21.25 14.8 21.25 10.9C21.25 6.3 17.5 3 12 3Z',
    'M.8 9L5 5l4.2 4M5 5.4V16Q5 19 8 19H14M23.2 15L19 19l-4.2-4M19 18.6V8Q19 5 16 5H10',
    'M12 20C10 18.4 3 14.6 3 9.5C3 4 9 2.7 12 7C15 2.7 21 4 21 9.5C21 14.6 14 18.4 12 20Z',
    'M19.3 7.6A8.5 8.5 0 0 1 6 18L18 6M4.8 16.6A8.5 8.5 0 0 1 18 6M2 22L6 18M18 6L22 2',
    'M5 21V4Q5 3 6 3H18Q19 3 19 4V21L12 16.6Z',
    'M6.5 9.5L12 4L17.5 9.5M12 4V15.5M4 14.5V18Q4 20 6 20H18Q20 20 20 18V14.5',
].map(path => new Path2D(path));

function drawIcon(ctx: SKRSContext2D, path: Path2D, left: number, top: number, size: number) {
    ctx.save();
    ctx.translate(left, top);
    ctx.scale(size / 24, size / 24);
    ctx.lineWidth = 2;
    ctx.stroke(path);
    ctx.restore();
}

export function drawPostMenu(ctx: SKRSContext2D, right: number, center: number) {
    ctx.strokeStyle = ctx.fillStyle;
    drawIcon(ctx, icons[3], right - 47, center - 9.5, 19);
}

// The expanded post has a separate date/views line and bookmark count.
export function drawPostFooter(ctx: SKRSContext2D, data: Engagement, time: string, x: number, width: number) {
    ctx.save();
    ctx.letterSpacing = '0px';
    ctx.font = '16px "Liberation Sans"';
    ctx.fillStyle = '#71767b';
    const views = data.views;
    const hasViews = typeof views === 'number' && Number.isSafeInteger(views) && views >= 0;
    if (time || hasViews) {
        const stamp = time + (time && hasViews ? ' · ' : '');
        ctx.fillText(stamp, x, 19);
        if (hasViews) {
            const left = x + ctx.measureText(stamp).width;
            const value = views.toLocaleString('en-US');
            ctx.font = 'bold 16px "Liberation Sans"';
            ctx.fillStyle = '#e7e9ea';
            ctx.fillText(value, left, 19);
            const label = left + ctx.measureText(value).width;
            ctx.font = '16px "Liberation Sans"';
            ctx.fillStyle = '#71767b';
            ctx.fillText(views === 1 ? ' View' : ' Views', label, 19);
        }
        ctx.translate(0, 40);
    }
    ctx.fillStyle = '#2f3336';
    ctx.fillRect(x, 0, width, 1);
    ctx.fillStyle = ctx.strokeStyle = '#71767b';
    ctx.font = '14px "Liberation Sans"';
    const values = [data.replies, data.reposts, data.likes, data.bookmarks];
    for (const [i, icon] of [0, 1, 2, 4, 5].entries()) {
        const left = x + (width - 22) * i / 4;
        drawIcon(ctx, icons[icon], left, 13, 22);
        const value = values[i];
        if (value && Number.isSafeInteger(value) && value > 0) ctx.fillText(count.format(value), left + 26, 29);
    }
    ctx.restore();
}

export function drawEngagement(ctx: SKRSContext2D, data: Engagement, color: string, x: number, y: number, width: number) {
    const values = [data.replies, data.reposts, data.likes];
    const size = 18.75;
    const last = x + width - size;
    const step = (width - 3 * size - 24) / 3;
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.font = '14px "Liberation Sans"';
    ctx.letterSpacing = '0px';
    for (const [i, path] of icons.entries()) {
        const left = i < 3 ? x + i * step : last - (5 - i) * (size + 12);
        drawIcon(ctx, path, left, y + (20 - size) / 2, size);
        const value = values[i];
        if (value && Number.isSafeInteger(value) && value > 0) ctx.fillText(count.format(value), left + size + 4, y + 15);
    }
    ctx.restore();
}
