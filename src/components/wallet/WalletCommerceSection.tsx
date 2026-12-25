import { ArrowRight, Banknote } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatShortDate } from '../../lib/format';
import { DRAFTWORK_COMMERCE_CONFIG, DRAFTWORK_COMMERCE_STREAMS } from '../../lib/unifiedEconomy';
import {
  formatIsoMoney,
  summarizeCommerceByCurrency,
  type CommerceOrderItem,
} from '../../lib/walletDashboard';
import { EmptyState } from '../ui/StateViews';

interface WalletCommerceSectionProps {
  orders: readonly CommerceOrderItem[];
  signedIn: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export function WalletCommerceSection({
  orders,
  signedIn,
  error,
  onRetry,
}: WalletCommerceSectionProps) {
  const totalsByCurrency = summarizeCommerceByCurrency(orders);
  const inrTotal = totalsByCurrency.INR ?? { count: 0, totalCents: 0 };
  const usdTotal = totalsByCurrency.USD ?? { count: 0, totalCents: 0 };

  return (
    <section className="space-y-6" aria-labelledby="commerce-section-heading">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-xs text-ink-muted inline-flex items-center gap-1.5">
            <Banknote className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
            Real-money layer · INR &amp; USD only · Separate from DP &amp; PR
          </p>
          <h2 id="commerce-section-heading" className="text-xl font-semibold tracking-tight text-ink">
            {DRAFTWORK_COMMERCE_CONFIG.brandName}
          </h2>
          <p className="text-xs text-ink-secondary max-w-2xl leading-relaxed">
            Real-money transactions use explicit ISO currencies (INR and USD) and are completely isolated from Draftwork Points and Platform Reputation. Payment processing, custody, escrow, and DP cash redemption remain disabled on this environment.
          </p>
        </div>
        <Link to="/marketplace" className="text-xs text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap shrink-0">
          Open Marketplace <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </Link>
      </div>

      {/* Separate INR and USD summaries (never summed across currencies) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">INR order volume</p>
          <p className="mt-1.5 text-xl font-semibold font-mono text-ink tabular-nums">
            {formatIsoMoney(inrTotal.totalCents, 'INR')}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
            {inrTotal.count} order{inrTotal.count === 1 ? '' : 's'} · Never mixed with USD
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">USD order volume</p>
          <p className="mt-1.5 text-xl font-semibold font-mono text-ink tabular-nums">
            {formatIsoMoney(usdTotal.totalCents, 'USD')}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
            {usdTotal.count} order{usdTotal.count === 1 ? '' : 's'} · Never mixed with INR
          </p>
        </div>
        <div className="rounded-lg border border-line bg-surface p-4">
          <p className="text-xs text-ink-muted">Payment infrastructure</p>
          <p className="mt-1.5 text-base font-semibold text-ink">
            {DRAFTWORK_COMMERCE_CONFIG.paymentProviderConfigured ? 'Configured' : 'Disabled (unconfigured)'}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            Escrow: Disabled · Payouts: Disabled · DP cash-out: Disabled
          </p>
        </div>
      </div>

      {error ? (
        <div className="rounded-lg border border-danger/40 bg-surface p-4 flex items-center justify-between gap-3 text-xs text-danger">
          <span>{error}</span>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="underline whitespace-nowrap cursor-pointer">
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">Your commerce orders</h3>
        {!signedIn ? (
          <EmptyState
            title="Sign in to view commerce orders"
            description="Your buyer and seller marketplace orders in INR and USD are private to your account."
          />
        ) : orders.length === 0 ? (
          <EmptyState
            title="No real-money commerce orders yet"
            description="Marketplace orders placed or fulfilled under your account appear here with explicit ISO currency codes. No payment processor is currently active."
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-canvas-subtle text-ink-muted">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Date</th>
                  <th className="py-2.5 px-4 font-medium">Order</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Order status</th>
                  <th className="py-2.5 px-4 font-medium">Payment</th>
                  <th className="py-2.5 px-4 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-surface-hover/60 transition-colors">
                    <td className="py-2.5 px-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                      {formatShortDate(order.updatedAt || order.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-ink max-w-xs">
                      <p className="font-medium text-ink truncate">{order.title}</p>
                      <p className="text-[11px] text-ink-muted">{order.counterparty}</p>
                    </td>
                    <td className="py-2.5 px-4 text-ink-secondary capitalize whitespace-nowrap">{order.role}</td>
                    <td className="py-2.5 px-4 text-ink-secondary capitalize whitespace-nowrap">
                      {order.status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 px-4 text-ink-muted whitespace-nowrap">
                      Not processed (disabled)
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-ink text-right whitespace-nowrap tabular-nums">
                      {formatIsoMoney(order.priceCents, order.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-3 pt-2 border-t border-line">
        <h3 className="text-sm font-semibold text-ink">Planned commerce streams</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {DRAFTWORK_COMMERCE_STREAMS.map((m) => (
            <div key={m.id} className="rounded-lg border border-line bg-surface p-4 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-ink-muted">
                <span>Stream {m.priority}</span>
                <span className="capitalize">{m.category}</span>
              </div>
              <h4 className="text-sm font-semibold text-ink">{m.title}</h4>
              <p className="text-xs text-ink-secondary leading-relaxed">{m.summary}</p>
              <p className="text-[11px] text-ink-muted pt-1">Payment provider disabled</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
