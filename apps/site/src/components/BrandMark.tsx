import type { SVGProps } from "react";

/**
 * The tasfer sifr mark — the word صفر (zero) drawn as a single calligraphic
 * stroke. Keep the path in sync with brand/logo.svg. Fill follows the themed
 * --brand-mark-color token (#43a047 on light surfaces, #66bb6a on dark).
 *
 * The svg scales like `object-fit: contain` inside whatever box the caller's
 * CSS gives it (default xMidYMid meet), so square icon boxes work as-is.
 */
export default function BrandMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 100 140" fill="none" aria-hidden="true" {...props}>
      <path
        d="M 63.7 9.87 Q 90.61 33.27 97.68 65.09 A 7.61 7.61 0 0 1 95.63 72.12 Q 66.54 101.21 43.95 129.17 A 7.61 7.61 0 0 1 31.34 128.02 Q 17.14 101.8 2.94 73.41 A 7.61 7.61 0 0 1 3.85 65.19 Q 28.02 35.52 53.31 10.23 A 7.61 7.61 0 0 1 63.7 9.87 Z"
        fill="var(--brand-mark-color)"
      />
    </svg>
  );
}
