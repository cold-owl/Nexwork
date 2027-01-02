import { Suspense, lazy, useCallback, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ThemeProvider } from './app/ThemeContext';
import { AuthProvider } from './app/AuthContext';
import { PersonalizationProvider } from './app/PersonalizationContext';
import { RealtimeProvider } from './app/RealtimeContext';
import { SpatialProvider } from './app/SpatialContext';
import {
  RouteCommitBeacon,
  RouteMissingBeacon,
  RouteReadinessProvider,
  RouteSuspendedBeacon,
  useRouteReadiness,
} from './app/RouteReadinessContext';
import { AppLayout } from './components/layout/AppLayout';
import LandingPage from './pages/LandingPage';
import { LinkButton } from './components/ui/Button';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { portalTransitionController } from './lib/portalTransitionController';
import { BRAND_CONFIG } from './config/brand';

const DiscoverPage = lazy(() => import('./pages/DiscoverPage'));
const RepositoriesPage = lazy(() => import('./pages/RepositoriesPage'));
const ProjectDetailPage = lazy(() => import('./pages/ProjectDetailPage'));
const CreateProjectPage = lazy(() => import('./pages/CreateProjectPage'));
const CommunityPage = lazy(() => import('./pages/CommunityPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const SearchPage = lazy(() => import('./pages/SearchPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const MentorshipPage = lazy(() => import('./pages/MentorshipPage'));
const OrganizationsPage = lazy(() => import('./pages/OrganizationsPage'));
const OpportunitiesPage = lazy(() => import('./pages/OpportunitiesPage'));
const AssistantPage = lazy(() => import('./pages/AssistantPage'));
const AdminPage = lazy(() => import('./pages/AdminPage'));
const NetworkPage = lazy(() => import('./pages/NetworkPage'));
const PortfolioPage = lazy(() => import('./pages/PortfolioPage'));
const ServicesPage = lazy(() => import('./pages/ServicesPage'));
const EcosystemPage = lazy(() => import('./pages/EcosystemPage'));
const ExtensionsPage = lazy(() => import('./pages/ExtensionsPage'));
const WalletPage = lazy(() => import('./pages/WalletPage'));
const CloudPage = lazy(() => import('./pages/CloudPage'));
const AchievementsPage = lazy(() => import('./pages/AchievementsPage'));
const GamingPage = lazy(() => import('./pages/GamingPage'));
const NysorLobbyPage = lazy(() => import('./pages/NysorLobbyPage'));
const ChallengesPage = lazy(() => import('./pages/ChallengesPage'));
const GuildsPage = lazy(() => import('./pages/GuildsPage'));
const CollaborationPage = lazy(() => import('./pages/CollaborationPage'));
const LeaderboardsPage = lazy(() => import('./pages/LeaderboardsPage'));
const TalentHubPage = lazy(() => import('./pages/TalentHubPage'));
const ObservatoryPage = lazy(() => import('./pages/ObservatoryPage'));
const AcademyPage = lazy(() => import('./pages/AcademyPage'));
const LoginPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.RegisterPage })));
const ForgotPasswordPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.ResetPasswordPage })));
const VerifyEmailPage = lazy(() => import('./pages/AuthPages').then((m) => ({ default: m.VerifyEmailPage })));
const AboutPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.AboutPage })));
const SimpleDocumentPage = lazy(() => import('./pages/InfoPages').then((m) => ({ default: m.SimpleDocumentPage })));

