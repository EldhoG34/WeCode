import { getInitials } from '../lib/format';

interface AvatarProps {
  name: string;
  color: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  ring?: boolean;
  title?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-7 w-7 text-[11px]',
  md: 'h-8 w-8 text-xs',
  lg: 'h-12 w-12 text-sm',
};

export function Avatar({ name, color, size = 'md', ring = false, title }: AvatarProps) {
  return (
    <span
      title={title ?? name}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none ${SIZE_CLASSES[size]} ${
        ring ? 'ring-2 ring-white dark:ring-[#151A23]' : ''
      }`}
      style={{ backgroundColor: color }}
    >
      {getInitials(name)}
    </span>
  );
}
