export interface SecurityHeaderAssessment {
  header: string;
  value: string;
  status: 'enforced' | 'recommended';
  note: string;
}

export const SECURITY_HEADER_ASSESSMENT: SecurityHeaderAssessment[] = [
  { header: 'X-Content-Type-Options', value: 'nosniff', status: 'enforced', note: 'Prevents MIME-type sniffing across API and static responses.' },
  { header: 'Referrer-Policy', value: 'strict-origin-when-cross-origin', status: 'enforced', note: 'Protects URL paths on cross-origin navigation.' },
  { header: 'X-Request-Id', value: '<uuid>', status: 'enforced', note: 'Correlates client errors with operational logs without logging secrets.' },
  { header: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com https://github.com; frame-ancestors 'none'", status: 'enforced', note: 'Deployed via public/_headers with self-hosted fonts and same-origin /api/* Pages Function proxy.' },
  { header: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains', status: 'recommended', note: 'Enforced at edge HTTPS termination on Pages/Workers.' },
];

export interface PlatformAnalyticsSummary {
  totals: {
    users: number;
    projects: number;
    communityPosts: number;
    organizations: number;
    opportunities: number;
    openReports: number;
  };
  maturityBreakdown: {
    idea: number;
    active: number;
    established: number;
  };
  verificationBreakdown: {
    maintainerApproved: number;
    automaticallyVerified: number;
    selfReported: number;
  };
  note: string;
}
