import type { Finding } from '../core/types.js';
import { segmentText } from './segments.js';
import { capitalize, summarizeFindings } from './summary.js';

export interface CardSide {
  text: string;
  score: number;
  band: string;
  findings: Finding[];
}

export interface CardInput {
  before: CardSide;
  after?: CardSide;
  /** Small credit line in the corner, e.g. "deslop.app". */
  watermark: string;
}

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

/** A fixed light palette: the card is shared as an image, so it ignores the page theme. */
const C = {
  paper: '#F7F5F0',
  panel: '#FFFFFF',
  line: '#E4DFD5',
  ink: '#1C1A17',
  muted: '#6A655C',
  error: '#C2410C',
  errorTint: 'rgba(194, 65, 12, 0.10)',
  warn: '#A16207',
  warnTint: 'rgba(161, 98, 7, 0.10)',
  clean: '#2F7D4F',
};

const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SERIF = 'Georgia, "Iowan Old Style", "Times New Roman", serif';

/** Plain words for a score band. */
export function bandWords(band: string): string {
  if (band === 'clean') return 'Reads like a person';
  if (band === 'mixed') return 'Some chatbot habits';
  return 'Full of chatbot habits';
}

export function bandColor(band: string): string {
  return band === 'clean' ? C.clean : band === 'mixed' ? C.warn : C.error;
}

interface Token {
  text: string;
  kind: 'word' | 'space' | 'break';
  severity?: 'error' | 'warn';
}

/** Words, spaces and line breaks, each tagged with the severity of the mark covering it. */
function tokenize(text: string, findings: Finding[]): Token[] {
  const tokens: Token[] = [];
  for (const seg of segmentText(text, findings)) {
    const severity =
      seg.findings.length === 0 ? undefined : seg.findings.some((f) => f.severity === 'error') ? 'error' : 'warn';
    for (const piece of seg.text.split(/(\s+)/)) {
      if (!piece) continue;
      if (/\n/.test(piece)) tokens.push({ text: '', kind: 'break' });
      else if (/^\s+$/.test(piece)) tokens.push({ text: ' ', kind: 'space', severity });
      else tokens.push({ text: piece, kind: 'word', severity });
    }
  }
  // Collapse runs of breaks and spaces so blank lines do not eat the excerpt.
  const out: Token[] = [];
  for (const t of tokens) {
    const prev = out[out.length - 1];
    if (t.kind === 'break' && (!prev || prev.kind === 'break')) continue;
    if (t.kind === 'break' && prev?.kind === 'space') out.pop();
    if (t.kind === 'space' && (!prev || prev.kind !== 'word')) continue;
    out.push(t);
  }
  while (out.length > 0 && out[out.length - 1]!.kind !== 'word') out.pop();
  return out;
}

interface Placed {
  text: string;
  x: number;
  width: number;
  severity?: 'error' | 'warn';
}

/** Lay tokens out in lines no wider than `width`, at most `maxLines`; true when text was cut. */
function layout(ctx: CanvasRenderingContext2D, tokens: Token[], width: number, maxLines: number) {
  const lines: Placed[][] = [[]];
  let x = 0;
  let pendingSpace: Token | undefined;
  let cut = false;
  const spaceWidth = ctx.measureText(' ').width;
  for (const t of tokens) {
    const line = lines[lines.length - 1]!;
    if (t.kind === 'break') {
      if (lines.length >= maxLines) {
        cut = true;
        break;
      }
      lines.push([]);
      x = 0;
      pendingSpace = undefined;
      continue;
    }
    if (t.kind === 'space') {
      pendingSpace = t;
      continue;
    }
    let w = ctx.measureText(t.text).width;
    let text = t.text;
    const needed = (line.length > 0 && pendingSpace ? spaceWidth : 0) + w;
    if (line.length > 0 && x + needed > width) {
      if (lines.length >= maxLines) {
        cut = true;
        break;
      }
      lines.push([]);
      x = 0;
      pendingSpace = undefined;
    }
    const current = lines[lines.length - 1]!;
    if (current.length > 0 && pendingSpace) {
      current.push({ text: ' ', x, width: spaceWidth, severity: pendingSpace.severity && t.severity });
      x += spaceWidth;
    }
    pendingSpace = undefined;
    // A single word longer than the line: shorten it.
    while (w > width && text.length > 1) {
      text = text.slice(0, -1);
      w = ctx.measureText(`${text}…`).width;
      if (w <= width) text = `${text}…`;
    }
    current.push({ text, x, width: w, severity: t.severity });
    x += w;
  }
  if (cut) {
    const last = lines[lines.length - 1]!;
    const ellipsis = ctx.measureText(' …').width;
    while (last.length > 0) {
      const tail = last[last.length - 1]!;
      if (tail.x + tail.width + ellipsis <= width && tail.text !== ' ') break;
      last.pop();
    }
    const end = last.length > 0 ? last[last.length - 1]!.x + last[last.length - 1]!.width : 0;
    last.push({ text: last.length > 0 ? ' …' : '…', x: end, width: ellipsis });
  }
  return lines;
}

