interface XiaoZhiMascotProps {
  size?: number;
  decorative?: boolean;
  label?: string;
  className?: string;
}

/**
 * 吉祥物「小织」：奶茶棕毛绒小熊，圆耳腮红，头顶斜戴金色梭形发夹（SPEC §10.1）
 */
export function XiaoZhiMascot({
  size = 64,
  decorative = true,
  label = '小织吉祥物',
  className = '',
}: XiaoZhiMascotProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      className={className}
      aria-hidden={decorative ? 'true' : undefined}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
    >
      {!decorative ? <title>{label}</title> : null}
      {/* 左圆耳 */}
      <circle cx="24" cy="27" r="13" fill="#C29366" />
      <circle cx="24" cy="27" r="7.5" fill="#E9CCB0" />
      {/* 右圆耳 */}
      <circle cx="72" cy="27" r="13" fill="#C29366" />
      <circle cx="72" cy="27" r="7.5" fill="#E9CCB0" />
      {/* 头部轮廓 */}
      <ellipse cx="48" cy="52" rx="33" ry="30" fill="#CCA075" />
      {/* 浅色口鼻部 */}
      <ellipse cx="48" cy="59" rx="14" ry="11" fill="#FBF5EA" />
      {/* 腮红 */}
      <ellipse cx="26.5" cy="56" rx="5.5" ry="3.5" fill="#E8A598" opacity="0.72" />
      <ellipse cx="69.5" cy="56" rx="5.5" ry="3.5" fill="#E8A598" opacity="0.72" />
      {/* 眼睛 */}
      <circle cx="34" cy="48" r="3.4" fill="#3A2E22" />
      <circle cx="33" cy="46.8" r="1.1" fill="#FFFDF8" />
      <circle cx="62" cy="48" r="3.4" fill="#3A2E22" />
      <circle cx="61" cy="46.8" r="1.1" fill="#FFFDF8" />
      {/* 鼻子与微笑 */}
      <ellipse cx="48" cy="54.5" rx="4.2" ry="3" fill="#3A2E22" />
      <path
        d="M42.5 60.5C44.3 63 46.5 63.5 48 61.5C49.5 63.5 51.7 63 53.5 60.5"
        stroke="#3A2E22"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* 头顶斜戴金色梭形发夹（永不摘下） */}
      <g transform="translate(56 20) rotate(22)">
        <path
          d="M-12 0C-6 -5 6 -5 12 0C6 5 -6 5 -12 0Z"
          fill="#C08A2E"
          stroke="#87601E"
          strokeWidth="1.5"
        />
        <circle cx="0" cy="0" r="2.2" fill="#FFFDF8" />
      </g>
    </svg>
  );
}