function RouteFallback() {
  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-14 space-y-6" aria-busy="true">
      <RouteSuspendedBeacon />
      <div className="space-y-2 border-b border-[var(--sketch-outline)]/22 pb-5">
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">
          Preparing Chamber
        </p>
        <div className="h-7 w-48 bg-[var(--sketch-outline)]/[0.08]" />
        <div className="h-3.5 w-72 bg-[var(--sketch-outline)]/[0.06]" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="h-28 border-t border-b border-[var(--sketch-outline)]/18 bg-[var(--sketch-outline)]/[0.04]" />
        <div className="h-28 border-t border-b border-[var(--sketch-outline)]/18 bg-[var(--sketch-outline)]/[0.04]" />
        <div className="h-28 border-t border-b border-[var(--sketch-outline)]/18 bg-[var(--sketch-outline)]/[0.04]" />
      </div>
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="max-w-[680px] mx-auto px-5 py-20 text-left drafting-plate my-10 p-8">
      <RouteMissingBeacon />
      <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-accent">Unmapped Sector · 404</p>
      <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink">
        This chamber has not been drafted yet.
      </h1>
      <p className="mt-3 text-sm text-ink-secondary leading-relaxed max-w-[54ch]">
        The location you entered does not match any active room in the city registry or may have moved to another wing.
      </p>
      <div className="mt-6 flex items-center gap-4">
        <LinkButton to="/">Return to Central Nexus</LinkButton>
        <LinkButton to="/discover" variant="secondary">Browse projects</LinkButton>
      </div>
    </div>
  );
}

