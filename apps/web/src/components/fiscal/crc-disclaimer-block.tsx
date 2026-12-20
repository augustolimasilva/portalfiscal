import { CRC_DISCLAIMER } from '@saas-fiscal/shared';

type CrcDisclaimerBlockProps = {
  disclaimer?: string;
  className?: string;
};

/** Disclaimer CRC sempre visível (nunca em tooltip/accordion/popover). */
export function CrcDisclaimerBlock({
  disclaimer = CRC_DISCLAIMER,
  className = '',
}: CrcDisclaimerBlockProps) {
  const text = disclaimer.trim() ? disclaimer : CRC_DISCLAIMER;
  return (
    <p
      data-testid="crc-disclaimer"
      className={[
        'rounded-md border border-border bg-surface3/60 px-3 py-2 text-xs leading-relaxed text-text3',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {text}
    </p>
  );
}
