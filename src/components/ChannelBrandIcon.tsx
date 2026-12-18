import React from 'react';
import { CHANNEL_LIMIT_RULES, type LimitChannel } from '../shared/limits.ts';

const CHANNEL_BRAND_ASSETS: Record<
  LimitChannel,
  {
    iconSrc: string;
    logoSrc: string;
    borderClass: string;
  }
> = {
  vodafone_cash: {
    iconSrc: '/channel-vodafone-icon.png',
    logoSrc: '/channel-vodafone-logo.png',
    borderClass: 'border-red-200/80',
  },
  instapay: {
    iconSrc: '/channel-instapay-icon.png',
    logoSrc: '/channel-instapay-logo.png',
    borderClass: 'border-purple-200/80',
  },
};

export interface ChannelBrandIconProps {
  channel: LimitChannel;
  /** 'icon' shows the compact square symbol; 'logo' shows the full brand lockup. */
  variant?: 'icon' | 'logo';
  size?: 'xs' | 'sm' | 'md' | 'lg';
  framed?: boolean;
  decorative?: boolean;
  className?: string;
}

export const ChannelBrandIcon: React.FC<ChannelBrandIconProps> = ({
  channel,
  variant = 'icon',
  size = 'sm',
  framed = false,
  decorative = true,
  className = '',
}) => {
  const asset = CHANNEL_BRAND_ASSETS[channel];
  const altText = decorative ? '' : CHANNEL_LIMIT_RULES[channel].shortLabel;

  if (variant === 'logo') {
    const boxSize =
      size === 'lg'
        ? 'w-[92px] h-12 rounded-xl px-2 py-1.5'
        : size === 'sm'
        ? 'w-[68px] h-9 rounded-lg px-1.5 py-1'
        : 'w-[78px] h-11 rounded-lg px-1.5 py-1';
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 bg-white border ${asset.borderClass} shadow-xs overflow-hidden ${boxSize} ${className}`}
        aria-hidden={decorative || undefined}
      >
        <img
          src={asset.logoSrc}
          alt={altText}
          loading="lazy"
          decoding="async"
          className="max-h-full max-w-full w-auto h-auto object-contain select-none"
        />
      </span>
    );
  }

  const sizeClass =
    size === 'xs'
      ? framed
        ? 'w-5 h-5 rounded p-0.5'
        : 'w-4 h-4'
      : size === 'sm'
      ? framed
        ? 'w-7 h-7 rounded-lg p-0.5'
        : 'w-5 h-5'
      : size === 'md'
      ? 'w-11 h-11 rounded-xl p-1'
      : 'w-12 h-12 rounded-xl p-1';

  const useFrame = framed || size === 'md' || size === 'lg';

  if (useFrame) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 bg-white border ${asset.borderClass} shadow-xs overflow-hidden ${sizeClass} ${className}`}
        aria-hidden={decorative || undefined}
      >
        <img
          src={asset.iconSrc}
          alt={altText}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-contain select-none"
        />
      </span>
    );
  }

  return (
    <img
      src={asset.iconSrc}
      alt={altText}
      loading="lazy"
      decoding="async"
      aria-hidden={decorative || undefined}
      className={`inline-block shrink-0 object-contain mix-blend-multiply select-none ${sizeClass} ${className}`}
    />
  );
};
