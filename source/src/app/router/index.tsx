import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from '../layout/AppLayout';
import { Home } from '../../modules/home/Home';
import { MangaLibrary } from '../../modules/manga/MangaLibrary';
import { StreamReader } from '../../modules/manga/StreamReader';
import { EpisodePlayer } from '../../modules/anime/EpisodePlayer';
import { LibraryHealth } from '../../modules/health/LibraryHealth';
import { WorkDetail } from '../../modules/manga/WorkDetail';
import { MyLibrary } from '../../modules/library/MyLibrary';
import { SectionWorkPage } from '../../modules/library/SectionWorkPage';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { SearchPage } from '../../modules/search/SearchPage';
import { SettingsPage } from '../../modules/settings/SettingsPage';
import { ImportCenter } from '../../modules/importer/ImportCenter';
import { WatchtowerPage } from '../../modules/watchtower/WatchtowerPage';
import { SectionPage, SectionsPage } from '../../modules/library/SectionPage';
import { FollowsPage } from '../../modules/library/FollowsPage';
import { SiteStatusPage } from '../../modules/status/SiteStatusPage';
import { ExplorePage } from '../../modules/explore/ExplorePage';
import { CatalogPage } from '../../modules/catalog/CatalogPage';
import { SourceChapterPage } from '../../modules/catalog/SourceChapterPage';
import { RemoteWorkPage } from '../../modules/catalog/RemoteWorkPage';
import DocumentReader from '../../engines/document-reader/DocumentReader';
import { NovelReader } from '../../modules/novels/NovelReader';
import { AnimeDetail } from '../../modules/anime/AnimeDetail';
import { ComingSoon } from '../../modules/shared/ComingSoon';
import { Skeleton } from '../../components/ui/Skeleton';

// The reader is a heavy module: it loads only when a chapter is opened (§14).
const Reader = lazy(() => import('../../engines/manga-reader/Reader'));

function ReaderFallback() {
  return (
    <div className="flex h-screen items-center justify-center bg-black">
      <Skeleton className="h-24 w-24 rounded-full" />
    </div>
  );
}

export function AppRoutes() {
  return (
    <ErrorBoundary>
        <Routes>
      <Route
        path="/manga/:workId/stream/:chapterId"
        element={<StreamReader />}
      />
      <Route path="/anime/:workId/watch/:episodeId" element={<EpisodePlayer />} />
      <Route path="/novels/:workId/read/:chapterId" element={<NovelReader />} />
      <Route path="/health" element={<LibraryHealth />} />
      <Route
        path="/manga/:workId/read/:chapterId"
        element={
          <Suspense fallback={<ReaderFallback />}>
            <Reader />
          </Suspense>
        }
      />
      <Route
        path="*"
        element={
          <AppLayout>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/manga" element={<MangaLibrary />} />
              <Route path="/manga/:workId" element={<WorkDetail />} />
              <Route path="/anime" element={<MangaLibrary type="anime" />} />
              <Route path="/anime/:workId" element={<AnimeDetail />} />
              <Route path="/novels" element={<MangaLibrary type="novel" />} />
              <Route path="/books" element={<MangaLibrary type="book" />} />
              <Route path="/library" element={<MyLibrary />} />
              <Route path="/follows" element={<FollowsPage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/explore" element={<ExplorePage />} />
              <Route path="/catalog" element={<CatalogPage />} />
              <Route path="/source-chapter" element={<SourceChapterPage />} />
              <Route path="/source-work" element={<RemoteWorkPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/import" element={<ImportCenter />} />
              <Route path="/watchtower" element={<WatchtowerPage />} />
              <Route path="/sections" element={<SectionsPage />} />
              <Route path="/sections/:section" element={<SectionPage />} />
              <Route path="/sections/:section/:workId" element={<SectionWorkPage />} />
              <Route path="/status" element={<SiteStatusPage />} />
              <Route path="/status" element={<SiteStatusPage />} />
              <Route path="/read/doc/:workId/:chapterId" element={<DocumentReader />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppLayout>
        }
      />
    </Routes>
        </ErrorBoundary>
  );
}
