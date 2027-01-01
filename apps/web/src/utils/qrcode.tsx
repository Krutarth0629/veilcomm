import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/**
 * Generates QR codes 100% locally in-browser (no external QR image APIs).
 */
export const LocalQrCode: React.FC<{
  value: string;
  size?: number;
  className?: string;
}> = ({ value, size = 196, className }) => {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: { dark: '#0b0d14', light: '#f8fafc' },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-xl bg-white/10 text-xs text-slate-400"
      >
        Generating QR…
      </div>
    );
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="Verification QR Code"
      className={className ?? 'rounded-xl shadow-lg'}
    />
  );
};
