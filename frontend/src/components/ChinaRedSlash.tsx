/** Hand-drawn 180ms China-Red wax-crayon diagonal slash for culled contact frames. */
export function ChinaRedSlash() {
  return (
    <div className="china-red-slash" aria-hidden="true">
      <svg viewBox="0 0 240 160" fill="none">
        <path
          className="crayon-stroke-main"
          pathLength={100}
          d="M28 136 C 72 104, 150 52, 214 22"
          stroke="#C93B2B"
          strokeWidth="9.5"
          strokeLinecap="round"
          strokeOpacity="0.94"
        />
        <path
          className="crayon-stroke-highlight"
          pathLength={100}
          d="M34 132 C 84 96, 152 54, 208 28"
          stroke="#E56A5C"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeOpacity="0.52"
        />
      </svg>
    </div>
  );
}
