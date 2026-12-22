import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, ExternalLink, Info, Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { isSafeHttpUrl } from '../lib/validation';
import { formatShortDate } from '../lib/format';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

type ServicesTab = 'browse' | 'orders' | 'selling';

interface PaymentStatus {
  configured: boolean;
  provider: string | null;
  mode: string;
  escrowSupported: boolean;
  message: string;
}

interface ServiceListing {
  id: string;
  slug: string;
  sellerUserId: string;
  sellerUsername: string;
  sellerDisplayName: string;
  title: string;
  category: string;
  description: string;
  deliverables: string[];
  technologies: string[];
  portfolioProjectSlugs: string[];
  buyerRequirements: string;
  startingPriceCents: number;
  currency: string;
  deliveryDays: number;
  revisionsIncluded: number;
  averageRating: number | null;
  reviewCount: number;
  status: string;
  sellerAvailability?: string;
}

interface OrderMessage {
  id: string;
  senderUsername: string;
  body: string;
  createdAt: string;
}

interface ServiceOrder {
  id: string;
  serviceSlug: string;
  packageTier: string;
  buyerUsername: string;
  buyerDisplayName: string;
  sellerUsername: string;
  sellerDisplayName: string;
  title: string;
  scopeSummary: string;
  buyerRequirements: string;
  priceCents: number;
  currency: string;
  deliveryDays: number;
  revisionsAllowed: number;
  revisionsUsed: number;
  status: string;
  deliveryNote: string;
  deliveryEvidenceUrl: string | null;
  messages: OrderMessage[];
  createdAt: string;
  updatedAt: string;
}

interface ServiceReview {
  id: string;
  reviewerUsername: string;
  rating: number;
  comment: string;
  createdAt: string;
}

const SERVICE_CATEGORIES: Array<{ value: string; label: string }> = [
  { value: 'all', label: 'All categories' },
  { value: 'web_development', label: 'Web development' },
  { value: 'mobile_development', label: 'Mobile development' },
  { value: 'backend_apis', label: 'Backend & APIs' },
  { value: 'python_automation', label: 'Python & automation' },
  { value: 'ai_ml', label: 'AI & ML engineering' },
  { value: 'ui_ux_design', label: 'UI/UX design' },
  { value: 'architecture_docs', label: 'Architecture & docs' },
  { value: 'code_review_bugs', label: 'Code review & debugging' },
  { value: 'devops_deployment', label: 'DevOps & deployment' },
  { value: 'hardware_electronics', label: 'Hardware & electronics' },
];

const CATEGORY_LABELS = Object.fromEntries(SERVICE_CATEGORIES.map((c) => [c.value, c.label]));

function formatMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(0)}`;
  }
}

export default function ServicesPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<ServicesTab>(
    initialTab === 'orders' || initialTab === 'selling' ? initialTab : 'browse',
  );

  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | null>(null);
  const [services, setServices] = useState<ServiceListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('recent');

  // Detail modal/panel
  const [selectedSlug, setSelectedSlug] = useState<string | null>(searchParams.get('service'));
  const [selectedService, setSelectedService] = useState<ServiceListing | null>(null);
  const [selectedReviews, setSelectedReviews] = useState<ServiceReview[]>([]);
  const [selectedSaved, setSelectedSaved] = useState(false);
  const [orderScope, setOrderScope] = useState('');
  const [orderRequirements, setOrderRequirements] = useState('');

  // Buyer orders
  const [buyerOrders, setBuyerOrders] = useState<ServiceOrder[]>([]);
  const [savedServices, setSavedServices] = useState<ServiceListing[]>([]);

  // Seller dashboard
  const [sellerOrders, setSellerOrders] = useState<ServiceOrder[]>([]);
  const [myServices, setMyServices] = useState<ServiceListing[]>([]);
  const [sellerAvailability, setSellerAvailability] = useState<'available' | 'limited' | 'unavailable'>('available');
  const [eligAdult, setEligAdult] = useState(false);
  const [eligCountry, setEligCountry] = useState('');
  const [eligTerms, setEligTerms] = useState(false);
  const [eligSaved, setEligSaved] = useState(false);

  // Create listing form
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('web_development');
  const [newDescription, setNewDescription] = useState('');
  const [newDeliverables, setNewDeliverables] = useState('');
  const [newTech, setNewTech] = useState('');
  const [newProjects, setNewProjects] = useState('');
  const [newRequirements, setNewRequirements] = useState('');
  const [newPriceDollars, setNewPriceDollars] = useState('150');
  const [newDays, setNewDays] = useState('7');

  // Order message draft keyed by order id
  const [msgDrafts, setMsgDrafts] = useState<Record<string, string>>({});
  const [deliveryNotes, setDeliveryNotes] = useState<Record<string, string>>({});
  const [deliveryUrls, setDeliveryUrls] = useState<Record<string, string>>({});
  const [reviewedOrderIds, setReviewedOrderIds] = useState<Set<string>>(new Set());
  const [reviewRatings, setReviewRatings] = useState<Record<string, number>>({});
  const [reviewComments, setReviewComments] = useState<Record<string, string>>({});

  useEffect(() => {
    updatePageSeo({
      title: 'Services & Scoped Orders',
      description: 'Discover developer services grounded in verifiable portfolios and manage scoped collaboration orders.',
    });
  }, []);

  const switchTab = (next: ServicesTab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'browse') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    apiRequest<PaymentStatus>('/api/payments/status')
      .then(setPaymentStatus)
      .catch(() => setPaymentStatus(null));
  }, []);

  const loadBrowse = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('q', query.trim());
      if (category !== 'all') qs.set('category', category);
      if (sort !== 'recent') qs.set('sort', sort);
      const res = await apiRequest<{ services: ServiceListing[] }>(`/api/freelance/services?${qs.toString()}`);
      setServices(res.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load services right now.');
    } finally {
      setLoading(false);
    }
  }, [query, category, sort]);

  const loadBuyer = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<{
        orders: ServiceOrder[];
        savedServices: ServiceListing[];
        reviewsGiven?: Array<{ orderId: string }>;
      }>(
        '/api/freelance/dashboard/buyer',
      );
      setBuyerOrders(res.orders);
      setSavedServices(res.savedServices);
      setReviewedOrderIds(new Set((res.reviewsGiven ?? []).map((r) => r.orderId)));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not load your orders right now.');
    }
  }, [user]);

  const loadSeller = useCallback(async () => {
    if (!user) return;
    try {
      const [res, eligRes] = await Promise.all([
        apiRequest<{
          services: ServiceListing[];
          orders: ServiceOrder[];
          sellerProfile: { availabilityStatus?: 'available' | 'limited' | 'unavailable' } | null;
        }>('/api/freelance/dashboard/seller'),
        apiRequest<{
          declaration: {
            isAdult18Plus: boolean;
            jurisdictionCountry: string;
            acceptedMarketplaceTerms: boolean;
          } | null;
        }>('/api/eligibility/me').catch(() => ({ declaration: null })),
      ]);
      setMyServices(res.services);
      setSellerOrders(res.orders);
      if (res.sellerProfile?.availabilityStatus) {
        setSellerAvailability(res.sellerProfile.availabilityStatus);
      }
      if (eligRes.declaration) {
        setEligAdult(Boolean(eligRes.declaration.isAdult18Plus));
        setEligCountry(eligRes.declaration.jurisdictionCountry ?? '');
        setEligTerms(Boolean(eligRes.declaration.acceptedMarketplaceTerms));
        setEligSaved(
          Boolean(eligRes.declaration.isAdult18Plus && eligRes.declaration.acceptedMarketplaceTerms),
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not load seller workspace right now.');
    }
  }, [user]);

  useEffect(() => {
    if (tab === 'browse') loadBrowse();
    else if (tab === 'orders') loadBuyer();
    else if (tab === 'selling') loadSeller();
  }, [tab, loadBrowse, loadBuyer, loadSeller]);

  useEffect(() => {
    if (!selectedSlug) {
      setSelectedService(null);
      return;
    }
    let active = true;
    apiRequest<{ service: ServiceListing; reviews: ServiceReview[]; isSaved: boolean }>(
      `/api/freelance/services/${encodeURIComponent(selectedSlug)}`,
    )
      .then((res) => {
        if (!active) return;
        setSelectedService(res.service);
        setSelectedReviews(res.reviews);
        setSelectedSaved(res.isSaved);
      })
      .catch((err) => {
        if (active) setNotice(err instanceof Error ? err.message : 'Could not load service details.');
      });
    return () => {
      active = false;
    };
  }, [selectedSlug]);

  const handleToggleSave = async (slug: string) => {
    if (!user) {
      setNotice('Sign in to save services.');
      return;
    }
    try {
      const res = await apiRequest<{ saved: boolean }>(`/api/freelance/services/${encodeURIComponent(slug)}/save`, {
        method: 'POST',
      });
      setSelectedSaved(res.saved);
      setNotice(res.saved ? 'Service saved.' : 'Removed from saved services.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update saved state.');
    }
  };

  const handleRequestOrder = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedService) return;
    setNotice(null);
    try {
      await apiRequest('/api/freelance/orders', {
        method: 'POST',
        body: JSON.stringify({
          serviceSlug: selectedService.slug,
          packageTier: 'basic',
          scopeSummary: orderScope.trim() || selectedService.title,
          buyerRequirements: orderRequirements.trim(),
        }),
      });
      setOrderScope('');
      setOrderRequirements('');
      setNotice('Order inquiry submitted. Track status and messages in My orders (no payment charged).');
      switchTab('orders');
      await loadBuyer();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not submit order request.');
    }
  };

  const handlePublishService = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const priceCents = Math.round(Number(newPriceDollars) * 100);
    if (!Number.isFinite(priceCents) || priceCents < 500) {
      setNotice('Starting price must be at least $5.');
      return;
    }
    try {
      await apiRequest('/api/freelance/services', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle,
          category: newCategory,
          description: newDescription,
          deliverables: newDeliverables.split(',').map((s) => s.trim()).filter(Boolean),
          technologies: newTech.split(',').map((s) => s.trim()).filter(Boolean),
          portfolioProjectSlugs: newProjects.split(',').map((s) => s.trim()).filter(Boolean),
          buyerRequirements: newRequirements,
          startingPriceCents: priceCents,
          currency: 'USD',
          deliveryDays: Math.max(1, Number(newDays) || 7),
          revisionsIncluded: 2,
          status: 'published',
        }),
      });
      setNewTitle('');
      setNewDescription('');
      setNewDeliverables('');
      setNewTech('');
      setNewProjects('');
      setNewRequirements('');
      setNotice('Service listing published.');
      await loadSeller();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not publish service listing.');
    }
  };

  const handleSaveSellerAvailability = async () => {
    setNotice(null);
    try {
      await apiRequest('/api/freelance/seller-profile', {
        method: 'PUT',
        body: JSON.stringify({ availabilityStatus: sellerAvailability }),
      });
      setNotice('Provider availability updated.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update availability.');
    }
  };

  const handleSaveEligibility = async () => {
    setNotice(null);
    try {
      const res = await apiRequest<{ check?: { eligible?: boolean; reason?: string } }>('/api/eligibility/me', {
        method: 'PUT',
        body: JSON.stringify({
          isAdult18Plus: eligAdult,
          jurisdictionCountry: eligCountry.trim(),
          acceptedMarketplaceTerms: eligTerms,
        }),
      });
      const eligible = Boolean(res.check?.eligible ?? (eligAdult && eligTerms));
      setEligSaved(eligible);
      setNotice(
        eligible
          ? 'Marketplace eligibility declaration saved.'
          : res.check?.reason ?? 'Declaration saved (service publishing remains restricted until eligible).',
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save eligibility declaration.');
    }
  };

  const handleSubmitOrderReview = async (orderId: string) => {
    const rating = reviewRatings[orderId] ?? 5;
    const comment = (reviewComments[orderId] ?? '').trim();
    if (comment.length < 8) {
      setNotice('Please write a brief review comment (at least 8 characters).');
      return;
    }
    setNotice(null);
    try {
      await apiRequest(`/api/freelance/orders/${encodeURIComponent(orderId)}/review`, {
        method: 'POST',
        body: JSON.stringify({ rating, comment }),
      });
      setReviewComments((prev) => ({ ...prev, [orderId]: '' }));
      setNotice('Review submitted for this completed order.');
      await loadBuyer();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not submit review.');
    }
  };

  const handleOrderTransition = async (orderId: string, status: string, extra?: Record<string, unknown>) => {
    setNotice(null);
    try {
      await apiRequest(`/api/freelance/orders/${encodeURIComponent(orderId)}/transition`, {
        method: 'POST',
        body: JSON.stringify({ status, ...(extra ?? {}) }),
      });
      setNotice(`Order updated to ${status.replace('_', ' ')}.`);
      if (tab === 'orders') await loadBuyer();
      else await loadSeller();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update order status.');
    }
  };

  const handleSendOrderMessage = async (orderId: string) => {
    const body = (msgDrafts[orderId] ?? '').trim();
    if (!body) return;
    setNotice(null);
    try {
      await apiRequest(`/api/freelance/orders/${encodeURIComponent(orderId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setMsgDrafts((prev) => ({ ...prev, [orderId]: '' }));
      if (tab === 'orders') await loadBuyer();
      else await loadSeller();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not send message.');
    }
  };

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Services</h1>
          <p className="mt-2 text-sm text-ink-secondary max-w-2xl">
            Scoped engineering, design, and review services offered by builders with linked Draftwork portfolios and project history.
          </p>
          <nav aria-label="Discovery sections" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <Link to="/discover" className="text-ink-secondary hover:text-accent transition-colors">Projects</Link>
            <span aria-hidden="true" className="text-ink-muted">&middot;</span>
            <Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent transition-colors">People</Link>
            <span aria-hidden="true" className="text-ink-muted">&middot;</span>
            <Link to="/opportunities" className="text-ink-secondary hover:text-accent transition-colors">Opportunities</Link>
            <span aria-hidden="true" className="text-ink-muted">&middot;</span>
            <span className="font-medium text-ink">Services</span>
          </nav>
        </div>
      </div>

      {/* Honest payment configuration status */}
      {paymentStatus && !paymentStatus.configured ? (
        <div role="note" className="border border-line bg-canvas-subtle rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-ink-secondary">
          <Info className="w-4 h-4 text-ink-muted shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong className="text-ink font-medium">Order inquiries only — payments disabled.</strong>{' '}
            {paymentStatus.message}
          </p>
        </div>
      ) : null}

      <div className="border-b border-line overflow-x-auto">
        <div role="tablist" aria-label="Services sections" className="flex items-center gap-6 min-w-max">
          {([
            { id: 'browse', label: 'Browse services' },
            { id: 'orders', label: `My orders${buyerOrders.length ? ` (${buyerOrders.length})` : ''}` },
            { id: 'selling', label: 'Offer a service' },
          ] as Array<{ id: ServicesTab; label: string }>).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                id={`services-tab-${item.id}`}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`services-panel-${item.id}`}
                onClick={() => switchTab(item.id)}
                className={`relative py-3 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {item.label}
                {active ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      {notice ? (
        <p role="status" className="px-4 py-2.5 border border-line-strong bg-surface rounded-md text-sm text-ink">
          {notice}
        </p>
      ) : null}

      {/* BROWSE */}
      {tab === 'browse' ? (
        <div id="services-panel-browse" role="tabpanel" aria-labelledby="services-tab-browse" className="space-y-6">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search services"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search services, skills, or deliverables…"
                className="w-full h-10 pl-9 pr-3 text-sm bg-surface border border-line rounded-md text-ink"
              />
            </div>
            <select aria-label="Filter by service category" value={category} onChange={(e) => setCategory(e.target.value)} className="h-10 px-3 text-xs bg-surface border border-line rounded-md text-ink">
              {SERVICE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <select aria-label="Sort services" value={sort} onChange={(e) => setSort(e.target.value)} className="h-10 px-3 text-xs bg-surface border border-line rounded-md text-ink">
              <option value="recent">Sort: Recent</option>
              <option value="price_asc">Sort: Lowest estimate</option>
              <option value="delivery_asc">Sort: Fastest delivery</option>
              <option value="rating">Sort: Highest rated</option>
            </select>
          </div>

          {error ? (
            <EmptyState title="Could not load services" description={error} action={<Button variant="secondary" onClick={loadBrowse}>Retry</Button>} />
          ) : loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((i) => (
                <div key={i} className="border border-line rounded-lg p-5 space-y-3">
                  <SkeletonRow className="h-5 w-2/3" />
                  <SkeletonRow className="h-4 w-full" />
                  <SkeletonRow className="h-4 w-1/2" />
                </div>
              ))}
            </div>
          ) : services.length === 0 ? (
            <EmptyState
              title="No published services yet"
              description="Builders can list scoped engineering, design, or code-review services linked to their portfolio."
              action={
                <Button variant="secondary" onClick={() => switchTab('selling')}>
                  Offer a service
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {services.map((svc) => (
                <article key={svc.id} className="border border-line bg-surface rounded-lg p-5 flex flex-col gap-3">
                  <div>
                    <p className="font-mono text-[11px] text-ink-muted">
                      {CATEGORY_LABELS[svc.category] ?? svc.category}
                    </p>
                    <h2 className="mt-1 text-base font-semibold text-ink">{svc.title}</h2>
                  </div>
                  <p className="text-xs text-ink-secondary line-clamp-3 leading-relaxed">{svc.description}</p>
                  {svc.technologies.length > 0 ? (
                    <p className="font-mono text-[11px] text-ink-muted">{svc.technologies.slice(0, 5).join(' · ')}</p>
                  ) : null}
                  <div className="mt-auto pt-3 border-t border-line flex items-center justify-between gap-2 text-xs">
                    <div>
                      <Link to={`/u/${svc.sellerUsername}/portfolio`} className="font-medium text-ink hover:text-accent">
                        {svc.sellerDisplayName}
                      </Link>
                      <p className="font-mono text-[11px] text-ink-muted tabular-nums">
                        Est. {formatMoney(svc.startingPriceCents, svc.currency)} &middot; {svc.deliveryDays}d
                      </p>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => setSelectedSlug(svc.slug)}>
                      Details
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {selectedService ? (
            <section className="border border-line-strong bg-surface rounded-lg p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="font-mono text-xs text-ink-muted">{CATEGORY_LABELS[selectedService.category] ?? selectedService.category}</p>
                  <h2 className="mt-1 text-xl font-semibold text-ink">{selectedService.title}</h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Offered by{' '}
                    <Link to={`/u/${selectedService.sellerUsername}/portfolio`} className="font-medium text-accent hover:underline">
                      {selectedService.sellerDisplayName} (@{selectedService.sellerUsername})
                    </Link>
                    {' '}&middot; Est. {formatMoney(selectedService.startingPriceCents, selectedService.currency)} &middot; {selectedService.deliveryDays}d delivery &middot; {selectedService.revisionsIncluded} revisions
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleSave(selectedService.slug)}
                    aria-pressed={selectedSaved}
                    aria-label={selectedSaved ? 'Remove saved service' : 'Save service'}
                    className="h-9 px-3 rounded-md border border-line bg-canvas text-xs font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Bookmark className="w-3.5 h-3.5" fill={selectedSaved ? 'currentColor' : 'none'} aria-hidden="true" />
                    {selectedSaved ? 'Saved' : 'Save'}
                  </button>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedSlug(null)}>Close</Button>
                </div>
              </div>

              <p className="text-sm text-ink-secondary leading-relaxed whitespace-pre-line max-w-[72ch]">
                {selectedService.description}
              </p>

              {selectedService.deliverables.length > 0 ? (
                <div>
                  <h3 className="text-xs font-semibold text-ink">Deliverables</h3>
                  <ul className="mt-2 list-disc list-inside text-xs text-ink-secondary space-y-1">
                    {selectedService.deliverables.map((d) => <li key={d}>{d}</li>)}
                  </ul>
                </div>
              ) : null}

              {selectedService.portfolioProjectSlugs.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-ink-muted">Linked work:</span>
                  {selectedService.portfolioProjectSlugs.map((slug) => (
                    <Link key={slug} to={`/projects/${slug}`} className="text-accent hover:underline font-mono">
                      {slug}
                    </Link>
                  ))}
                </div>
              ) : null}

              {selectedReviews.length > 0 ? (
                <div className="border-t border-line pt-4 space-y-2">
                  <h3 className="text-xs font-semibold text-ink">Reviews ({selectedReviews.length})</h3>
                  {selectedReviews.map((r) => (
                    <p key={r.id} className="text-xs text-ink-secondary">
                      <span className="font-mono text-ink">{r.rating}/5</span> — {r.comment}{' '}
                      <span className="text-ink-muted">(@{r.reviewerUsername})</span>
                    </p>
                  ))}
                </div>
              ) : null}

              {user && user.id !== selectedService.sellerUserId ? (
                <form onSubmit={handleRequestOrder} className="border-t border-line pt-5 space-y-3 max-w-xl">
                  <h3 className="text-sm font-semibold text-ink">Request scoped order (no payment charged)</h3>
                  <input type="text" value={orderScope} onChange={(e) => setOrderScope(e.target.value)} placeholder="Brief scope summary" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <textarea rows={3} value={orderRequirements} onChange={(e) => setOrderRequirements(e.target.value)} placeholder={selectedService.buyerRequirements || 'Describe your goals, repository/project context, and timeline…'} className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <Button type="submit" size="sm">Submit order inquiry</Button>
                </form>
              ) : !user ? (
                <div className="border-t border-line pt-4">
                  <LinkButton to="/login" size="sm" variant="secondary">Sign in to request this service</LinkButton>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      ) : null}

      {/* MY ORDERS (Buyer) */}
      {tab === 'orders' ? (
        <div id="services-panel-orders" role="tabpanel" aria-labelledby="services-tab-orders" className="space-y-8">
          {!user ? (
            <EmptyState title="Sign in to view your orders" description="Track scoped service inquiries, deliverables, and saved providers." action={<LinkButton to="/login">Sign in</LinkButton>} />
          ) : (
            <>
              <section className="space-y-4">
                <h2 className="text-lg font-semibold text-ink">Active &amp; past inquiries</h2>
                {buyerOrders.length === 0 ? (
                  <p className="text-sm text-ink-muted">You have not requested any services yet.</p>
                ) : (
                  buyerOrders.map((ord) => (
                    <article key={ord.id} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-semibold text-ink">{ord.title}</h3>
                          <p className="font-mono text-xs text-ink-muted tabular-nums">
                            Provider: <Link to={`/u/${ord.sellerUsername}/portfolio`} className="underline text-ink">{ord.sellerDisplayName}</Link> &middot; {ord.status.replace('_', ' ')} &middot; Est. {formatMoney(ord.priceCents, ord.currency)} &middot; {formatShortDate(ord.createdAt)}
                          </p>
                        </div>
                        <div className="flex gap-2">
                          {ord.status === 'delivered' ? (
                            <>
                              <Button size="sm" onClick={() => handleOrderTransition(ord.id, 'completed')}>Accept &amp; complete</Button>
                              {ord.revisionsUsed < ord.revisionsAllowed ? (
                                <Button size="sm" variant="secondary" onClick={() => handleOrderTransition(ord.id, 'revision_requested')}>Request revision</Button>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      </div>
                      {ord.status === 'completed' ? (
                        reviewedOrderIds.has(ord.id) ? (
                          <p className="text-xs text-ok">Review recorded for this completed order.</p>
                        ) : (
                          <div className="border-t border-line pt-3 space-y-2">
                            <p className="text-xs font-medium text-ink">Leave a human review for @{ord.sellerUsername}</p>
                            <div className="flex flex-wrap gap-2">
                              <select
                                aria-label={`Rating for ${ord.title}`}
                                value={reviewRatings[ord.id] ?? 5}
                                onChange={(e) => setReviewRatings((prev) => ({ ...prev, [ord.id]: Number(e.target.value) }))}
                                className="h-8 px-2 text-xs bg-canvas border border-line rounded-md text-ink"
                              >
                                {[5, 4, 3, 2, 1].map((n) => (
                                  <option key={n} value={n}>{n} / 5</option>
                                ))}
                              </select>
                              <input
                                type="text"
                                aria-label={`Review comment for ${ord.title}`}
                                value={reviewComments[ord.id] ?? ''}
                                onChange={(e) => setReviewComments((prev) => ({ ...prev, [ord.id]: e.target.value }))}
                                placeholder="Describe quality, communication, and delivery (min 8 chars)…"
                                className="flex-1 min-w-[200px] h-8 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
                              />
                              <Button size="sm" variant="secondary" onClick={() => handleSubmitOrderReview(ord.id)}>
                                Submit review
                              </Button>
                            </div>
                          </div>
                        )
                      ) : null}
                      {ord.deliveryNote ? (
                        <p className="text-xs text-ink-secondary bg-canvas-subtle rounded-md p-3">
                          <strong className="text-ink">Delivery note:</strong> {ord.deliveryNote}{' '}
                          {ord.deliveryEvidenceUrl && isSafeHttpUrl(ord.deliveryEvidenceUrl) ? (
                            <a href={ord.deliveryEvidenceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline ml-2">
                              Evidence <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </a>
                          ) : null}
                        </p>
                      ) : null}
                      {ord.messages.length > 0 ? (
                        <ul className="space-y-1.5 text-xs border-t border-line pt-3">
                          {ord.messages.map((m) => (
                            <li key={m.id} className="text-ink-secondary">
                              <span className="font-mono text-ink">@{m.senderUsername}:</span> {m.body}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          aria-label={`Message about ${ord.title}`}
                          value={msgDrafts[ord.id] ?? ''}
                          onChange={(e) => setMsgDrafts((prev) => ({ ...prev, [ord.id]: e.target.value }))}
                          placeholder="Write a message…"
                          className="flex-1 h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                        />
                        <Button size="sm" variant="secondary" onClick={() => handleSendOrderMessage(ord.id)}>Send</Button>
                      </div>
                    </article>
                  ))
                )}
              </section>

              {savedServices.length > 0 ? (
                <section className="space-y-3 border-t border-line pt-6">
                  <h2 className="text-base font-semibold text-ink">Saved services</h2>
                  <div className="divide-y divide-line">
                    {savedServices.map((s) => (
                      <div key={s.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                        <button type="button" onClick={() => { setSelectedSlug(s.slug); switchTab('browse'); }} className="font-medium text-ink hover:text-accent cursor-pointer">
                          {s.title}
                        </button>
                        <span className="font-mono text-xs text-ink-muted tabular-nums">
                          Est. {formatMoney(s.startingPriceCents, s.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* OFFER A SERVICE (Seller) */}
      {tab === 'selling' ? (
        <div id="services-panel-selling" role="tabpanel" aria-labelledby="services-tab-selling" className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          {!user ? (
            <div className="lg:col-span-12">
              <EmptyState title="Sign in to offer services" description="Publish scoped services backed by your portfolio and manage incoming inquiries." action={<LinkButton to="/login">Sign in</LinkButton>} />
            </div>
          ) : (
            <>
              <form onSubmit={handlePublishService} className="lg:col-span-7 border border-line bg-surface rounded-lg p-6 space-y-3.5">
                <h2 className="text-base font-semibold text-ink">Publish a service listing</h2>
                <input required type="text" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Service title (e.g. TypeScript API architecture review)" className="w-full h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink" />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select aria-label="Service category" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="h-10 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink sm:col-span-1">
                    {SERVICE_CATEGORIES.filter((c) => c.value !== 'all').map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                  <input required type="number" min={5} value={newPriceDollars} onChange={(e) => setNewPriceDollars(e.target.value)} placeholder="Est. USD" aria-label="Starting estimate in USD" className="h-10 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <input required type="number" min={1} max={365} value={newDays} onChange={(e) => setNewDays(e.target.value)} placeholder="Days" aria-label="Delivery days" className="h-10 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                </div>
                <textarea required rows={3} value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Describe the scope, process, and what makes your approach reliable (min 20 characters)…" className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={newDeliverables} onChange={(e) => setNewDeliverables(e.target.value)} placeholder="Deliverables (comma-separated)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={newTech} onChange={(e) => setNewTech(e.target.value)} placeholder="Technologies (comma-separated)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={newProjects} onChange={(e) => setNewProjects(e.target.value)} placeholder="Linked Draftwork project slugs (comma-separated, optional)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <input type="text" value={newRequirements} onChange={(e) => setNewRequirements(e.target.value)} placeholder="Requirements needed from requester (optional)" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                <Button type="submit" size="sm">Publish service</Button>
              </form>

              <aside className="lg:col-span-5 space-y-6">
                <section className="border border-line bg-surface rounded-lg p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-ink">Provider eligibility</h2>
                    <span className={`text-xs font-medium ${eligSaved ? 'text-ok' : 'text-ink-muted'}`}>
                      {eligSaved ? 'Declared' : 'Required to publish'}
                    </span>
                  </div>
                  <p className="text-xs text-ink-secondary leading-relaxed">
                    Publishing services requires declaring eligibility and accepting marketplace terms. No real-money charges occur while payments remain disabled.
                  </p>
                  <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                    <input type="checkbox" checked={eligAdult} onChange={(e) => setEligAdult(e.target.checked)} className="accent-ink" />
                    I am 18 or older (legal majority)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                    <input type="checkbox" checked={eligTerms} onChange={(e) => setEligTerms(e.target.checked)} className="accent-ink" />
                    I accept the scoped services &amp; marketplace terms
                  </label>
                  <input
                    type="text"
                    value={eligCountry}
                    onChange={(e) => setEligCountry(e.target.value)}
                    placeholder="Jurisdiction country (optional)"
                    aria-label="Jurisdiction country"
                    className="w-full h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink"
                  />
                  <Button size="sm" variant="secondary" onClick={handleSaveEligibility}>
                    Save declaration
                  </Button>
                </section>

                <section className="border border-line bg-surface rounded-lg p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-ink">Provider availability</h2>
                  <div className="flex gap-2">
                    <select aria-label="Availability status" value={sellerAvailability} onChange={(e) => setSellerAvailability(e.target.value as 'available' | 'limited' | 'unavailable')} className="flex-1 h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink">
                      <option value="available">Available for inquiries</option>
                      <option value="limited">Limited capacity</option>
                      <option value="unavailable">Unavailable</option>
                    </select>
                    <Button size="sm" variant="secondary" onClick={handleSaveSellerAvailability}>Save</Button>
                  </div>
                </section>

                <section className="border-t border-line pt-4 space-y-2">
                  <h2 className="text-xs font-semibold text-ink">Your listings ({myServices.length})</h2>
                  {myServices.length === 0 ? (
                    <p className="text-xs text-ink-muted">No listings published yet.</p>
                  ) : (
                    <ul className="divide-y divide-line text-xs">
                      {myServices.map((s) => (
                        <li key={s.id} className="py-2.5 flex justify-between gap-2">
                          <span className="font-medium text-ink">{s.title}</span>
                          <span className="font-mono text-ink-muted tabular-nums">Est. {formatMoney(s.startingPriceCents, s.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="border-t border-line pt-4 space-y-3">
                  <h2 className="text-xs font-semibold text-ink">Incoming inquiries ({sellerOrders.length})</h2>
                  {sellerOrders.length === 0 ? (
                    <p className="text-xs text-ink-muted">No incoming inquiries yet.</p>
                  ) : (
                    sellerOrders.map((ord) => (
                      <article key={ord.id} className="border border-line bg-surface rounded-md p-4 space-y-2 text-xs">
                        <p className="font-semibold text-ink">{ord.title}</p>
                        <p className="font-mono text-ink-muted">From @{ord.buyerUsername} &middot; {ord.status.replace('_', ' ')}</p>
                        {ord.buyerRequirements ? <p className="text-ink-secondary">{ord.buyerRequirements}</p> : null}
                        {ord.status === 'requested' ? (
                          <Button size="sm" onClick={() => handleOrderTransition(ord.id, 'in_progress')}>Start work</Button>
                        ) : null}
                        {['in_progress', 'revision_requested'].includes(ord.status) ? (
                          <div className="space-y-2 pt-1">
                            <input type="text" value={deliveryNotes[ord.id] ?? ''} onChange={(e) => setDeliveryNotes((prev) => ({ ...prev, [ord.id]: e.target.value }))} placeholder="Delivery summary" className="w-full h-8 px-2.5 bg-canvas border border-line rounded-md text-ink" />
                            <input type="url" value={deliveryUrls[ord.id] ?? ''} onChange={(e) => setDeliveryUrls((prev) => ({ ...prev, [ord.id]: e.target.value }))} placeholder="Evidence URL (https://…)" className="w-full h-8 px-2.5 bg-canvas border border-line rounded-md text-ink" />
                            <Button
                              size="sm"
                              onClick={() => handleOrderTransition(ord.id, 'delivered', {
                                deliveryNote: deliveryNotes[ord.id] ?? '',
                                evidenceUrl: deliveryUrls[ord.id] ?? '',
                              })}
                            >
                              Deliver work
                            </Button>
                          </div>
                        ) : null}
                      </article>
                    ))
                  )}
                </section>
              </aside>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
