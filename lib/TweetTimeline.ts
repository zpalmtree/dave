import { Path2D, type SKRSContext2D } from 'canvas';

export interface Verification {
    verified?: boolean;
    type?: string;
}
export interface Engagement {
    replies?: number;
    reposts?: number;
    quotes?: number;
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

// X shows elapsed time for the first day. A PNG records the age at render time.
export function timelineDate(timestamp?: number, now = Date.now()) {
    const date = postTimestamp(timestamp);
    if (!date) return '';
    const seconds = Math.floor((now - date.getTime()) / 1000);
    if (seconds >= 0 && seconds < 86400) {
        if (!seconds) return 'now';
        if (seconds < 60) return seconds + 's';
        if (seconds < 3600) return Math.floor(seconds / 60) + 'm';
        return Math.floor(seconds / 3600) + 'h';
    }
    const y = year.format(date);
    return monthDay.format(date) + (y === year.format(now) ? '' : ', ' + y);
}

export function detailTime(timestamp?: number) {
    const date = postTimestamp(timestamp);
    return date ? postTime.format(date) + ' · ' + postDate.format(date) : '';
}

// X timeline badges and actions are drawn into the preview.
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

// On a post page the fourth icon moves to the header, leaving bookmarks
// and their count directly after likes.
const detailIcons = [icons[0], icons[1], icons[2], icons[4], icons[5]];
const timeHeight = 52, actionsHeight = 48;

function drawIcon(ctx: SKRSContext2D, path: Path2D, left: number, top: number, size: number) {
    ctx.save();
    ctx.translate(left, top);
    ctx.scale(size / 24, size / 24);
    ctx.lineWidth = 2;
    ctx.stroke(path);
    ctx.restore();
}

export function drawPostMenu(ctx: SKRSContext2D, right: number, center: number, color: string) {
    ctx.strokeStyle = color;
    drawIcon(ctx, icons[3], right - 47, center - 9.5, 19);
}

function metric(value?: number) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

// X groups quotes with reposts. Use the same values for the visible row
// and the full counts in the accessible description.
export function postEngagement(data: Engagement, timestamp?: number, detail = false) {
    const time = detailTime(timestamp);
    const views = metric(data.views);
    const reposts = metric(data.reposts), quotes = metric(data.quotes);
    const total = reposts == null ? quotes : metric(reposts + (quotes ?? 0)) ?? reposts;
    const values = [data.replies, total, data.likes, data.bookmarks].map(metric);
    const labels = ['Replies', 'Reposts', 'Likes', 'Bookmarks'];
    const description = [time, views != null && (views.toLocaleString('en-US') + (views === 1 ? ' view' : ' views')),
        ...values.map((v, i) => v != null && labels[i] + ' ' + v.toLocaleString('en-US'))].filter(Boolean).join(' · ');
    const showTime = detail && (!!time || views != null);
    const height = detail ? actionsHeight + (showTime ? timeHeight : 0) : 32;
    return {time, views, values, detail, showTime, height, description};
}

export function drawEngagement(ctx: SKRSContext2D, data: ReturnType<typeof postEngagement>,
    color: string, x: number, y: number, width: number) {
    const {time, views, values, detail} = data;
    const size = 22;
    const last = x + width - size;
    const step = detail ? (width - size - 8) / 4 : (width - 3 * size - 24) / 3;
    ctx.save();
    ctx.letterSpacing = '0px';
    if (detail) {
        if (data.showTime) {
            const stamp = time + (time && views != null ? ' · ' : '');
            ctx.font = '15px "Liberation Sans"';
            ctx.fillStyle = color;
            ctx.fillText(stamp, x, y + 31);
            if (views != null) {
                const left = x + ctx.measureText(stamp).width;
                const value = count.format(views);
                ctx.font = 'bold 15px "Liberation Sans"';
                ctx.fillStyle = '#e7e9ea';
                ctx.fillText(value, left, y + 31);
                const label = left + ctx.measureText(value).width;
                ctx.font = '15px "Liberation Sans"';
                ctx.fillStyle = color;
                ctx.fillText(views === 1 ? ' View' : ' Views', label, y + 31);
            }
            y += timeHeight;
        }
        ctx.fillStyle = '#2f3336';
        ctx.fillRect(x, y, width, 1);
        ctx.fillRect(x, y + actionsHeight - 1, width, 1);
        y += (actionsHeight - 20) / 2;
    }
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.font = detail ? '13px "Liberation Sans"' : '18px "Liberation Sans"';
    for (const [i, path] of (detail ? detailIcons : icons).entries()) {
        const left = detail ? x + 4 + i * step
            : i < 3 ? x + i * step : last - (5 - i) * (size + 12);
        drawIcon(ctx, path, left, y + (20 - size) / 2, size);
        const value = (detail || i < 3) && values[i];
        if (value) ctx.fillText(count.format(value), left + size + 4, y + (detail ? 15 : 16));
    }
    ctx.restore();
}
