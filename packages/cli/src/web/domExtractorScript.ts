/**
 * Browser-side DOM extraction payload evaluated via CDP Runtime.evaluate.
 * Walks the rendered DOM starting from [data-uistudio-root] (or document.body),
 * returning computed bounding boxes, computed styles, inline TMP Rich Text,
 * semantic hints, and procedural CSS visual markers.
 */

export interface ExtractedDomNode {
  extractId: string;
  tagName: string;
  uistudioId: string | null;
  nameHint: string | null;
  anchorHint: string | null;
  spriteHint: string | null;
  imageTypeHint: string | null;
  tintHint: string | null;
  fontHint: string | null;
  widgetHint: string | null;
  transitionHint: string | null;
  sortingOrderHint: number | null;
  active: boolean;
  /** Bounding box relative to canvas root (CSS top-left px) */
  canvasRect: { x: number; y: number; width: number; height: number };
  /** Bounding box relative to parent element (CSS top-left px) */
  parentRect: { x: number; y: number; width: number; height: number };
  /** Exact computed CSS properties relevant to Unity uGUI */
  style: {
    display: string;
    flexDirection: string;
    flexWrap: string;
    justifyContent: string;
    alignItems: string;
    gap: { row: number; col: number };
    padding: { top: number; right: number; bottom: number; left: number };
    gridTemplateColumns: string;
    gridColumnsCount: number;
    gridUniformColWidth: number | null;
    gridUniformRowHeight: number | null;
    flexGrow: number;
    minWidth: number;
    minHeight: number;
    backgroundColor: string;
    backgroundImage: string;
    borderRadius: [number, number, number, number];
    borderWidths: [number, number, number, number];
    borderColor: string;
    boxShadow: string;
    backdropFilter: string;
    opacity: number;
    overflowX: string;
    overflowY: string;
    zIndex: number | null;
    rotationDeg: number;
    scaleX: number;
    scaleY: number;
    color: string;
    fontSize: number;
    fontFamily: string;
    fontWeight: number;
    fontStyle: string;
    textAlign: string;
    textDecoration: string;
    textTransform: string;
    whiteSpace: string;
    textOverflow: string;
    letterSpacing: number;
    lineHeight: number;
  };
  /** Present for <img> elements */
  imgSrc: string | null;
  /** Present for <input> / <textarea> / <select> */
  inputType: string | null;
  inputValue: string | null;
  inputPlaceholder: string | null;
  inputChecked: boolean;
  inputMin: number | null;
  inputMax: number | null;
  selectOptions: string[] | null;
  /** Rich text string (Unity TMP Rich Text syntax) if element holds inline text content */
  tmpRichText: string | null;
  plainText: string | null;
  /** Procedural CSS visual flags that have no native Unity Image equivalent */
  cssVisualFlags: string[];
  isSvg: boolean;
  children: ExtractedDomNode[];
}

export interface ExtractedDomSnapshot {
  rootWidth: number;
  rootHeight: number;
  screenKindHint: string | null;
  embeddedMetaJson: string | null;
  root: ExtractedDomNode;
}

/**
 * Returns a JS IIFE string safe to evaluate in Chromium via Runtime.evaluate.
 */
