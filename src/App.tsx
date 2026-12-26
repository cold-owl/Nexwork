import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ThemeProvider } from './app/ThemeContext';
import { AuthProvider } from './app/AuthContext';
import { SpatialProvider } from './app/SpatialContext';
import { AppLayout } from './components/layout/AppLayout';
import LandingPage from './pages/LandingPage';
import { LinkButton } from './components/ui/Button';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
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
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-16">
      <div className="h-6 w-40 rounded-md bg-surface-hover animate-pulse" />
      <div className="mt-4 h-4 w-72 rounded-md bg-surface-hover animate-pulse" />
      <div className="mt-8 h-56 w-full rounded-lg bg-surface-hover animate-pulse" />
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="max-w-[640px] mx-auto px-5 py-24 text-center">
      <p className="font-mono text-xs text-ink-muted">404</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Page not found</h1>
      <p className="mt-3 text-sm text-ink-secondary">
        The route you opened does not exist or may have moved.
      </p>
      <div className="mt-6">
        <LinkButton to="/">Return home</LinkButton>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <SpatialProvider>
          <AuthProvider>
            <BrowserRouter>
            <AppLayout>
              <ErrorBoundary>
                <Suspense fallback={<RouteFallback />}>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/discover" element={<DiscoverPage />} />
                    <Route path="/repositories" element={<RepositoriesPage />} />
                    <Route path="/search" element={<SearchPage />} />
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
              </ErrorBoundary>
            </AppLayout>
          </BrowserRouter>
        </AuthProvider>
        </SpatialProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
