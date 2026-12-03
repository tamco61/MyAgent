import {
  Brain,
  BookOpen,
  Code2,
  Compass,
  Cpu,
  GitBranch,
  Globe,
  Microscope,
  PenTool,
  Scale,
  Sparkles,
  TrendingUp,
  type LucideProps,
} from 'lucide-react';
import type { FC } from 'react';

const ICON_MAP: Record<string, FC<LucideProps>> = {
  sparkles: Sparkles,
  brain: Brain,
  'book-open': BookOpen,
  code: Code2,
  cpu: Cpu,
  'trending-up': TrendingUp,
  globe: Globe,
  'git-branch': GitBranch,
  compass: Compass,
  scale: Scale,
  'pen-tool': PenTool,
  microscope: Microscope,
};

export const SKILL_ICON_OPTIONS: { id: string; label: string }[] = [
  { id: 'sparkles', label: 'Универсальная' },
  { id: 'brain', label: 'Мышление' },
  { id: 'book-open', label: 'Обучение' },
  { id: 'code', label: 'Код' },
  { id: 'cpu', label: 'Технологии' },
  { id: 'trending-up', label: 'Экономика' },
  { id: 'globe', label: 'Политика' },
  { id: 'git-branch', label: 'Синтез' },
  { id: 'compass', label: 'Обзор' },
  { id: 'scale', label: 'Право / Логика' },
  { id: 'pen-tool', label: 'Редактор' },
  { id: 'microscope', label: 'Исследование' },
];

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