export function buildDomExtractorExpression(): string {
  return `(() => {
    const INLINE_TAGS = new Set(['B','STRONG','I','EM','U','S','DEL','STRIKE','SPAN','BR','SMALL','MARK','SUB','SUP','A','CODE']);
    const SKIP_TAGS = new Set(['SCRIPT','STYLE','LINK','META','HEAD','NOSCRIPT','TEMPLATE']);

    const rootEl = document.querySelector('[data-uistudio-root]') || document.body.firstElementChild || document.body;
    const rootBox = rootEl.getBoundingClientRect();

    const metaEl = document.getElementById('uistudio-meta');
    const embeddedMetaJson = metaEl ? (metaEl.textContent || null) : null;

    let seq = 0;

    function parsePx(v) {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    }

    function parseTransform(t) {
      if (!t || t === 'none') return { rotationDeg: 0, scaleX: 1, scaleY: 1 };
      const m = /^matrix\\(([^)]+)\\)$/.exec(t);
      if (!m) return { rotationDeg: 0, scaleX: 1, scaleY: 1 };
      const parts = m[1].split(',').map((s) => parseFloat(s.trim()));
      if (parts.length < 4 || parts.some((n) => !Number.isFinite(n))) {
        return { rotationDeg: 0, scaleX: 1, scaleY: 1 };
      }
      const [a, b, c, d] = parts;
      const scaleX = Math.hypot(a, b) || 1;
      const scaleY = Math.hypot(c, d) || 1;
      const rotationDeg = Math.atan2(b, a) * (180 / Math.PI);
      return {
        rotationDeg: Math.abs(rotationDeg) < 0.05 ? 0 : Math.round(rotationDeg * 100) / 100,
        scaleX: Math.round(scaleX * 1000) / 1000,
        scaleY: Math.round(scaleY * 1000) / 1000,
      };
    }

    function hasAlpha(cssColor) {
      if (!cssColor || cssColor === 'transparent') return false;
      const m = /rgba?\\(\\s*([0-9.]+)\\s*,\\s*([0-9.]+)\\s*,\\s*([0-9.]+)(?:\\s*,\\s*([0-9.]+))?\\s*\\)/.exec(cssColor);
      if (!m) return true;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      return a > 0.004;
    }

    function cssColorToHex(cssColor) {
      const m = /rgba?\\(\\s*([0-9.]+)\\s*,\\s*([0-9.]+)\\s*,\\s*([0-9.]+)(?:\\s*,\\s*([0-9.]+))?\\s*\\)/.exec(cssColor);
      if (!m) return null;
      const h = (n) => Math.max(0, Math.min(255, Math.round(parseFloat(n)))).toString(16).padStart(2, '0');
      const base = '#' + h(m[1]) + h(m[2]) + h(m[3]);
      if (m[4] !== undefined && parseFloat(m[4]) < 0.995) {
        return base + h(parseFloat(m[4]) * 255);
      }
      return base;
    }

    function isPureInlineSubtree(el) {
      let hasText = false;
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if ((child.textContent || '').trim().length > 0) hasText = true;
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const cel = child;
          if (SKIP_TAGS.has(cel.tagName)) continue;
          if (!INLINE_TAGS.has(cel.tagName)) return false;
          const cs = getComputedStyle(cel);
          if (hasAlpha(cs.backgroundColor) && cel.tagName !== 'MARK') return false;
          if (cs.position === 'absolute' || cs.position === 'fixed') return false;
          if (cel.tagName === 'BR') { hasText = true; continue; }
          if (isPureInlineSubtree(cel)) hasText = true;
          else return false;
        }
      }
      return hasText;
    }

    function serializeInlineToTmp(node, parentColor, parentFontSize) {
      if (node.nodeType === Node.TEXT_NODE) {
        return (node.textContent || '').replace(/\\s+/g, ' ');
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node;
      if (SKIP_TAGS.has(el.tagName)) return '';
      if (el.tagName === 'BR') return '\\n';
      const cs = getComputedStyle(el);
      let inner = '';
      for (const c of el.childNodes) {
        inner += serializeInlineToTmp(c, cs.color, parsePx(cs.fontSize));
      }
      if (!inner) return '';
      if (el.tagName === 'B' || el.tagName === 'STRONG') inner = '<b>' + inner + '</b>';
      if (el.tagName === 'I' || el.tagName === 'EM') inner = '<i>' + inner + '</i>';
      if (el.tagName === 'U') inner = '<u>' + inner + '</u>';
      if (el.tagName === 'S' || el.tagName === 'DEL' || el.tagName === 'STRIKE') inner = '<s>' + inner + '</s>';
      if (el.tagName === 'SUP') inner = '<sup>' + inner + '</sup>';
      if (el.tagName === 'SUB') inner = '<sub>' + inner + '</sub>';
      if (cs.color && cs.color !== parentColor) {
        const hex = cssColorToHex(cs.color);
        if (hex) inner = '<color=' + hex + '>' + inner + '</color>';
      }
      const fs = parsePx(cs.fontSize);
      if (Math.abs(fs - parentFontSize) > 0.5 && fs > 0) {
        inner = '<size=' + Math.round(fs) + '>' + inner + '</size>';
      }
      return inner;
    }

    function extractNode(el, parentBox) {
      if (SKIP_TAGS.has(el.tagName)) return null;
      if (el.getAttribute && el.getAttribute('data-uistudio-ignore') === '1') return null;

      const cs = getComputedStyle(el);
      const isHidden = cs.display === 'none' || cs.visibility === 'hidden';
      const box = el.getBoundingClientRect();
      const extractId = 'ext_' + (++seq);
      el.setAttribute('data-uistudio-extract-id', extractId);

      const isSvg = el.tagName.toLowerCase() === 'svg';
      const pureInline = !isSvg && el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'IMG' && isPureInlineSubtree(el);

      let tmpRichText = null;
      let plainText = null;
      if (pureInline) {
        const rawRich = serializeInlineToTmp(el, cs.color, parsePx(cs.fontSize)).trim();
        if (rawRich) {
          tmpRichText = rawRich;
          plainText = (el.textContent || '').replace(/\\s+/g, ' ').trim();
        }
      }

      const radii = [
        parsePx(cs.borderTopLeftRadius),
        parsePx(cs.borderTopRightRadius),
        parsePx(cs.borderBottomRightRadius),
        parsePx(cs.borderBottomLeftRadius),
      ];
      const borders = [
        parsePx(cs.borderTopWidth),
        parsePx(cs.borderRightWidth),
        parsePx(cs.borderBottomWidth),
        parsePx(cs.borderLeftWidth),
      ];

      const cssVisualFlags = [];
      if (isSvg) cssVisualFlags.push('svg');
      if (radii.some((r) => r > 0.5)) cssVisualFlags.push('border-radius');
      if (borders.some((b) => b > 0.5) && hasAlpha(cs.borderTopColor)) cssVisualFlags.push('border');
      if (cs.backgroundImage && cs.backgroundImage !== 'none' && /gradient\\(/i.test(cs.backgroundImage)) {
        cssVisualFlags.push('gradient');
      }
      if (cs.boxShadow && cs.boxShadow !== 'none') cssVisualFlags.push('box-shadow');
      if (cs.backdropFilter && cs.backdropFilter !== 'none') cssVisualFlags.push('backdrop-filter');

      const tf = parseTransform(cs.transform);

      let gridColumnsCount = 0;
      let gridUniformColWidth = null;
      let gridUniformRowHeight = null;
      if (cs.display === 'grid' || cs.display === 'inline-grid') {
        const cols = (cs.gridTemplateColumns || '').split(/\\s+/).map((s) => parseFloat(s)).filter((n) => Number.isFinite(n) && n > 0);
        gridColumnsCount = cols.length;
        if (cols.length > 0 && cols.every((c) => Math.abs(c - cols[0]) < 1.5)) {
          gridUniformColWidth = Math.round(cols[0] * 100) / 100;
        }
        const rows = (cs.gridTemplateRows || '').split(/\\s+/).map((s) => parseFloat(s)).filter((n) => Number.isFinite(n) && n > 0);
        if (rows.length > 0 && rows.every((r) => Math.abs(r - rows[0]) < 1.5)) {
          gridUniformRowHeight = Math.round(rows[0] * 100) / 100;
        }
      }

      const zRaw = parseInt(cs.zIndex, 10);
      const sortAttr = el.getAttribute('data-sorting-order');

      const children = [];
      if (!pureInline && !isSvg && el.tagName !== 'SELECT' && el.tagName !== 'INPUT' && el.tagName !== 'IMG') {
        for (const child of el.childNodes) {
          if (child.nodeType === Node.ELEMENT_NODE) {
            const extractedChild = extractNode(child, box);
            if (extractedChild) children.push(extractedChild);
          } else if (child.nodeType === Node.TEXT_NODE) {
            const textVal = (child.textContent || '').replace(/\\s+/g, ' ').trim();
            if (textVal) {
              const range = document.createRange();
              range.selectNodeContents(child);
              const tBox = range.getBoundingClientRect();
              children.push({
                extractId: 'ext_' + (++seq),
                tagName: '#text',
                uistudioId: null,
                nameHint: 'Text',
                anchorHint: null,
                spriteHint: null,
                imageTypeHint: null,
                tintHint: null,
                fontHint: null,
                widgetHint: null,
                transitionHint: null,
                sortingOrderHint: null,
                active: !isHidden,
                canvasRect: {
                  x: tBox.left - rootBox.left,
                  y: tBox.top - rootBox.top,
                  width: tBox.width,
                  height: tBox.height,
                },
                parentRect: {
                  x: tBox.left - box.left,
                  y: tBox.top - box.top,
                  width: tBox.width,
                  height: tBox.height,
                },
                style: {
                  display: 'inline',
                  flexDirection: 'row',
                  flexWrap: 'nowrap',
                  justifyContent: 'normal',
                  alignItems: 'normal',
                  gap: { row: 0, col: 0 },
                  padding: { top: 0, right: 0, bottom: 0, left: 0 },
                  gridTemplateColumns: '',
                  gridColumnsCount: 0,
                  gridUniformColWidth: null,
                  gridUniformRowHeight: null,
                  flexGrow: 0,
                  minWidth: -1,
                  minHeight: -1,
                  backgroundColor: 'rgba(0, 0, 0, 0)',
                  backgroundImage: 'none',
                  borderRadius: [0, 0, 0, 0],
                  borderWidths: [0, 0, 0, 0],
                  borderColor: 'rgba(0, 0, 0, 0)',
                  boxShadow: 'none',
                  backdropFilter: 'none',
                  opacity: 1,
                  overflowX: 'visible',
                  overflowY: 'visible',
                  zIndex: null,
                  rotationDeg: 0,
                  scaleX: 1,
                  scaleY: 1,
                  color: cs.color,
                  fontSize: parsePx(cs.fontSize) || 24,
                  fontFamily: cs.fontFamily,
                  fontWeight: parseInt(cs.fontWeight, 10) || 400,
                  fontStyle: cs.fontStyle,
                  textAlign: cs.textAlign,
                  textDecoration: cs.textDecorationLine || cs.textDecoration,
                  textTransform: cs.textTransform,
                  whiteSpace: cs.whiteSpace,
                  textOverflow: cs.textOverflow,
                  letterSpacing: parsePx(cs.letterSpacing),
                  lineHeight: parsePx(cs.lineHeight),
                },
                imgSrc: null,
                inputType: null,
                inputValue: null,
                inputPlaceholder: null,
                inputChecked: false,
                inputMin: null,
                inputMax: null,
                selectOptions: null,
                tmpRichText: textVal,
                plainText: textVal,
                cssVisualFlags: [],
                isSvg: false,
                children: [],
              });
            }
          }
        }
      }

      return {
        extractId,
        tagName: el.tagName.toLowerCase(),
        uistudioId: el.getAttribute('data-uistudio-id'),
        nameHint: el.getAttribute('data-name') || el.id || null,
        anchorHint: el.getAttribute('data-anchor'),
        spriteHint: el.getAttribute('data-sprite'),
        imageTypeHint: el.getAttribute('data-image-type'),
        tintHint: el.getAttribute('data-tint'),
        fontHint: el.getAttribute('data-font'),
        widgetHint: el.getAttribute('data-uistudio-widget'),
        transitionHint: el.getAttribute('data-transition'),
        sortingOrderHint: sortAttr !== null ? parseInt(sortAttr, 10) : null,
        active: !isHidden,
        canvasRect: {
          x: box.left - rootBox.left,
          y: box.top - rootBox.top,
          width: box.width,
          height: box.height,
        },
        parentRect: {
          x: box.left - parentBox.left,
          y: box.top - parentBox.top,
          width: box.width,
          height: box.height,
        },
        style: {
          display: cs.display,
          flexDirection: cs.flexDirection,
          flexWrap: cs.flexWrap,
          justifyContent: cs.justifyContent,
          alignItems: cs.alignItems,
          gap: { row: parsePx(cs.rowGap), col: parsePx(cs.columnGap) },
          padding: {
            top: parsePx(cs.paddingTop),
            right: parsePx(cs.paddingRight),
            bottom: parsePx(cs.paddingBottom),
            left: parsePx(cs.paddingLeft),
          },
          gridTemplateColumns: cs.gridTemplateColumns || '',
          gridColumnsCount,
          gridUniformColWidth,
          gridUniformRowHeight,
          flexGrow: parseFloat(cs.flexGrow) || 0,
          minWidth: cs.minWidth && cs.minWidth !== 'auto' && cs.minWidth !== '0px' ? parsePx(cs.minWidth) : -1,
          minHeight: cs.minHeight && cs.minHeight !== 'auto' && cs.minHeight !== '0px' ? parsePx(cs.minHeight) : -1,
          backgroundColor: cs.backgroundColor,
          backgroundImage: cs.backgroundImage,
          borderRadius: radii,
          borderWidths: borders,
          borderColor: cs.borderTopColor,
          boxShadow: cs.boxShadow,
          backdropFilter: cs.backdropFilter || 'none',
          opacity: parseFloat(cs.opacity),
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          zIndex: Number.isFinite(zRaw) ? zRaw : null,
          rotationDeg: tf.rotationDeg,
          scaleX: tf.scaleX,
          scaleY: tf.scaleY,
          color: cs.color,
          fontSize: parsePx(cs.fontSize) || 24,
          fontFamily: cs.fontFamily,
          fontWeight: parseInt(cs.fontWeight, 10) || 400,
          fontStyle: cs.fontStyle,
          textAlign: cs.textAlign,
          textDecoration: cs.textDecorationLine || cs.textDecoration,
          textTransform: cs.textTransform,
          whiteSpace: cs.whiteSpace,
          textOverflow: cs.textOverflow,
          letterSpacing: parsePx(cs.letterSpacing),
          lineHeight: parsePx(cs.lineHeight),
        },
        imgSrc: el.tagName === 'IMG' ? el.getAttribute('src') : null,
        inputType: el.tagName === 'INPUT' ? (el.getAttribute('type') || 'text') : null,
        inputValue: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : null,
        inputPlaceholder: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.getAttribute('placeholder') : null,
        inputChecked: el.tagName === 'INPUT' ? Boolean(el.checked) : false,
        inputMin: el.tagName === 'INPUT' && el.min !== '' ? parseFloat(el.min) : null,
        inputMax: el.tagName === 'INPUT' && el.max !== '' ? parseFloat(el.max) : null,
        selectOptions: el.tagName === 'SELECT'
          ? Array.from(el.options).map((o) => o.text)
          : null,
        tmpRichText,
        plainText,
        cssVisualFlags,
        isSvg,
        children,
      };
    }

    const root = extractNode(rootEl, rootBox);
    return {
      rootWidth: Math.round(rootBox.width),
      rootHeight: Math.round(rootBox.height),
      screenKindHint: rootEl.getAttribute('data-screen-kind'),
      embeddedMetaJson,
      root,
    };
  })()`;
}
