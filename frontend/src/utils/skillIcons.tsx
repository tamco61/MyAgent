import {
  Compass,
  Cpu,
  GitBranch,
  Globe,
  Sparkles,
  TrendingUp,
  type LucideProps,
} from 'lucide-react';
import type { FC } from 'react';

const ICON_MAP: Record<string, FC<LucideProps>> = {
  cpu: Cpu,
  'trending-up': TrendingUp,
  globe: Globe,
  'git-branch': GitBranch,
  compass: Compass,
  sparkles: Sparkles,
};

export function SkillIcon({
  name,
  className = 'w-3.5 h-3.5',
}: {
  name?: string;
  className?: string;
}) {
  const Icon = (name && ICON_MAP[name.toLowerCase()]) || Sparkles;
  return <Icon className={className} />;
}
