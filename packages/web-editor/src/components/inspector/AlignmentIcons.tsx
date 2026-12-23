import React from 'react';

interface IconProps {
  className?: string;
}

const base = 'w-4 h-4 shrink-0';

/** Distribute Horizontal Spacing (equal empty gap between bars) */
export const IconDistGapH: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="1.5" y="4" width="3" height="10" rx="0.8" fill="currentColor" opacity="0.85" />
    <rect x="7.5" y="5.5" width="3" height="7" rx="0.8" fill="#60a5fa" />
    <rect x="13.5" y="4" width="3" height="10" rx="0.8" fill="currentColor" opacity="0.85" />
    <path d="M5.2 9h1.6M11.2 9h1.6" stroke="#f472b6" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

/** Distribute Vertical Spacing (equal empty gap between bars) */
export const IconDistGapV: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="4" y="1.5" width="10" height="3" rx="0.8" fill="currentColor" opacity="0.85" />
    <rect x="5.5" y="7.5" width="7" height="3" rx="0.8" fill="#60a5fa" />
    <rect x="4" y="13.5" width="10" height="3" rx="0.8" fill="currentColor" opacity="0.85" />
    <path d="M9 5.2v1.6M9 11.2v1.6" stroke="#f472b6" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

/** Space Between Horizontal (outer items touch parent edges) */
export const IconSpaceBetweenH: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <path d="M1.5 2.5v13M16.5 2.5v13" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />
    <rect x="2.5" y="4.5" width="2.8" height="9" rx="0.7" fill="#60a5fa" />
    <rect x="7.6" y="6" width="2.8" height="6" rx="0.7" fill="currentColor" opacity="0.85" />
    <rect x="12.7" y="4.5" width="2.8" height="9" rx="0.7" fill="#60a5fa" />
  </svg>
);

/** Space Between Vertical (outer items touch parent top/bottom) */
export const IconSpaceBetweenV: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <path d="M2.5 1.5h13M2.5 16.5h13" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />
    <rect x="4.5" y="2.5" width="9" height="2.8" rx="0.7" fill="#60a5fa" />
    <rect x="6" y="7.6" width="6" height="2.8" rx="0.7" fill="currentColor" opacity="0.85" />
    <rect x="4.5" y="12.7" width="9" height="2.8" rx="0.7" fill="#60a5fa" />
  </svg>
);

/** Space Evenly Horizontal (equal outer margins and inner gaps inside parent) */
export const IconSpaceEvenlyH: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="1.2" y="2.5" width="15.6" height="13" rx="1.5" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" strokeDasharray="2 1.5" />
    <rect x="4.5" y="5" width="3" height="8" rx="0.7" fill="#60a5fa" />
    <rect x="10.5" y="5" width="3" height="8" rx="0.7" fill="#60a5fa" />
  </svg>
);

/** Space Evenly Vertical (equal outer margins and inner gaps inside parent) */
export const IconSpaceEvenlyV: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="2.5" y="1.2" width="13" height="15.6" rx="1.5" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" strokeDasharray="2 1.5" />
    <rect x="5" y="4.5" width="8" height="3" rx="0.7" fill="#60a5fa" />
    <rect x="5" y="10.5" width="8" height="3" rx="0.7" fill="#60a5fa" />
  </svg>
);

/** Distribute Horizontal Centers */
export const IconDistCentersH: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <path d="M3.5 2v14M9 2v14M14.5 2v14" stroke="#f472b6" strokeOpacity="0.75" strokeWidth="1.1" strokeDasharray="2 1.5" />
    <rect x="1.5" y="5.5" width="4" height="7" rx="0.7" fill="currentColor" opacity="0.85" />
    <rect x="7.5" y="4" width="3" height="10" rx="0.7" fill="#60a5fa" />
    <rect x="12" y="6" width="5" height="6" rx="0.7" fill="currentColor" opacity="0.85" />
  </svg>
);

/** Distribute Vertical Centers */
export const IconDistCentersV: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <path d="M2 3.5h14M2 9h14M2 14.5h14" stroke="#f472b6" strokeOpacity="0.75" strokeWidth="1.1" strokeDasharray="2 1.5" />
    <rect x="5.5" y="1.5" width="7" height="4" rx="0.7" fill="currentColor" opacity="0.85" />
    <rect x="4" y="7.5" width="10" height="3" rx="0.7" fill="#60a5fa" />
    <rect x="6" y="12" width="6" height="5" rx="0.7" fill="currentColor" opacity="0.85" />
  </svg>
);

/** Unity Stretch Horizontal (Fill Width) */
export const IconStretchX: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="1.5" y="2.5" width="15" height="13" rx="1.5" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
    <rect x="2.8" y="6.2" width="12.4" height="5.6" rx="0.9" fill="#60a5fa" fillOpacity="0.28" stroke="#60a5fa" strokeWidth="1.3" />
    <path d="M4.6 9h8.8M6.4 7.4L4.6 9l1.8 1.6M11.6 7.4L13.4 9l-1.8 1.6" stroke="#93c5fd" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Unity Stretch Vertical (Fill Height) */
export const IconStretchY: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="2.5" y="1.5" width="13" height="15" rx="1.5" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.2" />
    <rect x="6.2" y="2.8" width="5.6" height="12.4" rx="0.9" fill="#60a5fa" fillOpacity="0.28" stroke="#60a5fa" strokeWidth="1.3" />
    <path d="M9 4.6v8.8M7.4 6.4L9 4.6l1.6 1.8M7.4 11.6L9 13.4l1.6-1.8" stroke="#93c5fd" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Unity Stretch Both (Fill Parent) */
export const IconStretchBoth: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="1.8" y="1.8" width="14.4" height="14.4" rx="1.6" fill="#60a5fa" fillOpacity="0.24" stroke="#60a5fa" strokeWidth="1.4" />
    <path d="M4.5 9h9M9 4.5v9M6.2 7.5L4.5 9l1.7 1.5M11.8 7.5L13.5 9l-1.7 1.5M7.5 6.2L9 4.5l1.5 1.7M7.5 11.8L9 13.5l1.5-1.7" stroke="#93c5fd" strokeWidth="1.15" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Corners to Anchors (fit rect corners to current Unity anchors) */
export const IconCornersToAnchors: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="4" y="4" width="10" height="10" rx="1" fill="#60a5fa" fillOpacity="0.25" stroke="#60a5fa" strokeWidth="1.3" />
    <path d="M2 2l2.3 2.3M16 2l-2.3 2.3M2 16l2.3-2.3M16 16l-2.3-2.3" stroke="#fbbf24" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** Anchors to Corners (move Unity anchors to current rect corners) */
export const IconAnchorsToCorners: React.FC<IconProps> = ({ className = base }) => (
  <svg viewBox="0 0 18 18" fill="none" className={className}>
    <rect x="2.5" y="2.5" width="13" height="13" rx="1.2" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" strokeDasharray="2 1.5" />
    <rect x="5" y="5" width="8" height="8" rx="0.8" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="5" cy="5" r="1.5" fill="#fbbf24" />
    <circle cx="13" cy="5" r="1.5" fill="#fbbf24" />
    <circle cx="5" cy="13" r="1.5" fill="#fbbf24" />
    <circle cx="13" cy="13" r="1.5" fill="#fbbf24" />
  </svg>
);
