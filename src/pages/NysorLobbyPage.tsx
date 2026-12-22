import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { updatePageSeo } from '../lib/seo';
import { NysorLobbyPanel } from '../components/gaming/NysorLobbyPanel';

export default function NysorLobbyPage() {
  useEffect(() => {
    updatePageSeo({
      title: 'Nysor Ranked Contributor Lobby',
      description:
        'Progress from Recruit to Steward through real Nysor engineering quests, independent specialization tracks, hierarchical task delegation, and transparent rank-based discussions.',
      path: '/nysor',
    });
  }, []);

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 md:py-14">
      <div className="mb-6">
        <Link
          to="/gaming"
          className="inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-ink transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          Back to Draftwork Gaming
        </Link>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink">
          Nysor Contributor Lobby
        </h1>
      </div>
      <NysorLobbyPanel />
    </div>
  );
}
