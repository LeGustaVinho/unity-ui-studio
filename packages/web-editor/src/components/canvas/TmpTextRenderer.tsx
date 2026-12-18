import React, { useMemo, useSyncExternalStore } from 'react';
import {
  FontAsset,
  SpriteAsset,
  TmpTextComponent,
  TmpTextStyleDefinition,
} from '@unity-ui-studio/schema';
import { rgbaToCss } from '../../utils/color';
import { measureBrowserText } from '../../utils/textMeasure';
import {
  getFontLoadVersion,
  subscribeFontLoadVersion,
} from '../../utils/fontLoader';
import {
  parseTmpRichText,
  stripTmpRichText,
  TmpInlineToken,
  TmpRichTextBlock,
} from '../../utils/tmpRichText';

interface TmpTextRendererProps {
  component: TmpTextComponent;
  font?: FontAsset;
  allFonts?: Record<string, FontAsset>;
  sprites?: Record<string, SpriteAsset>;
  tmpStyles?: Record<string, TmpTextStyleDefinition>;
  width: number;
  height: number;
  overrideText?: string;
}

const NOOP_SUBSCRIBE = () => () => {};
const ZERO_SNAPSHOT = () => 0;

const fontLookupCache = new WeakMap<Record<string, FontAsset>, Map<string, string>>();
const spriteLookupCache = new WeakMap<
  Record<string, SpriteAsset>,
  { byName: Map<string, SpriteAsset>; byBase: Map<string, SpriteAsset> }
>();

function findMatchingFontFamily(
  requestedName: string,
  allFonts?: Record<string, FontAsset>
): string {
  if (allFonts) {
    let map = fontLookupCache.get(allFonts);
    if (!map) {
      map = new Map<string, string>();
      for (const f of Object.values(allFonts)) {
        const familyCss = `"${f.familyName}", Inter, sans-serif`;
        map.set(f.name.toLowerCase(), familyCss);
        map.set(f.familyName.toLowerCase(), familyCss);
      }
      fontLookupCache.set(allFonts, map);
    }
    const found = map.get(requestedName.trim().toLowerCase());
    if (found) return found;
  }
  return `"${requestedName}", Inter, sans-serif`;
}

function findMatchingSprite(
  name?: string,
  sprites?: Record<string, SpriteAsset>
): SpriteAsset | undefined {
  if (!name || !sprites) return undefined;
  let idx = spriteLookupCache.get(sprites);
  if (!idx) {
    const byName = new Map<string, SpriteAsset>();
    const byBase = new Map<string, SpriteAsset>();
    for (const sp of Object.values(sprites)) {
      const lowerName = sp.name.toLowerCase();
      if (!byName.has(lowerName)) byName.set(lowerName, sp);
      const base = (sp.unityAssetPath ?? sp.name)
        .split('/')
        .pop()
        ?.replace(/\.[^.]+$/, '')
        .toLowerCase();
      if (base && !byBase.has(base)) byBase.set(base, sp);
    }
    idx = { byName, byBase };
    spriteLookupCache.set(sprites, idx);
  }
  const needle = name.trim().toLowerCase();
  return idx.byName.get(needle) ?? idx.byBase.get(needle);
}

/**
 * Closest-possible browser approximation of Unity TextMeshPro (TMP_Text),
 * including Unity TMP Rich Text (HTML-like markup tags) rendered safely as React elements.
 */
