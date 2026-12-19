import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ThemeProvider } from './app/ThemeContext';
import { AuthProvider } from './app/AuthContext';
import { AppLayout } from './components/layout/AppLayout';
import LandingPage from './pages/LandingPage';
import DiscoverPage from './pages/DiscoverPage';
import ProjectDetailPage from './pages/ProjectDetailPage';
import CreateProjectPage from './pages/CreateProjectPage';
import CommunityPage from './pages/CommunityPage';
import ProfilePage from './pages/ProfilePage';
import DashboardPage from './pages/DashboardPage';
import NotificationsPage from './pages/NotificationsPage';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  VerifyEmailPage,
} from './pages/AuthPages';
import { AboutPage, SimpleDocumentPage } from './pages/InfoPages';
import { LinkButton } from './components/ui/Button';
import { BRAND_CONFIG } from './config/brand';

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
        <AuthProvider>
          <BrowserRouter>
            <AppLayout>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/discover" element={<DiscoverPage />} />
                <Route path="/projects/create" element={<CreateProjectPage />} />
                <Route path="/projects/:slug" element={<ProjectDetailPage />} />
                <Route path="/community" element={<CommunityPage />} />
                <Route path="/u/:username" element={<ProfilePage />} />
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/notifications" element={<NotificationsPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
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
                          body: 'Passwords are stored exclusively as salted scrypt hashes. Session tokens are hashed before storage and held in client memory during active sessions.',
                        },
                        {
                          heading: 'File storage',
                          body: 'In production deployments on Cloudflare R2, private project attachments remain restricted behind Worker-mediated authorization.',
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
                          body: `Email: ${BRAND_CONFIG.contactEmail} (placeholder contact configured in src/config/brand.ts).`,
                        },
                        {
                          heading: 'Source & documentation',
                          body: 'See docs/CLOUDFLARE_SETUP.md for Wrangler provisioning, D1 migrations, and secret setup.',
                        },
                      ]}
                    />
                  }
                />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </AppLayout>
          </BrowserRouter>
        </AuthProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
