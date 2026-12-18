/**
 * Unity TextMeshPro (TMP) Rich Text parser & plain-text stripper.
 *
 * Implements Unity TMP's HTML-like markup specification safely as structured
 * tokens (never raw HTML / dangerouslySetInnerHTML). Unrecognized tags such as
 * `<PlayerName>` or `5 < 10` are preserved literally, matching TMP's own parser.
 */

import type { TmpTextStyleDefinition } from '@unity-ui-studio/schema';

export type TmpTextTransform = 'none' | 'uppercase' | 'lowercase' | 'smallcaps';
export type TmpBlockAlign = 'left' | 'center' | 'right' | 'justify';

export interface TmpSpanStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  textTransform?: TmpTextTransform;
  color?: string;
  alpha?: number;
  mark?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  letterSpacing?: string;
  monospace?: boolean;
  voffset?: string;
  rotate?: number;
  scaleX?: number;
  nobr?: boolean;
  linkId?: string;
}

export type TmpInlineToken =
  | {
      kind: 'text';
      text: string;
      style: TmpSpanStyle;
    }
  | {
      kind: 'br';
    }
  | {
      kind: 'space';
      width: string;
    }
  | {
      kind: 'sprite';
      name?: string;
      asset?: string;
      index?: number;
      tint?: boolean;
      color?: string;
      style: TmpSpanStyle;
    };

export interface TmpRichTextBlock {
  align?: TmpBlockAlign;
  indent?: string;
  lineIndent?: string;
  marginLeft?: string;
  marginRight?: string;
  lineHeight?: string;
  width?: string;
  tokens: TmpInlineToken[];
}

const UNITY_NAMED_COLORS: Record<string, string> = {
  aqua: '#00ffff',
  black: '#000000',
  blue: '#0000ff',
  brown: '#a52a2a',
  cyan: '#00ffff',
  darkblue: '#0000a0',
  fuchsia: '#ff00ff',
  gray: '#808080',
  green: '#008000',
  grey: '#808080',
  lightblue: '#add8e6',
  lime: '#00ff00',
  magenta: '#ff00ff',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  orange: '#ffa500',
  purple: '#800080',
  red: '#ff0000',
  silver: '#c0c0c0',
  teal: '#008080',
  white: '#ffffff',
  yellow: '#ffff00',
};

function stripQuotes(v: string): string {
  const s = v.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Parses a Unity TMP color value: named color or #RGB, #RGBA, #RRGGBB, #RRGGBBAA.
 * Returns a valid CSS color string, or null if invalid.
 */
export function parseTmpColor(raw: string): string | null {
  const s = stripQuotes(raw).trim();
  if (!s) return null;

  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      return `rgb(${r}, ${g}, ${b})`;
    }
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = parseInt(hex[3] + hex[3], 16) / 255;
      return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(4))})`;
    }
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `rgb(${r}, ${g}, ${b})`;
    }
    if (/^[0-9a-fA-F]{8}$/.test(hex)) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = parseInt(hex.slice(6, 8), 16) / 255;
      return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(4))})`;
    }
    return null;
  }

  const named = UNITY_NAMED_COLORS[s.toLowerCase()];
  return named ?? null;
}

/**
 * Parses a TMP alpha value like `#80` or `#AA` -> 0..1.
 */