function RouteErrorBoundaryShell({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const { reportRouteError, clearRouteError } = useRouteReadiness();

  const handleError = useCallback(
    (error: Error) => {
      const message = error.message || 'Destination failed to load.';
      reportRouteError(message);
      const snap = portalTransitionController.getSnapshot();
      if (portalTransitionController.isActive()) {
        portalTransitionController.fail(snap.transitionId, message);
      } else if (portalTransitionController.isOpen()) {
        portalTransitionController.clearOpenOrigin('route-error');
      }
    },
    [reportRouteError],
  );

  const handleReset = useCallback(() => {
    clearRouteError();
    if (pathname !== '/') {
      navigate('/');
    }
  }, [clearRouteError, navigate, pathname]);

  return (
    <ErrorBoundary
      resetKey={`${pathname}${search}`}
      onError={handleError}
      onReset={handleReset}
    >
      {children}
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <SpatialProvider>
          <AuthProvider>
            <PersonalizationProvider>
              <RealtimeProvider>
                <BrowserRouter>
                  <RouteReadinessProvider>
            <AppLayout>
              <RouteErrorBoundaryShell>
                <Suspense fallback={<RouteFallback />}>
                  <RouteCommitBeacon />
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/discover" element={<DiscoverPage />} />
                    <Route path="/projects" element={<Navigate to="/discover" replace />} />
                    <Route path="/repositories" element={<RepositoriesPage />} />
                    <Route path="/search" element={<SearchPage />} />
                    <Route path="/roadmap" element={<ObservatoryPage />} />
                    <Route path="/analytics" element={<ObservatoryPage />} />
                    <Route path="/projects/create" element={<CreateProjectPage />} />
                    <Route path="/projects/:slug" element={<ProjectDetailPage />} />
                    <Route path="/community" element={<CommunityPage />} />
                    <Route path="/u/:username" element={<ProfilePage />} />
                    <Route path="/u/:username/portfolio" element={<PortfolioPage />} />
                    <Route path="/portfolio/:username" element={<PortfolioPage />} />
                    <Route path="/dashboard" element={<DashboardPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="/mentorship" element={<MentorshipPage />} />
                    <Route path="/organizations" element={<OrganizationsPage />} />
                    <Route path="/organizations/:slug" element={<OrganizationsPage />} />
                    <Route path="/opportunities" element={<OpportunitiesPage />} />
                    <Route path="/services" element={<ServicesPage />} />
                    <Route path="/orders" element={<ServicesPage />} />
                    <Route path="/ecosystem" element={<EcosystemPage />} />
                    <Route path="/extensions" element={<ExtensionsPage />} />
                    <Route path="/wallet" element={<WalletPage />} />
                    <Route path="/credits" element={<WalletPage />} />
                    <Route path="/cloud" element={<CloudPage />} />
                    <Route path="/achievements" element={<AchievementsPage />} />
                    <Route path="/gaming" element={<GamingPage />} />
                    <Route path="/nysor" element={<NysorLobbyPage />} />
                    <Route path="/challenges" element={<ChallengesPage />} />
                    <Route path="/challenges/:slug" element={<ChallengesPage />} />
                    <Route path="/guilds" element={<GuildsPage />} />
                    <Route path="/guilds/:slug" element={<GuildsPage />} />
                    <Route path="/collaboration" element={<CollaborationPage />} />
                    <Route path="/leaderboards" element={<LeaderboardsPage />} />
                    <Route path="/talent" element={<TalentHubPage />} />
                    <Route path="/assistant" element={<AssistantPage />} />
                    <Route path="/admin" element={<AdminPage />} />
                    <Route path="/network" element={<NetworkPage />} />
                    <Route path="/academy" element={<AcademyPage />} />
                    <Route path="/academy/:chamber" element={<AcademyPage />} />
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/register" element={<RegisterPage />} />
                  <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                  <Route path="/reset-password" element={<ResetPasswordPage />} />
                  <Route path="/verify-email" element={<VerifyEmailPage />} />
                  <Route path="/about" element={<AboutPage />} />
                  <Route
                    path="/guidelines"
                    element={
                      <SimpleDocumentPage
                        title="Community guidelines"
                        intro="Technical collaboration works best when feedback is direct, evidence-based, and respectful."
                        sections={[
                          {
                            heading: 'Critique ideas, not people',
                            body: 'Focus reviews on trade-offs, benchmarks, reproducibility, and maintainability.',
                          },
                          {
                            heading: 'Be honest about verification',
                            body: 'Never represent self-reported notes or sample records as independently verified work.',
                          },
                          {
                            heading: 'Welcome learners',
                            body: 'Projects accepting beginners should scope clear starter tasks and realistic review expectations.',
                          },
                        ]}
                      />
                    }
                  />
                  <Route
                    path="/privacy"
                    element={
                      <SimpleDocumentPage
                        title="Privacy policy"
                        intro="Only the profile and project information you choose to publish is visible to other members."
                        sections={[
                          {
                            heading: 'Credentials and sessions',
                            body: 'Passwords are salted and hashed server-side before storage. On Cloudflare Workers deployments, passwords use PBKDF2-SHA256 (100,000 iterations). Session tokens are hashed before persistence and held in client memory during active cross-origin sessions rather than localStorage.',
                          },
                          {
                            heading: 'Storage and integrations',
                            body: 'Core project, account, and contribution records are persisted in relational SQL (Cloudflare D1 in production). File attachment storage (R2), edge caching (KV), email delivery, and GitHub OAuth are deferred until configured.',
                          },
                        ]}
                      />
                    }
                  />
                  <Route
                    path="/terms"
                    element={
                      <SimpleDocumentPage
                        title="Terms of use"
                        intro={`By participating on ${BRAND_CONFIG.name}, you agree to honor project licenses and respect intellectual property.`}
                        sections={[
                          {
                            heading: 'Open licenses',
                            body: 'Contributions submitted to a project are governed by that project’s stated license.',
                          },
                          {
                            heading: 'Security and abuse',
                            body: 'Automated abuse, credential stuffing, and malicious payloads are strictly prohibited.',
                          },
                        ]}
                      />
                    }
                  />
                  <Route
                    path="/contact"
                    element={
                      <SimpleDocumentPage
                        title="Contact"
                        intro="Questions about engineering governance, security disclosures, or deployment setup."
                        sections={[
                          {
                            heading: 'General inquiries',
                            body: `Email: ${BRAND_CONFIG.contactEmail}.`,
                          },
                          {
                            heading: 'Source & documentation',
                            body: 'Refer to the repository setup documentation for Cloudflare Workers deployment, D1 migrations, and environment configuration.',
                          },
                        ]}
                      />
                    }
                  />
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
              </RouteErrorBoundaryShell>
            </AppLayout>
                  </RouteReadinessProvider>
                  </BrowserRouter>
              </RealtimeProvider>
            </PersonalizationProvider>
        </AuthProvider>
        </SpatialProvider>
      </ThemeProvider>
  );
}
