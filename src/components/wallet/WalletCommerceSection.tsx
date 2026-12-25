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
    <section className="space-y-8" aria-labelledby="commerce-section-heading">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-line">
        <div className="space-y-1.5">
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted inline-flex items-center gap-1.5">
            <Banknote className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
            Real-money layer · INR &amp; USD only · Separate from DP &amp; PR
          </p>
          <h2 id="commerce-section-heading" className="font-display text-2xl font-semibold tracking-tight text-ink">
            {DRAFTWORK_COMMERCE_CONFIG.brandName}
          </h2>
          <p className="text-xs text-ink-secondary max-w-2xl leading-relaxed">
            Real-money transactions use explicit ISO currencies (INR and USD) and are completely isolated from Draftwork Points and Platform Reputation. Payment processing, custody, escrow, and DP cash redemption remain disabled on this environment.
          </p>
        </div>
        <Link to="/marketplace" className="text-xs font-mono text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap shrink-0">
          Open Marketplace <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </Link>
      </div>

      {/* Separate INR and USD summaries (never summed across currencies) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-8 gap-y-6 pb-6 border-b border-line">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">INR order volume</p>
          <p className="mt-2 font-display text-2xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
            {formatIsoMoney(inrTotal.totalCents, 'INR')}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
            {inrTotal.count} order{inrTotal.count === 1 ? '' : 's'} · Never mixed with USD
          </p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">USD order volume</p>
          <p className="mt-2 font-display text-2xl font-semibold text-ink tabular-nums tracking-[-0.03em]">
            {formatIsoMoney(usdTotal.totalCents, 'USD')}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
            {usdTotal.count} order{usdTotal.count === 1 ? '' : 's'} · Never mixed with INR
          </p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-ink-muted">Payment infrastructure</p>
          <p className="mt-2 font-display text-xl font-semibold text-ink">
            {DRAFTWORK_COMMERCE_CONFIG.paymentProviderConfigured ? 'Configured' : 'Disabled'}
          </p>
          <p className="mt-1 text-[11px] text-ink-muted">
            Escrow · Payouts · DP cash-out all disabled
          </p>
        </div>
      </div>

      {error ? (
        <div className="border-l-2 border-danger pl-4 py-1 flex items-center justify-between gap-3 text-xs text-danger">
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-[11px] font-mono uppercase tracking-[0.08em] text-ink-muted">
                <tr>
                  <th className="py-2.5 pr-4 font-normal">Date</th>
                  <th className="py-2.5 px-4 font-normal">Order</th>
                  <th className="py-2.5 px-4 font-normal">Role</th>
                  <th className="py-2.5 px-4 font-normal">Status</th>
                  <th className="py-2.5 px-4 font-normal">Payment</th>
                  <th className="py-2.5 pl-4 font-normal text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-accent-soft/40 transition-colors">
                    <td className="py-3 pr-4 font-mono text-ink-muted whitespace-nowrap tabular-nums">
                      {formatShortDate(order.updatedAt || order.createdAt)}
                    </td>
                    <td className="py-3 px-4 text-ink max-w-xs">
                      <p className="font-medium text-ink truncate">{order.title}</p>
                      <p className="text-[11px] text-ink-muted">{order.counterparty}</p>
                    </td>
                    <td className="py-3 px-4 text-ink-secondary capitalize whitespace-nowrap">{order.role}</td>
                    <td className="py-3 px-4 text-ink-secondary capitalize whitespace-nowrap">
                      {order.status.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 px-4 text-ink-muted whitespace-nowrap">
                      Not processed
                    </td>
                    <td className="py-3 pl-4 font-mono font-semibold text-ink text-right whitespace-nowrap tabular-nums">
                      {formatIsoMoney(order.priceCents, order.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="space-y-4 pt-4 border-t border-line">
        <h3 className="text-sm font-semibold text-ink">Planned commerce streams</h3>
        <div className="divide-y divide-line border-t border-b border-line">
          {DRAFTWORK_COMMERCE_STREAMS.map((m) => (
            <div key={m.id} className="py-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-baseline">
              <div className="md:col-span-2 text-[11px] font-mono text-ink-muted uppercase tracking-[0.08em]">
                Stream {m.priority}
              </div>
              <div className="md:col-span-7">
                <h4 className="text-sm font-semibold text-ink">{m.title}</h4>
                <p className="mt-1 text-xs text-ink-secondary leading-relaxed">{m.summary}</p>
              </div>
              <div className="md:col-span-3 md:text-right text-[11px] font-mono text-ink-muted capitalize">
                {m.category} · Provider disabled
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