function parseTmpAlpha(raw: string): number | null {
  const s = stripQuotes(raw).trim();
  const match = s.match(/^#([0-9a-fA-F]{2})$/);
  if (!match) return null;
  return Number((parseInt(match[1], 16) / 255).toFixed(4));
}

/**
 * Parses a TMP numeric measurement (`12`, `12px`, `1.5em`, `120%`) into a CSS length string.
 */
function parseTmpLength(
  raw: string,
  baseFontSize: number,
  percentAsPercent = true
): string | null {
  const s = stripQuotes(raw).trim();
  const match = s.match(/^([+-]?\d+(?:\.\d+)?)(px|em|%)?$/i);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return null;
  const unit = (match[2] ?? 'px').toLowerCase();
  if (unit === '%') {
    return percentAsPercent ? `${num}%` : `${(baseFontSize * num) / 100}px`;
  }
  if (unit === 'em') {
    return `${num}em`;
  }
  return `${num}px`;
}

/**
 * Parses a TMP `<size=...>` value into pixel font size.
 * Supports absolute (`42`, `42px`), percent (`150%`), relative (`+8`, `-4`), and `em` (`1.5em`).
 */
function parseTmpSize(
  raw: string,
  baseFontSize: number,
  currentFontSize: number
): number | null {
  const s = stripQuotes(raw).trim();
  const match = s.match(/^([+-])?(\d+(?:\.\d+)?)(px|em|%)?$/i);
  if (!match) return null;
  const sign = match[1];
  const val = Number(match[2]);
  if (!Number.isFinite(val)) return null;
  const unit = (match[3] ?? '').toLowerCase();

  let computed: number;
  if (unit === '%') {
    computed = (baseFontSize * val) / 100;
  } else if (unit === 'em') {
    computed = sign
      ? currentFontSize + (sign === '-' ? -val : val) * baseFontSize
      : val * baseFontSize;
  } else if (sign) {
    computed = currentFontSize + (sign === '-' ? -val : val);
  } else {
    computed = val;
  }
  return Math.max(1, computed);
}

interface ParsedAttributes {
  primary?: string;
  attrs: Record<string, string>;
}

/**
 * Parses attribute list after a tag name, e.g.:
 *   `=#FF0000` -> { primary: '#FF0000', attrs: {} }
 *   `="Arial" material="Outline"` -> { primary: 'Arial', attrs: { material: 'Outline' } }
 *   ` name="coin" index=3 tint=1` -> { attrs: { name: 'coin', index: '3', tint: '1' } }
 */
function parseTagArgs(rest: string): ParsedAttributes {
  const attrs: Record<string, string> = {};
  let primary: string | undefined;
  let i = 0;
  const len = rest.length;

  const readValue = (): string => {
    while (i < len && /\s/.test(rest[i])) i++;
    if (i >= len) return '';
    const q = rest[i];
    if (q === '"' || q === "'") {
      i++;
      const start = i;
      while (i < len && rest[i] !== q) i++;
      const val = rest.slice(start, i);
      if (i < len && rest[i] === q) i++;
      return val;
    }
    const start = i;
    while (i < len && !/\s/.test(rest[i])) i++;
    return rest.slice(start, i);
  };

  while (i < len && /\s/.test(rest[i])) i++;
  if (i < len && rest[i] === '=') {
    i++;
    primary = readValue();
  }

  while (i < len) {
    while (i < len && /\s/.test(rest[i])) i++;
    if (i >= len) break;
    const keyStart = i;
    while (i < len && rest[i] !== '=' && !/\s/.test(rest[i])) i++;
    const key = rest.slice(keyStart, i).toLowerCase();
    while (i < len && /\s/.test(rest[i])) i++;
    if (i < len && rest[i] === '=') {
      i++;
      attrs[key] = readValue();
    } else if (key) {
      attrs[key] = '1';
    }
  }

  return { primary, attrs };
}

interface BlockProps {
  align?: TmpBlockAlign;
  indent?: string;
  lineIndent?: string;
  marginLeft?: string;
  marginRight?: string;
  lineHeight?: string;
  width?: string;
}

function sameBlockProps(a: BlockProps, b: BlockProps): boolean {
  return (
    a.align === b.align &&
    a.indent === b.indent &&
    a.lineIndent === b.lineIndent &&
    a.marginLeft === b.marginLeft &&
    a.marginRight === b.marginRight &&
    a.lineHeight === b.lineHeight &&
    a.width === b.width
  );
}

const KNOWN_OPEN_TAGS = new Set([
  'b',
  'i',
  'u',
  's',
  'sup',
  'sub',
  'uppercase',
  'allcaps',
  'lowercase',
  'smallcaps',
  'color',
  'alpha',
  'mark',
  'size',
  'font',
  'font-weight',
  'cspace',
  'mspace',
  'voffset',
  'space',
  'pos',
  'rotate',
  'scale',
  'br',
  'page',
  'nobr',
  'noparse',
  'align',
  'indent',
  'line-indent',
  'margin',
  'margin-left',
  'margin-right',
  'line-height',
  'width',
  'link',
  'sprite',
  'style',
  'material',
  'gradient',
]);

const KNOWN_CLOSE_TAGS = new Set([
  'b',
  'i',
  'u',
  's',
  'sup',
  'sub',
  'uppercase',
  'allcaps',
  'lowercase',
  'smallcaps',
  'color',
  'alpha',
  'mark',
  'size',
  'font',
  'font-weight',
  'cspace',
  'mspace',
  'voffset',
  'rotate',
  'scale',
  'nobr',
  'noparse',
  'align',
  'indent',
  'line-indent',
  'margin',
  'margin-left',
  'margin-right',
  'line-height',
  'width',
  'link',
  'style',
  'material',
  'gradient',
]);

/**
 * Finds the closing `>` of a candidate tag starting at `startIdx` (`raw[startIdx] === '<'`),
 * respecting quoted attribute strings and aborting if another `<` is encountered unquoted.
 */
function findTagClose(raw: string, startIdx: number): number {
  let quote: string | null = null;
  for (let i = startIdx + 1; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '<') {
      return -1;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

const tmpStylesLowerCache = new WeakMap<
  Record<string, TmpTextStyleDefinition>,
  Map<string, TmpTextStyleDefinition>
>();

function getTmpStylesLowerMap(
  tmpStyles: Record<string, TmpTextStyleDefinition>
): Map<string, TmpTextStyleDefinition> {
  let byLower = tmpStylesLowerCache.get(tmpStyles);
  if (!byLower) {
    byLower = new Map<string, TmpTextStyleDefinition>();
    for (const [k, def] of Object.entries(tmpStyles)) {
      byLower.set(k.toLowerCase(), def);
      if (def.name) byLower.set(def.name.toLowerCase(), def);
    }
    tmpStylesLowerCache.set(tmpStyles, byLower);
  }
  return byLower;
}

function sameSpanStyle(a: TmpSpanStyle, b: TmpSpanStyle): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strikethrough === b.strikethrough &&
    a.superscript === b.superscript &&
    a.subscript === b.subscript &&
    a.textTransform === b.textTransform &&
    a.color === b.color &&
    a.alpha === b.alpha &&
    a.mark === b.mark &&
    a.fontSize === b.fontSize &&
    a.fontFamily === b.fontFamily &&
    a.fontWeight === b.fontWeight &&
    a.letterSpacing === b.letterSpacing &&
    a.monospace === b.monospace &&
    a.voffset === b.voffset &&
    a.rotate === b.rotate &&
    a.scaleX === b.scaleX &&
    a.nobr === b.nobr &&
    a.linkId === b.linkId
  );
}

/**
 * Expands Unity TextMeshPro `<style=Name>...</style>` (or `<style="Name">...</style>`)
 * tags using a TMP_StyleSheet dictionary, respecting `<noparse>` blocks and guarding
 * against recursive style cycles.
 */
export function expandTmpStyles(
  raw: string,
  tmpStyles?: Record<string, TmpTextStyleDefinition>,
  maxDepth = 8
): string {
  if (!raw || !tmpStyles || !raw.includes('<')) return raw;

  const byLower = getTmpStylesLowerMap(tmpStyles);
  if (byLower.size === 0) return raw;

  let current = raw;
  for (let pass = 0; pass < maxDepth; pass++) {
    let changed = false;
    let out = '';
    let i = 0;
    let noparse = false;
    const closeStack: string[] = [];

    while (i < current.length) {
      const lt = current.indexOf('<', i);
      if (lt === -1) {
        out += current.slice(i);
        break;
      }
      if (lt > i) {
        out += current.slice(i, lt);
      }
      const gt = findTagClose(current, lt);
      if (gt === -1) {
        out += current.slice(lt);
        break;
      }

      const fullTag = current.slice(lt, gt + 1);
      const inner = current.slice(lt + 1, gt).trim();
      const lowerInner = inner.toLowerCase();

      if (noparse) {
        out += fullTag;
        if (lowerInner === '/noparse') noparse = false;
        i = gt + 1;
        continue;
      }

      if (lowerInner === 'noparse') {
        noparse = true;
        out += fullTag;
        i = gt + 1;
        continue;
      }

      if (lowerInner === '/style') {
        if (closeStack.length > 0) {
          out += closeStack.pop()!;
          changed = true;
        } else {
          out += fullTag;
        }
        i = gt + 1;
        continue;
      }

      const openMatch = inner.match(/^style\s*=\s*(.+)$/i);
      if (openMatch) {
        const styleName = stripQuotes(openMatch[1]).trim();
        const def =
          tmpStyles[styleName] ?? byLower.get(styleName.toLowerCase());
        if (def) {
          out += def.openingDefinition ?? '';
          closeStack.push(def.closingDefinition ?? '');
          changed = true;
          i = gt + 1;
          continue;
        }
      }

      out += fullTag;
      i = gt + 1;
    }

    current = out;
    if (!changed) break;
  }

  return current;
}

/**
 * Parses a Unity TextMeshPro rich text string into structured blocks and inline tokens.
 */
export function parseTmpRichText(
  raw: string,
  baseFontSize: number,
  tmpStyles?: Record<string, TmpTextStyleDefinition>
): TmpRichTextBlock[] {
  if (!raw) {
    return [{ tokens: [] }];
  }

  const expandedRaw = tmpStyles ? expandTmpStyles(raw, tmpStyles) : raw;
  raw = expandedRaw;

  // Inline stacks
  let boldCount = 0;
  let italicCount = 0;
  let underlineCount = 0;
  let strikeCount = 0;
  let supCount = 0;
  let subCount = 0;
  let nobrCount = 0;
  const transformStack: TmpTextTransform[] = [];
  const colorStack: string[] = [];
  const alphaStack: number[] = [];
  const markStack: string[] = [];
  const sizeStack: number[] = [];
  const fontStack: string[] = [];
  const fontWeightStack: number[] = [];
  const cspaceStack: string[] = [];
  let mspaceCount = 0;
  const voffsetStack: string[] = [];
  const rotateStack: number[] = [];
  const scaleStack: number[] = [];
  const linkStack: string[] = [];

  // Block stacks
  const alignStack: TmpBlockAlign[] = [];
  const indentStack: string[] = [];
  const lineIndentStack: string[] = [];
  const marginLeftStack: string[] = [];
  const marginRightStack: string[] = [];
  const lineHeightStack: string[] = [];
  const widthStack: string[] = [];

  const currentSpanStyle = (): TmpSpanStyle => {
    const style: TmpSpanStyle = {};
    if (boldCount > 0) style.bold = true;
    if (italicCount > 0) style.italic = true;
    if (underlineCount > 0) style.underline = true;
    if (strikeCount > 0) style.strikethrough = true;
    if (supCount > 0) style.superscript = true;
    if (subCount > 0) style.subscript = true;
    if (transformStack.length > 0) {
      style.textTransform = transformStack[transformStack.length - 1];
    }
    if (colorStack.length > 0) {
      style.color = colorStack[colorStack.length - 1];
    }
    if (alphaStack.length > 0) {
      style.alpha = alphaStack[alphaStack.length - 1];
    }
    if (markStack.length > 0) {
      style.mark = markStack[markStack.length - 1];
    }
    if (sizeStack.length > 0) {
      style.fontSize = sizeStack[sizeStack.length - 1];
    }
    if (fontStack.length > 0) {
      style.fontFamily = fontStack[fontStack.length - 1];
    }
    if (fontWeightStack.length > 0) {
      style.fontWeight = fontWeightStack[fontWeightStack.length - 1];
    }
    if (cspaceStack.length > 0) {
      style.letterSpacing = cspaceStack[cspaceStack.length - 1];
    }
    if (mspaceCount > 0) {
      style.monospace = true;
    }
    if (voffsetStack.length > 0) {
      style.voffset = voffsetStack[voffsetStack.length - 1];
    }
    if (rotateStack.length > 0) {
      style.rotate = rotateStack[rotateStack.length - 1];
    }
    if (scaleStack.length > 0) {
      style.scaleX = scaleStack[scaleStack.length - 1];
    }
    if (nobrCount > 0) {
      style.nobr = true;
    }
    if (linkStack.length > 0) {
      style.linkId = linkStack[linkStack.length - 1];
    }
    return style;
  };

  const currentBlockProps = (): BlockProps => {
    const props: BlockProps = {};
    if (alignStack.length > 0) props.align = alignStack[alignStack.length - 1];
    if (indentStack.length > 0) props.indent = indentStack[indentStack.length - 1];
    if (lineIndentStack.length > 0) {
      props.lineIndent = lineIndentStack[lineIndentStack.length - 1];
    }
    if (marginLeftStack.length > 0) {
      props.marginLeft = marginLeftStack[marginLeftStack.length - 1];
    }
    if (marginRightStack.length > 0) {
      props.marginRight = marginRightStack[marginRightStack.length - 1];
    }
    if (lineHeightStack.length > 0) {
      props.lineHeight = lineHeightStack[lineHeightStack.length - 1];
    }
    if (widthStack.length > 0) props.width = widthStack[widthStack.length - 1];
    return props;
  };

  const blocks: TmpRichTextBlock[] = [{ tokens: [] }];

  const getActiveBlock = (): TmpRichTextBlock => {
    const desired = currentBlockProps();
    const last = blocks[blocks.length - 1];
    if (last.tokens.length === 0) {
      // Reuse empty leading block and apply current block properties
      last.align = desired.align;
      last.indent = desired.indent;
      last.lineIndent = desired.lineIndent;
      last.marginLeft = desired.marginLeft;
      last.marginRight = desired.marginRight;
      last.lineHeight = desired.lineHeight;
      last.width = desired.width;
      return last;
    }
    if (sameBlockProps(last, desired)) {
      return last;
    }
    const next: TmpRichTextBlock = { ...desired, tokens: [] };
    blocks.push(next);
    return next;
  };

  const pushText = (text: string) => {
    if (!text) return;
    const block = getActiveBlock();
    const style = currentSpanStyle();
    const prev = block.tokens[block.tokens.length - 1];
    if (
      prev &&
      prev.kind === 'text' &&
      sameSpanStyle(prev.style, style)
    ) {
      prev.text += text;
    } else {
      block.tokens.push({ kind: 'text', text, style });
    }
  };

  const pushToken = (token: TmpInlineToken) => {
    const block = getActiveBlock();
    block.tokens.push(token);
  };

  const ensureNewBlockIfNonEmpty = () => {
    const last = blocks[blocks.length - 1];
    if (last.tokens.length > 0) {
      blocks.push({ ...currentBlockProps(), tokens: [] });
    } else {
      const desired = currentBlockProps();
      last.align = desired.align;
      last.indent = desired.indent;
      last.lineIndent = desired.lineIndent;
      last.marginLeft = desired.marginLeft;
      last.marginRight = desired.marginRight;
      last.lineHeight = desired.lineHeight;
      last.width = desired.width;
    }
  };

  let i = 0;
  let inNoParse = false;
  let textStart = 0;

  const flushPlainUpTo = (end: number) => {
    if (end > textStart) {
      pushText(raw.slice(textStart, end));
    }
  };

  while (i < raw.length) {
    const lt = raw.indexOf('<', i);
    if (lt === -1) {
      flushPlainUpTo(raw.length);
      break;
    }

    const gt = findTagClose(raw, lt);
    if (gt === -1) {
      // Unclosed '<', treat remaining text literally
      i = lt + 1;
      continue;
    }

    const inner = raw.slice(lt + 1, gt).trim();
    if (!inner) {
      i = gt + 1;
      continue;
    }

    // Inside <noparse>, ONLY </noparse> terminates verbatim mode
    if (inNoParse) {
      if (/^\/\s*noparse$/i.test(inner)) {
        flushPlainUpTo(lt);
        inNoParse = false;
        textStart = gt + 1;
      }
      i = gt + 1;
      continue;
    }

    // 1. Hex color shorthand: <#RGB>, <#RGBA>, <#RRGGBB>, <#RRGGBBAA>
    if (inner.startsWith('#')) {
      const parsedHex = parseTmpColor(inner);
      if (parsedHex) {
        flushPlainUpTo(lt);
        colorStack.push(parsedHex);
        textStart = gt + 1;
        i = gt + 1;
        continue;
      }
      i = gt + 1;
      continue;
    }

    // 2. Closing tag: </tagName>
    if (inner.startsWith('/')) {
      const closeName = inner.slice(1).trim().toLowerCase();
      if (!KNOWN_CLOSE_TAGS.has(closeName)) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      switch (closeName) {
        case 'b':
          boldCount = Math.max(0, boldCount - 1);
          break;
        case 'i':
          italicCount = Math.max(0, italicCount - 1);
          break;
        case 'u':
          underlineCount = Math.max(0, underlineCount - 1);
          break;
        case 's':
          strikeCount = Math.max(0, strikeCount - 1);
          break;
        case 'sup':
          supCount = Math.max(0, supCount - 1);
          break;
        case 'sub':
          subCount = Math.max(0, subCount - 1);
          break;
        case 'uppercase':
        case 'allcaps':
        case 'lowercase':
        case 'smallcaps':
          transformStack.pop();
          break;
        case 'color':
          colorStack.pop();
          break;
        case 'alpha':
          alphaStack.pop();
          break;
        case 'mark':
          markStack.pop();
          break;
        case 'size':
          sizeStack.pop();
          break;
        case 'font':
          fontStack.pop();
          break;
        case 'font-weight':
          fontWeightStack.pop();
          break;
        case 'cspace':
          cspaceStack.pop();
          break;
        case 'mspace':
          mspaceCount = Math.max(0, mspaceCount - 1);
          break;
        case 'voffset':
          voffsetStack.pop();
          break;
        case 'rotate':
          rotateStack.pop();
          break;
        case 'scale':
          scaleStack.pop();
          break;
        case 'nobr':
          nobrCount = Math.max(0, nobrCount - 1);
          break;
        case 'link':
          linkStack.pop();
          break;
        case 'align':
          alignStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'indent':
          indentStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'line-indent':
          lineIndentStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'margin':
          marginLeftStack.pop();
          marginRightStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'margin-left':
          marginLeftStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'margin-right':
          marginRightStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'line-height':
          lineHeightStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'width':
          widthStack.pop();
          ensureNewBlockIfNonEmpty();
          break;
        case 'noparse':
        case 'style':
        case 'material':
        case 'gradient':
          break;
      }
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    // 3. Opening or self-closing tag
    const selfClosingClean = inner.endsWith('/')
      ? inner.slice(0, -1).trim()
      : inner;
    const nameMatch = selfClosingClean.match(/^([a-zA-Z][a-zA-Z0-9-]*)(.*)$/);
    if (!nameMatch) {
      i = gt + 1;
      continue;
    }

    const tagName = nameMatch[1].toLowerCase();
    const rest = nameMatch[2] ?? '';

    if (!KNOWN_OPEN_TAGS.has(tagName)) {
      // Unknown tag (e.g. <PlayerName>) — leave literal!
      i = gt + 1;
      continue;
    }

    const { primary, attrs } = parseTagArgs(rest);

    // Validate tags that require valid arguments before consuming
    if (tagName === 'color') {
      const col = primary ? parseTmpColor(primary) : null;
      if (!col) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      colorStack.push(col);
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    if (tagName === 'alpha') {
      const a = primary ? parseTmpAlpha(primary) : null;
      if (a === null) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      // In TMP, <alpha=#AA> sets active alpha directly (replace top or push)
      if (alphaStack.length > 0) {
        alphaStack[alphaStack.length - 1] = a;
      } else {
        alphaStack.push(a);
      }
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    if (tagName === 'mark') {
      const col = primary ? parseTmpColor(primary) : null;
      if (!col) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      markStack.push(col);
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    if (tagName === 'size') {
      const curSize =
        sizeStack.length > 0 ? sizeStack[sizeStack.length - 1] : baseFontSize;
      const nextSize = primary
        ? parseTmpSize(primary, baseFontSize, curSize)
        : null;
      if (nextSize === null) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      sizeStack.push(nextSize);
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    if (tagName === 'align') {
      const rawAlign = stripQuotes(primary ?? '').toLowerCase();
      const mapped: TmpBlockAlign | null =
        rawAlign === 'left'
          ? 'left'
          : rawAlign === 'center'
            ? 'center'
            : rawAlign === 'right'
              ? 'right'
              : rawAlign === 'justified' || rawAlign === 'flush'
                ? 'justify'
                : null;
      if (!mapped) {
        i = gt + 1;
        continue;
      }
      flushPlainUpTo(lt);
      alignStack.push(mapped);
      ensureNewBlockIfNonEmpty();
      textStart = gt + 1;
      i = gt + 1;
      continue;
    }

    // Consume all other recognized tags
    flushPlainUpTo(lt);

    switch (tagName) {
      case 'noparse':
        inNoParse = true;
        break;
      case 'b':
        boldCount++;
        break;
      case 'i':
        italicCount++;
        break;
      case 'u':
        underlineCount++;
        break;
      case 's':
        strikeCount++;
        break;
      case 'sup':
        supCount++;
        break;
      case 'sub':
        subCount++;
        break;
      case 'uppercase':
      case 'allcaps':
        transformStack.push('uppercase');
        break;
      case 'lowercase':
        transformStack.push('lowercase');
        break;
      case 'smallcaps':
        transformStack.push('smallcaps');
        break;
      case 'font':
        if (primary) fontStack.push(stripQuotes(primary));
        break;
      case 'font-weight': {
        const w = Number(stripQuotes(primary ?? ''));
        if (Number.isFinite(w) && w >= 100 && w <= 900) {
          fontWeightStack.push(Math.round(w / 100) * 100);
        }
        break;
      }
      case 'cspace': {
        const len = primary ? parseTmpLength(primary, baseFontSize, false) : null;
        if (len) cspaceStack.push(len);
        break;
      }
      case 'mspace':
        mspaceCount++;
        break;
      case 'voffset': {
        const len = primary ? parseTmpLength(primary, baseFontSize, false) : null;
        if (len) voffsetStack.push(len);
        break;
      }
      case 'space':
      case 'pos': {
        const len = primary ? parseTmpLength(primary, baseFontSize, false) : null;
        if (len) pushToken({ kind: 'space', width: len });
        break;
      }
      case 'rotate': {
        const deg = Number(stripQuotes(primary ?? ''));
        if (Number.isFinite(deg)) rotateStack.push(deg);
        break;
      }
      case 'scale': {
        const sc = Number(stripQuotes(primary ?? ''));
        if (Number.isFinite(sc) && sc > 0) scaleStack.push(sc);
        break;
      }
      case 'br':
      case 'page':
        pushToken({ kind: 'br' });
        break;
      case 'nobr':
        nobrCount++;
        break;
      case 'indent': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          indentStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'line-indent': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          lineIndentStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'margin': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          marginLeftStack.push(len);
          marginRightStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'margin-left': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          marginLeftStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'margin-right': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          marginRightStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'line-height': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          lineHeightStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'width': {
        const len = primary ? parseTmpLength(primary, baseFontSize, true) : null;
        if (len) {
          widthStack.push(len);
          ensureNewBlockIfNonEmpty();
        }
        break;
      }
      case 'link':
        linkStack.push(stripQuotes(primary ?? ''));
        break;
      case 'sprite': {
        const spriteName = attrs.name ? stripQuotes(attrs.name) : undefined;
        let spriteIndex: number | undefined;
        let spriteAsset: string | undefined;
        if (attrs.index !== undefined) {
          const parsed = Number(attrs.index);
          if (Number.isFinite(parsed)) spriteIndex = parsed;
        }
        if (primary !== undefined && primary !== '') {
          const asNum = Number(primary);
          if (Number.isFinite(asNum) && /^\d+$/.test(primary.trim())) {
            spriteIndex = asNum;
          } else {
            spriteAsset = stripQuotes(primary);
          }
        }
        const tint =
          attrs.tint === '1' ||
          attrs.tint?.toLowerCase() === 'true';
        const spriteColor = attrs.color ? parseTmpColor(attrs.color) ?? undefined : undefined;
        pushToken({
          kind: 'sprite',
          name: spriteName,
          asset: spriteAsset,
          index: spriteIndex,
          tint,
          color: spriteColor,
          style: currentSpanStyle(),
        });
        break;
      }
      case 'style':
      case 'material':
      case 'gradient':
        // Gracefully consumed (no browser equivalent, preserved verbatim in component.text)
        break;
    }

    textStart = gt + 1;
    i = gt + 1;
  }

  return blocks.filter(
    (b, idx) => b.tokens.length > 0 || (blocks.length === 1 && idx === 0)
  );
}

/**
 * Strips recognized Unity TextMeshPro rich text tags and converts `<br>` to `\n`,
 * honoring `<noparse>` and preserving unrecognized `<...>` text literally.
 * Used for accurate layout text measurement and AutoSize estimation.
 */
export function stripTmpRichText(
  raw: string,
  tmpStyles?: Record<string, TmpTextStyleDefinition>
): string {
  if (!raw || !raw.includes('<')) return raw;
  const blocks = parseTmpRichText(raw, 36, tmpStyles);
  const blockLines: string[] = [];
  for (const block of blocks) {
    let line = '';
    for (const tok of block.tokens) {
      if (tok.kind === 'text') {
        line += tok.text;
      } else if (tok.kind === 'br') {
        line += '\n';
      } else if (tok.kind === 'space') {
        line += ' ';
      } else if (tok.kind === 'sprite') {
        // Approximate inline sprite glyph width as ~2 characters
        line += 'WW';
      }
    }
    blockLines.push(line);
  }
  return blockLines.join('\n');
}