function drawExcerpt(
  ctx: CanvasRenderingContext2D,
  side: CardSide,
  box: { x: number; y: number; width: number; maxLines: number },
): void {
  const size = 27;
  const lineHeight = 42;
  ctx.font = `${size}px ${SERIF}`;
  ctx.textBaseline = 'alphabetic';
  const lines = layout(ctx, tokenize(side.text, side.findings), box.width, box.maxLines);
  lines.forEach((line, i) => {
    const baseline = box.y + size + i * lineHeight;
    for (const p of line) {
      if (p.severity) {
        ctx.fillStyle = p.severity === 'error' ? C.errorTint : C.warnTint;
        ctx.fillRect(box.x + p.x, baseline - size + 2, p.width, size + 8);
        ctx.fillStyle = p.severity === 'error' ? C.error : C.warn;
        ctx.fillRect(box.x + p.x, baseline + 7, p.width, 3);
      }
      ctx.fillStyle = C.ink;
      ctx.fillText(p.text, box.x + p.x, baseline);
    }
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function smallCaps(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color = C.muted): void {
  ctx.font = `600 17px ${SANS}`;
  ctx.fillStyle = color;
  ctx.letterSpacing = '1.5px';
  ctx.fillText(text.toUpperCase(), x, y);
  ctx.letterSpacing = '0px';
}

function drawScore(ctx: CanvasRenderingContext2D, input: CardInput, x: number): number {
  const { before, after } = input;
  if (!after) {
    smallCaps(ctx, 'Slop score', x, 104);
    ctx.font = `700 168px ${SANS}`;
    ctx.fillStyle = bandColor(before.band);
    const number = String(before.score);
    ctx.fillText(number, x - 6, 262);
    const w = ctx.measureText(number).width;
    ctx.font = `500 34px ${SANS}`;
    ctx.fillStyle = C.muted;
    ctx.fillText('/100', x + w + 4, 262);
    ctx.font = `600 28px ${SANS}`;
    ctx.fillStyle = C.ink;
    ctx.fillText(bandWords(before.band), x, 312);
    return 312;
  }
  smallCaps(ctx, 'Slop score', x, 104);
  ctx.font = `500 20px ${SANS}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('Before', x, 146);
  ctx.font = `700 104px ${SANS}`;
  ctx.fillStyle = bandColor(before.band);
  const b = String(before.score);
  ctx.fillText(b, x - 4, 242);
  const bw = ctx.measureText(b).width;
  ctx.font = `400 52px ${SANS}`;
  ctx.fillStyle = C.muted;
  const arrowX = x + Math.max(bw, 60) + 18;
  ctx.fillText('→', arrowX, 228);
  const afterX = arrowX + ctx.measureText('→').width + 18;
  ctx.font = `500 20px ${SANS}`;
  ctx.fillText('After', afterX, 146);
  ctx.font = `700 104px ${SANS}`;
  ctx.fillStyle = bandColor(after.band);
  ctx.fillText(String(after.score), afterX - 4, 242);
  ctx.font = `600 26px ${SANS}`;
  ctx.fillStyle = C.ink;
  ctx.fillText(bandWords(after.band), x, 298);
  ctx.font = `400 20px ${SANS}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('after the rewrite', x, 328);
  return 328;
}

function drawTells(
  ctx: CanvasRenderingContext2D,
  findings: Finding[],
  x: number,
  top: number,
  width: number,
  heading: string,
): void {
  const tells = summarizeFindings(findings).slice(0, 3);
  smallCaps(ctx, heading, x, top);
  if (tells.length === 0) {
    ctx.font = `400 23px ${SANS}`;
    ctx.fillStyle = C.ink;
    ctx.fillText('None found', x, top + 40);
    return;
  }
  tells.forEach((t, i) => {
    const y = top + 42 + i * 40;
    ctx.fillStyle = t.severity === 'error' ? C.error : C.warn;
    ctx.beginPath();
    ctx.arc(x + 6, y - 8, 6, 0, Math.PI * 2);
    ctx.fill();
    const count = `×${t.count}`;
    ctx.font = `500 22px ${SANS}`;
    const countWidth = ctx.measureText(count).width;
    ctx.fillStyle = C.muted;
    ctx.fillText(count, x + width - countWidth, y);
    ctx.font = `400 23px ${SANS}`;
    ctx.fillStyle = C.ink;
    let label = capitalize(t.label);
    const room = width - countWidth - 40;
    while (ctx.measureText(label).width > room && label.length > 2) label = `${label.slice(0, -2)}…`;
    ctx.fillText(label, x + 24, y);
  });
}

/** Draw a shareable 1200x630 result card, crisp on high-DPI screens. */
export function renderCard(input: CardInput): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const scale = Math.max(2, Math.ceil(globalThis.devicePixelRatio || 1));
  canvas.width = CARD_WIDTH * scale;
  canvas.height = CARD_HEIGHT * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.scale(scale, scale);

  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Left column: score, then the top tells.
  const left = 64;
  const leftWidth = 352;
  const scoreBottom = drawScore(ctx, input, left);
  ctx.fillStyle = C.line;
  ctx.fillRect(left, scoreBottom + 34, leftWidth, 1);
  drawTells(ctx, input.before.findings, left, scoreBottom + 84, leftWidth, input.after ? 'Top tells before' : 'Top tells');

  // Right column: the excerpt panel.
  const panel = { x: 464, y: 56, w: 680, h: 470 };
  ctx.fillStyle = C.panel;
  roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 18);
  ctx.fill();
  ctx.strokeStyle = C.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  const inner = { x: panel.x + 36, width: panel.w - 72 };
  if (input.after) {
    smallCaps(ctx, 'Before', inner.x, panel.y + 44);
    drawExcerpt(ctx, input.before, { x: inner.x, y: panel.y + 56, width: inner.width, maxLines: 4 });
    ctx.fillStyle = C.line;
    ctx.fillRect(inner.x, panel.y + 240, inner.width, 1);
    smallCaps(ctx, 'After', inner.x, panel.y + 284);
    drawExcerpt(ctx, input.after, { x: inner.x, y: panel.y + 296, width: inner.width, maxLines: 4 });
  } else {
    drawExcerpt(ctx, input.before, { x: inner.x, y: panel.y + 34, width: inner.width, maxLines: 9 });
  }

  // Footer.
  ctx.font = `400 18px ${SANS}`;
  ctx.fillStyle = C.muted;
  ctx.fillText('Underlined: passages that read like a chatbot wrote them.', left, 584);
  ctx.font = `600 18px ${SANS}`;
  ctx.fillStyle = C.ink;
  const mark = input.watermark;
  ctx.fillText(mark, CARD_WIDTH - 56 - ctx.measureText(mark).width, 584);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not draw the image.'))), 'image/png');
  });
}

/** Copy the canvas to the clipboard as a PNG; where that is not possible, download it instead. */
export async function copyCanvas(canvas: HTMLCanvasElement, filename = 'deslop-score.png'): Promise<'copied' | 'downloaded'> {
  const blob = toBlob(canvas);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      // Passing the promise keeps the user gesture alive in Safari.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // Permission denied or unsupported type: fall through to a download.
    }
  }
  const url = URL.createObjectURL(await blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
