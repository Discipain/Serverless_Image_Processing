// Minh họa quy trình: ảnh gốc -> nén trên trình duyệt thành 3 bản WebP -> Cloudinary -> thư viện. SVG tĩnh, không phải dữ liệu thật.
export function PipelineIllustration() {
  return (
    <svg className="pipeline-visual" viewBox="0 0 520 340" role="img" aria-label="Minh họa quy trình xử lý ảnh">
      <defs>
        <filter id="pl-shadow" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" floodColor="#0F172A" floodOpacity="0.08" />
        </filter>
      </defs>

      {/* Ảnh gốc */}
      <g filter="url(#pl-shadow)">
        <rect x="12" y="88" width="150" height="164" rx="14" fill="#FFFFFF" stroke="#E2E8F0" />
      </g>
      <rect x="26" y="102" width="122" height="92" rx="8" fill="#DBEAFE" />
      <path d="m26 180 34-36 24 24 18-16 46 40v2H26Z" fill="#93C5FD" />
      <circle cx="118" cy="126" r="10" fill="#FFFFFF" />
      <text x="26" y="218" fontSize="13" fontWeight="600" fill="#0F172A">anh-goc.jpg</text>
      <text x="26" y="236" fontSize="12" fill="#64748B">JPG · PNG · WebP</text>

      {/* Mũi tên nén */}
      <path d="M176 170h44" stroke="#2563EB" strokeWidth="2" strokeDasharray="4 4" />
      <path d="m214 163 9 7-9 7" fill="none" stroke="#2563EB" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="168" y="132" width="64" height="22" rx="11" fill="#EFF6FF" />
      <text x="200" y="147" fontSize="11" fontWeight="600" fill="#2563EB" textAnchor="middle">Nén</text>

      {/* 3 biến thể */}
      {[
        { y: 40, w: 40, label: 'thumb.webp', sub: '≤ 200px' },
        { y: 136, w: 64, label: 'medium.webp', sub: '≤ 800px' },
        { y: 232, w: 88, label: 'full.webp', sub: 'kích thước gốc' },
      ].map((v) => (
        <g key={v.label}>
          <g filter="url(#pl-shadow)">
            <rect x="236" y={v.y} width="160" height="72" rx="12" fill="#FFFFFF" stroke="#E2E8F0" />
          </g>
          <rect x="248" y={v.y + 12} width={v.w * 0.55} height={48} rx="6" fill="#BFDBFE" />
          <text x="306" y={v.y + 32} fontSize="12" fontWeight="600" fill="#0F172A">{v.label}</text>
          <text x="306" y={v.y + 50} fontSize="11" fill="#64748B">{v.sub}</text>
        </g>
      ))}

      {/* Cloud */}
      <path d="M402 172h40" stroke="#2563EB" strokeWidth="2" strokeDasharray="4 4" />
      <g filter="url(#pl-shadow)">
        <circle cx="474" cy="172" r="34" fill="#2563EB" />
      </g>
      <path d="M461 182a9 9 0 1 1 2-17.6 11 11 0 0 1 20.6 3.3 7 7 0 0 1-.8 14.3Z" fill="#FFFFFF" />
      <text x="474" y="228" fontSize="12" fontWeight="600" fill="#0F172A" textAnchor="middle">Cloudinary</text>
      <text x="474" y="244" fontSize="11" fill="#64748B" textAnchor="middle">upload có chữ ký</text>
    </svg>
  );
}