export const TmpTextRenderer: React.FC<TmpTextRendererProps> = React.memo(
  ({
    component,
    font,
    allFonts,
    sprites,
    tmpStyles,
    width,
    height,
    overrideText,
  }) => {
    // Only subscribe to fontLoadVersion when autoSize is active (non-autoSize text repaints natively on FontFace load)
    const fontLoadVersion = useSyncExternalStore(
      component.autoSize ? subscribeFontLoadVersion : NOOP_SUBSCRIBE,
      component.autoSize ? getFontLoadVersion : ZERO_SNAPSHOT,
      ZERO_SNAPSHOT
    );
    const rawText = overrideText !== undefined ? overrideText : component.text;
    const richTextEnabled = component.richText !== false;
    const hasMarkup = richTextEnabled && rawText.includes('<');

    const effectiveStyles = useMemo(() => {
      if (!hasMarkup) return undefined;
      if (component.styleSheetStyles && tmpStyles) {
        return { ...tmpStyles, ...component.styleSheetStyles };
      }
      return component.styleSheetStyles ?? tmpStyles;
    }, [hasMarkup, tmpStyles, component.styleSheetStyles]);

    const marginLeft = component.margin?.left ?? 0;
    const marginTop = component.margin?.top ?? 0;
    const marginRight = component.margin?.right ?? 0;
    const marginBottom = component.margin?.bottom ?? 0;
    const availW = Math.max(1, width - marginLeft - marginRight);
    const availH = Math.max(1, height - marginTop - marginBottom);

    // Skip stripping rich text ONLY when rich markup is present AND autoSize is disabled
    // (plain text without markup still needs plainForSizing to render!).
    const plainForSizing = useMemo(() => {
      if (!component.autoSize && hasMarkup) return '';
      const base = hasMarkup
        ? stripTmpRichText(rawText, effectiveStyles)
        : rawText;
      if (component.fontStyle.upperCase) return base.toUpperCase();
      if (component.fontStyle.lowerCase) return base.toLowerCase();
      return base;
    }, [
      component.autoSize,
      rawText,
      hasMarkup,
      effectiveStyles,
      component.fontStyle.upperCase,
      component.fontStyle.lowerCase,
    ]);

    // Fit TMP AutoSize using browser font metrics + initial proportional estimate + quantized binary search
    const effectiveSize = useMemo(() => {
      if (!component.autoSize || plainForSizing.length === 0) {
        return component.fontSize;
      }
      const minSz = Math.max(1, component.fontSizeMin || 1);
      const maxSz = Math.max(minSz, component.fontSizeMax || component.fontSize);
      const measureAt = (sz: number) =>
        measureBrowserText({
          text: plainForSizing,
          fontSize: sz,
          fontFamily: font?.familyName,
          bold: component.fontStyle.bold,
          italic: component.fontStyle.italic,
          wordWrapping: component.wordWrapping,
          maxWidth: component.wordWrapping ? availW : null,
          characterSpacing: component.characterSpacing,
          lineSpacing: component.lineSpacing,
          richText: false,
        });
      const mMax = measureAt(maxSz);
      if (mMax.x <= availW + 1 && mMax.y <= availH + 1) return maxSz;
      const mMin = measureAt(minSz);
      if (!(mMin.x <= availW + 1 && mMin.y <= availH + 1)) return minSz;

      let lo = minSz;
      let hi = maxSz;
      // Fast proportional initial probe narrows [lo, hi] immediately before binary search
      if (!component.wordWrapping && mMax.x > 0 && mMax.y > 0) {
        const estRatio = Math.min(availW / mMax.x, availH / mMax.y);
        const est = Math.max(minSz, Math.min(maxSz, Math.round(maxSz * estRatio * 2) / 2));
        if (est > lo && est < hi) {
          const mEst = measureAt(est);
          if (mEst.x <= availW + 1 && mEst.y <= availH + 1) lo = est;
          else hi = est;
        }
      }
      const maxIter = component.wordWrapping ? 8 : 6;
      for (let iter = 0; iter < maxIter && hi - lo > 0.5; iter++) {
        const mid = Math.round(((lo + hi) * 0.5) * 2) / 2;
        if (mid <= lo || mid >= hi) break;
        const m = measureAt(mid);
        if (m.x <= availW + 1 && m.y <= availH + 1) lo = mid;
        else hi = mid;
      }
      return Math.round(lo * 10) / 10;
    }, [
      component.autoSize,
      component.fontSize,
      component.fontSizeMin,
      component.fontSizeMax,
      component.fontStyle.bold,
      component.fontStyle.italic,
      component.wordWrapping,
      component.characterSpacing,
      component.lineSpacing,
      font?.familyName,
      plainForSizing,
      availW,
      availH,
      fontLoadVersion,
    ]);

    const richBlocks = useMemo<TmpRichTextBlock[] | null>(() => {
      if (!hasMarkup) return null;
      return parseTmpRichText(rawText, effectiveSize, effectiveStyles);
    }, [hasMarkup, rawText, effectiveSize, effectiveStyles]);

    const alignItems =
      component.verticalAlignment === 'Top'
        ? 'flex-start'
        : component.verticalAlignment === 'Bottom'
          ? 'flex-end'
          : 'center';

    const justifyContent =
      component.horizontalAlignment === 'Left'
        ? 'flex-start'
        : component.horizontalAlignment === 'Right'
          ? 'flex-end'
          : 'center';

    const textAlign: React.CSSProperties['textAlign'] =
      component.horizontalAlignment === 'Left'
        ? 'left'
        : component.horizontalAlignment === 'Right'
          ? 'right'
          : component.horizontalAlignment === 'Justified' ||
              component.horizontalAlignment === 'Flush'
            ? 'justify'
            : 'center';

    const baseDecorations: string[] = [];
    if (component.fontStyle.underline) baseDecorations.push('underline');
    if (component.fontStyle.strikethrough) baseDecorations.push('line-through');

    const isClipped =
      component.overflowMode === 'Masking' ||
      component.overflowMode === 'Truncate' ||
      component.overflowMode === 'Ellipsis';

    const outlinePx =
      component.outlineWidth > 0
        ? Math.max(1, component.outlineWidth * effectiveSize * 0.16)
        : 0;
    const outlineCol = rgbaToCss(component.outlineColor);

    const renderTokens = (tokens: TmpInlineToken[], blockIdx: number) =>
      tokens.map((tok, tokIdx) => {
        const key = `${blockIdx}_${tokIdx}`;
        if (tok.kind === 'br') {
          return <br key={key} />;
        }
        if (tok.kind === 'space') {
          return (
            <span
              key={key}
              style={{ display: 'inline-block', width: tok.width }}
            />
          );
        }
        if (tok.kind === 'sprite') {
          const sp = findMatchingSprite(tok.name, sprites);
          const glyphSize = tok.style.fontSize ?? effectiveSize;
          if (sp?.url) {
            return (
              <img
                key={key}
                src={sp.url}
                alt={tok.name ?? 'sprite'}
                draggable={false}
                style={{
                  display: 'inline-block',
                  height: `${glyphSize}px`,
                  width: 'auto',
                  verticalAlign: '-0.18em',
                  objectFit: 'contain',
                  opacity: tok.style.alpha,
                }}
              />
            );
          }
          const badgeLabel =
            tok.name ??
            (tok.index !== undefined ? `#${tok.index}` : 'sprite');
          return (
            <span
              key={key}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '0 0.28em',
                margin: '0 0.08em',
                borderRadius: '0.22em',
                backgroundColor: 'rgba(148, 163, 184, 0.22)',
                border: '1px solid rgba(148, 163, 184, 0.45)',
                fontSize: `${Math.max(10, Math.round(glyphSize * 0.72))}px`,
                lineHeight: 1.2,
                verticalAlign: '0.08em',
                color: tok.color ?? tok.style.color,
                opacity: tok.style.alpha,
              }}
            >
              [{badgeLabel}]
            </span>
          );
        }

        // Text token
        const st = tok.style;
        let text = tok.text;
        const effectiveTransform =
          st.textTransform ??
          (component.fontStyle.upperCase
            ? 'uppercase'
            : component.fontStyle.lowerCase
              ? 'lowercase'
              : component.fontStyle.smallCaps
                ? 'smallcaps'
                : 'none');

        if (effectiveTransform === 'uppercase') {
          text = text.toUpperCase();
        } else if (effectiveTransform === 'lowercase') {
          text = text.toLowerCase();
        }

        const spanStyle: React.CSSProperties = {};
        if (st.fontWeight !== undefined) {
          spanStyle.fontWeight = st.fontWeight;
        } else if (st.bold) {
          spanStyle.fontWeight = 700;
        }
        if (st.italic) spanStyle.fontStyle = 'italic';

        if (st.underline || st.strikethrough) {
          const dec = new Set(baseDecorations);
          if (st.underline) dec.add('underline');
          if (st.strikethrough) dec.add('line-through');
          spanStyle.textDecoration = Array.from(dec).join(' ');
        }

        if (effectiveTransform === 'smallcaps') {
          spanStyle.fontVariant = 'small-caps';
        }
        if (st.color) spanStyle.color = st.color;
        if (st.alpha !== undefined) spanStyle.opacity = st.alpha;
        if (st.mark) {
          spanStyle.backgroundColor = st.mark;
          spanStyle.borderRadius = '0.12em';
          spanStyle.padding = '0 0.08em';
        }

        let tokenFontSize = st.fontSize;
        if (st.superscript || st.subscript) {
          const baseSz = tokenFontSize ?? effectiveSize;
          tokenFontSize = Math.max(1, baseSz * 0.65);
          spanStyle.verticalAlign = st.superscript ? 'super' : 'sub';
          spanStyle.lineHeight = 0;
        }
        if (tokenFontSize !== undefined) {
          spanStyle.fontSize = `${tokenFontSize}px`;
        }

        if (st.fontFamily) {
          spanStyle.fontFamily = findMatchingFontFamily(
            st.fontFamily,
            allFonts
          );
        } else if (st.monospace) {
          spanStyle.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
        }

        if (st.letterSpacing) spanStyle.letterSpacing = st.letterSpacing;
        if (st.voffset) {
          spanStyle.position = 'relative';
          spanStyle.bottom = st.voffset;
        }
        if (st.nobr) spanStyle.whiteSpace = 'nowrap';

        const transforms: string[] = [];
        if (st.rotate !== undefined && st.rotate !== 0) {
          // Unity TMP positive rotation is counter-clockwise
          transforms.push(`rotate(${-st.rotate}deg)`);
        }
        if (st.scaleX !== undefined && st.scaleX !== 1) {
          transforms.push(`scaleX(${st.scaleX})`);
        }
        if (transforms.length > 0) {
          spanStyle.display = 'inline-block';
          spanStyle.transform = transforms.join(' ');
        }

        const hasInlineStyle =
          Object.keys(spanStyle).length > 0 || st.linkId !== undefined;
        if (!hasInlineStyle) {
          return <React.Fragment key={key}>{text}</React.Fragment>;
        }
        return (
          <span
            key={key}
            style={spanStyle}
            data-tmp-link={st.linkId}
          >
            {text}
          </span>
        );
      });

    const renderContent = () => {
      if (!richBlocks) {
        return plainForSizing;
      }
      const singlePlainBlock =
        richBlocks.length === 1 &&
        !richBlocks[0].align &&
        !richBlocks[0].indent &&
        !richBlocks[0].lineIndent &&
        !richBlocks[0].marginLeft &&
        !richBlocks[0].marginRight &&
        !richBlocks[0].lineHeight &&
        !richBlocks[0].width;

      if (singlePlainBlock) {
        return renderTokens(richBlocks[0].tokens, 0);
      }

      return richBlocks.map((block, bIdx) => {
        const blockStyle: React.CSSProperties = {
          textAlign: block.align ?? textAlign,
        };
        if (block.indent || block.marginLeft) {
          blockStyle.paddingLeft =
            block.indent && block.marginLeft
              ? `calc(${block.indent} + ${block.marginLeft})`
              : (block.indent ?? block.marginLeft);
        }
        if (block.marginRight) blockStyle.paddingRight = block.marginRight;
        if (block.lineIndent) blockStyle.textIndent = block.lineIndent;
        if (block.lineHeight) blockStyle.lineHeight = block.lineHeight;
        if (block.width) blockStyle.maxWidth = block.width;

        return (
          <div key={bIdx} style={blockStyle}>
            {renderTokens(block.tokens, bIdx)}
          </div>
        );
      });
    };

    const hasMargin =
      Math.abs(marginLeft) > 0.01 ||
      Math.abs(marginTop) > 0.01 ||
      Math.abs(marginRight) > 0.01 ||
      Math.abs(marginBottom) > 0.01;

    return (
      <div
        className="flex pointer-events-none"
        style={{
          position: hasMargin ? 'absolute' : 'relative',
          ...(hasMargin
            ? {
                left: `${marginLeft}px`,
                top: `${marginTop}px`,
                right: `${marginRight}px`,
                bottom: `${marginBottom}px`,
              }
            : {
                width: '100%',
                height: '100%',
              }),
          alignItems,
          justifyContent,
          overflow: isClipped ? 'hidden' : 'visible',
        }}
      >
        <div
          style={{
            width: component.wordWrapping ? '100%' : 'auto',
            fontFamily: font
              ? `"${font.familyName}", Inter, sans-serif`
              : 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
            fontSize: `${effectiveSize}px`,
            fontWeight: component.fontStyle.bold ? 700 : 400,
            fontStyle: component.fontStyle.italic ? 'italic' : 'normal',
            fontVariant: component.fontStyle.smallCaps
              ? 'small-caps'
              : undefined,
            textDecoration: baseDecorations.length
              ? baseDecorations.join(' ')
              : 'none',
            color: rgbaToCss(component.color),
            textAlign,
            whiteSpace: component.wordWrapping ? 'pre-wrap' : 'pre',
            wordBreak: component.wordWrapping ? 'break-word' : 'normal',
            textOverflow:
              component.overflowMode === 'Ellipsis' ? 'ellipsis' : 'clip',
            overflow: isClipped ? 'hidden' : 'visible',
            letterSpacing: `${component.characterSpacing * 0.01}em`,
            lineHeight: `${Math.max(0.8, 1.15 + component.lineSpacing * 0.015)}`,
            WebkitTextStroke:
              outlinePx > 0 ? `${outlinePx}px ${outlineCol}` : undefined,
            paintOrder: outlinePx > 0 ? 'stroke fill' : undefined,
          }}
        >
          {renderContent()}
        </div>
      </div>
    );
  }
);
