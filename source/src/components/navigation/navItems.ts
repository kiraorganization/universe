import { Home, LibraryBig, Search, Settings, BookOpen, Sparkles, NotebookText, BookMarked, Download, Radar, Compass, Layers, Activity } from 'lucide-react';
import type { ComponentType } from 'react';

export interface NavItem {
  to: string;
  labelKey: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  soon?: boolean;
  end?: boolean;
}

export const primaryNav: NavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/explore', labelKey: 'nav.explore', icon: Compass },
  { to: '/manga', labelKey: 'nav.manga', icon: BookOpen },
  { to: '/catalog', labelKey: 'nav.catalog', icon: Layers },
  { to: '/anime', labelKey: 'nav.anime', icon: Sparkles },
  { to: '/sections/anime', labelKey: 'nav.animeSeason', icon: Sparkles },
  { to: '/novels', labelKey: 'nav.novels', icon: NotebookText },
  { to: '/books', labelKey: 'nav.books', icon: BookMarked },
  { to: '/library', labelKey: 'nav.library', icon: LibraryBig },
  { to: '/import', labelKey: 'nav.import', icon: Download },
  { to: '/sections', labelKey: 'nav.sections', icon: Layers },
  { to: '/watchtower', labelKey: 'nav.watchtower', icon: Radar },
  { to: '/status', labelKey: 'nav.status', icon: Activity },
  { to: '/search', labelKey: 'nav.search', icon: Search },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];

export const bottomNav: NavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: Home, end: true },
  { to: '/manga', labelKey: 'nav.manga', icon: BookOpen },
  { to: '/explore', labelKey: 'nav.explore', icon: Compass },
  { to: '/library', labelKey: 'nav.library', icon: LibraryBig },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];
